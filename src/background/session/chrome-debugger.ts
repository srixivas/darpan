import type { CdpTarget, DebuggerApi } from "./cdp";

function toDebuggee(target: CdpTarget): chrome.debugger.DebuggerSession {
  const session = target.sessionId === undefined ? {} : { sessionId: target.sessionId };
  return "tabId" in target
    ? { tabId: target.tabId, ...session }
    : { targetId: target.targetId, ...session };
}

/** Returns undefined for a source with no id, so callers drop it instead of inventing a target. */
function fromDebuggee(source: chrome.debugger.DebuggerSession): CdpTarget | undefined {
  const base = source.sessionId === undefined ? {} : { sessionId: source.sessionId };
  if (source.tabId !== undefined) return { tabId: source.tabId, ...base };
  if (source.targetId !== undefined) return { targetId: source.targetId, ...base };
  return undefined;
}

export function chromeDebuggerApi(): DebuggerApi {
  return {
    sendCommand: (target, method, params) =>
      chrome.debugger.sendCommand(toDebuggee(target), method, params),
    onEvent(listener) {
      const l = (source: chrome.debugger.DebuggerSession, method: string, params?: object) => {
        const target = fromDebuggee(source);
        if (target) listener(target, method, params);
      };
      chrome.debugger.onEvent.addListener(l);
      return () => chrome.debugger.onEvent.removeListener(l);
    },
    onDetach(listener) {
      const l = (source: chrome.debugger.Debuggee, reason: string) => {
        const target = fromDebuggee(source);
        if (target) listener(target, reason);
      };
      chrome.debugger.onDetach.addListener(l);
      return () => chrome.debugger.onDetach.removeListener(l);
    },
  };
}
