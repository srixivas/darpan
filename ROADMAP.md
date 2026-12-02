# Roadmap

Order of upcoming work and who has claimed it. **Before starting an item, claim it**: set its Status here
(in your PR) and add the `in-progress` label to its issue (`gh issue edit <n> --add-label in-progress`).
Do not start an item someone else has claimed. Remove an item when its PR merges.

Status: `open` · `claimed (<agent>, <branch>)` · `in review (#PR)`

| #   | Item                                                              | Issue            | Status                                   |
| --- | ----------------------------------------------------------------- | ---------------- | ---------------------------------------- |
| 1   | Live Dashboard with charts                                        | #16              | claimed (claude, feat/16-dashboard)      |
| 2   | Credentials panel (History, Intercept, Repeater)                  | #11              | open                                     |
| 3   | Persistence, JSON/HAR export, and `.darpan` project save/import   | #18              | open                                     |
| 4   | Site map, then search everywhere                                  | #17, #22         | open                                     |
| 5   | Skins: emoji, then Sheesh Mahal and genre skins                   | #19–#21          | open                                     |
| 6   | UX polish                                                         | #39–#41, #43–#44 | open                                     |
| 7   | Semantic UI colors and actual-surface contrast                    | #42              | claimed (codex, feat/semantic-ui-colors) |
| 8   | Researcher conversation / safe Copy for LLM (depends on #17, #15) | #45              | open                                     |
| 9   | README media refresh after UI changes                             | #46              | open                                     |
| 10  | Responsive spacing and density across surfaces                    | #47              | open                                     |

Site map (#17) provides the drill-in structure for researcher conversations (#45). Search (#22) should share the scoped query model.
Smaller ideas and deferred work live in `BACKLOG.md`.
