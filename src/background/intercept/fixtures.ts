import type { Protocol } from "devtools-protocol";

// Synthetic Fetch.requestPaused params. Only example.com URLs.
export function responseEvent(
  o: Partial<Protocol.Fetch.RequestPausedEvent> = {},
): Protocol.Fetch.RequestPausedEvent {
  return {
    requestId: "f1",
    networkId: "n1",
    frameId: "fr",
    resourceType: "Fetch",
    request: {
      url: "https://example.com/api",
      method: "GET",
      headers: { Accept: "*/*" },
      initialPriority: "High",
      referrerPolicy: "no-referrer",
    },
    responseStatusCode: 200,
    responseStatusText: "OK",
    responseHeaders: [{ name: "Content-Type", value: "application/json" }],
    ...o,
  };
}
