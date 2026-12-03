export type CredentialKind =
  | "cookie"
  | "set-cookie"
  | "bearer"
  | "basic"
  | "digest"
  | "jwt"
  | "api-key"
  | "csrf"
  | "session"
  | "password"
  | "secret"
  | "token";

export type CredentialSource =
  "cookie" | "set-cookie" | "header" | "query" | "form" | "json" | "multipart";

export type CookieAttributes = {
  domain?: string;
  path?: string;
  expires?: string;
  maxAge?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  partitioned?: boolean;
};

export type JwtDecoded = {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  alg?: string;
  typ?: string;
  sub?: string;
  iss?: string;
  exp?: number;
  iat?: number;
  nbf?: number;
};

export type CredentialSpan = {
  start: number;
  end: number;
};

export type CredentialMatch = {
  id: string;
  name: string;
  value: string;
  maskedValue: string;
  kind: CredentialKind;
  source: CredentialSource;
  direction: "request" | "response";
  span?: CredentialSpan;
  tooltip: string;
  details: string;
  cookieAttrs?: CookieAttributes;
  jwt?: JwtDecoded;
};

export type CredentialRules = {
  extraHeaders: string[];
  excludedHeaders: string[];
  extraParams: string[];
  excludedParams: string[];
};
