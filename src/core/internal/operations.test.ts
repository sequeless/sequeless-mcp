import { describe, expect, test } from 'vitest';
import {
  documents,
  entrypointUrl,
  fakePort,
  origin,
  type Answer,
  type ClassSpec,
  type OperationSpec,
} from '../../../test/fixtures/discovery/api.js';
import { createOperations } from './operations.js';

const api = documents(
  [
    {
      name: 'Thing.edit',
      method: 'PUT',
      template: '/api/things/{id}{?dryRun}',
      variables: [{ name: 'id', required: true }, { name: 'dryRun' }],
      expects: 'ref:Request',
    },
    {
      name: 'Thing.read',
      template: '/api/things/{id}',
      variables: [{ name: 'id', required: true }],
    },
  ] satisfies OperationSpec[],
  [
    {
      id: 'ref:Request',
      title: 'Request',
      properties: [
        { name: 'version', range: 'xsd:long' },
        { name: 'title', range: 'xsd:string' },
      ],
    },
  ] satisfies ClassSpec[],
);

function setUp(answer: Answer = { body: {} }) {
  const http = fakePort((url) => {
    if (url === entrypointUrl) return { body: api.entry };
    return url === `${origin}/api/doc` ? { body: api.apidoc } : answer;
  });
  const operations = createOperations({
    http,
    entrypoint: entrypointUrl,
    ttlSeconds: 300,
    resultLimitBytes: 1000,
    warn: () => {},
  });
  const sent = () => http.requests.slice(2);
  return { operations, sent };
}

describe('the input of a call is split', () => {
  test('into the template variables and the body, with the values as given', async () => {
    const { operations, sent } = setUp();

    await operations.call('Thing.edit', { id: 'a/b', dryRun: false, version: '3', title: ['x'] });

    expect(sent()).toEqual([
      {
        method: 'PUT',
        url: `${origin}/api/things/a%2Fb?dryRun=false`,
        headers: {
          Accept: 'application/ld+json, application/json;q=0.9',
          'Content-Type': 'application/json',
        },
        body: '{"version":"3","title":["x"]}',
        limit: 1000,
      },
    ]);
  });

  test('and an operation with no expected class sends no body', async () => {
    const { operations, sent } = setUp();

    await operations.call('Thing.read', { id: '1' });

    expect(sent()).toEqual([
      {
        method: 'GET',
        url: `${origin}/api/things/1`,
        headers: { Accept: 'application/ld+json, application/json;q=0.9' },
        limit: 1000,
      },
    ]);
  });
});

describe('a call that cannot be sent is reported by name, and nothing is sent', () => {
  test.each([
    [
      'a missing required variable',
      'Thing.read',
      {},
      { title: 'The input "id" is required.', key: 'id' },
    ],
    [
      'an unknown key',
      'Thing.read',
      { id: '1', title: 'x' },
      { title: 'The input "title" is not accepted.', key: 'title' },
    ],
    [
      'an unknown operation',
      'Thing.fly',
      {},
      { title: 'The operation "Thing.fly" does not exist.', name: 'Thing.fly' },
    ],
    [
      'a value that would change the address',
      'Thing.read',
      { id: '..' },
      { title: 'The variable "id" must not be "." or "..".', key: 'id' },
    ],
  ])('%s', async (_name, operation, input, error) => {
    const { operations, sent } = setUp();

    await expect(operations.call(operation, input)).resolves.toEqual({ ok: false, error });
    expect(sent()).toEqual([]);
  });
});

test('describe gives the operation and nothing about how it is sent', async () => {
  const { operations } = setUp();

  const description = await operations.describe('Thing.read');

  expect(Object.keys(description)).toEqual([
    'name',
    'title',
    'description',
    'readOnly',
    'destructive',
    'input',
    'returns',
    'outcomes',
  ]);
});

test('discover lists the operations of the catalogue', async () => {
  const { operations } = setUp();

  const { operations: listed } = await operations.discover({ readOnly: true });

  expect(listed.map(({ name }) => name)).toEqual(['Thing.read']);
});
