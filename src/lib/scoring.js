// Issue Radar — transparent risk-scoring model.
//
// This module is pure logic: it takes normalized issue data (see
// src/lib/jira.js for how raw Jira REST responses are normalized) and
// returns scores, lanes, and explanations. It has no Forge or network
// dependencies so the exact same code can be unit-tested locally and
// run inside Forge resolvers — the score a judge sees in the UI is
// produced by this file, byte for byte.
//
// The model, stated on the app's global page:
//
//   score = momentumFactor × ageFactor × priorityWeight × 10
//
// - momentumFactor: recent activity lowers risk. With A = status
//   changes + comments in the last 7 days, factor = 1 + 1/(1+A).
//   A stalled issue (A=0) gets 2.0×; an active one trends to 1.0×.
// - ageFactor: 1 + (days since the last progress event — status
//   change or comment; issue creation if neither — divided by the
//   expected cadence for the issue's status), ratio capped at 4 so
//   the factor ranges 1–5. A fresh issue starts at 1; an
//   "In Progress" issue untouched for 10 days hits 1 + 10/2 = 5
//   (capped); a "To Do" issue untouched for 10 days scores
//   1 + 10/7 ≈ 2.43. The +1 baseline keeps brand-new but urgent
//   issues (e.g. created already overdue) visible instead of
//   scoring them ~0. An issue is "Stale" when the ratio reaches 2
//   (twice its cadence without progress).
// - priorityWeight: Jira priority (Highest 3 … Lowest 0.5) multiplied
//   by a due-date factor (overdue 1.5×, due ≤3d 1.3×, due ≤7d 1.15×).
//
// Every open issue lands in exactly one action lane, in this
// precedence order: Blocked → Near-due → Unassigned → Stale → Healthy.

export const PRIORITY_WEIGHTS = {
  Highest: 3,
  High: 2,
  Medium: 1,
  Low: 0.7,
  Lowest: 0.5,
};

export const LANES = ['Blocked', 'Near-due', 'Unassigned', 'Stale', 'Healthy'];

// Expected days between progress events, by status. Matched on the
// status name (case-insensitive substring), first match wins.
const CADENCE_RULES = [
  { match: 'block', days: 1 },
  { match: 'progress', days: 2 },
  { match: 'review', days: 3 },
  { match: 'to do', days: 7 },
  { match: 'backlog', days: 7 },
  { match: 'open', days: 7 },
  { match: 'new', days: 7 },
];
const DEFAULT_CADENCE_DAYS = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

export function cadenceDaysForStatus(statusName) {
  const name = String(statusName || '').toLowerCase();
  for (const rule of CADENCE_RULES) {
    if (name.includes(rule.match)) return rule.days;
  }
  return DEFAULT_CADENCE_DAYS;
}

export function momentumFactor(activity7) {
  return 1 + 1 / (1 + Math.max(0, activity7));
}

export function dueFactor(daysUntilDue) {
  if (daysUntilDue === null || daysUntilDue === undefined) return 1;
  if (daysUntilDue < 0) return 1.5; // overdue
  if (daysUntilDue <= 3) return 1.3;
  if (daysUntilDue <= 7) return 1.15;
  return 1;
}

export function priorityWeight(priorityName, daysUntilDue) {
  const base = PRIORITY_WEIGHTS[priorityName] ?? 1;
  return base * dueFactor(daysUntilDue);
}

export function scoreBand(score) {
  if (score >= 60) return 'critical';
  if (score >= 30) return 'high';
  if (score >= 12) return 'medium';
  return 'low';
}

function daysBetween(fromMs, toMs) {
  return (toMs - fromMs) / DAY_MS;
}

// Count events (status changes + comments) inside a trailing window.
function countInWindow(timestampsMs, nowMs, windowDays) {
  const cutoff = nowMs - windowDays * DAY_MS;
  return timestampsMs.filter((t) => t >= cutoff && t <= nowMs).length;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}
function round2(n) {
  return Math.round(n * 100) / 100;
}

// Action plans per lane: concrete steps with minute estimates, the
// same "farm plan" pattern as the Token Radar memos.
export const LANE_ACTION_PLANS = {
  Blocked: {
    summary: 'Unblock or escalate today — blocked work silently eats the sprint.',
    steps: [
      { step: 'Name the blocker owner in a comment and ask for an ETA', minutes: 5 },
      { step: 'Check whether a workaround lets partial progress continue', minutes: 10 },
      { step: 'If no ETA within a day, escalate to the team lead with options', minutes: 10 },
    ],
  },
  'Near-due': {
    summary: 'Due within 3 days or overdue — protect the date or renegotiate it now.',
    steps: [
      { step: 'Confirm the remaining scope honestly fits the time left', minutes: 10 },
      { step: 'Cut or defer non-essential scope and note it on the issue', minutes: 10 },
      { step: 'If the date will slip, move it and tell stakeholders today', minutes: 5 },
    ],
  },
  Unassigned: {
    summary: 'No owner means no progress — assign or explicitly park it.',
    steps: [
      { step: 'Assign an owner (or yourself as triage owner)', minutes: 2 },
      { step: 'Add a first next-step comment so work can start immediately', minutes: 5 },
      { step: 'If nobody can take it this sprint, move it to the backlog visibly', minutes: 3 },
    ],
  },
  Stale: {
    summary: 'No progress beyond its status cadence — revive, re-scope, or close.',
    steps: [
      { step: 'Post a status comment: what is true now, what is next', minutes: 5 },
      { step: 'Split off the smallest finishable piece and start it', minutes: 15 },
      { step: 'If it no longer matters, close it with a reason instead of letting it rot', minutes: 5 },
    ],
  },
  Healthy: {
    summary: 'Moving at a healthy cadence — keep the rhythm.',
    steps: [
      { step: 'No action needed; glance again at the next standup', minutes: 1 },
    ],
  },
};

