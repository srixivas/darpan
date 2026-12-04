import type { Mask } from "../redact";
import { isScrubbable, variantsOf } from "./variants";

export type SecretMasker = {
  mask: Mask;
  /** Replaces every remaining copy of a masked value (any common encoding) with its placeholder. */
  scrub: (text: string) => string;
  count: () => number;
};

const PLACEHOLDER = /^<secret-\d+>$/;
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * One `<secret-N>` per distinct value, so a token repeated in a cookie, a header and a body stays
 * correlatable without being readable. Numbering is per masker, i.e. per prompt.
 */
export function createSecretMasker(): SecretMasker {
  const seen = new Map<string, number>();
  const label = (n: number): string => `<secret-${n}>`;
  let compiled: { size: number; re: RegExp; lookup: Map<string, number> } | null = null;

  function matcher(): { re: RegExp; lookup: Map<string, number> } | null {
    if (compiled?.size === seen.size) return compiled;
    const lookup = new Map<string, number>();
    for (const [value, n] of seen) {
      if (!isScrubbable(value)) continue;
      for (const v of variantsOf(value)) if (!lookup.has(v)) lookup.set(v, n);
    }
    if (lookup.size === 0) return null;
    // Existing placeholders come first so they are consumed whole and never rescanned; longest
    // variants next so a value that contains another is replaced as one. One pass over the text.
    const literals = [...lookup.keys()].sort((a, b) => b.length - a.length).map(escapeRegex);
    compiled = {
      size: seen.size,
      re: new RegExp(`<secret-\\d+>|${literals.join("|")}`, "g"),
      lookup,
    };
    return compiled;
  }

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
      const m = matcher();
      if (!m) return text;
      return text.replace(m.re, (hit) => {
        if (PLACEHOLDER.test(hit)) return hit;
        const n = m.lookup.get(hit);
        return n === undefined ? hit : label(n);
      });
    },
    count: () => seen.size,
  };
}
