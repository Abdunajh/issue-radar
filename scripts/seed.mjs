// Issue Radar — demo data seeder.
//
// Creates ~60 realistic issues in a Jira project so the radar board
// has real signal across every lane: Blocked (via "Blocks" links),
// Near-due (overdue + due within 3 days), Unassigned, Stale-intended
// (In Progress, no comments — staleness accrues naturally over the
// days after seeding; Jira timestamps cannot be backdated), and
// Healthy (active, commented).
//
// Usage:
//   ATLASSIAN_EMAIL=you@example.com ATLASSIAN_API_TOKEN=... \
//   node scripts/seed.mjs [--force]
//
// Optional env: JIRA_BASE_URL (default https://projectfreeaway.atlassian.net),
// PROJECT_KEY (default RADAR), SELF_ACCOUNT_ID (assignee for owned issues).
// The token is read from the environment only — never embed it here.
const BASE = process.env.JIRA_BASE_URL || 'https://projectfreeaway.atlassian.net';
const EMAIL = process.env.ATLASSIAN_EMAIL;
const TOKEN = process.env.ATLASSIAN_API_TOKEN;
const PROJECT = process.env.PROJECT_KEY || 'RADAR';
const SELF = process.env.SELF_ACCOUNT_ID || '712020:3451a5d4-54b6-400a-82f5-801bcbce7cfd';
const FORCE = process.argv.includes('--force');

if (!EMAIL || !TOKEN) {
  console.error('Set ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN in the environment.');
  process.exit(1);
}

const AUTH = 'Basic ' + Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64');
const SEED_LABEL = 'issue-radar-seed';

