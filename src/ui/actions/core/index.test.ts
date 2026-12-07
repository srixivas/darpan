import { describe, expect, it } from "vitest";
import { createActionRegistry } from "../registry";
import { CORE_ACTIONS, registerCoreActions } from "./index";

describe("CORE_ACTIONS registration", () => {
  it("registers every core action without duplicate IDs and places Danger actions last", () => {
    const reg = createActionRegistry();
    registerCoreActions(reg);

    expect(CORE_ACTIONS.length).toBeGreaterThanOrEqual(15);
    for (const def of CORE_ACTIONS) {
      expect(reg.getAction(def.id)?.core).toBe(true);
    }

    const itemActions = reg.listActions("intercept-item");
    expect(itemActions.at(-1)?.id).toBe("intercept.drop");
    expect(itemActions.at(-1)?.group).toBe("Danger");

    const queueActions = reg.listActions("intercept-queue");
    expect(queueActions.map((a) => a.id)).toEqual([
      "intercept.forwardAll",
      "intercept.forwardSelected",
      "intercept.forwardMatching",
      "intercept.dropSelected",
      "intercept.dropMatching",
    ]);
  });
});
