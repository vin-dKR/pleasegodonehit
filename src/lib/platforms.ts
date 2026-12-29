// Presentation reference for the 5 supported platforms. Pure data + helpers:
// the DB stores platform as a string union, and the UI joins against this map
// for colors, labels and initials.

export type PlatformKey = "youtube" | "instagram" | "tiktok" | "x" | "facebook";

// App safeguard for identical media across submissions in one workspace.
// This does not limit connected accounts or uploads of different videos.
export const YOUTUBE_CHANNELS_PER_CLIP = 5;

export type Platform = {
  key: PlatformKey;
  initial: string; // 2-letter badge, e.g. 'YT'
  label: string; // human name, e.g. 'YouTube'
  color: string; // brand hex used for badges/bars
};

export const PLATFORMS: readonly Platform[] = [
  { key: "youtube", initial: "YT", label: "YouTube", color: "#FF0033" },
  { key: "instagram", initial: "IG", label: "Instagram", color: "#C13584" },
  { key: "tiktok", initial: "TT", label: "TikTok", color: "#4A4A55" },
  { key: "x", initial: "X", label: "X (Twitter)", color: "#1D1D24" },
  { key: "facebook", initial: "FB", label: "Facebook", color: "#1877F2" },
];

const BY_KEY: Record<PlatformKey, Platform> = Object.fromEntries(
  PLATFORMS.map((p) => [p.key, p]),
) as Record<PlatformKey, Platform>;

export function getPlatform(key: string): Platform | undefined {
  return isPlatformKey(key) ? BY_KEY[key] : undefined;
}

export function isPlatformKey(key: string): key is PlatformKey {
  return Object.hasOwn(BY_KEY,key);
}
