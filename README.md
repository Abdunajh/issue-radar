# Issue Radar

**A Jira risk board with a transparent scoring model — no black box.**

Issue Radar scores every open Jira issue with one explicit formula and
sorts the board into action lanes, so a software team can see stuck,
blocked, and slipping work before the sprint fails.

```
score = momentum × age-without-progress × priority weight × 10
```

- **Momentum** = `1 + 1/(1 + A)`, where A = status changes + comments in
  the last 7 days (from the issue changelog and comments). A stalled
  issue scores 2×; an active one trends to 1×.
- **Age without progress** = `1 + days since last progress ÷ expected
  cadence for the status` (In Progress 2d, In Review 3d, To Do 7d),
  ratio capped at 4.
- **Priority weight** = Highest 3 · High 2 · Medium 1 · Low 0.7 ·
  Lowest 0.5, ×1.5 if overdue, ×1.3 if due within 3 days.

Every open issue lands in exactly one lane — **Blocked → Near-due →
Unassigned → Stale → Healthy** (first match wins) — each with a
concrete action plan and minute estimates. The board carries a KPI
strip (lane counts, average stale age, % unassigned) and an
**integrity self-check** that recomputes every score from raw Jira
data and verifies lane counts sum to the open-issue total.

Built for **Atlassian Codegeist 2026** (Apps for Software Teams),
with Rovo MCP tools for the Atlassian MCP bonus.

## What you get

- **Global page** — the full risk board: model stated up top, KPI
  strip, integrity strip, one tab per lane, and a per-issue detail
  view with the worked arithmetic (`1.5 × 3 × 4.5 × 10 = 202.5`),
  "what moves the score" counterfactuals, momentum history, and the
  lane's action plan.
- **Issue panel** — the same risk record inside every issue, so the
  score is visible where the work happens.
- **Rovo MCP tools** — `get_risky_issues` and `explain_issue_score`,
  exposed via the `rovo:mcp` module for Rovo agents and
  MCP-compatible AI clients.

## How it uses Forge and Jira

- **Forge UI Kit** (`@forge/react`) for the global page and issue
  panel; **Forge resolvers** (`@forge/resolver`) compute scores
  server-side.
- **Jira REST API** via `api.asUser()` (the viewer's own permissions
  apply): one `GET /rest/api/3/search/jql` per page of 100 issues
  with `expand=changelog` and the `comment` field returns status
  history and comments inline — the momentum signal — plus
  `issuelinks` for blocked-by detection.
- **Scopes:** `read:jira-work` only. No egress to non-Atlassian
  hosts; the app is Runs-on-Atlassian eligible.
- The scoring engine (`src/lib/scoring.js`) is pure logic shared
  verbatim between the resolvers, the MCP tools, and the unit tests,
  so the number a judge sees is the number the tests verified.

## Develop

```bash
npm install
npm test          # 20 unit tests: scoring model + Jira normalization
forge lint
forge deploy --non-interactive
forge install --non-interactive --site <your-site>.atlassian.net --product jira --environment development
```

Seed a demo project with ~65 issues spread across every lane
(token via environment only):

```bash
ATLASSIAN_EMAIL=you@example.com ATLASSIAN_API_TOKEN=... PROJECT_KEY=RADAR \
  node scripts/seed.mjs
```

Verify the live data path headlessly (runs the app's own
normalization + scoring against REST):

```bash
ATLASSIAN_EMAIL=you@example.com ATLASSIAN_API_TOKEN=... \
  node scripts/verify-live.mjs
```

## Model notes & honesty

- Staleness is measured from real Jira timestamps (status changes,
  comments, creation). Seeded demo issues therefore start "fresh"
  and the Stale lane fills as days pass without progress — the model
  never fabricates age.
- The board caps at 300 open issues (most recently updated) and says
  so on screen when truncated.
- Blocked detection: blocked status, `blocked` label, or an
  unresolved "Blocks" link pointing at the issue.
