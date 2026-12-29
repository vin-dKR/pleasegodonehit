import { AwsV4Signer } from "aws4fetch";
import { z } from "zod";
import { inspectMedia, InvalidMedia } from "./media";

const MAX_BYTES = 4_000_000_000;
const PART_BYTES = 16 * 1024 * 1024;
const UPLOAD_IDLE_MS = 24 * 3600 * 1000;
const id = z.string().uuid();
const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    name: z.string().trim().max(255).regex(/^[^/\\\x00-\x1f]+\.(mp4|mov)$/i),
    bytes: z.number().int().positive().max(MAX_BYTES),
  }),
  z.object({ action: z.literal("resume"), id }),
  z.object({ action: z.literal("sign"), id, part: z.number().int().positive() }),
  z.object({ action: z.literal("complete"), id,
    etags: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/)).min(1).max(Math.ceil(MAX_BYTES / PART_BYTES)),
  }),
  z.object({ action: z.literal("cancel"), id }),
]);

interface Upload {
  id: string;
  workspace_id: string;
  object_key: string;
  upload_id: string;
  bytes: number;
  name: string;
  status: string;
}

export function storageConfigured(env: Env): boolean {
  return Boolean(env.MEDIA && env.R2_ACCOUNT_ID && env.R2_BUCKET &&
    env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

// Only server-created keys reach this function. Each signed PUT fixes both the
// part number and the length. The browser sets Content-Length from the Blob.
async function signedURL(env: Env, key: string, part?: { id: string; number: number; bytes: number }) {
  if (!storageConfigured(env)) throw new Error("Media storage is unavailable.");
  // Wrangler's optional S3 emulator speaks the same signing protocol.
  let endpoint = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  if (env.R2_ACCOUNT_ID === "local") {
    const origin = new URL(env.APP_ORIGIN);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) throw new Error("Expected a loopback origin.");
    endpoint = origin.origin + "/cdn-cgi/local/r2/s3";
  }
  const url = new URL(`${endpoint}/${env.R2_BUCKET}/${key}`);
  url.searchParams.set("X-Amz-Expires", part ? "600" : "3600");
  if (part) {
    url.searchParams.set("uploadId", part.id);
    url.searchParams.set("partNumber", String(part.number));
  }
  const signer = new AwsV4Signer({
    service: "s3", region: "auto", method: part ? "PUT" : "GET",
    url: url.href, signQuery: true, allHeaders: true,
    headers: part ? { "content-length": String(part.bytes), "content-type": "application/octet-stream" } : {},
    accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  });
  return (await signer.sign()).url.href;
}

// For a provider that must fetch the object. Never persist this URL or include
// it in the workspace response. Browser preview uses the authenticated route.
export async function providerMediaUrl(env: Env, objectKey: string, provider?: "tiktok") {
  if (provider !== "tiktok") return signedURL(env, objectKey);
  const url = new URL("/api/pull", env.APP_ORIGIN);
  if (url.protocol !== "https:" || !storageConfigured(env)) throw new Error("Configure HTTPS media delivery first.");
  // Allow TikTok its full 1-hour download window plus a few minutes to initiate.
  const expires = String(Date.now() + 65 * 60_000);
  const { key, message } = await pullProof(env, objectKey, expires);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  url.search = new URLSearchParams({ objectKey, expires, proof: btoa(String.fromCharCode(...mac)) }).toString();
  return url.href;
}

async function pullProof(env: Env, objectKey: string, expires: string) {
  const utf8 = new TextEncoder();
  const secret = await crypto.subtle.importKey("raw", utf8.encode(env.R2_SECRET_ACCESS_KEY), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({
    name: "HKDF", hash: "SHA-256", salt: utf8.encode(env.APP_ORIGIN),
    info: utf8.encode("PleaseGodOneHit/TikTok/pull/v1"),
  }, secret, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign", "verify"]);
  return { key, message: utf8.encode(JSON.stringify([objectKey, expires])) };
}

export async function verifiedPullKey(env: Env, url: URL) {
  const objectKey = url.searchParams.get("objectKey");
  const expires = url.searchParams.get("expires");
  const proof = url.searchParams.get("proof");
  if (!storageConfigured(env) || !objectKey || objectKey.length > 512 || !proof || !/^[a-zA-Z0-9+/]{43}=$/.test(proof) ||
    !expires || !/^\d{13}$/.test(expires) || Number(expires) <= Date.now() || url.origin !== env.APP_ORIGIN) return null;
  const { key, message } = await pullProof(env, objectKey, expires);
  const mac = Uint8Array.from(atob(proof), c => c.charCodeAt(0));
  return await crypto.subtle.verify("HMAC", key, mac, message) ? objectKey : null;
}

const error = (message: string, status: number) => Response.json({ error: message }, { status });

async function begin(env: Env, workspace: string, name: string, bytes: number) {
  const id = crypto.randomUUID();
  const mov = /\.mov$/i.test(name);
  const key = `workspaces/${workspace}/${id}.${mov ? "mov" : "mp4"}`;
  const upload = await env.MEDIA.createMultipartUpload(key, {
    httpMetadata: { contentType: mov ? "video/quicktime" : "video/mp4", cacheControl: "private, no-store" },
    customMetadata: { draft: id },
  });
  const now = Date.now();
  try {
    const inserted = await env.DB.prepare(`INSERT INTO drafts
      (id, workspace_id, object_key, upload_id, name, bytes, status, created_at, updated_at)
      SELECT ?, id, ?, ?, ?, ?, 'uploading', ?, ? FROM workspaces WHERE id=? AND deleting=0`)
      .bind(id, key, upload.uploadId, name, bytes, now, now, workspace).run();
    if (!inserted.meta.changes) {
      await upload.abort();
      return error("Workspace unavailable.", 409);
    }
  } catch (e) {
    await upload.abort().catch(() => {});
    throw e;
  }
  return Response.json({ id, bytes, partBytes: PART_BYTES });
}

// Aborted rows retain the upload ID until cleanup succeeds. Cloudflare also
// expires incomplete multipart uploads via the bucket lifecycle rule.
async function removeUpload(env: Env, row: Upload) {
  const upload = env.MEDIA.resumeMultipartUpload(row.object_key, row.upload_id);
  try {
    await upload.abort();
  } catch (e) {
    // It can already have completed or expired before the abort.
    if (!(e instanceof Error && /10024|NoSuchUpload|multipart upload does not exist/i.test(e.message))) throw e;
  }
  await env.MEDIA.delete(row.object_key);
  await env.DB.prepare("DELETE FROM drafts WHERE workspace_id=? AND id=? AND status='aborted'")
    .bind(row.workspace_id, row.id).run();
}

async function discard(env: Env, row: Upload, inactiveBefore?: number) {
  const changed = await env.DB.prepare(`UPDATE drafts SET status='aborted'
    WHERE workspace_id=? AND id=? AND status='uploading' AND updated_at<=?`)
    .bind(row.workspace_id, row.id, inactiveBefore ?? Number.MAX_SAFE_INTEGER).run();
  if (changed.meta.changes) await removeUpload(env, row);
}

export async function cleanupUploads(env: Env) {
  if (!env.MEDIA) return;
  const before = Date.now() - UPLOAD_IDLE_MS;
  const { results } = await env.DB.prepare(`SELECT id,workspace_id,object_key,upload_id,status FROM drafts
    WHERE status IN ('uploading','aborted') AND (status='aborted' OR updated_at<=?) ORDER BY updated_at LIMIT 8`)
    .bind(before).all<Upload>();
  for (const row of results) {
    try {
      if (row.status === "aborted") await removeUpload(env, row);
      else await discard(env, row, before);
    } catch {
      // Let other uploads progress and leave this one for a later pass.
      await env.DB.prepare("UPDATE drafts SET updated_at=? WHERE id=? AND workspace_id=? AND status='aborted'")
        .bind(Date.now(), row.id, row.workspace_id).run();
    }
  }
}

async function complete(env: Env, row: Upload, etags: string[]) {
  if (etags.length !== Math.ceil(row.bytes / PART_BYTES)) return error("Missing upload parts.", 400);
  // Reconcile a lost response after R2 committed, before D1 was updated.
  let object = await env.MEDIA.head(row.object_key);
  if (!object) {
    const upload = env.MEDIA.resumeMultipartUpload(row.object_key, row.upload_id);
    try {
      object = await upload.complete(etags.map((etag, i) => ({ partNumber: i + 1, etag })));
    } catch (e) {
      object = await env.MEDIA.head(row.object_key);
      if (!object && e instanceof Error && /10011|10024|10025|10048|InvalidPart|NoSuchUpload/.test(e.message)) {
        // Expired or replaced parts cannot be recovered by resending the same
        // receipts. Invalidate this upload so choosing the file starts fresh.
        await discard(env, row);
        return error("R2 could not recover the saved parts. Choose your file again to restart.", 409);
      }
      if (!object) return error("R2 could not confirm the upload. Retry with the same file.", 503);
    }
  }
  try {
    if (object.size !== row.bytes || object.size > MAX_BYTES || object.customMetadata?.draft !== row.id) {
      throw new InvalidMedia("The stored file does not match this upload.");
    }
    const media = await inspectMedia(env.MEDIA, object);
    if ((media.mime === "video/quicktime") !== /\.mov$/i.test(row.name)) {
      throw new InvalidMedia("Use a file extension that matches the container (.mp4 or .mov).");
    }
    // A fixed multipart partition makes the R2-generated aggregate ETag
    // repeatable for identical bytes across drafts and workspaces.
    const result = await env.DB.prepare(`UPDATE drafts SET status='ready', media=?, fingerprint=?,
      upload_id=NULL, updated_at=? WHERE id=? AND workspace_id=? AND status='uploading' AND upload_id=?`)
      .bind(JSON.stringify(media), object.etag, Date.now(), row.id, row.workspace_id, row.upload_id).run();
    if (!result.meta.changes) {
      const current = await env.DB.prepare("SELECT status FROM drafts WHERE workspace_id=? AND id=?")
        .bind(row.workspace_id, row.id).first<Pick<Upload, "status">>();
      if (current?.status !== "ready") {
        await env.MEDIA.delete(row.object_key);
        return error("Upload cancelled.", 409);
      }
    }
    return Response.json({ id: row.id });
  } catch (e) {
    if (!(e instanceof InvalidMedia)) throw e;
    await discard(env, row);
    return error(e.message, 422);
  }
}

export async function handleUpload(env: Env, workspace: string, body: unknown): Promise<Response> {
  if (!storageConfigured(env)) return error("Private R2 uploads are not configured.", 503);
  const parsed = command.safeParse(body);
  if (!parsed.success) return error("Check your upload. Use an MP4 or MOV up to 4 GB.", 400);
  const args = parsed.data;
  if (args.action === "start") return begin(env, workspace, args.name, args.bytes);

  const row = await env.DB.prepare(`SELECT id,workspace_id,object_key,upload_id,bytes,name,status FROM drafts
    WHERE workspace_id=? AND id=?`).bind(workspace, args.id).first<Upload>();
  if (!row || row.status === "aborted") return error("Upload not found.", 404);
  if (row.status === "ready" && args.action === "complete") return Response.json({ id: row.id });
  if (row.status === "ready" && args.action === "resume") {
    return Response.json({ id: row.id, bytes: row.bytes, partBytes: PART_BYTES, ready: true });
  }
  if (row.status !== "uploading" || !row.upload_id) return error("Upload already closed.", 409);
  switch (args.action) {
    case "resume":
      return Response.json({ id: row.id, bytes: row.bytes, partBytes: PART_BYTES });
    case "sign": {
      const bytes = Math.min(row.bytes - (args.part - 1) * PART_BYTES, PART_BYTES);
      if (bytes <= 0) return error("Invalid part number.", 400);
      await env.DB.prepare("UPDATE drafts SET updated_at=? WHERE workspace_id=? AND id=? AND status='uploading'")
        .bind(Date.now(), workspace, row.id).run();
      const url = await signedURL(env, row.object_key, { id: row.upload_id, number: args.part, bytes });
      return Response.json({ url });
    }
    case "complete":
      return complete(env, row, args.etags);
    case "cancel":
      await discard(env, row);
      return Response.json({ cancelled: true });
  }
}
