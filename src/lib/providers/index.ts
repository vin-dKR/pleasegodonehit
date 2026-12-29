import type { PlatformKey } from "../platforms";
import { meta, pages } from "./meta";
import { fail, processing, type Checkpoint, type Destination, type Grant, type Outcome, type PostInput } from "./shared";
import { tiktok, tikAccount } from "./tiktok";
import { x, xAccount } from "./x";
import { channel, youtube } from "./youtube";

export { authorize, exchange, refresh, revoke } from "./oauth";
export { creator } from "./tiktok";
export { ProviderError } from "./shared";
export type { Checkpoint, Destination, Grant, Outcome, PostInput } from "./shared";

export async function discover(env: Env, p: PlatformKey, g: Grant): Promise<Destination[]> {
  switch (p) {
    case "youtube": return [await channel(g)];
    case "instagram":
    case "facebook": return pages(env, g, p === "instagram");
    case "x": return [await xAccount(g)];
    case "tiktok": return [await tikAccount(g)];
  }
}

// On a lease timeout a commit may have succeeded before the transaction that
// records the provider's ID. Only recover operations with a durable lookup key.
export function canResume(p: PlatformKey, cp: Checkpoint): boolean {
  switch (p) {
    case "x": return !cp.commit;
    case "facebook": return !cp.crosspost;
    case "tiktok": return Boolean(cp.publishId);
    default: return true;
  }
}

export async function step(env: Env, p: PlatformKey, g: Grant, d: Destination, input: PostInput, cp: Checkpoint,
                           recovery = false, reserve?: () => Promise<void>): Promise<Outcome> {
  if (recovery && !canResume(p, cp)) fail("ambiguous", "Check the destination. Publication might already have happened.");
  if (recovery && cp.commit && (p === "facebook" || p === "instagram"))
    return processing({...cp, commit: false, verifyOnly: true}, 15, cp.videoId);
  switch (p) {
    case "youtube": return youtube(env, g, d, input, cp, reserve);
    case "instagram":
    case "facebook": return meta(env, g, d, input, cp, p === "instagram");
    case "x": return x(env, g, d, input, cp);
    case "tiktok": return tiktok(env, g, d, input, cp);
  }
}
