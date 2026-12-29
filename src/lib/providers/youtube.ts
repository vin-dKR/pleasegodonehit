import { api, bearer, checkWindow, chunk, fail, postJSON, processing, read, request, serviceUrl } from "./shared";
import type { Checkpoint, Destination, Grant, Outcome, PostInput } from "./shared";

const base = "https://youtube.googleapis.com/youtube/v3";
const insert = "https://youtube.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,paidProductPlacementDetails&notifySubscribers=false";
const uploadHosts = ["youtube.googleapis.com", "www.googleapis.com", "upload.youtube.com"];
const chunkSize = 16 * 1024 * 1024;

export async function channel(g: Grant): Promise<Destination> {
  const data = await api(base + "/channels?part=snippet,status&mine=true&maxResults=50", {headers: bearer(g.access)});
  // Ordinary channel authorizations have no target channel parameter on insert.
  // A grant returning more than one channel is not safe to route.
  if (data.items?.length !== 1 || data.nextPageToken || !data.items[0]?.id) {
    fail("reconnect", "Authorize exactly one YouTube channel. Choose the channel again at Google.");
  }
  const { id, snippet, status } = data.items[0];
  return {
    externalId: id, handle: snippet?.customUrl || snippet?.title || id,
    avatar: snippet?.thumbnails?.default?.url, longUploads: status?.longUploadsStatus === "allowed",
  };
}

async function begin(g: Grant, d: Destination, input: PostInput, reserve?: () => Promise<void>) {
  const current = await channel(g);
  if (current.externalId !== d.externalId) fail("reconnect", "The grant points to another YouTube channel.");
  if (!current.longUploads && input.media.duration > 900)
    fail("failed", "This YouTube channel needs long upload eligibility for videos over 15 minutes.");
  const o = input.options;
  if (!o.title?.trim() || o.title.length > 100 || /[<>]/.test(o.title + o.caption)
    || new TextEncoder().encode(o.caption).length > 5000
    || !["public", "unlisted", "private"].includes(o.privacy)
    || [o.madeForKids, o.synthetic, o.paidPromotion].some(value => typeof value !== "boolean"))
    fail("failed", "Check the YouTube title, description, privacy and declarations.");
  const init = postJSON(g.access, {
    snippet: { title: o.title, description: o.caption },
    status: {
      privacyStatus: o.privacy, selfDeclaredMadeForKids: o.madeForKids,
      containsSyntheticMedia: o.synthetic,
    },
    paidProductPlacementDetails: {hasPaidProductPlacement: o.paidPromotion},
  });
  await checkWindow(input);
  await reserve?.();
  const result = await request(insert, {
    ...init,
    headers: {
      ...init.headers, "X-Upload-Content-Length": String(input.bytes),
      "X-Upload-Content-Type": input.media.mime ?? "video/mp4",
    },
  });
  await read(result, false, true);
  return processing({uploadUrl: serviceUrl(result.headers.get("Location"), uploadHosts)});
}

async function reconcile(g: Grant, channelId: string, videoId: string, requestedPrivacy: string): Promise<Outcome> {
  const data = await api(base + "/videos?part=snippet,status,processingDetails&id=" + encodeURIComponent(videoId),
    { headers: bearer(g.access) });
  const video = data.items?.find((v: {id:string}) => v.id === videoId);
  if (!video) fail("retry", "The YouTube video is not yet visible to the authorized channel.");
  if (video.snippet?.channelId !== channelId)
    fail("ambiguous", "Unexpected video owner. Check the authorized YouTube channel.");
  const state = video.status?.uploadStatus;
  const progress = video.processingDetails?.processingStatus;
  if (["rejected", "failed", "deleted"].includes(state) || ["failed", "terminated"].includes(progress))
    fail("failed", "YouTube rejected or failed to process this video. Check YouTube Studio for details.");
  if (state !== "processed" || (progress && progress !== "succeeded"))
    return processing({videoId}, 30, videoId);
  if (video.status.privacyStatus !== requestedPrivacy)
    fail("ambiguous", "YouTube processed the video with different privacy. Check YouTube Studio.");
  return {status: "published", providerId: videoId, url: "https://www.youtube.com/watch?v=" + encodeURIComponent(videoId)};
}

async function submitted(result: Response) {
  const data = await read(result);
  // If the upload response was lost, the next probe returns the same resource.
  if (!data.id) fail("retry", "Waiting for YouTube to return the uploaded video ID.");
  return processing({videoId: data.id}, 10, data.id);
}

export async function youtube(env: Env, g: Grant, d: Destination, input: PostInput, cp: Checkpoint,
                              reserve?: () => Promise<void>): Promise<Outcome> {
  if (cp.videoId) return reconcile(g, d.externalId, cp.videoId, input.options.privacy);
  if (!cp.uploadUrl) return begin(g, d, input, reserve);
  const url = serviceUrl(cp.uploadUrl, uploadHosts);
  const headers = bearer(g.access);
  // Always probe the saved session, even after a crash following a final PUT.
  const probe = await request(url, {
    method: "PUT", headers: {...headers, "Content-Range": "bytes */" + input.bytes}, body: new ArrayBuffer(0),
  });
  if (probe.status === 404 || probe.status === 410)
    fail("ambiguous", "The resumable session expired. Check YouTube Studio before trying another upload.");
  if (probe.status !== 308) return submitted(probe);
  if (cp.verifyOnly) fail("failed", "Campaign deadline passed before YouTube received the complete file.");

  const range = probe.headers.get("Range");
  const offset = range ? Number(/^bytes=0-(\d+)$/.exec(range)?.[1]) + 1 : 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= input.bytes)
    fail("retry", "Waiting for a valid YouTube upload offset.");
  const length = Math.min(chunkSize, input.bytes - offset);
  const body = await chunk(env, input, offset, length);
  await checkWindow(input);
  const result = await request(url, {
    method: "PUT", body,
    headers: {
      ...headers, "Content-Type": input.media.mime ?? "video/mp4",
      "Content-Range": "bytes " + offset + "-" + (offset + length - 1) + "/" + input.bytes,
    },
  });
  if (result.status !== 308) return submitted(result);
  if (result.headers.get("Range") === range) fail("retry", "YouTube did not accept the previous chunk.");
  return processing(cp, Math.max(1, Number(result.headers.get("Retry-After")) || 1));
}
