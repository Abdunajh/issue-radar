// Unit tests for the Issue Radar scoring model (src/lib/scoring.mjs).
// Run: node --test test/
// Fixtures use a fixed "now" so every expectation is deterministic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeIssue,
  buildRadar,
  momentumFactor,
  dueFactor,
  cadenceDaysForStatus,
  scoreBand,
} from '../src/lib/scoring.mjs';

const NOW = new Date('2026-12-19T12:00:00Z');
const isoDaysAgo = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();

function baseIssue(overrides = {}) {
  return {
    key: 'RADAR-1',
    summary: 'Fixture issue',
    statusName: 'In Progress',
    statusCategoryKey: 'indeterminate',
    assigneeName: 'Freeaway Project',
    priorityName: 'Medium',
    created: isoDaysAgo(20),
    updated: isoDaysAgo(1),
    duedate: null,
    labels: [],
    blockedByUnresolved: false,
    statusChanges: [],
    comments: [],
    ...overrides,
  };
}

test('momentum factor: stalled = 2, decays toward 1', () => {
  assert.equal(momentumFactor(0), 2);
  assert.equal(momentumFactor(1), 1.5);
  assert.ok(Math.abs(momentumFactor(3) - 1.25) < 1e-9);
  assert.ok(momentumFactor(99) > 1 && momentumFactor(99) < 1.02);
});

test('due factor bands', () => {
  assert.equal(dueFactor(null), 1);
  assert.equal(dueFactor(-2), 1.5);
  assert.equal(dueFactor(2), 1.3);
  assert.equal(dueFactor(5), 1.15);
  assert.equal(dueFactor(30), 1);
});

test('cadence by status name', () => {
  assert.equal(cadenceDaysForStatus('In Progress'), 2);
  assert.equal(cadenceDaysForStatus('In Review'), 3);
  assert.equal(cadenceDaysForStatus('To Do'), 7);
  assert.equal(cadenceDaysForStatus('Blocked'), 1);
  assert.equal(cadenceDaysForStatus('Something Else'), 5);
});

test('score bands', () => {
  assert.equal(scoreBand(60), 'critical');
  assert.equal(scoreBand(30), 'high');
  assert.equal(scoreBand(12), 'medium');
  assert.equal(scoreBand(11.9), 'low');
});

test('stalled In Progress issue: exact score math', () => {
  // No events for 10 days, In Progress (cadence 2) → age ratio 5,
  // ageFactor 1 + min(5,4) = 5. activity7=0 → momentum 2. Medium → 1.
  // score = 2 × 5 × 1 × 10 = 100.
  const r = computeIssue(
    baseIssue({ statusChanges: [{ at: isoDaysAgo(10), from: 'To Do', to: 'In Progress' }] }),
    NOW
  );
  assert.equal(r.terms.activity7, 0);
  assert.equal(r.terms.momentumFactor, 2);
  assert.equal(r.terms.daysStale, 10);
  assert.equal(r.terms.ageFactor, 5);
  assert.equal(r.score, 100);
  assert.equal(r.band, 'critical');
  assert.equal(r.lane, 'Stale');
  assert.equal(r.workedExample, '2 × 5 × 1 × 10 = 100');
});

test('active healthy issue scores low and lands Healthy', () => {
  const r = computeIssue(
    baseIssue({
      statusChanges: [{ at: isoDaysAgo(1), from: 'To Do', to: 'In Progress' }],
      comments: [{ at: isoDaysAgo(1) }, { at: isoDaysAgo(0.5) }],
    }),
    NOW
  );
  assert.equal(r.terms.activity7, 3);
  assert.equal(r.lane, 'Healthy');
  // 1.25 (momentum) × 1.25 (age: 1 + 0.5d/2d) × 1 × 10 ≈ 15.6 —
  // the low end of the scale next to a stalled issue's 100.
  assert.ok(r.score < 20, `expected low-end score, got ${r.score}`);
});

test('blocked by unresolved link wins lane precedence over unassigned', () => {
  const r = computeIssue(
    baseIssue({ assigneeName: null, blockedByUnresolved: true, statusName: 'To Do' }),
    NOW
  );
  assert.equal(r.lane, 'Blocked');
  assert.ok(r.whatMovesScore.some((s) => s.includes('Blocked lane')));
});

test('blocked status name and blocked label both count', () => {
  assert.equal(computeIssue(baseIssue({ statusName: 'Blocked' }), NOW).lane, 'Blocked');
  assert.equal(computeIssue(baseIssue({ labels: ['blocked'] }), NOW).lane, 'Blocked');
});

