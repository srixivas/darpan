const BADGE_COLOR = "#d93025";

/** Shows the paused-request count on the toolbar icon; empty when nothing is paused. */
export function chromeBadge(): (count: number) => void {
  let colored = false;
  return (count) => {
    if (!colored) {
      colored = true;
      void chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR }).catch(() => undefined);
    }
    void chrome.action
      .setBadgeText({ text: count > 0 ? String(count) : "" })
      .catch(() => undefined);
  };
}
