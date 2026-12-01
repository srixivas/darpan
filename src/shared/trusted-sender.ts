export interface SenderLike {
  id?: string;
  url?: string;
}

/** True only for a page of our own extension served under the UI directory. */
export function isTrustedUiSender(
  sender: SenderLike,
  extensionId: string,
  uiBaseUrl: string,
): boolean {
  return sender.id === extensionId && sender.url?.startsWith(uiBaseUrl) === true;
}
