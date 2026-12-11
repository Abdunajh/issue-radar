import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  ErrorMessage,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Issue Radar — global page.
// One dense board: the transparent risk model stated up top, a KPI
// strip, an integrity self-check strip, then one tab per action lane
// with a table of issues. Clicking an issue opens its detail view:
// score breakdown per term, what would move the score, momentum
// history, and the lane's action plan.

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

const LANES = ['Blocked', 'Near-due', 'Unassigned', 'Stale', 'Healthy'];

function LaneTable({ issues, onSelect }) {
  if (!issues || issues.length === 0) {
    return <Text>No issues in this lane. 🎉</Text>;
  }
  const head = {
    cells: [
      { key: 'issue', content: 'Issue' },
      { key: 'summary', content: 'Summary' },
      { key: 'score', content: 'Risk score' },
      { key: 'band', content: 'Band' },
      { key: 'stale', content: 'Days w/o progress' },
      { key: 'assignee', content: 'Assignee' },
      { key: 'priority', content: 'Priority' },
      { key: 'due', content: 'Due' },
    ],
  };
  const rows = issues.map((issue) => ({
    key: issue.key,
    cells: [
      {
        key: 'issue',
        content: (
          <Button appearance="subtle" onClick={() => onSelect(issue.key)}>
            {issue.key}
          </Button>
        ),
      },
      { key: 'summary', content: issue.summary },
      { key: 'score', content: String(issue.score) },
      {
        key: 'band',
        content: <Lozenge appearance={BAND_APPEARANCE[issue.band]}>{issue.band}</Lozenge>,
      },
      { key: 'stale', content: String(issue.terms.daysStale) },
      { key: 'assignee', content: issue.assigneeName || 'Unassigned' },
      { key: 'priority', content: issue.priorityName },
      { key: 'due', content: issue.duedate || '—' },
    ],
  }));
  return <DynamicTable head={head} rows={rows} />;
}

function TermRow({ label, value, note }) {
  return (
    <Inline space="space.100" alignBlock="center">
      <Box xcss={{ minWidth: '180px' }}>
        <Strong>{label}</Strong>
      </Box>
      <Text>{value}</Text>
      <Text>{note}</Text>
    </Inline>
  );
}

function IssueDetail({ detail, onBack }) {
  const t = detail.terms;
  return (
    <Stack space="space.200">
      <Button appearance="subtle" onClick={onBack}>
        ← Back to board
      </Button>
      <Stack space="space.050">
        <Heading size="medium">
          {detail.key} — {detail.summary}
        </Heading>
        <Inline space="space.100">
          <Lozenge appearance={LANE_APPEARANCE[detail.lane]}>{detail.lane}</Lozenge>
          <Lozenge appearance={BAND_APPEARANCE[detail.band]}>{detail.band}</Lozenge>
          <Text>
            Status: {detail.statusName} · Assignee: {detail.assigneeName || 'Unassigned'} ·
            Priority: {detail.priorityName}
            {detail.duedate ? ` · Due: ${detail.duedate}` : ''}
          </Text>
        </Inline>
      </Stack>

      <Stack space="space.050">
        <Heading size="small">Risk score: {String(detail.score)}</Heading>
        <Text>Worked example — {detail.workedExample}</Text>
        <TermRow
          label="Momentum"
          value={String(t.momentumFactor)}
          note={`${t.activity7} progress events in 7 days (${t.statusChanges7} status changes, ${t.comments7} comments); ${t.activity30} in 30 days`}
        />
        <TermRow
          label="Age without progress"
          value={String(t.ageFactor)}
          note={`${t.daysStale} days since last progress ÷ ${t.cadenceDays}-day cadence for "${detail.statusName}" (capped at 5)`}
        />
        <TermRow
          label="Priority weight"
          value={String(t.priorityWeight)}
          note={`${detail.priorityName} priority${t.dueFactor !== 1 ? ` × ${t.dueFactor} due-date factor` : ''}`}
        />
        <Text>Last progress: {detail.lastProgressAt.slice(0, 10)}</Text>
      </Stack>

      <Stack space="space.050">
        <Heading size="small">What moves the score</Heading>
        {detail.whatMovesScore.map((line, i) => (
          <Text key={i}>• {line}</Text>
        ))}
      </Stack>

      <Stack space="space.050">
        <Heading size="small">
          Action plan — {detail.lane} lane (≈{String(detail.actionPlan.totalMinutes)} min)
        </Heading>
        <Text>{detail.actionPlan.summary}</Text>
        {detail.actionPlan.steps.map((s, i) => (
          <Text key={i}>
            {i + 1}. {s.step} (~{s.minutes} min)
          </Text>
        ))}
      </Stack>

      <Stack space="space.050">
        <Heading size="small">Momentum history</Heading>
        {detail.timeline.length === 0 ? (
          <Text>No status changes or comments recorded yet.</Text>
        ) : (
          detail.timeline.map((e, i) => (
            <Text key={i}>
              {e.at.slice(0, 10)} — {e.kind === 'status' ? `Status: ${e.detail}` : e.detail}
            </Text>
          ))
        )}
      </Stack>
    </Stack>
  );
}

