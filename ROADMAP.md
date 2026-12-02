# Roadmap

Order of upcoming work and who has claimed it. **Before starting an item, claim it**: set its Status here
(in your PR) and add the `in-progress` label to its issue (`gh issue edit <n> --add-label in-progress`).
Do not start an item someone else has claimed. Remove an item when its PR merges.

Status: `open` · `claimed (<agent>, <branch>)` · `in review (#PR)`

| #   | Item                                                                | Issue    | Status                                   |
| --- | ------------------------------------------------------------------- | -------- | ---------------------------------------- |
| 1   | Repeater                                                            | #23      | in review (#32)                          |
| 2   | Header overflow at 640 px                                           | #29      | claimed (claude, fix/29-header-overflow) |
| 3   | Filter bar + query language                                         | #15      | claimed (claude, feat/15-filters)        |
| 4   | Live Dashboard with charts                                          | #16      | open                                     |
| 5   | Params panel, then Credentials panel (History, Intercept, Repeater) | #12, #11 | open                                     |
| 6   | Persistence, JSON/HAR export, and `.darpan` project save/import     | #18      | open                                     |
| 7   | Site map, then search everywhere                                    | #17, #22 | open                                     |
| 8   | Skins: emoji, then Sheesh Mahal and genre skins                     | #19–#21  | open                                     |

Items 4–8 depend on #15's shared filter logic; 5 is sequential (both edit the detail pane).
Smaller ideas and deferred work live in `BACKLOG.md`.
