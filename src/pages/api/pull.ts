import type { APIRoute } from "astro";
import { streamClip, type StoredClip } from "../../lib/media-stream";
import { verifiedPullKey } from "../../lib/storage";

// An expiring, read-only capability for one immutable, workspace-qualified key.
// TikTok requires a verified domain and disallows redirects to a storage host.
export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = locals.runtime.env;
  const key = await verifiedPullKey(env, url);
  if (!key) return new Response(null, { status: 404 });
  const row = await env.DB.prepare(`SELECT object_key,bytes,media,fingerprint FROM drafts d
    JOIN workspaces w ON d.workspace_id=w.id AND w.deleting=0
    WHERE d.object_key=? AND d.status='ready'`).bind(key).first<StoredClip>();
  return streamClip(env.MEDIA, row, request);
};

export const HEAD = GET;
