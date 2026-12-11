import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  ErrorMessage,
  Heading,
  Inline,
  Lozenge,
  Spinner,
  Stack,
  Strong,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Issue Radar — issue panel.
// Compact risk record for the issue being viewed: score, lane, the
// three model terms, what would move the score, and the action plan.
// Same scoring code as the global board (src/lib/scoring.js), so the
// panel and the board can never disagree.

const LANE_APPEARANCE = {
  Blocked: 'removed',
  'Near-due': 'moved',
  Unassigned: 'new',
  Stale: 'inprogress',
  Healthy: 'success',
};

const BAND_APPEARANCE = {
  critical: 'removed',
  high: 'moved',
  medium: 'inprogress',
  low: 'success',
};

const App = () => {
  const [risk, setRisk] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('getIssueRisk')
      .then(setRisk)
      .catch((err) => setError(String(err)));
  }, []);

  if (error) {
    return (
      <Stack space="space.100">
        <Heading size="small">Issue Radar</Heading>
        <ErrorMessage>Could not score this issue: {error}</ErrorMessage>
      </Stack>
    );
  }

  if (!risk) {
    return (
      <Stack space="space.100">
        <Heading size="small">Issue Radar</Heading>
        <Spinner size="small" />
        <Text>Scoring this issue…</Text>
      </Stack>
    );
  }

  const t = risk.terms;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Heading size="small">Risk score: {String(risk.score)}</Heading>
        <Lozenge appearance={BAND_APPEARANCE[risk.band]}>{risk.band}</Lozenge>
        <Lozenge appearance={LANE_APPEARANCE[risk.lane]}>{risk.lane}</Lozenge>
      </Inline>

      <Stack space="space.025">
        <Text>
          <Strong>Momentum {String(t.momentumFactor)}</Strong> — {t.activity7} progress events
          in 7 days
        </Text>
        <Text>
          <Strong>Age {String(t.ageFactor)}</Strong> — {t.daysStale} days without progress (
          {t.cadenceDays}-day cadence)
        </Text>
        <Text>
          <Strong>Priority weight {String(t.priorityWeight)}</Strong> — {risk.priorityName}
          {t.dueFactor !== 1 ? ` × ${t.dueFactor} due-date factor` : ''}
        </Text>
        <Text>Worked example: {risk.workedExample}</Text>
      </Stack>

      <Stack space="space.025">
        <Heading size="xsmall">What moves the score</Heading>
        {risk.whatMovesScore.map((line, i) => (
          <Text key={i}>• {line}</Text>
        ))}
      </Stack>

      <Stack space="space.025">
        <Heading size="xsmall">
          Action plan (≈{String(risk.actionPlan.totalMinutes)} min)
        </Heading>
        {risk.actionPlan.steps.map((s, i) => (
          <Text key={i}>
            {i + 1}. {s.step} (~{s.minutes} min)
          </Text>
        ))}
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