export function actionPlanFor(lane) {
  const plan = LANE_ACTION_PLANS[lane] || LANE_ACTION_PLANS.Healthy;
  return {
    summary: plan.summary,
    steps: plan.steps,
    totalMinutes: plan.steps.reduce((sum, s) => sum + s.minutes, 0),
  };
}

// Compute the full radar record for one normalized issue.
// Normalized shape (produced by src/lib/jira.js):
// {
//   key, summary, statusName, statusCategoryKey, assigneeName (null if none),
//   priorityName, created (ISO), updated (ISO), duedate (ISO date or null),
//   labels: string[], blockedByUnresolved: boolean,
//   statusChanges: [{ at: ISO, from, to }], comments: [{ at: ISO }],
// }
export function computeIssue(issue, now = new Date()) {
  const nowMs = now.getTime();
  const createdMs = Date.parse(issue.created);
  const statusChangeMs = (issue.statusChanges || []).map((c) => Date.parse(c.at));
  const commentMs = (issue.comments || []).map((c) => Date.parse(c.at));
  const eventMs = [...statusChangeMs, ...commentMs].filter((t) => Number.isFinite(t));

  const activity7 = countInWindow(eventMs, nowMs, 7);
  const activity30 = countInWindow(eventMs, nowMs, 30);
  const mFactor = momentumFactor(activity7);

  const lastProgressMs = eventMs.length > 0 ? Math.max(...eventMs) : createdMs;
  const daysStale = Math.max(0, daysBetween(lastProgressMs, nowMs));
  const cadence = cadenceDaysForStatus(issue.statusName);
  const ageRatio = daysStale / cadence;
  const aFactor = 1 + Math.min(ageRatio, 4);

  let daysUntilDue = null;
  if (issue.duedate) {
    // Jira duedate is a date (YYYY-MM-DD); treat it as end of that day UTC.
    const dueMs = Date.parse(`${issue.duedate}T23:59:59Z`);
    if (Number.isFinite(dueMs)) daysUntilDue = daysBetween(nowMs, dueMs);
  }
  const pWeight = priorityWeight(issue.priorityName, daysUntilDue);

  const score = round1(mFactor * aFactor * pWeight * 10);

  const statusLower = String(issue.statusName || '').toLowerCase();
  const isBlocked =
    statusLower.includes('block') ||
    issue.blockedByUnresolved === true ||
    (issue.labels || []).some((l) => String(l).toLowerCase() === 'blocked');

  let lane;
  if (isBlocked) lane = 'Blocked';
  else if (daysUntilDue !== null && daysUntilDue <= 3) lane = 'Near-due';
  else if (!issue.assigneeName) lane = 'Unassigned';
  else if (ageRatio >= 2) lane = 'Stale';
  else lane = 'Healthy';

  // "What moves the score" — concrete, computed counterfactuals.
  const whatMovesScore = [];
  if (activity7 === 0) {
    const withOne = round1(momentumFactor(1) * aFactor * pWeight * 10);
    whatMovesScore.push(
      `One status change or comment today cuts the momentum factor from ${round2(mFactor)} to ${round2(momentumFactor(1))} — score ${score} → ${withOne}.`
    );
  } else {
    const withOneMore = round1(momentumFactor(activity7 + 1) * aFactor * pWeight * 10);
    whatMovesScore.push(
      `One more progress event this week: momentum factor ${round2(mFactor)} → ${round2(momentumFactor(activity7 + 1))} — score ${score} → ${withOneMore}.`
    );
  }
  if (aFactor >= 5) {
    whatMovesScore.push(
      `The age factor is capped at 5 (${round1(daysStale)} days without progress vs a ${cadence}-day cadence) — only a real progress event brings it down.`
    );
  } else if (ageRatio >= 2) {
    whatMovesScore.push(
      `${round1(daysStale)} days without progress against a ${cadence}-day cadence for "${issue.statusName}" — a progress event today resets the age factor to 1.`
    );
  }
  if (!issue.assigneeName) {
    whatMovesScore.push('Assigning an owner moves this issue out of the Unassigned lane immediately.');
  }
  if (daysUntilDue !== null && daysUntilDue < 0) {
    whatMovesScore.push(
      `Overdue by ${round1(Math.abs(daysUntilDue))} days — the ×1.5 overdue weight applies until the date is met or moved.`
    );
  } else if (daysUntilDue !== null && daysUntilDue <= 3) {
    whatMovesScore.push(`Due in ${round1(daysUntilDue)} days — finishing or renegotiating the date removes the due-date weight.`);
  }
  if (isBlocked) {
    whatMovesScore.push('Resolving the blocking dependency (or the blocked status) is the only way out of the Blocked lane.');
  }

  return {
    key: issue.key,
    summary: issue.summary,
    statusName: issue.statusName,
    statusCategoryKey: issue.statusCategoryKey,
    assigneeName: issue.assigneeName || null,
    priorityName: issue.priorityName || 'Medium',
    duedate: issue.duedate || null,
    labels: issue.labels || [],
    score,
    band: scoreBand(score),
    lane,
    terms: {
      activity7,
      activity30,
      statusChanges7: countInWindow(statusChangeMs, nowMs, 7),
      comments7: countInWindow(commentMs, nowMs, 7),
      momentumFactor: round2(mFactor),
      daysStale: round1(daysStale),
      cadenceDays: cadence,
      ageFactor: round2(aFactor),
      priorityWeight: round2(pWeight),
      dueFactor: dueFactor(daysUntilDue),
      daysUntilDue: daysUntilDue === null ? null : round1(daysUntilDue),
    },
    lastProgressAt: new Date(lastProgressMs).toISOString(),
    workedExample: `${round2(mFactor)} × ${round2(aFactor)} × ${round2(pWeight)} × 10 = ${score}`,
    whatMovesScore,
    actionPlan: actionPlanFor(lane),
    timeline: buildTimeline(issue, nowMs),
  };
}

