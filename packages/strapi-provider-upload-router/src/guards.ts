export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** How an argument a helper rejected reads in its error message. */
export function describeArgument(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}
