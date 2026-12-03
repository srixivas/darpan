import { OTHER_SCHEME } from "./classify";
import type { AuthResult, AuthSignal } from "./types";

/** A short, value-free label for one signal, e.g. "Bearer", "Cookie (3)" or "?access_token". */
export function signalLabel(s: AuthSignal): string {
  switch (s.kind) {
    case "authorization":
      return s.scheme === OTHER_SCHEME ? "Authorization" : s.scheme;
    case "proxy-authorization":
      return s.scheme === OTHER_SCHEME ? "Proxy-Authorization" : `Proxy ${s.scheme}`;
    case "cookie":
      return `Cookie (${s.count})`;
    case "header":
      return s.name;
    case "query":
      return `?${s.name}`;
  }
}

export const signalLabels = (r: AuthResult): string[] => r.signals.map(signalLabel);

/** The pill text, tooltip and aria-label for a result. */
export function authSummary(r: AuthResult): { text: string; title: string } {
  const text = r.state === "authn" ? "authn" : "unauthn";
  return {
    text,
    title: r.signals.length === 0 ? "No credentials sent" : signalLabels(r).join(", "),
  };
}
