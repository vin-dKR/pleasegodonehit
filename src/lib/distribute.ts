import { checkActivity } from "./limits";
import { z } from "zod";
import { authorization, availability, verifyMetaGrants } from "./accounts";
import type { Content, Options } from "./contracts";
import { Problem, requireValue } from "./http";
import type { MediaInfo } from "./media";
import { YOUTUBE_CHANNELS_PER_CLIP, type PlatformKey } from "./platforms";
import { creator } from "./providers";
import { capacity } from "./quota";
import { hash } from "./security";

const uuid = z.string().uuid();
const time = z.number().int().positive().max(8640000000000000).nullable();
const flag = z.boolean().optional();
const options = z
  .object({
    caption: z.string().max(12000),
    privacy: z.string().max(64),
    title: z.string().max(255).optional(),
    madeForKids: flag,
    synthetic: flag,
    paidPromotion: flag,
    mode: z.enum(["direct", "draft"]).optional(),
    xCost: z.string().max(512).optional(),
    comments: flag,
    duet: flag,
    stitch: flag,
    ownBrand: flag,
    branded: flag,
    consent: flag,
    crosspost: z.string().max(64).optional(),
  })
  .strict();
const draftInput = z.object({
  id: uuid,
  revision: z.number().int().positive(),
  content: z
    .object({
      title: z.string().max(100),
      targets: z.array(z.object({ id: uuid, options }).strict()),
      scheduledAt: time,
      deadline: time,
      defer: z.boolean(),
      rights: z.boolean(),
      music: z.boolean(),
      disclosures: z.boolean(),
    })
    .strict(),
});
const requestSchema = draftInput.extend({ key: uuid, review: z.boolean().optional() }).strict();

function checkSelection(content: Content) {
  const ids = content.targets.map((t) => t.id);
  requireValue(ids.length === new Set(ids).size, "Choose each account only once.");
  requireValue(
    new TextEncoder().encode(JSON.stringify(content)).length <= 250000,
    "Draft is too large. Reduce the number of captions.",
  );
}
export async function saveDraft(env: Env, ws: string, body: unknown) {
  const { id, revision, content } = draftInput.strict().parse(body);
  checkSelection(content);
  const updated = await env.DB.prepare(
    `UPDATE drafts SET content=?,revision=revision+1,updated_at=?
    WHERE id=? AND workspace_id=? AND revision=? AND status='ready'
      AND NOT EXISTS(SELECT 1 FROM json_each(?) t WHERE NOT EXISTS
        (SELECT 1 FROM destinations d WHERE d.id=t.value->>'id' AND d.workspace_id=?))
    RETURNING revision`,
  )
    .bind(JSON.stringify(content), Date.now(), id, ws, revision, JSON.stringify(content.targets), ws)
    .first<{ revision: number }>();
  requireValue(updated, "Draft or accounts changed. Reopen the draft before saving.", 409);
  return updated;
}

interface Source {
  object_key: string;
  bytes: number;
  media: string;
  fingerprint: string;
  content: string;
}
interface AccountInfo {
  id: string;
  provider: PlatformKey;
  handle: string;
  status: string;
  grant_id: string;
  external_id: string;
}
export interface Snapshot extends Content {
  objectKey: string;
  bytes: number;
  media: MediaInfo;
  fingerprint: string;
  xCost?: string;
}

