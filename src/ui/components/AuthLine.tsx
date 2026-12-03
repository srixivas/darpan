import { classifyAuth, signalLabels, type AuthInput } from "../../shared/auth";
import { Pill } from "./Pill";

/** The auth state of a request with the kinds of credentials it carries; never their values. */
export function AuthLine({ request }: { request: AuthInput }) {
  const result = classifyAuth(request);
  const labels = signalLabels(result);
  return (
    <div class="auth-line" data-testid="detail-auth">
      <Pill kind="auth" value={result} />
      <span class="auth-signals" data-testid="detail-auth-signals">
        {labels.length === 0 ? "No credentials sent" : labels.join(", ")}
      </span>
    </div>
  );
}
