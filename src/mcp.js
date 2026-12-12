// Issue Radar — Rovo MCP tools (Codegeist "Best App with Atlassian
// MCP" bonus). These plain functions back the `action` modules that
// the manifest's rovo:mcp module exposes as tools:
//
//   get_risky_issues    → the highest-risk open issues, with scores
//   explain_issue_score → the full auditable breakdown for one issue
//
// MCP tools can be invoked by Rovo agents and by third-party MCP
// clients. The invoking user is subject to their own Jira
// permissions; we read asUser() when a user context exists and fall
// back to asApp() (app-level read:jira-work scope, data limited to
// the installed workspace) when it does not.
import { fetchOpenIssues, fetchIssue } from './lib/jira.mjs';
import { buildRadar, computeIssue } from './lib/scoring.mjs';

async function withFallback(fn) {
  try {
    return await fn(false);
  } catch (err) {
    // No user context (e.g. some MCP invocation paths): retry as app.
    return fn(true);
  }
}

export async function getRiskyIssues(payload = {}) {
  const limit = Math.min(Math.max(Number(payload.limit) || 10, 1), 50);
  const projectKey = (payload.projectKey || '').trim() || null;
  const radar = await withFallback(async (asApp) => {
    const { issues } = await fetchOpenIssues({ projectKey, asApp });
    return buildRadar(issues, new Date());
  });
  return {
    generatedAt: radar.generatedAt,
    model: radar.model.formula,
    openTotal: radar.kpi.openTotal,
    laneCounts: radar.kpi.laneCounts,
    riskyIssues: radar.topRisks.slice(0, limit).map((c) => ({
      key: c.key,
      summary: c.summary,
      score: c.score,
      band: c.band,
      lane: c.lane,
      status: c.statusName,
      assignee: c.assigneeName,
      priority: c.priorityName,
      daysWithoutProgress: c.terms.daysStale,
      duedate: c.duedate,
      nextAction: c.actionPlan.steps[0]?.step,
    })),
  };
}

export async function explainIssueScore(payload = {}) {
  const issueKey = (payload.issueKey || '').trim();
  if (!issueKey) throw new Error('issueKey is required');
  const detail = await withFallback(async (asApp) => {
    const issue = await fetchIssue(issueKey, { asApp });
    return computeIssue(issue, new Date());
  });
  return {
    key: detail.key,
    summary: detail.summary,
    score: detail.score,
    band: detail.band,
    lane: detail.lane,
    workedExample: detail.workedExample,
    terms: detail.terms,
    lastProgressAt: detail.lastProgressAt,
    whatMovesScore: detail.whatMovesScore,
    actionPlan: detail.actionPlan,
  };
}
