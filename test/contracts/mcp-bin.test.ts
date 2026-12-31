import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { problem, stubApi, type StubApi } from '../fixtures/mcp/api.js';
import {
  build,
  callOperation,
  callTool,
  handshake,
  listTools,
  run,
  type Child,
} from '../fixtures/mcp/client.js';

let built: ReturnType<typeof build>;
let api: StubApi;
beforeAll(async () => {
  built = build();
  api = await stubApi({
    operations: [
      { name: 'Project.read', template: '/api/objects/Project/{id}', variables: [{ name: 'id' }] },
      // Left out with a warning, so the server has something to log.
      { name: 'Bad.read', template: '/api/x{?url}', variables: [{ name: 'url' }] },
    ],
    answer: ({ path }) =>
      path.endsWith('/slow')
        ? undefined
        : path.endsWith('/big')
          ? { body: { padding: 'x'.repeat(500) } }
          : problem(404, { title: 'No such object' }),
  });
});
afterAll(async () => {
  built.remove();
  await api.close();
});

const children: Child[] = [];
afterEach(() => {
  children.splice(0).forEach((child) => child.stop());
});

function start(env: Record<string, string> = {}, args: string[] = []): Child {
  const child = run(built.bin, { SEQUELESS_API_ENTRYPOINT: api.entrypoint, ...env }, args);
  children.push(child);
  return child;
}

const names = ['discover_operations', 'describe_operation', 'call_operation'];

/** Every line of standard output as a JSON-RPC message. It throws on any other line. */
const messages = (out: string) =>
  out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { jsonrpc?: string });

test('with no argument the binary starts the server, which lists the tools over stdio', async () => {
  const server = start();
  const initialized = await handshake(server);

  expect(initialized.result?.['serverInfo']).toMatchObject({ name: 'sequeless-mcp' });
  expect((await listTools(server)).map(({ name }) => name)).toEqual(names);
});

test('the server lists the tools for a tools/list request that no initialize came before', async () => {
  expect((await listTools(start())).map(({ name }) => name)).toEqual(names);
});

test('when standard input closes with no request open, the process exits with code 0 and standard output holds only protocol messages', async () => {
  const server = start();
  await handshake(server);
  await listTools(server);
  await callTool(server, 'discover_operations', {});
  server.stdin.end();

  expect(await server.closed).toBe(0);
  expect(server.out().endsWith('\n')).toBe(true);
  expect(messages(server.out()).map(({ jsonrpc }) => jsonrpc)).toEqual(['2.0', '2.0', '2.0']);
});

test('logs go to standard error, not to standard output', async () => {
  const server = start();
  await handshake(server);
  await callTool(server, 'discover_operations', {});
  server.stdin.write('this is not a message\n{"jsonrpc":"2.0"}\n');
  await listTools(server);
  server.stdin.end();
  await server.closed;

  expect(server.err()).toContain('Left out the operation Bad.read');
  expect(server.out()).not.toContain('Left out');
  expect(() => messages(server.out())).not.toThrow();
});

test('the binary takes the result limit from SEQUELESS_MCP_MAX_RESULT_BYTES', async () => {
  const server = start({ SEQUELESS_MCP_MAX_RESULT_BYTES: '100' });
  await handshake(server);
  const result = await callOperation(server, 'Project.read', { id: 'big' });

  expect(result.structuredContent).toMatchObject({ error: { limitBytes: 100 } });
});

test('the binary takes the time for one request from SEQUELESS_MCP_TIMEOUT, in seconds', async () => {
  const server = start({ SEQUELESS_MCP_TIMEOUT: '1' });
  await handshake(server);
  const result = await callOperation(server, 'Project.read', { id: 'slow' });

  expect(result.structuredContent).toMatchObject({ error: { title: 'The request timed out.' } });
});

test('the binary sends SEQUELESS_API_TOKEN to the API, and writes it nowhere', async () => {
  const server = start({ SEQUELESS_API_TOKEN: 'sesame-token' });
  await handshake(server);
  api.calls.length = 0;
  await callOperation(server, 'Project.read', { id: 'p1' });
  server.stdin.end();
  await server.closed;

  expect(api.calls.map(({ authorization }) => authorization)).toEqual(['Bearer sesame-token']);
  expect(server.out() + server.err()).not.toContain('sesame-token');
});

test.each([
  ['0 makes every tool call read the documents again', '0', 2],
  ['300 keeps the documents for a second tool call', '300', 1],
])('SEQUELESS_MCP_CATALOGUE_TTL of %s', async (_case, ttl, reads) => {
  const server = start({ SEQUELESS_MCP_CATALOGUE_TTL: ttl });
  await handshake(server);
  api.server.requests.length = 0;
  await callTool(server, 'discover_operations', {});
  await callTool(server, 'discover_operations', {});

  expect(api.server.requests.filter((request) => request.url === '/api/doc')).toHaveLength(reads);
});

test.each<[string, Record<string, string>, string]>([
  ['no entry point', { SEQUELESS_API_ENTRYPOINT: '' }, 'SEQUELESS_API_ENTRYPOINT'],
  [
    'an entry point that is no http URL',
    { SEQUELESS_API_ENTRYPOINT: 'localhost:8080' },
    'SEQUELESS_API_ENTRYPOINT',
  ],
  ['a timeout of 0', { SEQUELESS_MCP_TIMEOUT: '0' }, 'SEQUELESS_MCP_TIMEOUT'],
  ['a timeout that no timer holds', { SEQUELESS_MCP_TIMEOUT: '9999999' }, 'SEQUELESS_MCP_TIMEOUT'],
  ['a TTL that is no number', { SEQUELESS_MCP_CATALOGUE_TTL: 'soon' }, 'CATALOGUE_TTL'],
  ['a limit that is no whole number', { SEQUELESS_MCP_MAX_RESULT_BYTES: '1.5' }, 'RESULT_BYTES'],
])(
  'with %s the binary names the variable on standard error and exits with code 1',
  async (_case, env, variable) => {
    const server = start(env);

    expect(await server.closed).toBe(1);
    expect(server.err()).toContain(variable);
    expect(server.out()).toBe('');
  },
);

test('an unknown argument prints usage to standard error and exits with code 2', async () => {
  const server = start({}, ['serve-all']);

  expect(await server.closed).toBe(2);
  expect(server.err()).toContain('Usage: sequeless-mcp');
  expect(server.err()).toContain('Usage: sequeless-mcp init');
  expect(server.out()).toBe('');
});
