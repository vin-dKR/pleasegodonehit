// Single normalizer for unknown thrown values, used everywhere we catch.
export function toMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