const App = () => {
  const [radar, setRadar] = useState(null);
  const [error, setError] = useState(null);
  const [projectInput, setProjectInput] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback((projectKey) => {
    setError(null);
    setRadar(null);
    invoke('getRadar', { projectKey: projectKey || '' })
      .then(setRadar)
      .catch((err) => setError(String(err)));
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const openDetail = (issueKey) => {
    setDetailLoading(true);
    invoke('getIssueDetail', { issueKey })
      .then((d) => {
        setDetail(d);
        setDetailLoading(false);
      })
      .catch((err) => {
        setError(String(err));
        setDetailLoading(false);
      });
  };

  if (detailLoading) {
    return (
      <Stack space="space.100">
        <Heading size="medium">Issue Radar</Heading>
        <Spinner size="medium" />
        <Text>Loading issue detail…</Text>
      </Stack>
    );
  }

  if (detail) {
    return <IssueDetail detail={detail} onBack={() => setDetail(null)} />;
  }

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="large">Issue Radar</Heading>
        <Text>
          Every open issue scored by one transparent model — no black box:{' '}
          <Strong>score = momentum × age-without-progress × priority weight × 10</Strong>
        </Text>
        {radar && (
          <Stack space="space.025">
            <Text>• Momentum: {radar.model.momentum}</Text>
            <Text>• Age: {radar.model.age}</Text>
            <Text>• Priority: {radar.model.priority}</Text>
            <Text>• Lanes: {radar.model.lanes}</Text>
          </Stack>
        )}
      </Stack>

      <Inline space="space.100" alignBlock="end">
        <Textfield
          name="projectKey"
          label="Project key (optional)"
          placeholder="e.g. RADAR — blank = all projects"
          value={projectInput}
          onChange={(e) => setProjectInput(e.target.value)}
        />
        <Button appearance="primary" onClick={() => load(projectInput.trim())}>
          Refresh board
        </Button>
      </Inline>

      {error && <ErrorMessage>Could not load the radar board: {error}</ErrorMessage>}

      {!radar && !error && (
        <Stack space="space.100">
          <Spinner size="medium" />
          <Text>Scanning open issues…</Text>
        </Stack>
      )}

      {radar && radar.kpi.openTotal === 0 && (
        <EmptyState
          header="No open issues"
          description="Issue Radar scores open Jira issues. Create or reopen an issue, then refresh the board."
        />
      )}

      {radar && radar.kpi.openTotal > 0 && (
        <Stack space="space.200">
          <Inline space="space.200" shouldWrap>
            <Box>
              <Text>
                <Strong>{String(radar.kpi.openTotal)}</Strong> open issues
              </Text>
            </Box>
            {LANES.map((lane) => (
              <Inline key={lane} space="space.050" alignBlock="center">
                <Lozenge appearance={LANE_APPEARANCE[lane]}>{lane}</Lozenge>
                <Text>{String(radar.kpi.laneCounts[lane])}</Text>
              </Inline>
            ))}
            <Box>
              <Text>
                Avg stale age <Strong>{String(radar.kpi.avgStaleDays)}d</Strong>
              </Text>
            </Box>
            <Box>
              <Text>
                <Strong>{String(radar.kpi.pctUnassigned)}%</Strong> unassigned
              </Text>
            </Box>
            <Box>
              <Text>
                <Strong>{String(radar.kpi.criticalCount)}</Strong> critical
              </Text>
            </Box>
          </Inline>

          <SectionMessage
            appearance={
              radar.integrity.laneSumEqualsOpenTotal && radar.integrity.scoresRecomputedMatch
                ? 'success'
                : 'warning'
            }
            title="Integrity self-check"
          >
            <Text>
              Lane counts sum to {String(radar.integrity.laneSum)} of{' '}
              {String(radar.kpi.openTotal)} open issues{' '}
              {radar.integrity.laneSumEqualsOpenTotal ? '✓' : '✗'} · Scores recomputed from raw
              Jira data match {radar.integrity.scoresRecomputedMatch ? '✓' : '✗'} · Generated{' '}
              {radar.generatedAt.slice(0, 19).replace('T', ' ')} UTC
              {radar.truncated ? ' · Board capped at 300 issues (most recently updated)' : ''}
            </Text>
          </SectionMessage>

          <Tabs id="radar-lanes">
            <TabList>
              {LANES.map((lane) => (
                <Tab key={lane}>
                  {lane} ({radar.kpi.laneCounts[lane]})
                </Tab>
              ))}
            </TabList>
            {LANES.map((lane) => (
              <TabPanel key={lane}>
                <Stack space="space.150">
                  {radar.lanes[lane].length > 0 && (
                    <Text>
                      <Strong>Action plan:</Strong> {radar.lanes[lane][0].actionPlan.summary} (≈
                      {String(radar.lanes[lane][0].actionPlan.totalMinutes)} min per issue)
                    </Text>
                  )}
                  <LaneTable issues={radar.lanes[lane]} onSelect={openDetail} />
                </Stack>
              </TabPanel>
            ))}
          </Tabs>
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
