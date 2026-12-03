export const CURRENT_ACK_VERSION = 1;
export const ACK_STORAGE_KEY = "darpan.responsibleUseAck";

export type ResponsibleUseAck = {
  ackVersion: number;
  ackedAt: number;
};

/** Strictly extracts `{ ackVersion, ackedAt }` from an unknown stored value, dropping extra fields. */
export function normalizeAck(raw: unknown): ResponsibleUseAck | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const ackVersion = record["ackVersion"];
  const ackedAt = record["ackedAt"];
  if (typeof ackVersion !== "number" || !Number.isSafeInteger(ackVersion) || ackVersion < 0) {
    return undefined;
  }
  if (typeof ackedAt !== "number" || !Number.isFinite(ackedAt) || ackedAt < 0) {
    return undefined;
  }
  return { ackVersion, ackedAt };
}

/** True when the stored acknowledgement is missing, invalid, or older than `currentVersion`. */
export function needsAck(stored: unknown, currentVersion = CURRENT_ACK_VERSION): boolean {
  const ack = normalizeAck(stored);
  if (!ack) return true;
  return ack.ackVersion < currentVersion;
}
