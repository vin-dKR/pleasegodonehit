import { api, bearer, checkWindow, chunk, fail, postJSON, processing } from "./shared";
import type { Checkpoint, Destination, Grant, Outcome, PostInput } from "./shared";

const base = "https://api.x.com/2/";
const upload = base + "media/upload";
const segmentBytes = 4 * 1024 * 1024;

export async function xAccount(g: Grant): Promise<Destination> {
  const {data} = await api(base + "users/me?user.fields=profile_image_url,username", {headers: bearer(g.access)});
  if (!data?.id || !data.username) fail("reconnect", "X could not verify this account.");
  return {externalId: data.id, handle: "@" + data.username, avatar: data.profile_image_url};
}

export async function x(env: Env, g: Grant, d: Destination, input: PostInput, cp: Checkpoint): Promise<Outcome> {
  const o = input.options;
  if (o.privacy !== "account" || !o.consent) fail("failed", "Confirm X automation and usage costs first.");
  if (!cp.mediaId || cp.commit) {
    const owner = await xAccount(g);
    if (owner.externalId !== d.externalId) fail("reconnect", "Reconnect the selected X account.");
  }

  if (!cp.mediaId) {
    const {data} = await api(upload + "/initialize", postJSON(g.access, {
      total_bytes: input.bytes, media_type: input.media.mime ?? "video/mp4", media_category: "tweet_video",
    }));
    if (!data?.id) fail("retry", "X did not initialize media upload.");
    return processing({mediaId: data.id, segment: 0});
  }
  const id = encodeURIComponent(cp.mediaId);
  if (cp.commit) {
    // Create Post has no client-supplied idempotency key. A lost response
    // must not turn into a second POST.
    await checkWindow(input);
    const {data} = await api(base + "tweets", postJSON(g.access, {
      text: o.caption || undefined, media: {media_ids: [cp.mediaId]},
      paid_partnership: !!o.paidPromotion, made_with_ai: !!o.synthetic,
    }), true);
    if (typeof data?.id !== "string" || !/^\d+$/.test(data.id))
      fail("ambiguous", "X did not confirm the Post ID. Check the account before posting again.");
    return {status: "published", providerId: data.id, url: "https://x.com/i/status/" + encodeURIComponent(data.id)};
  }
  if (cp.segment * segmentBytes < input.bytes) {
    const offset = cp.segment * segmentBytes;
    const part = await chunk(env, input, offset, Math.min(segmentBytes, input.bytes - offset));
    const form = new FormData();
    form.set("media", new Blob([part]), "segment");
    form.set("segment_index", String(cp.segment));
    await api(upload + "/" + id + "/append", {method: "POST", headers: bearer(g.access), body: form});
    return processing({...cp, segment: cp.segment + 1});
  }

  const {data} = cp.poll ? await api(upload + "?media_id=" + id, {headers: bearer(g.access)})
    : await api(upload + "/" + id + "/finalize", {method: "POST", headers: bearer(g.access)});
  if (!data?.id || data.id !== cp.mediaId) fail("retry", "Waiting for X to confirm the media ID.");
  const info = data.processing_info;
  if (info?.state === "failed") fail("failed", "X could not process this video. Check the encoding and duration.");
  if ((!cp.poll && !info) || info?.state === "succeeded") return processing({mediaId: cp.mediaId, commit: true});
  return processing({mediaId: cp.mediaId, poll: true}, Math.max(1, Number(info?.check_after_secs) || 10));
}
