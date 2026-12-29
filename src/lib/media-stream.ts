function byteRange(value: string | null, size: number) {
  if (value === null) return { offset: 0, length: size };
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(size - Number(match[2]), 0);
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return end >= start ? { offset: start, length: end - start + 1 } : null;
}

export interface StoredClip {
  object_key: string;
  bytes: number;
  media: string;
  fingerprint: string;
}

export async function streamClip(bucket: R2Bucket, row: StoredClip | null, request: Request) {
  if (!row) return new Response(null, { status: 404 });
  const header = request.headers.get("range");
  const range = byteRange(header, row.bytes);
  if (!range) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${row.bytes}` } });
  const headers = new Headers({
    "Content-Type": JSON.parse(row.media).mime,
    "Content-Length": String(range.length),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (header) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${row.bytes}`);
  const status = header ? 206 : 200;
  if (request.method === "HEAD") {
    const meta = await bucket.head(row.object_key);
    return new Response(null, meta?.etag === row.fingerprint ? { status, headers } : { status: 404 });
  }
  const object = await bucket.get(row.object_key, { range, onlyIf: { etagMatches: row.fingerprint } });
  if (!object || !("body" in object) || !object.body) return new Response(null, { status: 404 });
  return new Response(object.body, { status, headers });
}
