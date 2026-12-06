import { expect, test } from 'nsh/test';
import {
  appendSessionEvent,
  collectNeedsYou,
  controlWsUrl,
  foldSessionHistory,
  formatEventLine,
  formatTokens,
  isRecommendedOption,
  mergeSessionUpdate,
  sumUsageRows,
  type DeviceSummary,
} from './control';

test('controlWsUrl normalizes https, http, and bare hosts', () => {
  expect(controlWsUrl('https://pharos.example.com/')).toBe('wss://pharos.example.com/ws?role=web');
  expect(controlWsUrl('http://127.0.0.1:8787')).toBe('ws://127.0.0.1:8787/ws?role=web');
  expect(controlWsUrl('pharos.example.com')).toBe('wss://pharos.example.com/ws?role=web');
});

test('collectNeedsYou gathers permissions and choice cards newest-first', () => {
  const devices: DeviceSummary[] = [
    {
      id: 'mac-1',
      name: 'Mac Studio',
      online: true,
      projects: ['/Users/me/repo'],
      profiles: [],
      sessions: [
        {
          sessionId: 's1',
          deviceId: 'mac-1',
          cwd: '/Users/me/repo',
          title: 'Ship release',
          status: 'waiting',
          updatedAt: 100,
          pending: { requestId: 'p1', tool: 'Bash', summary: 'git push' },
        },
        {
          sessionId: 's2',
          deviceId: 'mac-1',
          cwd: '/Users/me/repo',
          title: 'Plan migration',
          status: 'waiting',
          updatedAt: 200,
          pending: null,
          pendingChoice: {
            choiceId: 'c1',
            question: 'Merge PR #42?',
            options: ['A: Merge now', 'B: Wait for CI'],
            recommendation: 'A',
          },
        },
        {
          sessionId: 's3',
          deviceId: 'mac-1',
          cwd: '/Users/me/repo',
          title: 'Running task',
          status: 'running',
          updatedAt: 300,
          pending: null,
        },
      ],
    },
  ];
  const inbox = collectNeedsYou(devices);
  expect(inbox.length).toBe(2);
  expect(inbox[0]!.kind).toBe('choice');
  expect(inbox[0]!.choice?.choiceId).toBe('c1');
  expect(inbox[1]!.kind).toBe('permission');
  expect(inbox[1]!.permission?.requestId).toBe('p1');
});

test('mergeSessionUpdate inserts new sessions and replaces existing ones', () => {
  const initial: DeviceSummary[] = [{ id: 'd1', name: 'MBP', online: true, projects: [], profiles: [], sessions: [] }];
  const afterInsert = mergeSessionUpdate(initial, 'd1', {
    sessionId: 's1',
    deviceId: 'd1',
    cwd: '/repo',
    title: 'First',
    status: 'running',
    updatedAt: 10,
    pending: null,
  });
  expect(afterInsert[0]!.sessions.length).toBe(1);

  const afterReplace = mergeSessionUpdate(afterInsert, 'd1', {
    sessionId: 's1',
    deviceId: 'd1',
    cwd: '/repo',
    title: 'First',
    status: 'done',
    updatedAt: 20,
    pending: null,
  });
  expect(afterReplace[0]!.sessions.length).toBe(1);
  expect(afterReplace[0]!.sessions[0]!.status).toBe('done');
});

test('isRecommendedOption matches option labels and prefixes', () => {
  expect(isRecommendedOption('A: Merge now', 'A')).toBe(true);
  expect(isRecommendedOption('B: Wait', 'A')).toBe(false);
  expect(isRecommendedOption('1. Run tests', '1')).toBe(true);
});

test('formatEventLine formats core session events', () => {
  expect(formatEventLine({ kind: 'user', text: 'fix tests', ts: 1 })).toBe('You: fix tests');
  expect(formatEventLine({ kind: 'choiceAnswer', choiceId: 'c1', answer: 'A', ts: 2 })).toBe('Chosen: A');
});

test('sumUsageRows and formatTokens aggregate token counts without estimating money', () => {
  const totals = sumUsageRows([
    {
      day: '2026-12-06',
      agent: 'claude',
      model: 'claude-sonnet',
      inputTokens: 12_500,
      outputTokens: 3_400,
      cacheReadTokens: 1_200_000,
      cacheCreationTokens: 500,
      sessions: 2,
    },
    {
      day: '2026-12-05',
      agent: 'acp',
      model: 'dsh',
      inputTokens: 500,
      outputTokens: 600,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      sessions: 1,
    },
  ]);
  expect(totals.input).toBe(13_000);
  expect(totals.output).toBe(4_000);
  expect(totals.cacheRead).toBe(1_200_000);
  expect(totals.sessions).toBe(3);
  expect(formatTokens(totals.input)).toBe('13.0k');
  expect(formatTokens(totals.cacheRead)).toBe('1.2M');
  expect(formatTokens(420)).toBe('420');
});

test('appendSessionEvent and foldSessionHistory coalesce streaming text and thinking deltas', () => {
  const folded = foldSessionHistory([
    { kind: 'user', text: 'hi', ts: 1 },
    { kind: 'status', status: 'running', ts: 2 },
    { kind: 'thinking', text: 'Step 1. ', ts: 3 },
    { kind: 'thinking', text: 'Step 2.', ts: 4 },
    { kind: 'text', text: 'Hello ', ts: 5 },
    { kind: 'text', text: 'world!', ts: 6 },
    { kind: 'status', status: 'done', ts: 7 },
  ]);
  expect(folded.length).toBe(3);
  expect(folded[1]).toEqual({ kind: 'thinking', text: 'Step 1. Step 2.', ts: 3 });
  expect(folded[2]).toEqual({ kind: 'text', text: 'Hello world!', ts: 5 });

  const withErr = appendSessionEvent(folded, { kind: 'status', status: 'error', detail: 'boom', ts: 8 });
  expect(withErr.length).toBe(4);
});
