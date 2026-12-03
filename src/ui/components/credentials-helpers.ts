import type { CredentialMatch, CredentialSource } from "../../shared/credentials";

/** Filters detected credentials by name, source, kind, details, or masked value. */
export function filterCredentialMatches(
  matches: readonly CredentialMatch[],
  query: string,
): CredentialMatch[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...matches];
  return matches.filter(
    (m) =>
      m.name.toLowerCase().includes(q) ||
      m.source.toLowerCase().includes(q) ||
      m.kind.toLowerCase().includes(q) ||
      m.details.toLowerCase().includes(q) ||
      m.maskedValue.toLowerCase().includes(q),
  );
}

/** Formats a human-readable badge label for a credential source. */
export function sourceBadgeLabel(source: CredentialSource): string {
  switch (source) {
    case "set-cookie":
      return "Set-Cookie";
    case "cookie":
      return "Cookie";
    case "header":
      return "Header";
    case "query":
      return "Query";
    case "form":
      return "Form";
    case "json":
      return "JSON";
    case "multipart":
      return "Multipart";
  }
}

/** Toggles a credential match ID in the revealed-values set. */
export function toggleRevealedId(revealed: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(revealed);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
