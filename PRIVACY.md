# Issue Radar — Privacy Policy

Issue Radar is a read-only Atlassian Forge app for Jira, built for the
Codegeist 2026 hackathon by Freeaway Project.

## What the app accesses

With the installing user's permission (Forge scope `read:jira-work`), the app
reads Jira issues, their status history (changelog), and comments in the
installing site, acting as the viewing user (`asUser()`). It computes a risk
score per issue and displays the result inside Jira.

## What the app stores

Nothing. The app has no database and does not store personal data or issue
content anywhere. Scores are computed on request and shown in the page.

## Data sharing

No data leaves Atlassian. The app makes no calls to external servers
(Runs on Atlassian eligible) and shares nothing with third parties.

## Contact

projectfreeaway@gmail.com
