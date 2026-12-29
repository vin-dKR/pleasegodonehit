const utf8 = new TextEncoder();
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (value: string) => Uint8Array.from(atob(value), (x) => x.charCodeAt(0));

export const nonce = () =>
  encode(crypto.getRandomValues(new Uint8Array(32)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
export async function hash(text: string) {
  return encode(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text))));
}
function grantKey(env: Env) {
  const key = decode(env.GRANT_KEY);
  if (key.length !== 32) throw new Error("Invalid grant key");
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}
// Associated data binds each secret to its purpose, workspace and record.
export async function encrypt(env: Env, context: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(context) },
    await grantKey(env),
    utf8.encode(JSON.stringify(value)),
  );
  return encode(iv) + "." + encode(new Uint8Array(ciphertext));
}
export async function decrypt<T>(env: Env, context: string, secret: string): Promise<T> {
  const [iv, ciphertext] = secret.split(".");
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(iv!), additionalData: utf8.encode(context) },
    await grantKey(env),
    decode(ciphertext!),
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function issueState(
  env: Env,
  session: string,
  provider: string,
  draft?: string,
  state = nonce(),
  verifier = nonce(),
) {
  await env.DB.prepare(
    "INSERT INTO oauth_states(id,session,provider,verifier,draft,expires) VALUES(?,?,?,?,?,?)",
  )
    .bind(await hash(state), session, provider, verifier, draft || null, Date.now() + 600000)
    .run();
  return { state, verifier };
}
export async function consumeState(env: Env, session: string, provider: string, state: string) {
  return env.DB.prepare(
    "DELETE FROM oauth_states WHERE id=? AND session=? AND provider=? AND expires>? RETURNING verifier,draft",
  )
    .bind(await hash(state), session, provider, Date.now())
    .first<{ verifier: string; draft: string | null }>();
}
