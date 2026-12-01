@AGENTS.md

## Claude Code notes

- Orchestrate phase work with the agents in `.claude/agents/`. Give each subagent a self-contained
  task: goal, files it owns, acceptance tests, and the rules above that apply.
- Run independent tasks in parallel, each in its own worktree; never let two agents edit the same file.
- Prefer cheaper models for mechanical work (scaffolding, test runs, reviews of small diffs); keep
  CDP design and tricky debugging on the strongest model.
- Plans and specs are in `.plans/` (gitignored). Read the current phase plan before starting work.
- Before every commit, scan the staged diff for secrets, PII and absolute paths.
