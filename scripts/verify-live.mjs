// Headless verification: run the app's own normalization + scoring
// code against live Jira REST data (same requests the resolvers make)
// and print the board summary. This proves the data path end-to-end
// without a browser; the Forge resolvers call the identical functions.
import { normalizeIssue, RADAR_FIELDS } from '../src/lib/jira.js';
import { buildRadar } from '../src/lib/scoring.js';

const BASE = process.env.JIRA_BASE_URL || 'https://projectfreeaway.atlassian.net';
const AUTH =
  'Basic ' +
  Buffer.from(`${process.env.ATLASSIAN_EMAIL}:${process.env.ATLASSIAN_API_TOKEN}`).toString('base64');
const PROJECT = process.env.PROJECT_KEY || 'RADAR';

const params = new URLSearchParams({
  jql: `project = "${PROJECT}" AND statusCategory != Done ORDER BY updated DESC`,
  fields: RADAR_FIELDS.join(','),
  expand: 'changelog',
  maxResults: '100',
});
const res = await fetch(`${BASE}/rest/api/3/search/jql?${params}`, {
  headers: { Authorization: AUTH, Accept: 'application/json' },
});
if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
const data = await res.json();
const issues = (data.issues || []).map(normalizeIssue);
const radar = buildRadar(issues, new Date());

console.log(`Open issues fetched: ${issues.length}`);
console.log('KPI:', JSON.stringify(radar.kpi));
console.log('Integrity:', JSON.stringify(radar.integrity));
console.log('Top 5 risks:');
for (const c of radar.topRisks.slice(0, 5)) {
  console.log(`  ${c.key} score=${c.score} lane=${c.lane} band=${c.band} — ${c.summary}`);
}
const sample = radar.topRisks[0];
console.log('Sample worked example:', sample.key, sample.workedExample);
console.log('Sample what-moves-the-score:', sample.whatMovesScore[0]);
