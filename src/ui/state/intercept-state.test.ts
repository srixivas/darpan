import { beforeEach, describe, expect, it } from "vitest";
import type { InterceptSnapshotDto, RequestsPhase } from "../../shared/dto";
import { DEFAULT_SCOPE } from "../../shared/filter/scope";
import {
  applyIntercept,
  enablePending,
  intercept,
  requestsBusy,
  requestsWanted,
} from "./intercept-state";

const snap = (
  requestsPhase: RequestsPhase,
  seq: number,
  requestsError?: string,
): InterceptSnapshotDto => ({
  state: {
    requests: requestsPhase === "on" || requestsPhase === "disabling",
    requestsPhase,
    seq,
    uncovered: 0,
    ...(requestsError !== undefined && { requestsError }),
    responses: false,
    responseMode: "marked",
    scope: DEFAULT_SCOPE,
    overflow: 0,
  },
  queue: [],
});

describe("request toggle state", () => {
  beforeEach(() => {
    enablePending.value = false;
    applyIntercept(snap("off", 0), true);
  });

  it("ignores an update older than the one shown", () => {
    applyIntercept(snap("on", 5));
    applyIntercept(snap("off", 4));
    expect(intercept.value.state.requestsPhase).toBe("on");
  });

  it("a fresh snapshot restarts the sequence (the worker may have restarted)", () => {
    applyIntercept(snap("on", 50));
    applyIntercept(snap("off", 0), true);
    expect(intercept.value.state.requestsPhase).toBe("off");
  });

  it("keeps showing the click until the background shows it saw it", () => {
    enablePending.value = true;
    applyIntercept(snap("off", 1));
    expect(requestsWanted()).toBe(true);
    expect(requestsBusy()).toBe(true);
    applyIntercept(snap("enabling", 2));
    expect(enablePending.value).toBe(false);
    expect(requestsWanted()).toBe(true);
    expect(requestsBusy()).toBe(true);
    applyIntercept(snap("on", 3));
    expect(requestsBusy()).toBe(false);
  });

  it("a failed enable unticks the box and releases the control", () => {
    enablePending.value = true;
    applyIntercept(snap("off", 2, "no debugger"));
    expect(requestsWanted()).toBe(false);
    expect(requestsBusy()).toBe(false);
  });

  it("shows a disabling box as unticked and busy", () => {
    applyIntercept(snap("disabling", 2));
    expect(requestsWanted()).toBe(false);
    expect(requestsBusy()).toBe(true);
  });
});
