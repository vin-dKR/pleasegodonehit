// Small edge helpers so endpoints only shape responses, never build them by hand.

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

// Typed JSON error — never leaks stack traces.
export function jsonError(message: string, status: number): Response {
  return json({ error: message }, status);
}

// Guard a protected entry point against the admin secret (header or ?secret=).
export function assertAuthorized(request: Request, secret: string): void {
  const url = new URL(request.url);
  const provided = request.headers.get("x-admin-secret") ?? url.searchParams.get("secret") ?? "";
  if (!secret || provided !== secret) {
    throw new UnauthorizedError();
  }
}

export class UnauthorizedError extends Error {
  constructor() {
    super("unauthorized");
    this.name = "UnauthorizedError";
  }
}
