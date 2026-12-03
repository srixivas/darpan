const AUTH_SCHEMES = ["bearer", "basic", "digest"] as const;

function maskCore(token: string): string {
  const chars = Array.from(token);
  const len = chars.length;
  if (len === 0) return "";
  if (len <= 6) return "•".repeat(len);
  if (len <= 11) return `${chars[0] ?? ""}…${chars[len - 1] ?? ""}`;
  return `${chars[0] ?? ""}${chars[1] ?? ""}…${chars[len - 2] ?? ""}${chars[len - 1] ?? ""}`;
}

function findFirstSpaceOrTab(value: string): number {
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === " " || ch === "\t") return i;
  }
  return -1;
}

/** Masks a secret value for safe display while preserving scheme prefixes like Bearer/Basic/Digest. */
export function maskSecret(value: string): string {
  if (value.length === 0) return "";

  const sepIdx = findFirstSpaceOrTab(value);
  if (sepIdx > 0) {
    const scheme = value.slice(0, sepIdx);
    const lowerScheme = scheme.toLowerCase();
    for (const known of AUTH_SCHEMES) {
      if (lowerScheme === known) {
        const rest = value.slice(sepIdx + 1).trim();
        if (rest.length > 0) {
          return `${scheme} ${maskCore(rest)}`;
        }
        break;
      }
    }
  }

  return maskCore(value);
}
