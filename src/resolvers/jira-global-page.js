// Issue Radar — global page resolvers.
//
// getRadar: builds the full risk board (KPI strip, integrity
// self-check, lane tables) from live Jira data.
// getIssueDetail: full score breakdown for one issue (detail drawer).
//
// Both read asUser(), so the board only ever shows issues the viewer
// is allowed to see. Scoring itself lives in src/lib/scoring.mjs and
// is shared verbatim with the unit tests and the MCP tools.
import Resolver from '@forge/resolver';
import { fetchOpenIssues, fetchIssue } from '../lib/jira.mjs';
import { buildRadar, computeIssue } from '../lib/scoring.mjs';

const resolver = new Resolver();

resolver.define('getRadar', async (req) => {
  const projectKey = (req.payload?.projectKey || '').trim() || null;
  const { issues, truncated, jql } = await fetchOpenIssues({ projectKey });
  const radar = buildRadar(issues, new Date());
  return { ...radar, truncated, jql, projectKey };
});

resolver.define('getIssueDetail', async (req) => {
  const issueKey = (req.payload?.issueKey || '').trim();
  if (!issueKey) throw new Error('issueKey is required');
  const issue = await fetchIssue(issueKey);
  return computeIssue(issue, new Date());
});

export const handler = resolver.getDefinitions();
