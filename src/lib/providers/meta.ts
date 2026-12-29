import { providerMediaUrl } from "../storage";
import { graph } from "./oauth";
import { api, bearer, checkWindow, fail, processing, ProviderError, serviceUrl } from "./shared";
import type { Checkpoint, Destination, Grant, Outcome, PostInput } from "./shared";

interface Page {
  id: string;
  access_token: string;
  name: string;
  username?: string;
  picture?: {data?: {url?: string}};
  tasks?: string[];
  instagram_business_account?: {id: string; username: string; profile_picture_url?: string};
}

export async function pages(env: Env, g: Grant, instagram: boolean): Promise<Destination[]> {
  const params = new URLSearchParams({
    fields: "id,name,username,picture,tasks,access_token" +
      (instagram ? ",instagram_business_account{id,username,profile_picture_url}" : ""),
    limit: "100",
  });
  const results = new Map<string, Destination>();
  const seen = new Set<string>();
  for (;;) {
    const page = await api(graph(env) + "me/accounts?" + params, {headers: bearer(g.access)});
    for (const item of (page.data || []) as Page[]) {
      if (!item.id || !item.access_token || !item.tasks?.includes("CREATE_CONTENT")) continue;
      const ig = item.instagram_business_account;
      if (instagram && !ig?.id) continue;
      const profile = instagram && ig
        ? {externalId: ig.id, handle: "@" + ig.username, avatar: ig.profile_picture_url}
        : {externalId: item.id, handle: item.username ? "@" + item.username : item.name, avatar: item.picture?.data?.url};
      results.set(profile.externalId, {...profile, pageAccess: item.access_token, pageId: item.id});
    }
    if (!page.paging?.next) break;
    // Rebuild the request instead of following paging.next, which may include
    // a token. Never succeed with a truncated set if pagination stalls.
    const after = page.paging.cursors?.after;
    if (!after || seen.has(after)) fail("retry", "Could not finish retrieving the authorized Pages.");
    seen.add(after);
    params.set("after", after);
  }
  return [...results.values()];
}

function post(access: string, fields: Record<string, string>): RequestInit {
  return {method: "POST", headers: bearer(access), body: new URLSearchParams(fields)};
}

function identifier(value: unknown): string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value !== "string" || !/^\d+$/.test(value))
    fail("ambiguous", "Meta did not return a valid ID. Check the account before posting again.");
  return value;
}

async function reel(env: Env, access: string, id: string, input: PostInput, cp: Checkpoint): Promise<Outcome> {
  const root = graph(env);
  if (!cp.container) {
    await checkWindow(input);
    const created = await api(root + id + "/media", post(access, {
      media_type: "REELS", video_url: await providerMediaUrl(env, input.objectKey),
      caption: input.options.caption, share_to_feed: "false",
    }));
    return processing({container: identifier(created.id)}, 60);
  }
  // The API may accept media_publish but lose the response. In that case
  // poll the exact container, never issue another commit for this attempt.
  const info = await api(root + identifier(cp.container) + "?fields=status_code", {headers: bearer(access)});
  if (info.status_code === "PUBLISHED") return {status: "published", providerId: cp.container};
  if (["EXPIRED", "ERROR"].includes(info.status_code))
    fail("failed", "Instagram could not process this Reel. Check the media specifications and Page authorization.");
  if (cp.verifyOnly) return processing(cp, 60);
  if (info.status_code !== "FINISHED") return processing(cp, 60);
  if (!cp.commit) return processing({...cp, commit: true});
  await checkWindow(input);
  try {
    const result = await api(root + id + "/media_publish", post(access, {creation_id: cp.container}), true);
    const mediaId = identifier(result.id);
    let url: string | undefined;
    try {
      const media = await api(root + mediaId + "?fields=permalink", {headers: bearer(access)});
      url = serviceUrl(media.permalink, ["www.instagram.com", "instagram.com"]);
    } catch { /* The media ID already confirms publication. The link is optional. */ }
    return {status: "published", providerId: mediaId, url};
  } catch (e) {
    if (e instanceof ProviderError && e.kind === "ambiguous") return processing({container: cp.container, verifyOnly: true}, 60);
    throw e;
  }
}

