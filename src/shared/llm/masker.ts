import type { Mask } from "../redact";

export type SecretMasker = {
  mask: Mask;
  /** Replaces any remaining copy of a masked value, e.g. an echoed URL, with its placeholder. */
  scrub: (text: string) => string;
  count: () => number;
};

// Shorter values ("1", "true") would also match ordinary text, so they are only masked in place.
const MIN_SCRUB_LENGTH = 4;

/**
 * One `<secret-N>` per distinct value, so a token repeated in a cookie, a header and a body stays
 * correlatable without being readable. Numbering is per masker, i.e. per prompt.
 */
export function createSecretMasker(): SecretMasker {
  const seen = new Map<string, number>();
  const label = (n: number): string => `<secret-${n}>`;
  return {
    mask: (value) => {
      const key = value.trim();
      let n = seen.get(key);
      if (n === undefined) {
        n = seen.size + 1;
        seen.set(key, n);
      }
      return label(n);
    },
    scrub: (text) => {
      const forms = new Map<string, number>();
      for (const [value, n] of seen) {
        if (value.length < MIN_SCRUB_LENGTH) continue;
        forms.set(value, n);
        forms.set(encodeURIComponent(value), n);
      }
      // Longest first, so a value that contains another is replaced whole.
      const ordered = [...forms].sort((a, b) => b[0].length - a[0].length);
      let out = text;
      for (const [value, n] of ordered) out = out.split(value).join(label(n));
      return out;
    },
    count: () => seen.size,
  };
}
