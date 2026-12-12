// Regression tests for Forge route construction (src/lib/jira.mjs).
//
// Bug fixed 2026-12-12: requestJson passed a pre-built "path?query"
// string as a single interpolation into the `route` tag —
// route`${path}` — which Forge rejects at runtime with
// "Disallowing path manipulation attempt", breaking both UI
// surfaces. Routes must be built with literal static paths and
// only dynamic values interpolated. These tests pin that the
// builders produce the exact request paths without throwing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchRoute, issueRoute, RADAR_FIELDS } from '../src/lib/jira.mjs';

const FIELDS = RADAR_FIELDS.join(',');

test('searchRoute builds the /search/jql path with encoded query', () => {
  const jql = 'project = "RADAR" AND statusCategory != Done ORDER BY updated DESC';
  const value = searchRoute({ jql, fields: FIELDS }).value;
  const url = new URL(value, 'https://example.atlassian.net');
  assert.equal(url.pathname, '/rest/api/3/search/jql');
  assert.equal(url.searchParams.get('jql'), jql);
  assert.equal(url.searchParams.get('fields'), FIELDS);
  assert.equal(url.searchParams.get('expand'), 'changelog');
  assert.equal(url.searchParams.get('maxResults'), '100');
  assert.equal(url.searchParams.get('nextPageToken'), null);
});

test('searchRoute carries nextPageToken when paginating', () => {
  const value = searchRoute({
    jql: 'statusCategory != Done',
    fields: FIELDS,
    nextPageToken: 'tok/en+with=specials',
  }).value;
  const url = new URL(value, 'https://example.atlassian.net');
  assert.equal(url.searchParams.get('nextPageToken'), 'tok/en+with=specials');
});

test('issueRoute builds the get-issue path with fields + changelog', () => {
  const value = issueRoute('RADAR-18', FIELDS).value;
  const url = new URL(value, 'https://example.atlassian.net');
  assert.equal(url.pathname, '/rest/api/3/issue/RADAR-18');
  assert.equal(url.searchParams.get('fields'), FIELDS);
  assert.equal(url.searchParams.get('expand'), 'changelog');
});