async function pageVideo(env: Env, access: string, id: string, input: PostInput, cp: Checkpoint): Promise<Outcome> {
  const root = graph(env);
  const endpoint = root + id + "/video_reels";
  if (!cp.videoId) {
    if (input.options.crosspost) {
      if (!cp.crosspost) return processing({crosspost: true});
      // Graph enforces the Page relationship. No fallback to another upload.
      await checkWindow(input);
      const result = await api(root + id + "/videos", post(access, {
        crossposted_video_id: identifier(input.options.crosspost),
        description: input.options.caption, published: "true",
      }), true);
      const videoId = identifier(result.id ?? result.video_id);
      return processing({videoId, verifyOnly: true}, 15, videoId);
    }
    const created = await api(endpoint, post(access, {upload_phase: "start"}));
    const videoId = identifier(created.video_id);
    return processing({videoId, uploadUrl: serviceUrl(created.upload_url, ["rupload.facebook.com"])}, 1, videoId);
  }
  const videoId = identifier(cp.videoId);
  if (cp.uploadUrl) {
    await checkWindow(input);
    const result = await api(serviceUrl(cp.uploadUrl, ["rupload.facebook.com"]), {
      method: "POST",
      headers: {Authorization: "OAuth " + access, file_url: await providerMediaUrl(env, input.objectKey)},
    });
    if (!result.success) fail("failed", "The Facebook Reel upload was not accepted.");
    return processing({videoId}, 10, videoId);
  }
  const info = await api(root + videoId + "?fields=status", {headers: bearer(access)});
  const {video_status, uploading_phase, processing_phase, publishing_phase} = info.status || {};
  const phases = [uploading_phase, processing_phase, publishing_phase];
  if (phases.some(p => p?.error || p?.status === "error" || p?.publish_status === "error")
    || ["error", "expired", "upload_failed"].includes(video_status))
    fail("failed", "Facebook failed to process the video. Check media restrictions and Page permissions.");
  if (publishing_phase?.publish_status === "published") {
    return {status: "published", providerId: videoId, url: "https://www.facebook.com/watch/?v=" + videoId};
  }
  if (cp.verifyOnly) return processing({videoId, verifyOnly: true}, 20, videoId);
  if (!["complete", "completed"].includes(uploading_phase?.status) && !["upload_complete", "ready"].includes(video_status))
    return processing(cp, 10, videoId);
  if (!cp.commit) return processing({videoId, commit: true}, 1, videoId);
  await checkWindow(input);
  try {
    const result = await api(endpoint, post(access, {
      upload_phase: "finish", video_id: videoId, video_state: "PUBLISHED", description: input.options.caption,
    }), true);
    if (result.success === false) fail("failed", "Facebook rejected the Reel.");
  } catch (e) {
    if (!(e instanceof ProviderError && e.kind === "ambiguous")) throw e;
  }
  return processing({videoId, verifyOnly: true}, 15, videoId);
}

export async function meta(env: Env, g: Grant, d: Destination, input: PostInput, cp: Checkpoint,
                           instagram: boolean): Promise<Outcome> {
  if (input.options.privacy !== "public") fail("failed", "Confirm public Reel visibility.");
  // Verify that the Page is still accessible to this user and still linked
  // to this exact professional account before staging and before commit.
  const grant = !Object.keys(cp).length || cp.commit || cp.crosspost
    ? (await pages(env, g, instagram)).find(item => item.externalId === d.externalId && item.pageId === d.pageId)
    : d;
  if (!grant?.pageAccess) fail("reconnect", "Reconnect the Page and grant content creation rights.");
  const publish = instagram ? reel : pageVideo;
  return publish(env, grant.pageAccess, identifier(grant.externalId), input, cp);
}
