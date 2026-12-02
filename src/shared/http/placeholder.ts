/** What serializeRequest/serializeResponse show instead of a body; never a body to send. */
export const PLACEHOLDER =
  /^\[(?:body unavailable: [^\]\r\n]*|binary body: \d+ bytes — (?:view as|switch to) hex)\](?:\r\n\[body truncated\])?$/;
