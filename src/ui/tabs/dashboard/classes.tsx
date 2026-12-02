import type { StatusClass } from "../../../shared/stats/types";

/** Colour token and fill pattern per status class; the pattern keeps classes apart without colour. */
export const CLASS_STYLE: Record<
  StatusClass,
  { token: string; pattern: string | null; label: string }
> = {
  "2xx": { token: "--s2xx", pattern: null, label: "2xx success" },
  "3xx": { token: "--s3xx", pattern: "dash-p-diag", label: "3xx redirect" },
  "4xx": { token: "--s4xx", pattern: "dash-p-dots", label: "4xx client error" },
  "5xx": { token: "--s5xx", pattern: "dash-p-cross", label: "5xx server error" },
  failed: { token: "--danger", pattern: "dash-p-horiz", label: "failed" },
  other: { token: "--s1xx", pattern: "dash-p-vert", label: "pending or other" },
};

/**
 * SVG patterns drawn over a class colour, in the page background colour. Rendered once per page,
 * in a zero-size svg, so every chart and swatch references the same unique ids.
 */
export function ClassPatterns() {
  const mark = { stroke: "var(--bg)", "stroke-width": 1, opacity: 0.7 };
  return (
    <svg class="pattern-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="dash-p-diag" width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 4 L4 0" {...mark} />
        </pattern>
        <pattern id="dash-p-dots" width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="0.8" fill="var(--bg)" opacity="0.7" />
        </pattern>
        <pattern id="dash-p-cross" width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0 L4 4 M4 0 L0 4" {...mark} />
        </pattern>
        <pattern id="dash-p-horiz" width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 2 H4" {...mark} />
        </pattern>
        <pattern id="dash-p-vert" width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M2 0 V4" {...mark} />
        </pattern>
      </defs>
    </svg>
  );
}
