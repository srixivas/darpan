# Security policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Please report privately using GitHub's private vulnerability reporting: open the repository's
**Security** tab and choose **Report a vulnerability**. Do not open a public issue for a security
problem.

You can expect an acknowledgement within 7 days.

## Scope

In scope: the Darpan extension itself, such as `chrome.debugger` session handling, message
validation between the service worker and the UI, and cross-site scripting in the UI.

Out of scope:

- Findings on third-party sites or services obtained while using Darpan.
- Requests for help targeting systems you do not own or are not authorized to test.

Darpan makes no network calls of its own and keeps captured traffic and credentials in memory only.
