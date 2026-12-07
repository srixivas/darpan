import { UI_PLUGINS } from "@darpan-extensions-ui";
import { registerCoreActions } from "./core";
import { registerUiPlugins } from "./plugin-bridge";
import {
  createActionRegistry,
  type ActionRegistrationMeta,
  type ActionRegistry,
  type EvaluatedAction,
  type RegisteredAction,
} from "./registry";
import type { ActionCtx, ActionCtxBySurface } from "./context";
import type { ActionDef, ActionSurface } from "./types";

export * from "./types";
export * from "./context";
export * from "./registry";
export * from "./plugin-bridge";
export * from "./shortcuts";
export * from "./core";

export const actionRegistry: ActionRegistry = createActionRegistry();
registerCoreActions(actionRegistry);
registerUiPlugins(actionRegistry, UI_PLUGINS);

export function registerAction(def: ActionDef, meta?: ActionRegistrationMeta): () => void {
  return actionRegistry.registerAction(def, meta);
}

export function unregisterAction(id: string): boolean {
  return actionRegistry.unregisterAction(id);
}

export function getAction(id: string): RegisteredAction | undefined {
  return actionRegistry.getAction(id);
}

export function listActions<S extends ActionSurface>(
  surface: S,
  ctx: ActionCtxBySurface[S],
): readonly EvaluatedAction[];
export function listActions(surface: ActionSurface): readonly RegisteredAction[];
export function listActions<S extends ActionSurface>(
  surface: S,
  ctx?: ActionCtxBySurface[S],
): readonly RegisteredAction[] | readonly EvaluatedAction[] {
  return ctx === undefined
    ? actionRegistry.listActions(surface)
    : actionRegistry.listActions(surface, ctx);
}

export type { ActionCtx };
