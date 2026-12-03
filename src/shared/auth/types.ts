/** Why a request counts as authenticated. Signals are labels only: they never hold a secret value. */
export type AuthSignal =
  | { kind: "authorization" | "proxy-authorization"; scheme: string }
  | { kind: "cookie"; count: number }
  | { kind: "header" | "query"; name: string };

export type AuthState = "authn" | "unauthn";

export type AuthResult = { state: AuthState; signals: AuthSignal[] };

/** The slice of a request the classifier reads. */
export type AuthInput = {
  url: string;
  headers: readonly { name: string; value: string }[];
};
