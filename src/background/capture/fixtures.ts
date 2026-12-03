import type { Protocol } from "devtools-protocol";

// Synthetic Network event params. Only localhost/example.com URLs.
type Rwbs = Protocol.Network.RequestWillBeSentEvent;

export function requestWillBeSent(
  o: {
    requestId?: string;
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    postData?: string;
    hasPostData?: boolean;
    postDataEntries?: { bytes?: string }[];
    type?: Protocol.Network.ResourceType;
    timestamp?: number;
    wallTime?: number;
    redirectResponse?: Protocol.Network.Response;
    initiator?: Protocol.Network.Initiator;
    hasUserGesture?: boolean;
  } = {},
): Rwbs {
  const request = {
    url: o.url ?? "https://example.com/",
    method: o.method ?? "GET",
    headers: o.headers ?? { Accept: "*/*" },
    initialPriority: "High",
    referrerPolicy: "no-referrer",
    ...(o.postData !== undefined && { postData: o.postData }),
    ...(o.hasPostData !== undefined && { hasPostData: o.hasPostData }),
    ...(o.postDataEntries && { postDataEntries: o.postDataEntries }),
  };
  return {
    requestId: o.requestId ?? "r1",
    loaderId: "l1",
    documentURL: "https://example.com/",
    request,
    timestamp: o.timestamp ?? 100,
    wallTime: o.wallTime ?? 1700000000,
    initiator: o.initiator ?? { type: "other" },
    type: o.type ?? "Fetch",
    ...(o.redirectResponse && { redirectResponse: o.redirectResponse, redirectHasExtraInfo: true }),
    hasUserGesture: o.hasUserGesture ?? false,
  } as unknown as Rwbs;
}

export function requestExtra(
  requestId: string,
  headers: Record<string, string>,
): Protocol.Network.RequestWillBeSentExtraInfoEvent {
  return {
    requestId,
    associatedCookies: [],
    headers,
    connectTiming: { requestTime: 100 },
  };
}

export function response(o: Partial<Protocol.Network.Response> = {}): Protocol.Network.Response {
  return {
    url: "https://example.com/",
    status: 200,
    statusText: "OK",
    headers: { "Content-Type": "text/plain" },
    mimeType: "text/plain",
    charset: "",
    connectionReused: false,
    connectionId: 1,
    encodedDataLength: 0,
    securityState: "secure",
    protocol: "h2",
    ...o,
  } as Protocol.Network.Response;
}

export function responseReceived(
  requestId: string,
  o: Partial<Protocol.Network.Response> & { type?: Protocol.Network.ResourceType } = {},
): Protocol.Network.ResponseReceivedEvent {
  const { type, ...resp } = o;
  return {
    requestId,
    loaderId: "l1",
    timestamp: 100.1,
    type: type ?? "Fetch",
    response: response(resp),
    hasExtraInfo: true,
  };
}

export function responseExtra(
  requestId: string,
  headers: Record<string, string>,
  statusCode = 200,
): Protocol.Network.ResponseReceivedExtraInfoEvent {
  return {
    requestId,
    blockedCookies: [],
    headers,
    resourceIPAddressSpace: "Public",
    statusCode,
  };
}

export function loadingFinished(
  requestId: string,
  o: { timestamp?: number; encodedDataLength?: number } = {},
): Protocol.Network.LoadingFinishedEvent {
  return {
    requestId,
    timestamp: o.timestamp ?? 100.25,
    encodedDataLength: o.encodedDataLength ?? 5,
  };
}

export function dataReceived(
  requestId: string,
  dataLength: number,
  encodedDataLength: number,
): Protocol.Network.DataReceivedEvent {
  return { requestId, timestamp: 100.2, dataLength, encodedDataLength };
}

export function loadingFailed(
  requestId: string,
  errorText = "net::ERR_CONNECTION_REFUSED",
  canceled = false,
): Protocol.Network.LoadingFailedEvent {
  return { requestId, timestamp: 100.5, type: "Fetch", errorText, canceled };
}
