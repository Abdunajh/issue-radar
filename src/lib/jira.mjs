// Issue Radar — Jira data access + normalization.
//
// All reads go through Forge's asUser() client by default so Jira's
// own permission checks decide what the viewer may see (per the
// project AGENTS.md security guidance). MCP tool functions may fall
// back to asApp() when no user context exists; that path is marked
// explicitly at the call site.
//
// Data path (verified live against projectfreeaway.atlassian.net on
// 2026-12-11): GET /rest/api/3/search/jql with expand=changelog and
// fields including `comment` returns status-change history and
// comments inline, so one request per page of 100 issues feeds the
// whole radar board. The legacy /search endpoint is NOT used (it no
// longer returns totals).
import api, { route } from '@forge/api';

export const RADAR_FIELDS = [
  'summary',
  'status',
  'assignee',
  'priority',
  'created',
  'updated',
  'duedate',
  'labels',
  'issuelinks',
  'comment',
];

const MAX_ISSUES = 300;
const PAGE_SIZE = 100;

// Turn one raw Jira issue (search or get-issue response, with
// changelog expanded) into the normalized shape scoring.js consumes.
export function normalizeIssue(raw) {
  const f = raw.fields || {};

  const statusChanges = [];
  for (const history of raw.changelog?.histories || []) {
    for (const item of history.items || []) {
      if (item.field === 'status') {
        statusChanges.push({ at: history.created, from: item.fromString, to: item.toString });
      }
    }
  }

  const commentBlock = f.comment || {};
  const comments = (commentBlock.comments || []).map((c) => ({ at: c.created }));

  // An issue is blocked-by when it has a "Blocks" link whose other
  // end is an unresolved blocker. In Jira's link representation, on
  // the blocked issue the blocker appears as `outwardIssue` (the
  // link type's inward description reads "is blocked by"); on the
  // blocker itself the blocked issue appears as `inwardIssue`.
  // (Verified live 2026-12-11: checking inwardIssue here inverted
  // the board — the 5 blockers showed as Blocked instead of the 10
  // issues they block.)
  let blockedByUnresolved = false;
  for (const link of f.issuelinks || []) {
    const blocker = link.outwardIssue;
    if (
      blocker &&
      (link.type?.name === 'Blocks' || link.type?.inward === 'is blocked by') &&
      blocker.fields?.status?.statusCategory?.key !== 'done'
    ) {
      blockedByUnresolved = true;
    }
  }

  return {
    key: raw.key,
    summary: f.summary || '(no summary)',
    statusName: f.status?.name || '(unknown)',
    statusCategoryKey: f.status?.statusCategory?.key || 'new',
    assigneeName: f.assignee?.displayName || null,
    priorityName: f.priority?.name || 'Medium',
    created: f.created,
    updated: f.updated,
    duedate: f.duedate || null,
    labels: f.labels || [],
    blockedByUnresolved,
    statusChanges,
    comments,
    commentsTotal: commentBlock.total ?? comments.length,
    commentsTruncated: (commentBlock.total ?? comments.length) > comments.length,
  };
}

function client(asApp) {
  return asApp ? api.asApp() : api.asUser();
}

// Forge's `route` tag only accepts a path whose static parts are
// literal template text; interpolated values are treated as single
// path segments (rejected if they contain `/`, `?`, …) or, after a
// literal `?`, as query values (percent-encoded for us). Passing a
// pre-built "path?query" string as one interpolation therefore
// throws "Disallowing path manipulation attempt" at runtime — so
// routes are built here with literal paths and only dynamic values
// interpolated. A URLSearchParams interpolated in query position is
// passed through already-encoded, keeping the exact query string
// the REST API was verified with.
export function searchRoute({ jql, fields, nextPageToken = null }) {
  const params = new URLSearchParams({
    jql,
    fields,
    expand: 'changelog',
    maxResults: String(PAGE_SIZE),
  });
  if (nextPageToken) params.set('nextPageToken', nextPageToken);
  return route`/rest/api/3/search/jql?${params}`;
}

export function issueRoute(issueKey, fields) {
  const params = new URLSearchParams({ fields, expand: 'changelog' });
  return route`/rest/api/3/issue/${issueKey}?${params}`;
}

async function requestJson(asApp, routeObj, options) {
  const res = await client(asApp).requestJira(routeObj, {
    headers: { Accept: 'application/json' },
    ...options,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Jira request failed: HTTP ${res.status} ${body.slice(0, 300)}`);
  }
  return res.json();
}

// Fetch all open issues (optionally scoped to one project), normalized.
// Paginates with nextPageToken up to MAX_ISSUES so a huge backlog
// cannot blow the resolver time budget; the cap is reported back.
export async function fetchOpenIssues({ projectKey = null, asApp = false } = {}) {
  const projectClause = projectKey ? `project = "${projectKey.replace(/"/g, '')}" AND ` : '';
  const jql = `${projectClause}statusCategory != Done ORDER BY updated DESC`;
  const fields = RADAR_FIELDS.join(',');

  const issues = [];
  let nextPageToken = null;
  let truncated = false;

  do {
    const data = await requestJson(asApp, searchRoute({ jql, fields, nextPageToken }));
    for (const raw of data.issues || []) issues.push(normalizeIssue(raw));
    nextPageToken = data.nextPageToken || null;
    if (nextPageToken && issues.length >= MAX_ISSUES) truncated = true;
  } while (nextPageToken && issues.length < MAX_ISSUES);

  return { issues: issues.slice(0, MAX_ISSUES), truncated, jql };
}

// Fetch and normalize a single issue (used by the detail view, the
// issue panel, and the explain_issue_score MCP tool).
export async function fetchIssue(issueKey, { asApp = false } = {}) {
  const fields = RADAR_FIELDS.join(',');
  const data = await requestJson(asApp, issueRoute(issueKey, fields));
  return normalizeIssue(data);
}
