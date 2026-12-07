import { signal } from "@preact/signals";
import { recordUiPluginError } from "../plugins";
import type { ActionCtx, ActionCtxBySurface } from "./context";
import { validatePluginShortcut } from "./shortcuts";
import {
  GROUP_ORDER,
  disabledBecause,
  resolveActionLabel,
  type ActionDef,
  type ActionEnabledResult,
  type ActionSurface,
} from "./types";

export type ActionRegistrationMeta = {
  readonly pluginId?: string;
  readonly core?: boolean;
};

export type RegisteredAction = ActionDef & {
  readonly pluginId?: string;
  readonly core: boolean;
};

export type EvaluatedAction = RegisteredAction & {
  readonly status: ActionEnabledResult;
  readonly resolvedLabel: string;
};

export type ActionRegistryOptions = {
  readonly onPluginError?: (pluginId: string, err: unknown) => void;
};

export interface ActionRegistry {
  registerAction(def: ActionDef, meta?: ActionRegistrationMeta): () => void;
  unregisterAction(id: string): boolean;
  getAction(id: string): RegisteredAction | undefined;
  listActions<S extends ActionSurface>(
    surface: S,
    ctx: ActionCtxBySurface[S],
  ): readonly EvaluatedAction[];
  listActions(surface: ActionSurface): readonly RegisteredAction[];
}

type StoredEntry = {
  readonly action: RegisteredAction;
  readonly order: number;
};

function wrapPluginAction(
  def: ActionDef,
  pluginId: string,
  onPluginError: (pluginId: string, err: unknown) => void,
): RegisteredAction {
  const rawLabel = def.label;
  const rawDesc = def.description;
  const safeLabel: ActionDef["label"] =
    typeof rawLabel === "function"
      ? (ctx: ActionCtx) => {
          try {
            return rawLabel(ctx);
          } catch (err) {
            onPluginError(pluginId, err);
            return def.id;
          }
        }
      : rawLabel;

  const safeDesc: ActionDef["description"] =
    rawDesc === undefined
      ? undefined
      : typeof rawDesc === "function"
        ? (ctx: ActionCtx) => {
            try {
              return rawDesc(ctx);
            } catch (err) {
              onPluginError(pluginId, err);
              return "";
            }
          }
        : rawDesc;

  return {
    ...def,
    label: safeLabel,
    ...(safeDesc !== undefined ? { description: safeDesc } : {}),
    pluginId,
    core: false,
    enabled: (ctx: ActionCtx) => {
      try {
        return def.enabled(ctx);
      } catch (err) {
        onPluginError(pluginId, err);
        return disabledBecause("Plugin error");
      }
    },
    run: async (ctx: ActionCtx) => {
      try {
        await def.run(ctx);
      } catch (err) {
        onPluginError(pluginId, err);
      }
    },
  };
}

export function createActionRegistry(options: ActionRegistryOptions = {}): ActionRegistry {
  const onPluginError = options.onPluginError ?? recordUiPluginError;
  const entries = new Map<string, StoredEntry>();
  const rev = signal(0);
  let nextOrder = 0;

  function sortedForSurface(surface: ActionSurface): RegisteredAction[] {
    void rev.value;
    const matching: StoredEntry[] = [];
    for (const entry of entries.values()) {
      if (entry.action.surfaces.includes(surface)) {
        matching.push(entry);
      }
    }
    matching.sort((a, b) => {
      const groupDiff = GROUP_ORDER[a.action.group] - GROUP_ORDER[b.action.group];
      if (groupDiff !== 0) return groupDiff;
      const prioDiff = (a.action.priority ?? 0) - (b.action.priority ?? 0);
      if (prioDiff !== 0) return prioDiff;
      return a.order - b.order;
    });
    return matching.map((m) => m.action);
  }

  function listActions<S extends ActionSurface>(
    surface: S,
    ctx: ActionCtxBySurface[S],
  ): readonly EvaluatedAction[];
  function listActions(surface: ActionSurface): readonly RegisteredAction[];
  function listActions<S extends ActionSurface>(
    surface: S,
    ctx?: ActionCtxBySurface[S],
  ): readonly RegisteredAction[] | readonly EvaluatedAction[] {
    const ordered = sortedForSurface(surface);
    if (ctx === undefined) return ordered;
    return ordered.map((action) => ({
      ...action,
      status: action.enabled(ctx),
      resolvedLabel: resolveActionLabel(action, ctx),
    }));
  }

  return {
    registerAction(def: ActionDef, meta?: ActionRegistrationMeta): () => void {
      if (entries.has(def.id)) {
        throw new Error(`Action "${def.id}" is already registered`);
      }
      let effectiveDef = def;
      if (meta?.pluginId !== undefined && def.shortcut !== undefined) {
        const existing = Array.from(entries.values(), (entry) => entry.action);
        const check = validatePluginShortcut(def, existing);
        if (!check.ok) {
          onPluginError(meta.pluginId, new Error(check.reason));
          const { shortcut: _dropped, ...withoutShortcut } = def;
          void _dropped;
          effectiveDef = withoutShortcut;
        }
      }
      const action: RegisteredAction =
        meta?.pluginId !== undefined
          ? wrapPluginAction(effectiveDef, meta.pluginId, onPluginError)
          : { ...effectiveDef, core: Boolean(meta?.core) };
      const stored: StoredEntry = { action, order: nextOrder++ };
      entries.set(def.id, stored);
      rev.value += 1;
      return () => {
        if (entries.get(def.id) === stored) {
          entries.delete(def.id);
          rev.value += 1;
        }
      };
    },
    unregisterAction(id: string): boolean {
      const removed = entries.delete(id);
      if (removed) rev.value += 1;
      return removed;
    },
    getAction(id: string): RegisteredAction | undefined {
      void rev.value;
      return entries.get(id)?.action;
    },
    listActions,
  };
}
