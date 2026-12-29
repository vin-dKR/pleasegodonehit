import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { workspaces } from "../../lib/schema";
import { endpoint } from "../../lib/http";

export const POST = endpoint(async ({ request }, env, ws) => {
  const { theme } = z.object({ theme: z.enum(["light", "dark"]) }).parse(await request.json());
  await getDb(env.DB).update(workspaces).set({ theme }).where(eq(workspaces.id, ws));
  return { theme };
});
