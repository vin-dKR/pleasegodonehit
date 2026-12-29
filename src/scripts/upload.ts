interface Transfer {
  id: string;
  bytes: number;
  partBytes: number;
  ready?: boolean;
}

interface Receipt {
  id: string;
  parts: { etag: string; hash: string }[];
}

class UploadError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function command<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/upload", {
    method: "POST", body: JSON.stringify(body), signal, keepalive: !signal,
    headers: { "Content-Type": "application/json" }, cache: "no-store",
  });
  const result = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok || !result) throw new UploadError(
    result?.error || "Session expired. Sign in again and choose the same file.", response.status,
  );
  return result as T;
}

async function retry<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await run();
    } catch (e) {
      signal.throwIfAborted();
      if (attempt >= 3 || (e instanceof UploadError && e.status < 500 && e.status !== 429)) throw e;
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

function putPart(url: string, part: Blob, progress: (bytes: number) => void, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    const fail = () => reject(new Error("Upload interrupted. Choose the same file to resume. Check R2 CORS if this continues."));
    xhr.open("PUT", url);
    xhr.timeout = 10 * 60_000;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = e => progress(e.loaded);
    xhr.onload = () => {
      const etag = xhr.getResponseHeader("ETag")?.replace(/^"|"$/g, "");
      if (xhr.status >= 200 && xhr.status < 300 && etag && /^[a-zA-Z0-9_-]{1,200}$/.test(etag)) resolve(etag);
      else fail();
    };
    xhr.onerror = xhr.ontimeout = fail;
    xhr.onabort = () => reject(signal.reason);
    xhr.onloadend = () => signal.removeEventListener("abort", cancel);
    signal.addEventListener("abort", cancel, { once: true });
    xhr.send(part);
  });
}

async function hash(data: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// Save receipts in this tab only. No file names, bytes, URLs or credentials.
// If storage is blocked the upload still works with in-memory retries.
function remember(key: string, value?: Receipt) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* sessionStorage is optional */ }
}

async function resume(key: string, file: File, signal: AbortSignal) {
  let saved: Receipt | null;
  try {
    saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch { return; }
  if (!saved?.id || !Array.isArray(saved.parts)) return;
  let transfer: Transfer;
  try {
    transfer = await command<Transfer>({ action: "resume", id: saved.id }, signal);
  } catch (e) {
    if (e instanceof UploadError && [400, 404, 409].includes(e.status)) return;
    throw e;
  }
  if (transfer.bytes !== file.size || saved.parts.length > Math.ceil(file.size / transfer.partBytes)) return;
  if (transfer.ready && saved.parts.length !== Math.ceil(file.size / transfer.partBytes)) return;
  // Re-check every retained part before reusing it, even for files with the
  // same name, length and timestamp. Never splice two versions together.
  for (const [i, part] of saved.parts.entries()) {
    signal.throwIfAborted();
    const start = i * transfer.partBytes;
    if (await hash(await file.slice(start, start + transfer.partBytes).arrayBuffer()) !== part?.hash) {
      if (!transfer.ready) await command({ action: "cancel", id: saved.id });
      return;
    }
  }
  return { transfer, receipt: saved };
}

export async function upload(file: File, progress: (percent: number) => void, signal: AbortSignal): Promise<string> {
  if (!/\.(mp4|mov)$/i.test(file.name) || !file.size || file.size > 4_000_000_000)
    throw new Error("Choose an MP4 or MOV up to 4 GB.");
  const key = "pgoh-upload:" + await hash(new TextEncoder().encode(JSON.stringify([file.name, file.size, file.lastModified])).buffer);
  let receipt: Receipt | undefined;
  try {
    const existing = await resume(key, file, signal);
    const transfer = existing?.transfer ?? await command<Transfer>({ action: "start", name: file.name, bytes: file.size }, signal);
    const { id, partBytes } = transfer;
    receipt = existing?.receipt ?? { id, parts: [] };
    remember(key, receipt);
    const notify = (sent: number) => progress(Math.min(99, Math.floor(sent / file.size * 100)));
    for (let offset = receipt.parts.length * partBytes; offset < file.size; offset += partBytes) {
      signal.throwIfAborted();
      notify(offset);
      const part = file.slice(offset, offset + partBytes);
      const digest = await hash(await part.arrayBuffer());
      const etag = await retry(signal, async () => {
        const { url } = await command<{ url: string }>({ action: "sign", id, part: 1 + offset / partBytes }, signal);
        return putPart(url, part, loaded => notify(offset + loaded), signal);
      });
      receipt.parts.push({ hash: digest, etag });
      remember(key, receipt);
    }
    notify(file.size);
    const etags = receipt.parts.map(p => p.etag);
    await retry(signal, () => command({ action: "complete", id, etags }, signal));
    remember(key);
    progress(100);
    return id;
  } catch (e) {
    if (signal.aborted) {
      remember(key);
      if (receipt) await command({ action: "cancel", id: receipt.id }).catch(() => {});
      throw signal.reason;
    }
    if (e instanceof UploadError && [400, 404, 409, 422].includes(e.status)) remember(key);
    throw e;
  }
}
