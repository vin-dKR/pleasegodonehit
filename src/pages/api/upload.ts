import type { APIRoute } from "astro";
import { handleUpload } from "../../lib/storage";

// A full 4 GB upload has 239 part receipts. Bound the control message even
// when the browser omits Content-Length or a client sends a chunked request.
const LIMIT = 64 * 1024;
const tooLarge = () => Response.json({ error: "Upload media directly to R2." }, { status: 413 });

export const POST: APIRoute = async ({ request, locals }) => {
  if (Number(request.headers.get("content-length")) > LIMIT) return tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: "Missing upload details." }, { status: 400 });
  const input = new Uint8Array(LIMIT);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > LIMIT) {
        await reader.cancel();
        return tooLarge();
      }
      input.set(value, offset);
      offset += value.byteLength;
    }
    const body = JSON.parse(new TextDecoder().decode(input.subarray(0, offset)));
    return await handleUpload(locals.runtime.env, locals.user.workspaceId, body);
  } catch (e) {
    if (e instanceof SyntaxError) return Response.json({ error: "Invalid upload details." }, { status: 400 });
    return Response.json({ error: "Private storage is unavailable. Try again." }, { status: 503 });
  }
};
