import type { ComponentChildren } from "preact";
import { authSummary, type AuthResult } from "../../shared/auth";
import { methodKind, mimeKind, mimeLabel, statusKind } from "./pill-kind";

type Props =
  | { kind: "method"; value: string }
  | {
      kind: "status";
      value: { state: "failed" | "pending" | "complete"; status?: number };
      text: ComponentChildren;
    }
  | { kind: "mime"; value: string | undefined }
  | { kind: "auth"; value: AuthResult };

/** A coloured chip for a method, status, MIME type or auth state. The text is always visible, so colour is never the only signal. */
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
  if (props.value === undefined || props.value.trim() === "") return null;
  const k = mimeKind(props.value);
  return (
    <span class={`pill pill-${k}`} title={props.value}>
      {mimeLabel(k)}
    </span>
  );
}
