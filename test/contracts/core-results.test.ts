import { expect, test } from 'vitest';
import { createOperations } from '../../src/core/internal/operations.js';
import { TransportError } from '../../src/core/spi/http-port.js';
import {
  documents,
  entrypointUrl,
  fakePort,
  origin,
  type Answer,
  type OperationSpec,
} from '../fixtures/discovery/api.js';

const LIMIT = 300;
const id = { name: 'id', required: true };
const at = (path: string) => ({ template: `/api/objects/Project${path}`, variables: [id] });

const api = documents(
  [
    {
      name: 'Project.browse',
      template: '/api/objects/Project{?page}',
      variables: [{ name: 'page' }],
    },
    {
      name: 'Project.read',
      template: '/api/objects/Project/{id}{?expand}',
      variables: [id, { name: 'expand' }],
    },
    {
      name: 'Project.add',
      method: 'POST',
      template: '/api/objects/Project',
      expects: 'ref:Request',
    },
    { name: 'Project.edit', method: 'PUT', expects: 'ref:Request', ...at('/{id}') },
    { name: 'Project.close', method: 'POST', expects: 'ref:Request', ...at('/{id}/close') },
    { name: 'Project.delete', method: 'DELETE', ...at('/{id}') },
  ] satisfies OperationSpec[],
  [{ id: 'ref:Request', title: 'Request', properties: [] }],
);

function call(name: string, answer: Answer | Error, input: Record<string, unknown> = {}) {
  const operations = createOperations({
    http: fakePort((url) => {
      if (url === entrypointUrl) return { body: api.entry };
      return url === `${origin}/api/doc` ? { body: api.apidoc } : answer;
    }),
    entrypoint: entrypointUrl,
    ttlSeconds: 300,
    resultLimitBytes: LIMIT,
    warn: () => {},
  });
  return operations.call(name, input);
}

const large = 'x'.repeat(LIMIT + 1);
const SAVED = 'The change was saved. The result is too large to show. Do not repeat the call.';

test('a read within the limit returns the body without any key that starts with "@"', async () => {
  const body = {
    '@context': '/api/context',
    '@id': '/api/objects/Project/7',
    id: '7',
    owner: { '@type': 'User', name: '@ben', links: [{ '@id': '/x', rank: 1 }] },
  };

  await expect(call('Project.read', { body }, { id: '7' })).resolves.toEqual({
    ok: true,
    result: { id: '7', owner: { name: '@ben', links: [{ rank: 1 }] } },
  });
});

test('a body of exactly the limit is returned whole', async () => {
  const body = 'é'.repeat(LIMIT / 2);

  await expect(call('Project.read', { body }, { id: '7' })).resolves.toEqual({
    ok: true,
    result: body,
  });
});

test.each([
  ['a browse', 'Project.browse', {}],
  ['a read', 'Project.read', { id: '7' }],
  ['a read with expand', 'Project.read', { id: '7', expand: 'owner' }],
])('%s over the limit is an error and no part of the body', async (_name, operation, input) => {
  await expect(call(operation, { body: large, contentLength: 301 }, input)).resolves.toEqual({
    ok: false,
    error: {
      title: 'The result is too large',
      detail: expect.stringContaining('Ask for less') as string,
      limitBytes: LIMIT,
      sizeBytes: 301,
    },
  });
});

test.each([
  ['an add', 'Project.add', {}, { location: `${origin}/api/objects/Project/new-1` }, 'new-1'],
  ['an edit', 'Project.edit', { id: '7' }, {}, '7'],
  ['a fire', 'Project.close', { id: '7' }, {}, '7'],
])(
  '%s over the limit is a success with no object',
  async (_name, operation, input, extra, saved) => {
    const answer = { body: large, headers: { etag: '"3"', ...extra } };

    await expect(call(operation, answer, input)).resolves.toEqual({
      ok: true,
      message: SAVED,
      id: saved,
      version: 3,
    });
  },
);

test('a delete has no body and succeeds', async () => {
  await expect(call('Project.delete', { status: 204 }, { id: '7' })).resolves.toEqual({
    ok: true,
    result: null,
  });
});

test('a failed write over the limit stays an error', async () => {
  await expect(call('Project.add', { status: 400, body: large })).resolves.toEqual({
    ok: false,
    error: { title: 'The request failed.', limitBytes: LIMIT },
  });
});

test('the extensions of a problem document keep their values and lose their "@" keys', async () => {
  const answer = {
    status: 409,
    headers: { 'content-type': 'application/problem+json; charset=utf-8' },
    body: {
      type: 'about:blank',
      status: 409,
      title: 'Stale object version',
      current: { '@id': '/x', version: 4 },
      reasons: ['late'],
      retry: false,
    },
  };

  await expect(call('Project.edit', answer, { id: '7' })).resolves.toEqual({
    ok: false,
    error: {
      title: 'Stale object version',
      current: { version: 4 },
      reasons: ['late'],
      retry: false,
    },
  });
});

test('a lost connection during a call is an error with a one-line title', async () => {
  await expect(call('Project.add', new TransportError('timeout'))).resolves.toEqual({
    ok: false,
    error: { title: 'The request timed out.' },
  });
});
