import { afterAll, beforeAll, expect, test } from 'vitest';
import { classes, operations, stubApi, type StubApi } from '../fixtures/mcp/api.js';
import { callTool, connect, listTools, type Client, type Tool } from '../fixtures/mcp/client.js';

const DENIED = ['url', 'method', 'path', 'template', 'header', 'headers', 'status'];

/** Sixty reads and one write, enough for two pages. */
const many = [
  ...Array.from({ length: 60 }, (_unused, index) => ({
    name: `Thing${index}.read`,
    title: index % 2 === 0 ? 'Even thing' : 'Odd thing',
  })),
  { name: 'Thing.add', title: 'Add a thing', method: 'POST' },
];

let api: StubApi;
let paged: StubApi;
let client: Client;
let pagedClient: Client;
let tools: Tool[];
beforeAll(async () => {
  api = await stubApi();
  paged = await stubApi({ operations: many, classes: [] });
  client = await connect({ entrypoint: api.entrypoint });
  pagedClient = await connect({ entrypoint: paged.entrypoint });
  tools = await listTools(client);
});
afterAll(async () => {
  await api.close();
  await paged.close();
});

const tool = (name: string) => tools.find((candidate) => candidate.name === name);

/** Every key of every object, at any depth. */
function keys(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keys(inner)]);
}

test('the server lists exactly three tools: discover_operations, describe_operation and call_operation', () => {
  expect(tools.map(({ name }) => name)).toEqual([
    'discover_operations',
    'describe_operation',
    'call_operation',
  ]);
});

test('each tool has the annotations of the proposal', () => {
  expect(tools.map(({ annotations }) => annotations)).toEqual([
    { readOnlyHint: true, openWorldHint: true },
    { readOnlyHint: true, openWorldHint: true },
    { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  ]);
});

test('each tool has the description of the proposal', () => {
  expect(tool('discover_operations')?.description).toBe(
    'List the operations available in this Sequeless workspace. Filter by words or by whether an operation changes data. Call describe_operation to learn the input of an operation before you call it.',
  );
  expect(tool('describe_operation')?.description).toBe(
    'Give the input of one operation as JSON Schema, and what it returns. Build the input of call_operation from it.',
  );
  expect(tool('call_operation')?.description).toContain(
    'Run one operation with an input that matches its describe_operation schema. Operations that are not read-only change data.',
  );
});

test('the description of call_operation says that a call without an answer may have been saved, and to look before adding again', () => {
  expect(tool('call_operation')?.description).toContain(
    'If a call times out or ends without an answer, the change may still have been saved. Look for the object before you add it again.',
  );
});

test('no input schema of a tool holds a key that would steer the request, at any depth', () => {
  for (const { inputSchema } of tools) {
    // Guards against passing on a schema with nothing in it.
    expect(keys(inputSchema)).toContain('properties');
    expect(keys(inputSchema).filter((key) => DENIED.includes(key))).toEqual([]);
  }
});

test('no input schema that describe_operation builds holds a denied key among its inputs', async () => {
  for (const { name } of operations) {
    const { structuredContent } = await callTool(client, 'describe_operation', { name });
    const input = structuredContent['input'] as { properties: object };
    expect(Object.keys(input.properties).filter((key) => DENIED.includes(key))).toEqual([]);
  }
});

test('an operation with a variable called url is left out of what discover_operations returns', async () => {
  const stub = await stubApi({
    operations: [{ name: 'Bad.read', template: '/api/x{?url}', variables: [{ name: 'url' }] }],
  });
  try {
    const other = await connect({ entrypoint: stub.entrypoint });
    const { structuredContent } = await callTool(other, 'discover_operations', {});
    expect(structuredContent['operations']).toEqual([]);
  } finally {
    await stub.close();
  }
});

test('no tool description, nor the description of one of its inputs, names a denied key', () => {
  for (const { description, inputSchema } of tools) {
    const inputs = Object.values(inputSchema['properties'] as Record<string, object>);
    const texts = [
      description,
      ...inputs.map((input) => (input as { description?: string }).description ?? ''),
    ];
    for (const word of DENIED) {
      expect(texts.join(' ')).not.toMatch(new RegExp(`\\b${word}\\b`, 'i'));
    }
  }
});

interface Page {
  operations: { name: string; title: string; readOnly: boolean }[];
  nextCursor: string | null;
}

async function discover(args: object): Promise<Page> {
  const { structuredContent } = await callTool(pagedClient, 'discover_operations', args);
  return structuredContent as unknown as Page;
}

test('discover_operations returns at most 50 operations and a cursor to the rest', async () => {
  const first = await discover({});
  const second = await discover({ cursor: first.nextCursor });

  expect([first.operations.length, first.nextCursor]).toEqual([50, '50']);
  expect([second.operations.length, second.nextCursor]).toEqual([11, null]);
});

test('discover_operations filters by text, ignoring case', async () => {
  const found = await discover({ text: 'EVEN THING' });

  expect(found.operations).toHaveLength(30);
  expect(found.operations.every(({ title }) => title === 'Even thing')).toBe(true);
});

test('discover_operations filters by whether an operation changes data', async () => {
  const writes = await discover({ readOnly: false });
  const reads = await discover({ readOnly: true });

  expect(writes.operations.map(({ name }) => name)).toEqual(['Thing.add']);
  expect([reads.operations.length, reads.nextCursor]).toEqual([50, '50']);
});

test('a cursor that the server did not give is an error result', async () => {
  const result = await callTool(client, 'discover_operations', { cursor: 'abc' });

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toEqual({
    ok: false,
    error: { title: 'Invalid cursor', detail: 'The cursor is not one this server gave.' },
  });
});

test('describe_operation returns the input schema, what the operation returns and its outcomes', async () => {
  const result = await callTool(client, 'describe_operation', { name: 'Project.read' });

  expect(result.isError).toBeUndefined();
  expect(result.structuredContent).toEqual({
    name: 'Project.read',
    title: 'Read a Project',
    description: 'Read the Project.',
    readOnly: true,
    destructive: false,
    input: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { id: { type: 'string', description: 'The id of the Project.' } },
      additionalProperties: false,
      required: ['id'],
    },
    returns: classes[0]?.title,
    outcomes: ['The matching object', 'No such type, or no such object'],
  });
});

test('describe_operation gives an error that names an operation that does not exist', async () => {
  const result = await callTool(client, 'describe_operation', { name: 'Project.fly' });

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toEqual({
    ok: false,
    error: { title: 'The operation "Project.fly" does not exist.', name: 'Project.fly' },
  });
});

test.each<[string, string, object, string]>([
  ['a missing name', 'describe_operation', {}, 'name'],
  ['a name that is not text', 'call_operation', { name: 7 }, 'name'],
  ['an input that is not an object', 'call_operation', { name: 'x', input: [1] }, 'input'],
  ['a text that is not text', 'discover_operations', { text: 1 }, 'text'],
  ['a readOnly that is not a boolean', 'discover_operations', { readOnly: 'yes' }, 'readOnly'],
  ['a cursor that is not text', 'discover_operations', { cursor: 50 }, 'cursor'],
  ['an argument the tool does not take', 'discover_operations', { page: 2 }, 'page'],
])('%s is an error result that names the argument', async (_case, name, args, key) => {
  const result = await callTool(client, name, args);

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({ ok: false, error: { key } });
});

test('a tool that does not exist is a protocol error', async () => {
  const response = await client.request('tools/call', { name: 'drop_everything', arguments: {} });

  expect(response.error?.code).toBe(-32602);
});
