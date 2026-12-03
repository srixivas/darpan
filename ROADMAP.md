# Roadmap

Order of upcoming work and who has claimed it. **Before starting an item, claim it**: set its Status here
(in your PR) and add the `in-progress` label to its issue (`gh issue edit <n> --add-label in-progress`).
Do not start an item someone else has claimed. Remove an item when its PR merges.

Status: `open` · `claimed (<agent>, <branch>)` · `in review (#PR)`

| #   | Item                                                              | Issue            | Status                                   |
| --- | ----------------------------------------------------------------- | ---------------- | ---------------------------------------- |
| 1   | Credentials panel (History, Intercept, Repeater)                  | #11              | open                                     |
| 2   | Persistence, JSON/HAR export, and `.darpan` project save/import   | #18              | open                                     |
| 3   | Site map, then search everywhere                                  | #17, #22         | open                                     |
| 4   | Skins: emoji, then Sheesh Mahal and genre skins                   | #19–#21          | open                                     |
| 5   | UX polish                                                         | #39–#41, #43–#44 | open                                     |
| 6   | Semantic UI colors and actual-surface contrast                    | #42              | claimed (codex, feat/semantic-ui-colors) |
| 7   | Researcher conversation / safe Copy for LLM (depends on #17, #15) | #45              | open                                     |
| 8   | README media refresh after UI changes                             | #46              | open                                     |
| 9   | Responsive spacing and density across surfaces                    | #47              | open                                     |
| 10  | Authn / unauthn labels in History and Dashboard                   | #53              | claimed (claude, feat/auth-labels)       |

Site map (#17) provides the drill-in structure for researcher conversations (#45). Search (#22) should share the scoped query model.
Smaller ideas and deferred work live in `BACKLOG.md`.