test('near-due lane: due in 2 days, and overdue weight applies', () => {
  const dueSoon = computeIssue(baseIssue({ duedate: '2026-12-21' }), NOW);
  assert.equal(dueSoon.lane, 'Near-due');
  assert.equal(dueSoon.terms.dueFactor, 1.3);

  const overdue = computeIssue(
    baseIssue({ duedate: '2026-12-15', priorityName: 'Highest' }),
    NOW
  );
  assert.equal(overdue.lane, 'Near-due');
  assert.equal(overdue.terms.dueFactor, 1.5);
  assert.equal(overdue.terms.priorityWeight, 4.5); // 3 × 1.5
  assert.ok(overdue.whatMovesScore.some((s) => s.includes('Overdue')));
});

test('unassigned fresh issue lands Unassigned, not Stale', () => {
  const r = computeIssue(
    baseIssue({ assigneeName: null, created: isoDaysAgo(1), statusName: 'To Do' }),
    NOW
  );
  assert.equal(r.lane, 'Unassigned');
  assert.ok(r.whatMovesScore.some((s) => s.includes('Assigning an owner')));
});

test('To Do staleness uses the 7-day cadence', () => {
  // 14 days without progress in To Do → age ratio 14/7 = 2 → Stale,
  // ageFactor 1 + 2 = 3.
  const r = computeIssue(
    baseIssue({
      statusName: 'To Do',
      statusChanges: [{ at: isoDaysAgo(14), from: 'Backlog', to: 'To Do' }],
    }),
    NOW
  );
  assert.equal(r.terms.cadenceDays, 7);
  assert.equal(r.terms.ageFactor, 3);
  assert.equal(r.lane, 'Stale');
});

test('fresh overdue Highest issue is visible, not scored ~0', () => {
  // Created 1 hour ago, already overdue, Highest priority:
  // momentum 2 (no events yet) × ageFactor ~1 × weight 4.5 × 10 ≈ 90.
  const r = computeIssue(
    baseIssue({
      created: new Date(NOW.getTime() - 3600000).toISOString(),
      duedate: '2026-12-18',
      priorityName: 'Highest',
    }),
    NOW
  );
  assert.equal(r.lane, 'Near-due');
  assert.ok(r.score > 60, `expected critical-range score, got ${r.score}`);
  assert.equal(r.band, 'critical');
});

test('what-moves-the-score counterfactual is computed, not templated', () => {
  // To Do (cadence 7), last progress 14 days ago: activity7=0 → momentum 2,
  // ageFactor 1 + 14/7 = 3, Medium weight 1 → score 60. One event: 60 → 45.
  const r = computeIssue(
    baseIssue({
      statusName: 'To Do',
      statusChanges: [{ at: isoDaysAgo(14), from: 'Backlog', to: 'To Do' }],
    }),
    NOW
  );
  assert.equal(r.score, 60);
  assert.ok(r.whatMovesScore[0].includes('60 → 45'), r.whatMovesScore[0]);
});

test('action plans carry minute estimates', () => {
  const r = computeIssue(baseIssue({ blockedByUnresolved: true }), NOW);
  assert.equal(r.actionPlan.totalMinutes, 25);
  assert.ok(r.actionPlan.steps.length >= 3);
});

test('buildRadar: KPI + integrity self-check over a mixed board', () => {
  const issues = [
    baseIssue({ key: 'A-1', blockedByUnresolved: true }),
    baseIssue({ key: 'A-2', duedate: '2026-12-20' }),
    baseIssue({ key: 'A-3', assigneeName: null, created: isoDaysAgo(2) }),
    baseIssue({
      key: 'A-4',
      statusChanges: [{ at: isoDaysAgo(10), from: 'To Do', to: 'In Progress' }],
    }),
    baseIssue({
      key: 'A-5',
      statusChanges: [{ at: isoDaysAgo(1), from: 'To Do', to: 'In Progress' }],
      comments: [{ at: isoDaysAgo(1) }],
    }),
  ];
  const radar = buildRadar(issues, NOW);
  assert.equal(radar.kpi.openTotal, 5);
  assert.deepEqual(radar.kpi.laneCounts, {
    Blocked: 1,
    'Near-due': 1,
    Unassigned: 1,
    Stale: 1,
    Healthy: 1,
  });
  assert.equal(radar.integrity.laneSumEqualsOpenTotal, true);
  assert.equal(radar.integrity.scoresRecomputedMatch, true);
  assert.equal(radar.kpi.pctUnassigned, 20);
  assert.equal(radar.kpi.avgStaleDays, 10);
  // Sorted by score desc: A-2 (stalled 20d, due tomorrow, ×1.3) = 130 tops.
  assert.equal(radar.topRisks[0].key, 'A-2');
  assert.equal(radar.topRisks[0].score, 130);
});

test('buildRadar handles an empty board without NaN', () => {
  const radar = buildRadar([], NOW);
  assert.equal(radar.kpi.openTotal, 0);
  assert.equal(radar.kpi.pctUnassigned, 0);
  assert.equal(radar.kpi.avgStaleDays, 0);
  assert.equal(radar.integrity.laneSumEqualsOpenTotal, true);
});
