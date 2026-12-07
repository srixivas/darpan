import { Component, type ComponentChildren } from "preact";
import { recordUiPluginError } from "./state";

type Props = { pluginId: string; children: ComponentChildren };

/**
 * Keeps a plugin's rendering error inside the plugin's own area: the rest of Darpan (the
 * Intercept queue included) stays mounted, and the error shows as plugin state.
 */
export class PluginBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static override getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(err: unknown): void {
    recordUiPluginError(this.props.pluginId, err);
  }

  override render() {
    if (this.state.failed) {
      return (
        <p class="placeholder" role="alert" data-testid="plugin-tab-error">
          This plugin failed to render. Other tabs keep working.
        </p>
      );
    }
    return this.props.children;
  }
}
