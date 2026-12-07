import { render } from "preact";
import { App } from "./app/App";
import "./theme/tokens.css";
import "./theme/mono.css";
import "./app/base.css";
import "./app/buttons.css";
import "./app/history.css";
import "./app/detail.css";
import "./app/modal.css";
import "./app/palette.css";
import "./app/intercept.css";
import "./app/repeater.css";
import "./app/shell.css";
import "./app/pill.css";
import "./app/params.css";
import "./app/params-narrow.css";
import "./app/narrow.css";
import "./app/popup.css";
import "./app/settings.css";
import "./app/dashboard.css";
import "./app/auth.css";
import "./app/kinds.css";
import "./app/credentials.css";
import { initCredentialRules } from "./state/credential-rules";
import { detectSurface } from "./state/surface";
import { initTheme } from "./theme/theme-state";

const root = document.getElementById("app");
if (!root) throw new Error("missing #app root element");
const surface = detectSurface(location.pathname, location.search);
// Apply the stored theme before the first render so the page never flashes the wrong colours.
// A storage failure must not leave a blank page: fall back to the default theme.
void Promise.all([
  initTheme().catch(() => undefined),
  initCredentialRules().catch(() => undefined),
]).then(() => render(<App surface={surface} />, root));
