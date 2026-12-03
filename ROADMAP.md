# Roadmap

Order of upcoming work and who has claimed it. **Before starting an item, claim it**: set its Status here
(in your PR) and add the `in-progress` label to its issue (`gh issue edit <n> --add-label in-progress`).
Do not start an item someone else has claimed. Remove an item when its PR merges.

Status: `open` · `claimed (<agent>, <branch>)` · `in review (#PR)`

| #   | Item                                                              | Issue            | Status                                   |
| --- | ----------------------------------------------------------------- | ---------------- | ---------------------------------------- |
| 2   | Persistence, JSON/HAR export, and `.darpan` project save/import   | #18              | open                                     |
| 3   | Site map, then search everywhere                                  | #17, #22         | open                                     |
| 4   | Skins: emoji, then Sheesh Mahal and genre skins                   | #19–#21          | open                                     |
| 5   | UX polish                                                         | #39–#41, #43–#44 | open                                     |
| 6   | Researcher conversation / safe Copy for LLM (depends on #17, #15) | #45              | open                                     |
| 7   | Stable Intercept actions and Forward/Forward all hierarchy        | #62              | open                                     |
| 8   | Request initiator and source location                             | #63              | claimed (antigravity, feat/63-initiator) |
| 9   | UI-event and JS response-consumer tracing spike                   | #64              | open                                     |
| 10  | Responsive spacing and density across surfaces                    | #47              | open                                     |
| 11  | Darpan medallion and pending animation                            | #56              | open                                     |

Site map (#17) provides the drill-in structure for researcher conversations (#45). Search (#22) should share the scoped query model. Initiator display (#63) uses current CDP metadata; the tracing spike (#64) explores deeper attribution without claiming a UI event or expected JS response prematurely.
Smaller ideas and deferred work live in `BACKLOG.md`.
