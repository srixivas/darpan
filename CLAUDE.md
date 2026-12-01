@AGENTS.md

## Claude Code notes

- Orchestrate phase work with the agents in `.claude/agents/`. Give each subagent a self-contained
  task: goal, files it owns, acceptance tests, and the rules above that apply.
- Run independent tasks in parallel, each in its own worktree; never let two agents edit the same file.
- Always set the subagent model explicitly, by task complexity:
  - **haiku**: mechanical work — single-file fixes, config tweaks, re-reviews of small fix diffs,
    running suites and reporting results.
  - **sonnet**: standard implementation from a written task, task-scoped reviews.
  - **opus**: CDP design and spikes, tricky debugging, final whole-branch reviews.
- Plans and specs are in `.plans/` (gitignored). Read the current phase plan before starting work.
- Before every commit, scan the staged diff for secrets, PII and absolute paths.
