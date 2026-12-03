# Contributing

Read [AGENTS.md](AGENTS.md) first: it covers the layout, architecture rules, code style, testing
and workflow, and applies to humans and AI agents alike.

## Rules

- Authorized testing only. Do not propose or contribute features aimed at targeting systems you do
  not own or are not authorized to test.
- No real-site fixtures, captured traffic, secrets or tokens. Use `example.com` or `localhost`.
- No PII or machine details: no absolute paths, usernames or hostnames.
- `npm run check` and `npm run test:e2e` must pass.

## Sign-off (DCO)

Every commit must carry a Developer Certificate of Origin sign-off, certifying that you wrote the
change or have the right to submit it under the project license (Apache-2.0):

```sh
git commit -s
```

This adds a `Signed-off-by: Your Name <you@example.com>` line. See <https://developercertificate.org/>.
