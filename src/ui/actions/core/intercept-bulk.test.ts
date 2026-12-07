import { describe, expect, it, vi } from "vitest";
import * as interceptActions from "../../state/intercept-actions";
import type { InterceptQueueActionCtx } from "../context";
import { resolveActionLabel } from "../types";
import {
  dropMatchingAction,
  dropSelectedAction,
  forwardAllAction,
  forwardMatchingAction,
  forwardSelectedAction,
} from "./intercept-bulk";

const emptyQueue: InterceptQueueActionCtx = {
  surface: "intercept-queue",
  totalCount: 0,
  allIds: () => [],
  selectedIds: [],
  matchingIds: [],
  filterText: "",
};

describe("intercept bulk actions", () => {
  it("computes labels and disabled reasons for empty, unticked, and unfiltered queues", () => {
    expect(forwardAllAction.enabled(emptyQueue)).toEqual({
      ok: false,
      reason: "Nothing is paused",
    });
    expect(forwardSelectedAction.enabled(emptyQueue)).toEqual({
      ok: false,
      reason: "Tick items first",
    });
    expect(dropSelectedAction.enabled(emptyQueue)).toEqual({
      ok: false,
      reason: "Tick items first",
    });
    expect(forwardMatchingAction.enabled(emptyQueue)).toEqual({
      ok: false,
      reason: "Type a filter first",
    });
    expect(dropMatchingAction.enabled({ ...emptyQueue, totalCount: 2, filterText: "zzz" })).toEqual(
      {
        ok: false,
        reason: "Nothing matches",
      },
    );

    const populated: InterceptQueueActionCtx = {
      surface: "intercept-queue",
      totalCount: 5,
      allIds: () => ["a", "b", "c", "d", "e"],
      selectedIds: ["a", "c"],
      matchingIds: ["b", "c", "d"],
      filterText: "api",
    };
    expect(resolveActionLabel(forwardAllAction, populated)).toBe("Forward all (5)");
    expect(resolveActionLabel(forwardSelectedAction, populated)).toBe("Forward selected (2)");
    expect(resolveActionLabel(forwardMatchingAction, populated)).toBe("Forward matching (3)");
    expect(forwardAllAction.enabled(populated)).toEqual({ ok: true });
    expect(dropSelectedAction.enabled(populated)).toEqual({ ok: true });
    expect(dropMatchingAction.enabled(populated)).toEqual({ ok: true });
  });

  it("dispatches forwardMany and dropMany with the right id lists", () => {
    const fwdSpy = vi.spyOn(interceptActions, "forwardMany").mockImplementation(() => undefined);
    const dropSpy = vi.spyOn(interceptActions, "dropMany").mockImplementation(() => undefined);
    const ctx: InterceptQueueActionCtx = {
      surface: "intercept-queue",
      totalCount: 3,
      allIds: () => ["1", "2", "3"],
      selectedIds: ["2"],
      matchingIds: ["1", "3"],
      filterText: "json",
    };

    forwardAllAction.run(ctx);
    expect(fwdSpy).toHaveBeenCalledWith(["1", "2", "3"], true);

    forwardSelectedAction.run(ctx);
    expect(fwdSpy).toHaveBeenCalledWith(["2"]);

    dropSelectedAction.run(ctx);
    expect(dropSpy).toHaveBeenCalledWith(["2"]);

    forwardMatchingAction.run(ctx);
    expect(fwdSpy).toHaveBeenCalledWith(["1", "3"]);

    dropMatchingAction.run(ctx);
    expect(dropSpy).toHaveBeenCalledWith(["1", "3"]);

    fwdSpy.mockRestore();
    dropSpy.mockRestore();
  });
});