function checkMedia(env: Env, account: AccountInfo, source: Source, m: MediaInfo, o: Options) {
  const { provider: p, handle } = account;
  const { duration: s, width: w, height: h, fps } = m;
  function check(value: unknown, why: string) {
    requireValue(value, handle + " (" + p + "): " + why);
  }
  check(o.crosspost === undefined || p === "facebook", "Only Facebook supports this crosspost option.");
  check(o.mode === undefined || p === "tiktok", "Only TikTok supports this delivery mode.");
  if (p === "youtube") {
    check(
      o.title?.trim() &&
        o.title.length <= 100 &&
        !/[<>]/.test(o.title + o.caption) &&
        new TextEncoder().encode(o.caption).length <= 5000,
      "Review the title and description limits.",
    );
    check(["public", "unlisted", "private"].includes(o.privacy), "Choose a supported visibility.");
    // Only a server-enforced preview can review every option. A client
    // asking for review on a publishing server still needs an eligible choice.
    if (env.YOUTUBE_PRIVATE_ONLY === "true" && env.PREVIEW_ONLY !== "true") {
      check(o.privacy === "private", "Only private YouTube uploads are enabled. Choose Private.");
    }
    check(
      [o.synthetic, o.paidPromotion, o.madeForKids].every((v) => typeof v === "boolean"),
      "Answer all three YouTube declarations.",
    );
    check(s <= 43200, "Maximum video length is 12 hours.");
  } else if (p === "facebook") {
    check(
      o.privacy === "public" && o.caption.length <= 2200,
      "Confirm public visibility and a caption of at most 2,200 characters.",
    );
    check(
      s >= 3 &&
        s <= 90 &&
        w >= 540 &&
        h >= 960 &&
        Math.abs(w / h - 9 / 16) < 0.001 &&
        fps >= 24 &&
        fps <= 60 &&
        (!m.audio || (m.audioChannels === 2 && m.audioRate === 48000 && m.audioBitrate >= 128000)),
      "Use a 9:16 Reel, 540×960 or larger, 3–90 s, 24–60 fps, with optional stereo AAC at 48 kHz and 128 kbps or higher.",
    );
  } else if (p === "instagram") {
    check(
      o.privacy === "public" && o.caption.length <= 2200,
      "Confirm public visibility and a caption of at most 2,200 characters.",
    );
    check(
      source.bytes <= 300000000 &&
        s >= 3 &&
        s <= 900 &&
        w <= 1920 &&
        w / h >= 0.01 &&
        w / h <= 10 &&
        fps >= 23 &&
        fps <= 60 &&
        m.fastStart &&
        m.videoBitrate <= 25000000 &&
        (!m.audio || (m.audioRate <= 48000 && m.audioChannels <= 2 && m.audioBitrate <= 128000)),
      "Use fast-start H.264 up to 300 MB, 3–900 s, width ≤1920, 23–60 fps and ≤25 Mbps. Use AAC up to 48 kHz and 128 kbps.",
    );
  } else if (p === "x") {
    check(
      o.privacy === "account" && o.consent && o.xCost === env.X_WRITE_COST,
      "Confirm visibility, automation and API usage charges.",
    );
    // Count non-Latin text conservatively. Do not assume a paid account.
    const length = Array.from(o.caption).reduce((n, c) => n + (c.codePointAt(0)! > 4351 ? 2 : 1), 0);
    check(length <= 280, "Shorten the X post to 280 weighted characters.");
    check(
      source.bytes <= 512000000 &&
        s >= 0.5 &&
        s <= 1200 &&
        Math.min(w, h) >= 32 &&
        Math.max(w, h) <= 1280 &&
        Math.min(w, h) <= 1024 &&
        w / h >= 1 / 3 &&
        w / h <= 3 &&
        fps <= 60 &&
        (!m.audio || m.audioChannels <= 2),
      "Use a clip up to 512 MB, 0.5–1,200 s, 32×32 to 1280×1024 or portrait equivalent, up to 60 fps.",
    );
  } else {
    check(
      o.consent && o.mode && [o.mode, "both"].includes(env.TIKTOK_MODE),
      "Choose a permitted mode and approve this delivery.",
    );
    check(
      o.caption.length <= 2200 &&
        Math.min(w, h) >= 360 &&
        Math.max(w, h) <= 4096 &&
        s >= 3 &&
        s <= 600 &&
        fps >= 23 &&
        fps <= 60,
      "Use a 3–600 s clip at 23–60 fps, both dimensions 360–4096, and up to 2,200 caption characters.",
    );
    if (o.mode === "draft")
      check(o.privacy === "draft" && !o.caption, "Finish visibility and caption in the TikTok inbox.");
    else
      check(
        (!o.branded || ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS"].includes(o.privacy)) &&
          (env.TIKTOK_AUDITED === "true" || o.privacy === "SELF_ONLY"),
        "Review TikTok privacy and branded content restrictions.",
      );
  }
}

async function existing(db: D1Database, ws: string, key: string, digest: string) {
  const batch = await db
    .prepare("SELECT id,digest FROM batches WHERE workspace_id=? AND request_key=?")
    .bind(ws, key)
    .first<{ id: string; digest: string }>();
  if (batch && batch.digest !== digest)
    throw new Problem("Confirmation key was already used for another request.", 409);
  return batch?.id;
}
export async function runDistribution(env: Env, ws: string, body: unknown) {
  const { id, revision, key, content, review } = requestSchema.parse(body);
  requireValue(
    review || env.PREVIEW_ONLY !== "true",
    "This local preview supports connecting accounts and reviewing drafts. Publishing is disabled.",
    403,
  );
  const db = env.DB,
    now = Date.now(),
    when = content.scheduledAt ?? now;
  const digest = await hash(JSON.stringify({ id, revision, content }));
  const prior = await existing(db, ws, key, digest);
  if (prior) return { batchId: prior };
  checkSelection(content);
  requireValue(
    content.targets.length && content.title.trim(),
    "Name the clip and select at least one account.",
  );
  requireValue(
    content.rights && content.music && content.disclosures,
    "Confirm campaign rights, music and required disclosures.",
  );
  requireValue(content.scheduledAt === null || when > now, "Choose a future date and time.");
  requireValue(
    !content.deadline || content.deadline > when,
    "The deadline must be after the requested start.",
  );
  const source = await db
    .prepare(
      `SELECT object_key,bytes,media,fingerprint,content FROM drafts WHERE id=? AND workspace_id=?
    AND status='ready' AND revision=?`,
    )
    .bind(id, ws, revision)
    .first<Source>();
  requireValue(
    source?.fingerprint && source.content === JSON.stringify(content),
    "Draft changed. Save and review the current revision.",
    409,
  );
  const file = await env.MEDIA.head(source.object_key);
  requireValue(
    file?.etag === source.fingerprint && file.size === source.bytes && file.customMetadata?.draft === id,
    "Stored video changed or unavailable. Upload again.",
    409,
  );
  const media = JSON.parse(source.media) as MediaInfo;
  const ids = JSON.stringify(content.targets.map((t) => t.id));
  const accounts = (
    await db
      .prepare(
        `SELECT id,provider,handle,status,grant_id,external_id FROM destinations
    WHERE workspace_id=? AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(ws, ids)
      .all<AccountInfo>()
  ).results;
  const byId = new Map(accounts.map((a) => [a.id, a]));
  requireValue(byId.size === content.targets.length, "One or more destinations are unavailable.", 403);
  const enabled = availability(env);
  const previous = (
    await db
      .prepare(
        `SELECT j.provider,j.dedup,j.destination,j.provider_id,j.status,b.draft_id,b.request_key,b.digest,b.id AS batch_id
    FROM jobs j JOIN batches b ON b.id=j.batch_id WHERE j.workspace_id=? AND j.fingerprint=? AND j.released=0`,
      )
      .bind(ws, source.fingerprint)
      .all<{
        provider: string;
        dedup: string;
        destination: string;
        provider_id: string;
        status: string;
        draft_id: string;
        request_key: string;
        digest: string;
        batch_id: string;
      }>()
  ).results;
  // Another click may have committed while we were reading the object.
  const replay = previous.find((j) => j.request_key === key);
  if (replay) {
    requireValue(replay.digest === digest, "Confirmation key was already used for another request.", 409);
    return { batchId: replay.batch_id };
  }
  const channels = accounts.filter((a) => a.provider === "youtube");
  if (channels.length) {
    // Include older jobs that used "original" for their dedup key.
    const used = new Set(previous.filter((j) => j.provider === "youtube").map((j) => j.destination));
    const repeated = channels.filter((a) => used.has(a.id)).map((a) => a.handle);
    requireValue(
      !repeated.length,
      "This clip already has a result or pending job for " +
        repeated.join(", ") +
        ". Remove those channels or check their results in Library.",
      409,
    );
    const available = YOUTUBE_CHANNELS_PER_CLIP - used.size;
    requireValue(
      channels.length <= available,
      `This app allows ${YOUTUBE_CHANNELS_PER_CLIP} YouTube channels per clip. ${used.size} already used. ` +
        `Remove ${channels.length - available} from ${channels.map((a) => a.handle).join(", ")}.`,
      409,
    );
  }
  const originals = new Set<string>();
  const jobs = [];
  const metaHandles = new Map<string, string>();
  let xCost: string | undefined;
  for (const { id: accountId, options: o } of content.targets) {
    const account = byId.get(accountId)!;
    const { provider: p, handle } = account;
    requireValue(
      account.status === "active" && enabled[p],
      handle + " is unavailable. Reconnect or remove this destination.",
      409,
    );
    checkMedia(env, account, source, media, o);
    if (o.crosspost) {
      requireValue(
        previous.some(
          (j) =>
            j.provider === p &&
            j.draft_id === id &&
            j.dedup === "original" &&
            j.status === "published" &&
            j.provider_id === o.crosspost &&
            j.destination !== accountId,
        ),
        handle + " needs a published Facebook video ID from this clip on a different Page.",
      );
    } else if (p !== "youtube") {
      requireValue(
        !originals.has(p),
        handle +
          ": duplicate " +
          p +
          " upload. Choose one original for this network." +
          (p === "facebook" ? " Eligible Pages can crosspost." : ""),
      );
      originals.add(p);
    }
    // The stable workspace destination survives channel reauthorization.
    // active_clip enforces this key even for concurrent, differently named drafts.
    const dedup = p === "youtube" ? accountId : o.crosspost ? account.external_id : "original";
    requireValue(
      !previous.some((j) => j.provider === p && (j.dedup === dedup || j.destination === accountId)),
      handle + ": this clip already has a result or pending job on " + p + ". Check the original job.",
      409,
    );
    let captionKey: string | null = null;
    if (p === "x") {
      xCost = env.X_WRITE_COST;
      const normalized = o.caption
        .normalize("NFKC")
        .toLowerCase()
        .replace(/https?:\/\/\S+/gu, " URL ")
        .replace(/[\p{P}\p{Z}\p{C}]+/gu, " ")
        .trim();
      if (normalized) {
        captionKey = await hash(normalized);
        const duplicate = await db
          .prepare("SELECT 1 FROM jobs WHERE workspace_id=? AND released=0 AND caption_key=?")
          .bind(ws, captionKey)
          .first();
        requireValue(
          !duplicate,
          handle +
            ": this X caption has already been used. Avoid substantially similar posts across accounts.",
          409,
        );
      }
    }
    if (when === now && !o.crosspost) await checkActivity(env, ws, p, account.external_id, o);
    const plan = {
      id: crypto.randomUUID(),
      accountId,
      grantId: account.grant_id,
      provider: p,
      dedup,
      captionKey,
    };
    jobs.push(plan);
    if (p === "facebook" || p === "instagram") {
      metaHandles.set(account.grant_id, handle);
      continue;
    }
    if (p === "youtube") continue;
    const auth = await authorization(env, ws, accountId);
    requireValue(auth.grantId === account.grant_id, "Account authorization changed. Review again.", 409);
    if (p === "tiktok" && o.mode === "direct") {
      const settings = await creator(auth.grant);
      requireValue(
        (env.TIKTOK_AUDITED === "true" || !settings.privacy.includes("PUBLIC_TO_EVERYONE")) &&
          settings.privacy.includes(o.privacy) &&
          media.duration <= settings.maxDuration &&
          !(
            (settings.commentDisabled && o.comments) ||
            (settings.duetDisabled && o.duet) ||
            (settings.stitchDisabled && o.stitch)
          ),
        handle + ": TikTok creator settings changed. Review privacy, length and interactions again.",
        409,
      );
    }
  }
  if (channels.length) {
    const quota = await capacity(env, now);
    if (channels.length > quota.remaining && when < quota.reset) {
      requireValue(
        content.defer && (!content.deadline || content.deadline > quota.reset),
        `The shared YouTube quota has ${quota.remaining} calls left. This selection needs ${channels.length}. ` +
          "Choose fewer channels, allow deferral or schedule after " +
          new Date(quota.reset).toISOString() +
          " within your deadline.",
        409,
      );
    }
    await Promise.all(
      channels.map(async (account) => {
        const auth = await authorization(env, ws, account.id);
        requireValue(
          auth.grantId === account.grant_id && auth.destination.externalId === account.external_id,
          account.handle + " changed. Review this channel again.",
          409,
        );
        requireValue(
          media.duration <= 900 || auth.destination.longUploads,
          account.handle + " needs YouTube long-upload eligibility.",
        );
      }),
    );
  }
  await verifyMetaGrants(env, ws, metaHandles);
  if (review) return { ok: true };
  const batchId = crypto.randomUUID();
  const snapshot: Snapshot = {
    ...content,
    objectKey: source.object_key,
    bytes: source.bytes,
    media,
    fingerprint: source.fingerprint,
    xCost,
  };
  const plan = JSON.stringify(jobs);
  try {
    // Both inserts are atomic. If a revision or any authorization changed,
    // insert neither. Unique indexes arbitrate concurrent keys and duplicates.
    const [batch] = await db.batch([
      db
        .prepare(
          `INSERT INTO batches(id,workspace_id,request_key,digest,draft_id,revision,snapshot,created_at)
        SELECT ?,?,?,?,?,?,?,? FROM drafts WHERE workspace_id=? AND id=? AND status='ready' AND revision=? AND fingerprint=?
        AND (?=0 OR (SELECT count(*) FROM jobs j WHERE j.workspace_id=drafts.workspace_id
          AND j.provider='youtube' AND j.fingerprint=drafts.fingerprint AND j.released=0)<=?)
        AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM destinations d
          WHERE d.workspace_id=? AND d.id=j.value->>'accountId' AND d.grant_id=j.value->>'grantId' AND d.status='active'))`,
        )
        .bind(
          batchId,
          ws,
          key,
          digest,
          id,
          revision,
          JSON.stringify(snapshot),
          now,
          ws,
          id,
          revision,
          source.fingerprint,
          channels.length,
          YOUTUBE_CHANNELS_PER_CLIP - channels.length,
          plan,
          ws,
        ),
      db
        .prepare(
          `INSERT INTO jobs(id,workspace_id,batch_id,destination,provider,fingerprint,dedup,caption_key,status,scheduled_at,deadline,defer,due,created_at,updated_at)
        SELECT value->>'id',?,?,value->>'accountId',value->>'provider',?,value->>'dedup',value->>'captionKey',?,?,?,?,?,?,?
        FROM json_each(?) WHERE EXISTS(SELECT 1 FROM batches WHERE id=?)`,
        )
        .bind(
          ws,
          batchId,
          source.fingerprint,
          content.scheduledAt ? "scheduled" : "queued",
          when,
          content.deadline,
          +content.defer,
          when,
          now,
          now,
          plan,
          batchId,
        ),
    ]);
    requireValue(batch?.meta.changes, "The draft, authorization or number of channels using this clip changed. Review again.", 409);
  } catch (e) {
    const result = await existing(db, ws, key, digest);
    if (result) return { batchId: result };
    if (String(e).includes("UNIQUE"))
      throw new Problem("This revision or clip has already been confirmed. Check results.", 409);
    throw e;
  }
  return { batchId };
}
