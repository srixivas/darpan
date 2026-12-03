import type { ComponentChildren } from "preact";
import { authSummary, type AuthResult } from "../../shared/auth";
import { kindLabel, type KindSummary } from "../../shared/kind";
import { kindToken, mismatchText } from "./kind-pill";
import { methodKind, mimeKind, mimeLabel, statusKind } from "./pill-kind";

type Props =
  | { kind: "method"; value: string }
  | {
      kind: "status";
      value: { state: "failed" | "pending" | "complete"; status?: number };
      text: ComponentChildren;
    }
  | { kind: "mime"; value: string | undefined }
  | { kind: "auth"; value: AuthResult }
  | { kind: "kind"; value: KindSummary }
  | { kind: "mismatch"; value: NonNullable<KindSummary["mismatch"]> };

/** A coloured chip for a method, status, MIME type, auth state or request/response kind. The text is always visible, so colour is never the only signal. */
export function Pill(props: Props) {
  if (props.kind === "method") {
    return (
      <span class={`pill pill-method pill-${methodKind(props.value)}`} title={props.value}>
        {props.value}
      </span>
    );
  }
  if (props.kind === "status") {
    const k = statusKind(props.value);
    // The sNxx / failed classes also drive the monochrome status symbols.
    const sym = props.value.state === "failed" ? "failed" : k === "idle" ? "pending" : k;
    return <span class={`pill pill-${k} ${sym}`}>{props.text}</span>;
  }
  if (props.kind === "auth") {
    const { text, title } = authSummary(props.value);
    const state = props.value.state;
    const icon = state === "authn" ? "\u{1F510}" : "\u{1F513}";
    return (
      <span
        class={`pill pill-${state}`}
        title={title}
        role="img"
        aria-label={`${text}: ${title}`}
        data-testid="auth-pill"
        data-auth={state}
      >
        <span aria-hidden="true">{icon}</span> {text}
      </span>
    );
  }
  if (props.kind === "kind") {
    const label = kindLabel(props.value);
    const { req, res } = props.value;
    const title = `Request: ${req}${res === undefined ? "" : `, response: ${res}`}`;
    return (
      <span
        class={`pill pill-kind pill-${kindToken(label.tone)}`}
        title={title}
        data-testid="kind-pill"
        data-kind={label.key}
        data-tone={label.tone}
      >
        {label.text}
      </span>
    );
  }
  if (props.kind === "mismatch") {
    const text = mismatchText(props.value);
    return (
      <span
        class="pill pill-mismatch"
        title={`Type mismatch: ${text}`}
        role="img"
        aria-label={`Type mismatch: ${text}`}
        data-testid="mismatch-pill"
      >
        <span aria-hidden="true">{"\u26A0"}</span>
      </span>
    );
  }
  if (props.value === undefined || props.value.trim() === "") return null;
  const k = mimeKind(props.value);
  return (
    <span class={`pill pill-${k}`} title={props.value}>
      {mimeLabel(k)}
    </span>
  );
}
