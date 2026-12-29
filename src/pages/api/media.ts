import type { APIRoute } from "astro";
import { streamClip, type StoredClip } from "../../lib/media-stream";

export const GET: APIRoute = async ({ request, url, locals }) => {
  const { MEDIA, DB } = locals.runtime.env;
  const row = await DB.prepare(`SELECT object_key,bytes,media,fingerprint FROM drafts
    WHERE workspace_id=? AND id=? AND status='ready'`)
    .bind(locals.user.workspaceId, url.searchParams.get("id") ?? "")
    .first<StoredClip>();
  return streamClip(MEDIA, row, request);
};

export const HEAD = GET;
