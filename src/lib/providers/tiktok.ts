import type { Creator } from "../contracts";
import { providerMediaUrl } from "../storage";
import { tikScopes } from "./oauth";
import { api, bearer, checkWindow, ProviderError, fail, postJSON, processing } from "./shared";
import type { Checkpoint, Destination, Grant, Outcome, PostInput } from "./shared";

const base = "https://open.tiktokapis.com/v2/";
const publish = base + "post/publish/";

export async function creator(g: Grant): Promise<Creator> {
  if (!g.scopes?.includes("video.publish")) fail("reconnect", "Direct Post permission is required for creator settings.");
  const {data} = await api(publish + "creator_info/query/", postJSON(g.access, {}));
  if (!data?.creator_username || !Array.isArray(data.privacy_level_options)
    || !data.privacy_level_options.length || !(data.max_video_post_duration_sec > 0))
    fail("failed", "TikTok cannot accept a direct post for this creator right now.");
  return {
    privacy: data.privacy_level_options, maxDuration: data.max_video_post_duration_sec,
    commentDisabled: data.comment_disabled !== false, duetDisabled: data.duet_disabled !== false,
    stitchDisabled: data.stitch_disabled !== false, username: data.creator_username, nickname: data.creator_nickname,
  };
}

export async function tikAccount(g: Grant): Promise<Destination> {
  const result = await api(base + "user/info/?fields=open_id,display_name,avatar_url", {headers: bearer(g.access)});
  const user = result.data?.user;
  if (!user?.open_id || user.open_id !== g.openId) fail("reconnect", "TikTok could not verify this creator.");
  let handle = user.display_name || user.open_id;
  if (g.scopes?.includes("video.publish")) {
    const profile = await api(publish + "creator_info/query/", postJSON(g.access, {}));
    if (profile.data?.creator_username) handle = "@" + profile.data.creator_username;
  }
  return {externalId: user.open_id, handle, avatar: user.avatar_url};
}

async function status(g: Grant, cp: Checkpoint): Promise<Outcome> {
  const {data} = await api(publish + "status/fetch/", postJSON(g.access, {publish_id: cp.publishId}));
  switch (data?.status) {
    case "SEND_TO_USER_INBOX":
      return {status: "awaiting_creator_action", providerId: cp.publishId};
    case "PUBLISH_COMPLETE": {
      // TikTok uses this exact spelling and may omit the ID for private posts.
      const id = data.publicaly_available_post_id?.[0];
      const postId = (typeof id === "string" || Number.isSafeInteger(id)) && /^\d+$/.test(String(id))
        ? String(id) : undefined;
      return {
        status: "published", providerId: postId ?? cp.publishId,
        url: postId && cp.username ? "https://www.tiktok.com/@" + encodeURIComponent(cp.username) + "/video/" + postId : undefined,
      };
    }
    case "FAILED":
      if (data.fail_reason === "auth_removed") throw new ProviderError("reconnect", "The creator removed TikTok publishing access.",true);
      fail("failed", "TikTok failed to process the video. Check download access, content restrictions and creator limits.");
    default:
      return processing(cp, 20, cp.publishId);
  }
}

export async function tiktok(env: Env, g: Grant, d: Destination, input: PostInput, cp: Checkpoint): Promise<Outcome> {
  if (!g.openId || g.openId !== d.externalId) fail("reconnect", "Reconnect the intended TikTok creator.");
  if (cp.publishId) return status(g, cp);
  const o = input.options;
  if (!o.consent || !o.mode || !["direct", "draft"].includes(o.mode)) fail("failed", "Confirm TikTok posting consent.");
  const direct = o.mode === "direct";
  const scope = direct ? "video.publish" : "video.upload";
  if (!tikScopes(env).includes(scope) || !g.scopes?.includes(scope))
    fail("reconnect", "This TikTok delivery mode has not been authorized.");
  if (env.TIKTOK_DOMAIN_VERIFIED !== "true")
    fail("failed", "TikTok needs a verified media domain.");

  let username: string | undefined;
  if (direct) {
    const settings = await creator(g);
    username = settings.username;
    if (env.TIKTOK_AUDITED !== "true" && (o.privacy !== "SELF_ONLY" || settings.privacy.includes("PUBLIC_TO_EVERYONE")))
      fail("failed", "TikTok requires a private test account and Only me visibility before audit.");
    if (!settings.privacy.includes(o.privacy)
      || (o.branded && !["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS"].includes(o.privacy))
      || (settings.commentDisabled && o.comments) || (settings.stitchDisabled && o.stitch)
      || (settings.duetDisabled && o.duet) || settings.maxDuration < input.media.duration)
      fail("failed", "Review the current TikTok privacy, duration, disclosure and interaction settings.");
  } else if (o.privacy !== "draft" || o.caption) {
    fail("failed", "Choose draft delivery and finish the caption in TikTok.");
  }

  // Server-side media must use a verified URL. FILE_UPLOAD is for content
  // stored on an end user's device. Initialization immediately starts work.
  const request = postJSON(g.access, {
    source_info: {
      source: "PULL_FROM_URL",
      video_url: await providerMediaUrl(env, input.objectKey, "tiktok"),
    },
    post_info: direct ? {
      title: o.caption, privacy_level: o.privacy,
      disable_comment: !o.comments, disable_duet: !o.duet, disable_stitch: !o.stitch,
      brand_organic_toggle: !!o.ownBrand, brand_content_toggle: !!o.branded, is_aigc: !!o.synthetic,
    } : undefined,
  });
  await checkWindow(input);
  const {data} = await api(publish + (direct ? "video/init/" : "inbox/video/init/"), request, true);
  if (typeof data?.publish_id !== "string" || !data.publish_id)
    fail("ambiguous", "TikTok did not return a publish ID. Check the account.");
  return processing({publishId: data.publish_id, username}, 15, data.publish_id);
}
