/** Header fields every Darpan file shares, so `darpan-bundle` and the project file (#18) agree. */
export type Envelope<F extends string> = {
  format: F;
  version: number;
  /** ISO 8601, UTC. */
  exportedAt: string;
};

export function makeEnvelope<F extends string>(
  format: F,
  version: number,
  exportedAt: Date,
): Envelope<F> {
  return { format, version, exportedAt: exportedAt.toISOString() };
}

export type EnvelopeCheck = { ok: true } | { ok: false; error: string };

/** Rejects a file of another format or a version this build does not read. */
export function checkEnvelope(
  value: unknown,
  format: string,
  supportedVersion: number,
): EnvelopeCheck {
  if (typeof value !== "object" || value === null) return { ok: false, error: "not a JSON object" };
  const rec = value as Record<string, unknown>;
  if (rec["format"] !== format) return { ok: false, error: `not a ${format} file` };
  if (rec["version"] !== supportedVersion) {
    return { ok: false, error: `unsupported ${format} version ${String(rec["version"])}` };
  }
  return { ok: true };
}
