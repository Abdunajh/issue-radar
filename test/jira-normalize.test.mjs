// Unit tests for Jira response normalization (src/lib/jira.mjs).
// Fixtures mirror the live /search/jql response shape verified
// against projectfreeaway.atlassian.net on 2026-12-11.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIssue } from '../src/lib/jira.mjs';

function rawIssue(overrides = {}) {
  return {
    key: 'RADAR-9',
    fields: {
      summary: 'Fixture',
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      assignee: { displayName: 'Freeaway Project' },
      priority: { name: 'High' },
      created: '2026-12-01T00:00:00.000+0000',
      updated: '2026-12-10T00:00:00.000+0000',
      duedate: '2026-12-20',
      labels: ['issue-radar-seed'],
      issuelinks: [],
      comment: { total: 1, comments: [{ created: '2026-12-09T00:00:00.000+0000' }] },
    },
    changelog: {
      histories: [
        {
          created: '2026-12-05T00:00:00.000+0000',
          items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }],
        },
        {
          created: '2026-12-06T00:00:00.000+0000',
          items: [{ field: 'assignee', fromString: '', toString: 'Freeaway Project' }],
        },
      ],
    },
    ...overrides,
  };
}

test('normalizeIssue parses status changes, comments, and core fields', () => {
  const n = normalizeIssue(rawIssue());
  assert.equal(n.key, 'RADAR-9');
  assert.equal(n.statusName, 'In Progress');
  assert.equal(n.assigneeName, 'Freeaway Project');
  assert.equal(n.statusChanges.length, 1); // assignee change excluded
  assert.equal(n.statusChanges[0].to, 'In Progress');
  assert.equal(n.comments.length, 1);
  assert.equal(n.blockedByUnresolved, false);
});

test('blocked-by: blocker appears as outwardIssue on the blocked issue', () => {
  const raw = rawIssue();
  raw.fields.issuelinks = [
    {
      type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
      outwardIssue: {
        key: 'RADAR-2',
        fields: { status: { statusCategory: { key: 'indeterminate' } } },
      },
    },
  ];
  assert.equal(normalizeIssue(raw).blockedByUnresolved, true);
});

test('a Done blocker does not block; inwardIssue (issues I block) does not block me', () => {
  const doneBlocker = rawIssue();
  doneBlocker.fields.issuelinks = [
    {
      type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
      outwardIssue: { key: 'RADAR-3', fields: { status: { statusCategory: { key: 'done' } } } },
    },
  ];
  assert.equal(normalizeIssue(doneBlocker).blockedByUnresolved, false);

  const iAmBlocker = rawIssue();
  iAmBlocker.fields.issuelinks = [
    {
      type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
      inwardIssue: { key: 'RADAR-4', fields: { status: { statusCategory: { key: 'new' } } } },
    },
  ];
  assert.equal(normalizeIssue(iAmBlocker).blockedByUnresolved, false);
});

test('unassigned and missing comment block normalize safely', () => {
  const raw = rawIssue();
  raw.fields.assignee = null;
  delete raw.fields.comment;
  const n = normalizeIssue(raw);
  assert.equal(n.assigneeName, null);
  assert.deepEqual(n.comments, []);
});
