export interface SenderLike {
  id?: string;
  url?: string;
}

/** The three pages that may talk to the service worker; anything else under `ui/` is not trusted. */
const TRUSTED_PAGE = /^(index|popup|sidepanel)\.html([?#].*)?$/;

/** True only for one of our own surface pages served under the UI directory. */
export function isTrustedUiSender(
  sender: SenderLike,
  extensionId: string,
  uiBaseUrl: string,
): boolean {
  return (
    sender.id === extensionId &&
    sender.url?.startsWith(uiBaseUrl) === true &&
    TRUSTED_PAGE.test(sender.url.slice(uiBaseUrl.length))
  );
}
