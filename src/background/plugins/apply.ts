import { base64ToBytes, removeHeader, setHeader, type Header } from "../../shared/http";
import type { PauseTransformInput, PauseTransformResult } from "../../shared/plugin/types";
import type { PausedItem } from "../intercept/types";

function withUpdatedBodyHeaders(headers: Header[], len: number): Header[] {
  return setHeader(
    removeHeader(removeHeader(headers, "Content-Encoding"), "Transfer-Encoding"),
    "Content-Length",
    String(len),
  );
}

/** Builds the read-only plugin hook input from a paused item. */
export function toPauseTransformInput(item: PausedItem): PauseTransformInput {
  if (item.stage === "response" && item.response) {
    const body = item.response.body;
    return {
      id: item.id,
      stage: "response",
      url: item.request.url,
      method: item.request.method,
      resourceType: item.resourceType,
      headers: item.response.headers.map((h) => ({ ...h })),
      status: item.response.status,
      statusText: item.response.statusText,
      ...(body && body.unavailable === undefined && { bodyBase64: body.base64 }),
    };
  }
  const body = item.request.body;
  return {
    id: item.id,
    stage: "request",
    url: item.request.url,
    method: item.request.method,
    resourceType: item.resourceType,
    headers: item.request.headers.map((h) => ({ ...h })),
    ...(body && body.unavailable === undefined && { bodyBase64: body.base64 }),
  };
}

/**
 * Applies a validated plugin transform to a paused item, keeping Content-Length and
 * Content-Encoding consistent when the body is replaced.
 */
export function applyPluginTransform(item: PausedItem, edit: PauseTransformResult): PausedItem {
  if (item.stage === "response" && item.response) {
    let headers = edit.headers ?? item.response.headers;
    let body = item.response.body;
    if (edit.bodyBase64 !== undefined) {
      headers = withUpdatedBodyHeaders(headers, base64ToBytes(edit.bodyBase64).length);
      body = { base64: edit.bodyBase64 };
    }
    return {
      ...item,
      response: {
        ...item.response,
        headers,
        ...(body !== undefined && { body }),
      },
      pluginTransform: edit,
    };
  }

  let headers = edit.headers ?? item.request.headers;
  let body = item.request.body;
  if (edit.bodyBase64 !== undefined) {
    headers = withUpdatedBodyHeaders(headers, base64ToBytes(edit.bodyBase64).length);
    body = { base64: edit.bodyBase64 };
  }
  return {
    ...item,
    request: {
      ...item.request,
      ...(edit.method !== undefined && { method: edit.method }),
      ...(edit.url !== undefined && { url: edit.url }),
      headers,
      ...(body !== undefined && { body }),
    },
    pluginTransform: edit,
  };
}
