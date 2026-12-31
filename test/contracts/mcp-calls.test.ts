import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { problem, stubApi, type Received, type Reply, type StubApi } from '../fixtures/mcp/api.js';
import {
  callOperation,
  connect,
  type Client,
  type ConnectOptions,
} from '../fixtures/mcp/client.js';

const project = {
  '@context': { name: 'x' },
  '@id': '/api/objects/Project/p1',
  '@type': 'Project',
  id: 'p1',
  version: 4,
  properties: { '@type': 'Properties', name: 'Alpha' },
  tags: [{ '@id': 't', label: 'a' }],
};
const shown = {
  id: 'p1',
  version: 4,
  properties: { name: 'Alpha' },
  tags: [{ label: 'a' }],
};
const LIMIT = 1000;
const large = { ...project, padding: 'x'.repeat(2 * LIMIT) };

let answer: (call: Received) => Reply | undefined;
let api: StubApi;
beforeAll(async () => {
  api = await stubApi({ answer: (call) => answer(call) });
});
afterAll(() => api.close());
beforeEach(() => {
  api.calls.length = 0;
  answer = () => ({ body: project });
});

const client = (options: Partial<ConnectOptions> = {}): Promise<Client> =>
  connect({ entrypoint: api.entrypoint, ...options });

test('call_operation reads an object and returns it without the @ keys, at any depth', async () => {
  const result = await callOperation(await client(), 'Project.read', { id: 'p1' });

  expect(result.isError).toBeUndefined();
  expect(result.structuredContent).toEqual({ ok: true, result: shown });
  expect(api.calls).toMatchObject([{ method: 'GET', path: '/api/objects/Project/p1' }]);
});

test.each<[string, string, object, Reply, Partial<Received>, object]>([
  [
    'adds',
    'Project.add',
    { name: 'Alpha' },
    { status: 201, body: project },
    { method: 'POST', path: '/api/objects/Project', body: '{"name":"Alpha"}' },
    { ok: true, result: shown },
  ],
  [
    'edits',
    'Project.edit',
    { id: 'p1', expectedVersion: 3, name: 'Alpha' },
    { body: project },
    {
      method: 'PUT',
      path: '/api/objects/Project/p1',
      body: '{"expectedVersion":3,"name":"Alpha"}',
    },
    { ok: true, result: shown },
  ],
  [
    'fires a transition',
    'Project.close',
    { id: 'p1', expectedVersion: 4 },
    { body: project },
    { method: 'POST', path: '/api/objects/Project/p1/close', body: '{"expectedVersion":4}' },
    { ok: true, result: shown },
  ],
  [
    'deletes',
    'Project.delete',
    { id: 'p1', version: 4 },
    { status: 204 },
    { method: 'DELETE', path: '/api/objects/Project/p1?version=4', body: '' },
    { ok: true, result: null },
  ],
])('call_operation %s and returns the outcome', async (_case, name, input, reply, sent, out) => {
  answer = () => reply;

  const result = await callOperation(await client(), name, input);

  expect(result.isError).toBeUndefined();
  expect(result.structuredContent).toEqual(out);
  expect(api.calls).toMatchObject([sent]);
});

test('a stale version is an error result with the title and the expectedVersion', async () => {
  answer = () =>
    problem(409, {
      title: 'Stale object version',
      detail: 'Stale version: expected 3',
      expectedVersion: 3,
    });

  const result = await callOperation(await client(), 'Project.edit', {
    id: 'p1',
    expectedVersion: 3,
  });

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toEqual({
    ok: false,
    error: {
      title: 'Stale object version',
      detail: 'Stale version: expected 3',
      expectedVersion: 3,
    },
  });
});

test('a missing required input is an error that names the key, and the call is not sent', async () => {
  const result = await callOperation(await client(), 'Project.read', {});

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toEqual({
    ok: false,
    error: { title: 'The input "id" is required.', key: 'id' },
  });
  expect(api.calls).toEqual([]);
});

test('an unknown operation is an error result, and the call is not sent', async () => {
  const result = await callOperation(await client(), 'Project.fly', {});

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({ ok: false, error: { name: 'Project.fly' } });
  expect(api.calls).toEqual([]);
});

test('a read over the result limit is an error titled "The result is too large", with limitBytes', async () => {
  answer = () => ({ body: large });

  const result = await callOperation(await client({ resultLimitBytes: LIMIT }), 'Project.read', {
    id: 'p1',
  });

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    ok: false,
    error: { title: 'The result is too large', limitBytes: LIMIT },
  });
  expect(result.structuredContent).not.toHaveProperty('result');
});

test.each<[string, string, object, Reply['headers']]>([
  [
    'an add',
    'Project.add',
    { name: 'Alpha' },
    { Location: '/api/objects/Project/p1', ETag: '"1"' },
  ],
  ['an edit', 'Project.edit', { id: 'p1', expectedVersion: 0 }, { ETag: '"1"' }],
  ['a transition', 'Project.close', { id: 'p1', expectedVersion: 0 }, { ETag: '"1"' }],
])(
  '%s over the limit is a success without the object, that says not to repeat the call',
  async (_case, name, input, headers) => {
    answer = () => ({ status: 200, headers: headers ?? {}, body: large });

    const result = await callOperation(await client({ resultLimitBytes: LIMIT }), name, input);

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      ok: true,
      message: 'The change was saved. The result is too large to show. Do not repeat the call.',
      id: 'p1',
      version: 1,
    });
  },
);

test('a failed write whose body is over the limit has the title "The request failed."', async () => {
  answer = () => problem(409, { title: 'Stale object version', detail: 'x'.repeat(2 * LIMIT) });

  const result = await callOperation(await client({ resultLimitBytes: LIMIT }), 'Project.add', {
    name: 'Alpha',
  });

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toEqual({
    ok: false,
    error: { title: 'The request failed.', limitBytes: LIMIT },
  });
});

test('a call that gets no answer in time has the title "The request timed out."', async () => {
  answer = () => undefined;

  const result = await callOperation(await client({ timeoutMs: 300 }), 'Project.read', {
    id: 'p1',
  });

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toEqual({
    ok: false,
    error: { title: 'The request timed out.' },
  });
});

test('the bearer token is sent to the entry origin and to no other origin', async () => {
  const other = await stubApi({ answer: () => ({ body: {} }) });
  const entry = await stubApi({
    operations: [
      { name: 'Here.read', template: '/api/here' },
      { name: 'There.read', template: `${other.origin}/api/there` },
    ],
    answer: () => ({ body: {} }),
  });
  try {
    const wired = await connect({ entrypoint: entry.entrypoint, bearerToken: 'secret' });
    await callOperation(wired, 'Here.read');
    await callOperation(wired, 'There.read');

    expect(entry.server.requests.map((request) => request.headers.authorization)).toEqual([
      'Bearer secret',
      'Bearer secret',
      'Bearer secret',
    ]);
    expect(other.calls).toMatchObject([{ path: '/api/there', authorization: undefined }]);
  } finally {
    await entry.close();
    await other.close();
  }
});
