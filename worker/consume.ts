import { checkActivity } from "../src/lib/limits";
import { authorization, needsReconnect } from "../src/lib/accounts";
import type { Job } from "../src/lib/contracts";
import type { Snapshot } from "../src/lib/distribute";
import { ProviderError, step, canResume, type Checkpoint } from "../src/lib/providers";
import { QuotaWait, exhaust, reserveUpload } from "../src/lib/quota";
import { encrypt, decrypt } from "../src/lib/security";
import { ordering, runnable } from "../src/lib/outbox";

interface Task {
  workspace_id: string;
  provider: Job["provider"];
  batch_id: string;
  destination: string;
  checkpoint: string | null;
  deadline: number | null;
  defer: number;
  attempts: number;
  steps: number;
  recovery: number;
}
interface Transition {
  status: Job["status"];
  message?: string;
  due?: number;
  checkpoint?: Checkpoint;
  retryable?: boolean;
  attempts?: number;
  providerId?: string;
  url?: string;
  recovery?: boolean;
}
const ambiguous =
  "The provider may already have accepted this post. Check the account. Automatic replay is blocked.";

// The lease exceeds the maximum queue invocation. Set recovery before calling
// an adapter, and clear it only in the same write as its durable outcome.
export async function consume(env: Env, id: string, execute = step) {
  if (env.PREVIEW_ONLY === "true") return;
  const db = env.DB,
    lease = crypto.randomUUID(),
    now = Date.now();
  const task = await db
    .prepare(
      `UPDATE jobs AS j SET lease=?,lease_until=?,status='processing',updated_at=?
    WHERE id=? AND status IN ${runnable} AND due<=? AND lease_until<? AND ${ordering}
    AND EXISTS(SELECT 1 FROM workspaces WHERE id=j.workspace_id AND deleting=0) RETURNING *`,
    )
    .bind(lease, now + 960000, now, id, now, now, now)
    .first<Task>();
  if (!task) return;
  const ws = task.workspace_id,
    p = task.provider,
    context = "checkpoint:" + ws + ":" + id;
  let cp: Checkpoint = {};
  let grantId: string | undefined;
  let attempted = false;
  async function finish(change: Transition) {
    const due = change.due ?? 0;
    const checkpoint = change.checkpoint ? await encrypt(env, context, change.checkpoint) : task!.checkpoint;
    const terminal = ["published", "awaiting_creator_action", "cancelled"].includes(change.status);
    const release =
      change.status === "failed" &&
      !change.retryable &&
      !task!.recovery &&
      !change.recovery &&
      (!task!.checkpoint ||
        (p === "x" && !cp.commit) ||
        (p === "instagram" && !cp.commit && !cp.verifyOnly) ||
        (p === "facebook" && !cp.commit && !cp.verifyOnly && !cp.crosspost));
    const send = due && due - Date.now() <= 60000 && change.status === "processing";
    const saved = await db
      .prepare(
        `UPDATE jobs SET status=?,released=?,lease=NULL,lease_until=0,due=?,sent=?,checkpoint=?,
        recovery=?,message=?,provider_id=coalesce(?,provider_id),url=?,attempts=?,steps=steps+1,retryable=?,updated_at=?
        WHERE id=? AND workspace_id=? AND lease=? AND status='processing'`,
      )
      .bind(
        change.status,
        Number(release),
        due,
        send ? Date.now() : 0,
        terminal ? null : checkpoint,
        Number(!!change.recovery),
        change.message || null,
        change.providerId || null,
        change.url || null,
        change.attempts ?? 0,
        Number(!!change.retryable),
        Date.now(),
        id,
        ws,
        lease,
      )
      .run();
    if (send && saved.meta.changes) {
      try {
        await env.PUBLISH.send({ id }, { delaySeconds: Math.max(1, Math.ceil((due - Date.now()) / 1000)) });
      } catch {
        await db
          .prepare("UPDATE jobs SET sent=0 WHERE id=? AND workspace_id=? AND due=?")
          .bind(id, ws, due)
          .run();
      }
    }
  }
  try {
    if (task.checkpoint) cp = await decrypt<Checkpoint>(env, context, task.checkpoint);
    if (task.recovery && !canResume(p, cp)) return finish({ status: "failed", message: ambiguous });
    if (task.steps >= 500)
      return finish({
        status: "failed",
        message: "Processing timed out. Check the provider for the final result.",
      });
    const row = await db
      .prepare("SELECT snapshot,draft_id FROM batches WHERE workspace_id=? AND id=?")
      .bind(ws, task.batch_id)
      .first<{ snapshot: string; draft_id: string }>();
    if (!row) return finish({ status: "cancelled" });
    const data: Snapshot = JSON.parse(row.snapshot);
    const target = data.targets.find((t) => t.id === task.destination);
    if (!target) return finish({ status: "failed", message: "Invalid destination snapshot." });
    if (p === "youtube" && cp.uploadUrl && task.deadline && task.deadline <= now) cp.verifyOnly = true;
    const reconcile = !!(
      cp.verifyOnly ||
      cp.publishId ||
      (p === "youtube" && cp.videoId) ||
      (task.recovery && cp.commit && (p === "facebook" || p === "instagram"))
    );
    if (task.deadline && task.deadline <= now && !reconcile)
      return finish({
        status: "failed",
        message: "Campaign deadline passed. No further publishing attempts.",
      });
    if (p === "x" && data.xCost !== env.X_WRITE_COST)
      return finish({ status: "failed", message: "X usage price changed. New consent is required." });
    if (
      p === "youtube" &&
      env.YOUTUBE_PRIVATE_ONLY === "true" &&
      target.options.privacy !== "private" &&
      !reconcile
    )
      return finish({ status: "failed", message: "This app is currently restricted to private uploads." });
    const auth = await authorization(env, ws, task.destination);
    grantId = auth.grantId;
    if (auth.provider !== p) throw new ProviderError("reconnect", "Account changed.");
    if (!reconcile) {
      const object = await env.MEDIA.head(data.objectKey);
      if (
        !object ||
        object.etag !== data.fingerprint ||
        object.size !== data.bytes ||
        object.customMetadata?.draft !== row.draft_id
      )
        return finish({ status: "failed", message: "Source video changed or missing." });
    }
    if (!task.checkpoint) await checkActivity(env, ws, p, auth.destination.externalId, target.options, id);
    const valid = await db
      .prepare(
        `UPDATE jobs SET recovery=1 WHERE id=? AND workspace_id=? AND lease=? AND status='processing'
      AND EXISTS(SELECT 1 FROM destinations WHERE id=? AND workspace_id=? AND status='active' AND grant_id=?)`,
      )
      .bind(id, ws, lease, task.destination, ws, grantId)
      .run();
    if (!valid.meta.changes)
      return finish({
        status: "needs_reconnect",
        retryable: true,
        message: "Account authorization changed.",
      });
    attempted = true;
    const result = await execute(
      env,
      p,
      auth.grant,
      auth.destination,
      {
        objectKey: data.objectKey,
        bytes: data.bytes,
        media: data.media,
        options: target.options,
        deadline: task.deadline,
        // A provider lookup or a large R2 read may have let a disconnect,
        // reauthorization or deletion complete since the lease was claimed.
        async assertAuthorized() {
          const active = await db
            .prepare(
              `SELECT 1 FROM jobs j JOIN destinations d
            ON d.id=j.destination AND d.workspace_id=j.workspace_id
            WHERE j.id=? AND j.workspace_id=? AND j.lease=? AND j.status='processing'
            AND d.status='active' AND d.grant_id=?`,
            )
            .bind(id, ws, lease, auth.grantId)
            .first();
          if (!active)
            throw new ProviderError("retry", "Publishing permission changed. Checking authorization again.");
        },
      },
      cp,
      !!task.recovery,
      () => reserveUpload(env),
    );
    return finish({
      ...result,
      due: result.status === "processing" ? Date.now() + Math.max(1, result.delay || 10) * 1000 : 0,
    });
  } catch (e) {
    if (e instanceof QuotaWait || (e instanceof ProviderError && e.kind === "quota")) {
      const reset = e instanceof QuotaWait ? e.reset : await exhaust(env);
      const approved = task.defer || (e instanceof QuotaWait && e.short);
      if (task.deadline && task.deadline <= reset)
        return finish({
          status: "failed",
          message: "Quota resets after the campaign deadline. Nothing was deferred.",
        });
      return finish({
        status: "waiting_for_quota",
        due: approved ? reset : Number.MAX_SAFE_INTEGER,
        message:
          (approved ? "Deferred until " : "Choose deferral or cancel. Capacity resets ") +
          new Date(reset).toISOString(),
      });
    }
    const err = e instanceof ProviderError ? e : null;
    const recovery = !!task.recovery || (attempted && !err);
    if (err?.kind === "ambiguous" || (recovery && !canResume(p, cp)))
      return finish({ status: "failed", message: err?.message || ambiguous, recovery: true });
    if (err?.kind === "reconnect") {
      if (grantId) await needsReconnect(env, ws, grantId, err.revoked);
      return finish({ status: "needs_reconnect", message: err.message, retryable: true, recovery });
    }
    const attempts = task.attempts + 1;
    const message = err?.message || "Temporary service failure. Check provider configuration.";
    if (err?.kind === "failed") return finish({ status: "failed", message });
    if (attempts >= 5) return finish({ status: "failed", attempts, message, retryable: true, recovery });
    return finish({
      status: "processing",
      attempts,
      message,
      recovery,
      due: Date.now() + 5000 * 2 ** attempts,
    });
  }
}
