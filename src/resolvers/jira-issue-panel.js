// Issue Radar — issue panel resolver.
//
// Shows the risk record for the issue being viewed: score, lane,
// term breakdown, what would move the score, and the lane's action
// plan. The issue key comes from the panel's extension context; a
// payload override is accepted for testing.
import Resolver from '@forge/resolver';
import { fetchIssue } from '../lib/jira.mjs';
import { computeIssue } from '../lib/scoring.mjs';

const resolver = new Resolver();

resolver.define('getIssueRisk', async (req) => {
  const issueKey =
    req.payload?.issueKey || req.context?.extension?.issue?.key || null;
  if (!issueKey) throw new Error('No issue key in panel context');
  const issue = await fetchIssue(issueKey);
  return computeIssue(issue, new Date());
});

export const handler = resolver.getDefinitions();
