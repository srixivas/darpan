import { signal } from "@preact/signals";
import type { PluginErrorDto } from "../../shared/dto";

export const pluginErrors = signal<readonly PluginErrorDto[]>([]);