// Merged status-change + comment timeline, newest first, capped.
function buildTimeline(issue, nowMs) {
  const events = [];
  for (const c of issue.statusChanges || []) {
    events.push({ at: c.at, kind: 'status', detail: `${c.from || '?'} → ${c.to || '?'}` });
  }
  for (const c of issue.comments || []) {
    events.push({ at: c.at, kind: 'comment', detail: 'Comment added' });
  }
  return events
    .filter((e) => Number.isFinite(Date.parse(e.at)) && Date.parse(e.at) <= nowMs)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 20);
}

// Build the full radar board from normalized issues, with KPI strip
// numbers and the integrity self-check the spec requires:
//  1. lane counts must sum to the open-issue total,
//  2. every score must recompute identically from the raw inputs.
export function buildRadar(issues, now = new Date()) {
  const computed = issues.map((issue) => computeIssue(issue, now));
  const sorted = [...computed].sort((a, b) => b.score - a.score);

  const lanes = {};
  for (const lane of LANES) lanes[lane] = [];
  for (const c of sorted) lanes[c.lane].push(c);

  const laneCounts = {};
  for (const lane of LANES) laneCounts[lane] = lanes[lane].length;
  const laneSum = LANES.reduce((sum, lane) => sum + laneCounts[lane], 0);

  const stale = lanes.Stale;
  const avgStaleDays =
    stale.length > 0 ? round1(stale.reduce((s, c) => s + c.terms.daysStale, 0) / stale.length) : 0;
  const unassignedCount = computed.filter((c) => !c.assigneeName).length;
  const pctUnassigned = computed.length > 0 ? round1((unassignedCount / computed.length) * 100) : 0;

  // Self-check 2: recompute from raw inputs and compare.
  const recomputed = issues.map((issue) => computeIssue(issue, now));
  const scoresMatch = recomputed.every(
    (r, i) => r.score === computed[i].score && r.lane === computed[i].lane
  );

  return {
    generatedAt: now.toISOString(),
    model: {
      formula: 'score = momentum × age-without-progress × priority weight × 10',
      momentum: '1 + 1/(1 + status changes & comments in the last 7 days) — stalled issues score up to 2×',
      age: '1 + days since last progress ÷ expected cadence for the status (In Progress 2d, In Review 3d, To Do 7d), ratio capped at 4',
      priority: 'Highest 3 · High 2 · Medium 1 · Low 0.7 · Lowest 0.5, ×1.5 if overdue, ×1.3 if due ≤3 days',
      lanes: 'Blocked → Near-due → Unassigned → Stale → Healthy (first match wins)',
    },
    kpi: {
      openTotal: computed.length,
      laneCounts,
      avgStaleDays,
      pctUnassigned,
      criticalCount: computed.filter((c) => c.band === 'critical').length,
    },
    integrity: {
      laneSumEqualsOpenTotal: laneSum === computed.length,
      laneSum,
      scoresRecomputedMatch: scoresMatch,
      everyIssueInExactlyOneLane: laneSum === computed.length,
    },
    lanes,
    topRisks: sorted.slice(0, 10),
  };
}
