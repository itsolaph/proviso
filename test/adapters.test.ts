import { describe, expect, it } from 'vitest';
import { adfLinks, adfParagraphs, adfToText } from '../src/jira/adf';
import { confluencePageIdFromUrl, pagesFromRemoteLinks, parseIssue } from '../src/jira/issue-parse';
import { JiraClient } from '../src/jira/client';
import { ConfluenceClient, pageUrl, pageVersionUrl } from '../src/confluence/client';
import { ProductHttpError, expectJson } from '../src/forge/http';
import { findGateRule, installGate, planGate, WorkflowReadResponse } from '../src/jira/workflow';
import { chunk } from '../src/forge/queue';
import { labelEventRelevant, pageIdFromEvent, shouldCheckOnUpdate } from '../src/events/filters';
import { FakeHttp, response } from './fake-http';

const ADF = {
  type: 'doc',
  version: 1,
  content: [
    { type: 'heading', content: [{ type: 'text', text: 'Plan' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Log the ' },
        { type: 'text', text: 'card', marks: [{ type: 'link', attrs: { href: 'https://x.atlassian.net/wiki/spaces/TW/pages/123/ADR' } }] },
        { type: 'hardBreak' },
        { type: 'mention', attrs: { text: '@Alex' } },
        { type: 'emoji', attrs: { shortName: ':smile:' } },
        { type: 'status', attrs: { text: 'DONE' } },
      ],
    },
    { type: 'blockCard', attrs: { url: 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=456' } },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] }] }] },
  ],
};

describe('ADF', () => {
  it('flattens to text', () => {
    const t = adfToText(ADF);
    expect(t).toContain('Plan\nLog the card\n@Alex:smile:DONE');
    expect(t).toContain('pageId=456');
    expect(adfToText('plain')).toBe('plain');
    expect(adfToText(null)).toBe('');
    expect(adfToText(ADF, 5)).toHaveLength(5);
  });
  it('collects links', () => {
    expect(adfLinks(ADF)).toEqual(['https://x.atlassian.net/wiki/spaces/TW/pages/123/ADR', 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=456']);
    expect(adfLinks(null)).toEqual([]);
  });
  it('builds paragraphs', () => {
    expect(adfParagraphs('a', '')).toEqual({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }, { type: 'paragraph', content: [] }] });
  });
});

describe('issue parsing', () => {
  it('extracts page ids from URLs and remote links', () => {
    expect(confluencePageIdFromUrl('https://s.atlassian.net/wiki/spaces/TW/pages/98765/Title')).toBe('98765');
    expect(confluencePageIdFromUrl('https://s.atlassian.net/wiki/spaces/TW/pages/edit-v2/555')).toBe('555');
    expect(confluencePageIdFromUrl('appId=abc&pageId=42')).toBe('42');
    expect(confluencePageIdFromUrl('https://example.com')).toBeNull();
    expect(confluencePageIdFromUrl(undefined)).toBeNull();
    expect(pagesFromRemoteLinks('nope')).toEqual([]);
    expect(
      pagesFromRemoteLinks([
        { globalId: 'appId=1&pageId=7', object: { url: 'u', title: 'ADR-7' } },
        { object: { url: 'https://s/wiki/spaces/A/pages/7' } },
        { object: { url: 'https://github.com/x' } },
      ]),
    ).toEqual([{ id: '7', title: 'ADR-7', url: 'u' }]);
  });

  it('builds a snapshot with links, components and labels', () => {
    const parsed = parseIssue(
      {
        id: '10001',
        key: 'PAY-1',
        fields: {
          summary: 'Log card',
          description: ADF,
          components: [{ name: 'payments-api' }, {}],
          labels: ['pii'],
          project: { key: 'PAY' },
          issuetype: { name: 'Task' },
          status: { name: 'To Do' },
          issuelinks: [
            { type: { outward: 'blocks', inward: 'is blocked by' }, outwardIssue: { key: 'PAY-2', fields: { summary: 'Other' } } },
            { type: { inward: 'is blocked by' }, inwardIssue: { key: 'PAY-3' } },
            { type: {} },
          ],
        },
      },
      [{ object: { url: 'https://s/wiki/spaces/A/pages/999/X', title: 'ADR-12' } }],
    );
    expect(parsed.snapshot).toMatchObject({ id: '10001', key: 'PAY-1', projectKey: 'PAY', components: ['payments-api'], labels: ['pii'], issueType: 'Task', status: 'To Do' });
    expect(parsed.snapshot.linkedPageIds).toEqual(['999', '123', '456']);
    expect(parsed.snapshot.linkedPageTitles).toEqual(['ADR-12']);
    expect(parsed.linkedIssues).toEqual([
      { key: 'PAY-2', summary: 'Other', relation: 'blocks' },
      { key: 'PAY-3', summary: '', relation: 'is blocked by' },
    ]);
    expect(parseIssue({ key: 'X-1' }).snapshot.projectKey).toBe('X');
  });
});

describe('Jira client', () => {
  it('reads issues with remote links, writes properties and comments, pages through search', async () => {
    const http = new FakeHttp()
      .on('jira', 'GET', /^\/rest\/api\/3\/issue\/PAY-1\?fields=/, { body: { id: '1', key: 'PAY-1', fields: { summary: 's', project: { key: 'PAY' } } } })
      .on('jira', 'GET', /^\/rest\/api\/3\/issue\/PAY-1\/remotelink$/, { body: [] })
      .on('jira', 'GET', /^\/rest\/api\/3\/issue\/PAY-9\?/, { status: 404 })
      .on('jira', 'PUT', /properties\/tripwire$/, { status: 201 })
      .on('jira', 'GET', /PAY-1\/properties\/tripwire$/, { body: { key: 'tripwire', value: { open: 1 } } })
      .on('jira', 'POST', /\/comment$/, { status: 201, body: {} })
      .on('jira', 'GET', /^\/rest\/api\/3\/search\/jql\?/, (_m, _b, url) =>
        url.includes('nextPageToken') ? { body: { issues: [{ id: 3, key: 'A-3' }] } } : { body: { issues: [{ id: 1, key: 'A-1' }, { id: 2, key: 'A-2' }], nextPageToken: 't' } },
      )
      .on('jira', 'POST', /permissions\/check$/, { body: { projectPermissions: [{ permission: 'BROWSE_PROJECTS', issues: [1] }] } });
    const jira = new JiraClient(http);
    expect((await jira.getIssue('PAY-1'))?.summary).toBe('s');
    expect(await jira.getIssue('PAY-9')).toBeNull();
    await jira.setIssueProperty('PAY-1', 'tripwire', { open: 1 });
    expect(http.calls.find((c) => c.method === 'PUT')?.body).toEqual({ open: 1 });
    expect(await jira.getIssueProperty('PAY-1', 'tripwire')).toEqual({ open: 1 });
    expect(await jira.getIssueProperty('PAY-2', 'tripwire')).toBeNull();
    await jira.addComment('PAY-1', { type: 'doc' });
    expect(await jira.searchIssues('project = A', 10)).toEqual([
      { id: '1', key: 'A-1' },
      { id: '2', key: 'A-2' },
      { id: '3', key: 'A-3' },
    ]);
    expect(await jira.userCanBrowse('acc', ['1', '2'])).toEqual(new Set(['1']));
    expect(await jira.userCanBrowse('acc', [])).toEqual(new Set());
  });

  it('raises typed HTTP errors', async () => {
    await expect(expectJson(response(500, 'boom'), 'Thing')).rejects.toBeInstanceOf(ProductHttpError);
    await expect(expectJson(response(500, 'boom'), 'Thing')).rejects.toThrow('Thing failed with HTTP 500: boom');
    expect(await expectJson(response(204), 'x')).toBeUndefined();
  });
});

describe('Confluence client', () => {
  it('reads a page with body, labels and space key, and hides non-current pages', async () => {
    const http = new FakeHttp()
      .on('confluence', 'GET', /^\/wiki\/api\/v2\/pages\/1\?body-format=storage$/, { body: { id: '1', title: 'ADR-1', spaceId: '9', status: 'current', version: { number: 3 }, body: { storage: { value: '<p>x</p>' } } } })
      .on('confluence', 'GET', /^\/wiki\/api\/v2\/pages\/1\/labels/, { body: { results: [{ name: 'ADR' }] } })
      .on('confluence', 'GET', /^\/wiki\/api\/v2\/spaces\/9$/, { body: { key: 'TW' } })
      .on('confluence', 'GET', /^\/wiki\/api\/v2\/pages\/2\?body-format=storage$/, { body: { id: '2', title: 'Old', spaceId: '9', status: 'trashed' } })
      .on('confluence', 'GET', /^\/wiki\/api\/v2\/pages\/1$/, { body: { id: '1', title: 'ADR-1', spaceId: '9', ownerId: 'o', authorId: 'a', version: { number: 3 }, _links: { webui: '/x' } } });
    const c = new ConfluenceClient(http);
    expect(await c.getPage('1')).toEqual({ id: '1', title: 'ADR-1', spaceKey: 'TW', version: 3, storage: '<p>x</p>', labels: ['adr'] });
    expect(await c.getPage('2')).toBeNull();
    expect(await c.getPage('3')).toBeNull();
    expect(await c.getPageSummary('1')).toEqual({ id: '1', title: 'ADR-1', spaceId: '9', ownerId: 'o', authorId: 'a', version: 3, webui: '/x' });
    expect(await c.getPageSummary('3')).toBeNull();
    expect(await c.labels('3')).toEqual([]);
    expect(await c.spaceKey('3')).toBe('');
  });
  it('builds version links', () => {
    expect(pageVersionUrl('https://s.atlassian.net/', '12', 4)).toBe('https://s.atlassian.net/wiki/pages/viewpage.action?pageId=12&pageVersion=4');
    expect(pageUrl('https://s.atlassian.net', '12')).toBe('https://s.atlassian.net/wiki/pages/viewpage.action?pageId=12');
  });
});

const GATE_ID = 'ari:cloud:ecosystem::extension/app/env/static/tripwire-ship-gate';
const RULE = { id: GATE_ID, name: 'Tripwire ship gate', ruleKey: 'forge:expression-validator', ruleType: 'Validator' };
const READ: WorkflowReadResponse = {
  statuses: [
    { id: '1', name: 'To Do', statusCategory: 'TODO', statusReference: 's1' },
    { id: '2', name: 'In Progress', statusCategory: 'IN_PROGRESS', statusReference: 's2' },
    { id: '3', name: 'Done', statusCategory: 'DONE', statusReference: 's3' },
  ],
  workflows: [
    {
      id: 'wf',
      name: 'PAY workflow',
      isEditable: true,
      version: { id: 'v', versionNumber: 2 },
      statuses: [{ statusReference: 's1' }, { statusReference: 's2' }, { statusReference: 's3' }],
      transitions: [
        { id: '1', name: 'Create', type: 'INITIAL', toStatusReference: 's1' },
        { id: '2', name: 'Start', type: 'DIRECTED', toStatusReference: 's2' },
        { id: '3', name: 'Done', type: 'GLOBAL', toStatusReference: 's3', validators: [{ ruleKey: 'system:check', parameters: {} }] },
      ],
    },
  ],
};

describe('ship gate workflow setup', () => {
  it('finds the gate rule by module key or name', () => {
    expect(findGateRule([{ id: 'x', name: 'Other', ruleKey: 'k', ruleType: 'Condition' }, RULE])).toBe(RULE);
    expect(findGateRule([{ ...RULE, id: 'other-id' }])?.name).toBe('Tripwire ship gate');
    expect(findGateRule(undefined)).toBeNull();
  });

  it('adds the validator to transitions into Done only', () => {
    const plan = planGate(READ, RULE);
    expect(plan.kind).toBe('update');
    if (plan.kind !== 'update') return;
    expect(plan.transitions).toEqual(['Done']);
    const wf = (plan.payload as { workflows: Array<{ transitions: Array<{ name: string; validators?: unknown[] }>; version: unknown }> }).workflows[0];
    expect(wf.version).toEqual({ id: 'v', versionNumber: 2 });
    expect(wf.transitions[2].validators).toEqual([
      { ruleKey: 'system:check', parameters: {} },
      { ruleKey: 'forge:expression-validator', parameters: { key: GATE_ID, config: '{}', disabled: 'false' } },
    ]);
    expect(wf.transitions[1].validators).toBeUndefined();
  });

  it('is idempotent and explains impossible cases', () => {
    const plan = planGate(READ, RULE);
    const updated = { ...READ, workflows: (plan as { payload: { workflows: WorkflowReadResponse['workflows'] } }).payload.workflows.map((w) => ({ ...w, name: 'PAY workflow' })) };
    expect(planGate(updated, RULE)).toMatchObject({ kind: 'already', transitions: ['Done'] });
    expect(planGate({ ...READ, workflows: [] }, RULE).kind).toBe('impossible');
    expect(planGate({ ...READ, workflows: [{ ...READ.workflows[0], isEditable: false }] }, RULE)).toMatchObject({ kind: 'impossible', reason: expect.stringContaining('read-only') });
    expect(planGate({ ...READ, statuses: READ.statuses.slice(0, 2) }, RULE)).toMatchObject({ kind: 'impossible', reason: expect.stringContaining('no transition into a Done') });
  });

  it('installs through the REST API and reports failures', async () => {
    const http = new FakeHttp()
      .on('jira', 'GET', /workflows\/capabilities\?projectId=10&issueTypeId=20$/, { body: { forgeRules: [RULE] } })
      .on('jira', 'POST', /^\/rest\/api\/3\/workflows$/, { body: READ })
      .on('jira', 'POST', /workflows\/update$/, { body: { workflows: [] } });
    const ok = await installGate(http, '10', '20');
    expect(ok).toMatchObject({ ok: true, transitions: ['Done'] });
    expect(http.calls.at(-1)?.body).toHaveProperty('statuses');
    const none = await installGate(new FakeHttp().on('jira', 'GET', /capabilities/, { body: { forgeRules: [] } }), '1', '2');
    expect(none.ok).toBe(false);
    const broken = await installGate(new FakeHttp(), '1', '2');
    expect(broken).toMatchObject({ ok: false, message: expect.stringContaining('HTTP 404') });
  });
});

describe('event filters and queue helpers', () => {
  it('only re-checks on relevant field changes', () => {
    expect(shouldCheckOnUpdate({ items: [{ field: 'summary' }] })).toBe(true);
    expect(shouldCheckOnUpdate({ items: [{ fieldId: 'components' }] })).toBe(true);
    expect(shouldCheckOnUpdate({ items: [{ field: 'assignee' }, { field: 'status' }] })).toBe(false);
    expect(shouldCheckOnUpdate(undefined)).toBe(true);
  });
  it('accepts current pages and relevant labels only', () => {
    expect(pageIdFromEvent({ content: { id: 5, type: 'page', status: 'current' } })).toBe('5');
    expect(pageIdFromEvent({ content: { id: 5, type: 'blogpost' } })).toBeNull();
    expect(pageIdFromEvent({ content: { id: 5, status: 'trashed' } })).toBeNull();
    expect(pageIdFromEvent({})).toBeNull();
    expect(labelEventRelevant({ label: { name: 'ADR' } }, ['adr'])).toBe(true);
    expect(labelEventRelevant({ label: { name: 'misc' } }, ['adr'])).toBe(false);
    expect(labelEventRelevant({}, ['adr'])).toBe(false);
  });
  it('chunks queue pushes to the platform limit', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 50)).toEqual([]);
  });
});
