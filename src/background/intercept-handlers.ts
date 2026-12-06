import type { ForwardResultDto } from "../shared/dto";
import type { BgToUi, UiToBg } from "../shared/messages";
import type { InterceptBinding } from "./intercept-binding";

export type InterceptMsg = Extract<UiToBg, { type: `intercept.${string}` }>;

/** What the UI port hub needs from the intercept binding. */
export type InterceptControls = Pick<
  InterceptBinding,
  | "getState"
  | "queue"
  | "onChange"
  | "setEnabled"
  | "setResponses"
  | "setScope"
  | "forward"
  | "drop"
  | "loadBody"
  | "forwardMany"
  | "dropMany"
  | "forwardAll"
  | "dismissResumeBanner"
  | "uiConnected"
  | "uiDisconnected"
  | "setDraft"
  | "hasDraft"
  | "forgetDrafts"
>;

/**
 * Runs one intercept command from a UI port (`owner`, which also owns its draft marks).
 * Forward/drop results go back to the asking port (one message per id for bulk calls); a
 * rejection is handed to `fail`.
 */
export function handleInterceptMessage(
  intercept: InterceptControls,
  msg: InterceptMsg,
  owner: object,
  reply: (msg: BgToUi) => void,
  fail: (err: unknown) => void,
): void {
  const result = (r: ForwardResultDto): void => reply({ type: "intercept.result", result: r });
  const results = (rs: ForwardResultDto[]): void => rs.forEach(result);
  switch (msg.type) {
    case "intercept.set":
      intercept.setEnabled(msg.requests).catch(fail);
      return;
    case "intercept.responses": {
      const mode = msg.mode ?? (msg.enabled ? "all" : "off");
      intercept.setResponses(mode === "all", mode).catch(fail);
      return;
    }
    case "intercept.scope":
      intercept.setScope(msg.scope).catch(fail);
      return;
    case "intercept.forward": {
      const opts =
        msg.interceptResponse === undefined ? {} : { interceptResponse: msg.interceptResponse };
      intercept.forward(msg.id, msg.raw, opts).then(result, fail);
      return;
    }
    case "intercept.drop":
      intercept.drop(msg.id).then(result, fail);
      return;
    case "intercept.loadBody":
      intercept
        .loadBody(msg.id)
        .then(
          (why) => why !== undefined && reply({ type: "error", message: why, ids: [msg.id] }),
          fail,
        );
      return;
    case "intercept.forwardMany":
      intercept.forwardMany(msg.ids).then(results, fail);
      return;
    case "intercept.dropMany":
      intercept.dropMany(msg.ids).then(results, fail);
      return;
    case "intercept.forwardAll":
      intercept.forwardAll().catch(fail);
      return;
    case "intercept.dismissResumeBanner":
      intercept.dismissResumeBanner();
      return;
    case "intercept.draft":
      intercept.setDraft(msg.id, owner, msg.edited);
      return;
  }
}
