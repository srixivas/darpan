export type Header = { name: string; value: string };

export type Body = {
  /** Exact bytes, always base64 so binary is lossless. */
  base64: string;
  /** Capture could not get the full body. */
  truncated?: boolean;
  /** Reason the body could not be captured at all. */
  unavailable?: string;
};

export type HttpRequest = {
  method: string;
  url: string;
  httpVersion: string;
  headers: Header[];
  body?: Body;
};

export type HttpResponse = {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: Header[];
  body?: Body;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };
