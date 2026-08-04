// Presentation reference for the 5 supported platforms. Pure data + helpers:
// the DB stores platform as a string union, and the UI joins against this map
// for colors, labels, initials and the per-platform remix format.

export type PlatformKey = "youtube" | "instagram" | "tiktok" | "x" | "facebook";

export type Platform = {
  key: PlatformKey;
  initial: string; // 2-letter badge, e.g. 'YT'
  label: string; // human name, e.g. 'YouTube'
  color: string; // brand hex used for badges/bars
  format: string; // how the video is remixed for this platform
  peakHour: string; // human peak-posting time, used by "Peak hours" scheduling
};

export const PLATFORMS: readonly Platform[] = [
  { key: "youtube", initial: "YT", label: "YouTube", color: "#FF0033", format: "Shorts + long-form", peakHour: "5pm" },
  { key: "instagram", initial: "IG", label: "Instagram", color: "#C13584", format: "Reels", peakHour: "7pm" },
  { key: "tiktok", initial: "TT", label: "TikTok", color: "#4A4A55", format: "9:16 native", peakHour: "9pm" },
  { key: "x", initial: "X", label: "X (Twitter)", color: "#1D1D24", format: "clip + thread hook", peakHour: "12pm" },
  { key: "facebook", initial: "FB", label: "Facebook", color: "#1877F2", format: "Reels + feed", peakHour: "6pm" },
];

const BY_KEY: Record<PlatformKey, Platform> = Object.fromEntries(
  PLATFORMS.map((p) => [p.key, p]),
) as Record<PlatformKey, Platform>;

export function getPlatform(key: string): Platform | undefined {
  return isPlatformKey(key) ? BY_KEY[key] : undefined;
}

export function isPlatformKey(key: string): key is PlatformKey {
  return key in BY_KEY;
}
