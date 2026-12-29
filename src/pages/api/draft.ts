import { saveDraft } from "../../lib/distribute";
import { endpoint } from "../../lib/http";
import { getDraft } from "../../lib/workspace";

export const GET = endpoint(({ url }, env, ws) => getDraft(env, ws, url.searchParams.get("id")));
export const POST = endpoint(async ({ request }, env, ws) => saveDraft(env, ws, await request.json()));
