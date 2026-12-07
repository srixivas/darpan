# Roadmap

One ordered "next up" list: take the first item that is `open`, one item at a time. **Before starting an
item, claim it**: set its Status here (in your PR) and add the `in-progress` label to its issue
(`gh issue edit <n> --add-label in-progress`). Do not start an item someone else has claimed. Remove an
item when its PR merges.

Status: `open` · `claimed (<agent>, <branch>)` · `in review (#PR)`

| #   | Item                                                               | Issue              | Status                   |
| --- | ------------------------------------------------------------------ | ------------------ | ------------------------ |
| 1   | Ask AI plugin (opt-in), after the redacted export bundle (PR #132) | #107, #106         | in progress              |
| 2   | Export bundle: keep the newest N by default                        | #137               | open (after #106 merges) |
| 3   | History multi-select feeding Export bundle and Ask AI              | #135               | open                     |
| 4   | GraphQL detection for text/plain and missing content types         | #136               | open                     |
| 5   | Persistence, JSON/HAR export, `.darpan` project save/import        | #18                | open                     |
| 6   | Site map                                                           | #17                | open                     |
| 7   | Researcher conversation view (host/path drill-in)                  | #108               | open                     |
| 8   | Docs: use Darpan with chrome-devtools-mcp                          | #115               | open                     |
| 9   | Params GraphQL sub-tab                                             | #37                | open                     |
| 10  | Search everywhere, maximize / pop-out panes                        | #22                | open                     |
| 11  | UX polish: queue selection model, applying state, density, motion  | #39, #40, #47, #43 | open                     |
| 12  | Capture reach: child tabs and popups, WebSocket frames             | #140, #141         | open                     |
| 13  | Comparer                                                           | #142               | open                     |
| 14  | Chrome Web Store (unlisted first)                                  | #143               | open                     |
| 15  | Ask AI demo clip and launch refresh (after #107)                   | #139               | open                     |
| 16  | Stability parked items                                             | #69, #76-#78       | open                     |
| 17  | Tracing spike and initiator code view                              | #64, #83           | open                     |
| 18  | Local MCP companion for bundles (needs a design decision first)    | #138               | open                     |
| 19  | Skins: emoji, then Mirror Hall and genre skins                     | #19-#21            | open                     |

Order notes: History multi-select (#135) and the newest-N cap (#137) make the bundle and Ask AI usable on real sessions. Site map (#17) provides the drill-in structure for the researcher view (#108). Search (#22) should share the scoped query model. The tracing spike (#64) explores deeper attribution without claiming a UI event or expected JS response prematurely.
Smaller ideas and deferred work live in `BACKLOG.md`.
