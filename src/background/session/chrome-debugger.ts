import type { CdpTarget, DebuggerApi } from "./cdp";

function toDebuggee(target: CdpTarget): chrome.debugger.DebuggerSession {
  const session = target.sessionId === undefined ? {} : { sessionId: target.sessionId };
  return "tabId" in target
    ? { tabId: target.tabId, ...session }
    : { targetId: target.targetId, ...session };
}

function fromDebuggee(source: chrome.debugger.DebuggerSession): CdpTarget {
  const base = source.sessionId === undefined ? {} : { sessionId: source.sessionId };
  return source.tabId !== undefined
    ? { tabId: source.tabId, ...base }
    : { targetId: source.targetId ?? "", ...base };
}

export function chromeDebuggerApi(): DebuggerApi {
  return {
    sendCommand: (target, method, params) =>
      chrome.debugger.sendCommand(toDebuggee(target), method, params),
    onEvent(listener) {
      const l = (source: chrome.debugger.DebuggerSession, method: string, params?: object) =>
        listener(fromDebuggee(source), method, params);
      chrome.debugger.onEvent.addListener(l);
      return () => chrome.debugger.onEvent.removeListener(l);
    },
    onDetach(listener) {
      const l = (source: chrome.debugger.Debuggee, reason: string) =>
        listener(fromDebuggee(source), reason);
      chrome.debugger.onDetach.addListener(l);
      return () => chrome.debugger.onDetach.removeListener(l);
    },
  };
}