async function jira(path, options = {}) {
  const res = await fetch(`${BASE}/rest/api/3${path}`, {
    ...options,
    headers: {
      Authorization: AUTH,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${path} → HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

function dateOffset(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const TYPES = ['Task', 'Bug', 'Story'];
let typeIdx = 0;
const nextType = () => TYPES[typeIdx++ % TYPES.length];

async function createIssue({ summary, priority = 'Medium', duedate = null, laneTag }) {
  const fields = {
    project: { key: PROJECT },
    summary,
    issuetype: { name: nextType() },
    priority: { name: priority },
    labels: [SEED_LABEL, laneTag],
    description: adf(`Seeded demo issue for Issue Radar (${laneTag} lane). ${summary}.`),
  };
  if (duedate) fields.duedate = duedate;
  const created = await jira('/issue', { method: 'POST', body: JSON.stringify({ fields }) });
  return created.key;
}

async function assign(key) {
  await jira(`/issue/${key}/assignee`, {
    method: 'PUT',
    body: JSON.stringify({ accountId: SELF }),
  });
}

// Jira auto-assigns new issues to the project lead in this project
// config, so "unassigned" demo issues must be explicitly unassigned.
async function unassign(key) {
  await jira(`/issue/${key}/assignee`, {
    method: 'PUT',
    body: JSON.stringify({ accountId: null }),
  });
}

async function comment(key, text) {
  await jira(`/issue/${key}/comment`, {
    method: 'POST',
    body: JSON.stringify({ body: adf(text) }),
  });
}

async function transitionTo(key, statusName) {
  const { transitions } = await jira(`/issue/${key}/transitions`);
  const t = (transitions || []).find((tr) => tr.to?.name === statusName);
  if (!t) return false;
  await jira(`/issue/${key}/transitions`, {
    method: 'POST',
    body: JSON.stringify({ transition: { id: t.id } }),
  });
  return true;
}

async function linkBlocks(blockerKey, blockedKey) {
  await jira('/issueLink', {
    method: 'POST',
    body: JSON.stringify({
      type: { name: 'Blocks' },
      outwardIssue: { key: blockerKey },
      inwardIssue: { key: blockedKey },
    }),
  });
}

async function existingSeedCount() {
  // /search/jql has no total; count via a full page fetch instead.
  const page = await jira(
    `/search/jql?jql=${encodeURIComponent(`project = ${PROJECT} AND labels = ${SEED_LABEL}`)}&fields=summary&maxResults=100`
  );
  return (page.issues || []).length;
}

const BLOCKED_SUMMARIES = [
  'Checkout page fails when payment provider times out',
  'SSO login loop for enterprise tenants',
  'Mobile push notifications not delivered on Android 15',
  'CSV export truncates rows beyond 10k',
  'Search indexing stalls after bulk import',
  'Invoice PDF missing tax line for EU customers',
  'Webhook retries hammer partner endpoint',
  'Password reset emails land in spam for Outlook users',
  'Dashboard widgets fail to load on Safari',
  'API rate limit headers missing on v2 endpoints',
];

const BLOCKER_SUMMARIES = [
  'Payment provider sandbox credentials renewal',
  'Identity vendor SAML metadata update',
  'Firebase project migration to new org',
  'Data platform export service upgrade',
  'Email deliverability DNS audit',
];

const NEAR_DUE = [
  { summary: 'Release notes for v2.4 launch', offset: -3, priority: 'Highest' },
  { summary: 'Security patch for session fixation', offset: -2, priority: 'Highest' },
  { summary: 'Migrate billing cron to new scheduler', offset: -1, priority: 'High' },
  { summary: 'Fix flaky checkout e2e test in CI', offset: -1, priority: 'High' },
  { summary: 'Ship onboarding checklist v2', offset: 1, priority: 'High' },
  { summary: 'Update privacy policy page copy', offset: 1, priority: 'Medium' },
  { summary: 'Prepare demo environment for sales call', offset: 2, priority: 'High' },
  { summary: 'Patch XSS in comment rendering', offset: 2, priority: 'Highest' },
  { summary: 'Renew TLS certificate for staging', offset: 2, priority: 'Medium' },
  { summary: 'Finalize Q1 roadmap one-pager', offset: 2, priority: 'Medium' },
  { summary: 'Load test the new search cluster', offset: 2, priority: 'High' },
  { summary: 'Archive legacy reports module', offset: 3, priority: 'Low' },
];

const UNASSIGNED_SUMMARIES = [
  'Investigate slow query on orders table',
  'Add dark mode to settings page',
  'Document webhook payload examples',
  'Triage Sentry noise from mobile app',
  'Improve empty-state copy for reports',
  'Audit unused feature flags',
  'Spike: evaluate edge caching for assets',
  'Fix typo in billing email template',
  'Add keyboard shortcuts to board view',
  'Review accessibility of date picker',
  'Clean up stale S3 buckets',
  'Prototype bulk-edit for issue list',
];

const STALE_SUMMARIES = [
  'Refactor notification preferences service',
  'Migrate legacy auth tokens to new format',
  'Rework onboarding email sequence',
  'Optimize image pipeline for uploads',
  'Consolidate duplicate permission checks',
  'Upgrade charting library to v5',
  'Rebuild admin audit log viewer',
  'Split monolith reporting job',
  'Add retry logic to import workers',
  'Deprecate v1 REST endpoints',
  'Improve search relevance tuning',
  'Cache warming for product catalog',
  'Rework session storage to Redis',
  'Add audit trail to settings changes',
];

const HEALTHY = [
  { summary: 'Add saved filters to issue list', comments: ['Design approved, starting implementation.', 'First PR up for review.'] },
  { summary: 'Fix pagination off-by-one in API', comments: ['Reproduced locally.', 'Fix merged, verifying on staging.'] },
  { summary: 'Improve error messages for uploads', comments: ['Copy reviewed with support team.'] },
  { summary: 'Add CSV import validation report', comments: ['Parser done.', 'Report UI in progress.', 'Edge cases covered in tests.'] },
  { summary: 'Speed up dashboard first paint', comments: ['Profiling shows chart bundle is the bottleneck.', 'Lazy-loading charts now.'] },
  { summary: 'Add 2FA recovery codes', comments: ['Backend endpoints ready.', 'UI flow drafted.'] },
  { summary: 'Localize checkout to Bahasa Indonesia', comments: ['Strings extracted.', 'Translation review scheduled.'] },
  { summary: 'Fix timezone bug in reminders', comments: ['Root cause found: UTC offset on DST boundary.', 'Patch in review.'] },
  { summary: 'Add bulk assign to board', comments: ['API supports it already.', 'Frontend wiring underway.'] },
  { summary: 'Improve onboarding tour analytics', comments: ['Events defined with PM.'] },
  { summary: 'Add export to PDF for reports', comments: ['Renderer spike done.', 'Layout pass in progress.', 'Fonts embedded correctly now.'] },
  { summary: 'Harden rate limiting on login', comments: ['Limits tuned per endpoint.', 'Load test passed.'] },
];

async function main() {
  if (process.argv.includes('--repair')) {
    // Repair pass for an earlier seed run: unassign the issues that
    // Jira auto-assigned to the project lead.
    const page = await jira(
      `/search/jql?jql=${encodeURIComponent(`project = ${PROJECT} AND labels = seed-unassigned`)}&fields=summary,assignee&maxResults=100`
    );
    let fixed = 0;
    for (const issue of page.issues || []) {
      if (issue.fields?.assignee) {
        await unassign(issue.key);
        fixed++;
      }
    }
    console.log(`Repair complete: unassigned ${fixed} issue(s).`);
    return;
  }

  const existing = await existingSeedCount();
  if (existing >= 55 && !FORCE) {
    console.log(`Seed already present (${existing} issues with label ${SEED_LABEL}); skipping. Use --force to add more.`);
    return;
  }

  const counts = { Blocked: 0, 'Near-due': 0, Unassigned: 0, Stale: 0, Healthy: 0, Blockers: 0 };

  // Blockers first so blocked issues can link to them.
  const blockerKeys = [];
  for (const summary of BLOCKER_SUMMARIES) {
    const key = await createIssue({ summary, priority: 'High', laneTag: 'seed-blocker' });
    await assign(key);
    await transitionTo(key, 'In Progress');
    blockerKeys.push(key);
    counts.Blockers++;
  }

  for (let i = 0; i < BLOCKED_SUMMARIES.length; i++) {
    const key = await createIssue({
      summary: BLOCKED_SUMMARIES[i],
      priority: i % 3 === 0 ? 'Highest' : 'High',
      laneTag: 'seed-blocked',
    });
    await assign(key);
    if (i % 2 === 0) await transitionTo(key, 'In Progress');
    await linkBlocks(blockerKeys[i % blockerKeys.length], key);
    if (i % 3 === 0) await comment(key, 'Waiting on the blocking dependency — no ETA yet.');
    counts.Blocked++;
  }

  for (const item of NEAR_DUE) {
    const key = await createIssue({
      summary: item.summary,
      priority: item.priority,
      duedate: dateOffset(item.offset),
      laneTag: 'seed-near-due',
    });
    await assign(key);
    await transitionTo(key, 'In Progress');
    counts['Near-due']++;
  }

  for (let i = 0; i < UNASSIGNED_SUMMARIES.length; i++) {
    const key = await createIssue({
      summary: UNASSIGNED_SUMMARIES[i],
      priority: ['Medium', 'Low', 'High'][i % 3],
      duedate: i % 4 === 0 ? dateOffset(10) : null,
      laneTag: 'seed-unassigned',
    });
    await unassign(key);
    counts.Unassigned++;
  }

  for (let i = 0; i < STALE_SUMMARIES.length; i++) {
    const key = await createIssue({
      summary: STALE_SUMMARIES[i],
      priority: i % 4 === 0 ? 'High' : 'Medium',
      laneTag: 'seed-stale',
    });
    await assign(key);
    await transitionTo(key, 'In Progress');
    // Intentionally no comments: staleness accrues from the seed date.
    counts.Stale++;
  }

  for (let i = 0; i < HEALTHY.length; i++) {
    const key = await createIssue({
      summary: HEALTHY[i].summary,
      priority: ['Medium', 'High', 'Medium', 'Low'][i % 4],
      laneTag: 'seed-healthy',
    });
    await assign(key);
    await transitionTo(key, i % 3 === 0 ? 'In Review' : 'In Progress');
    for (const c of HEALTHY[i].comments) await comment(key, c);
    counts.Healthy++;
  }

  console.log('Seed complete:', JSON.stringify(counts));
  console.log(`Total created: ${Object.values(counts).reduce((a, b) => a + b, 0)}`);
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
