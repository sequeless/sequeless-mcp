import { describe, expect, test } from 'vitest';
import { TransportError, type HttpResult } from '../spi/http-port.js';
import { shapeNoResponse, shapeResult, type CallContext } from './result.js';

const LIMIT = 100;
const url = 'https://api.example.org/api/objects/Project/7';
const read: CallContext = { kind: 'read', limit: LIMIT, url };
const write: CallContext = { kind: 'write', limit: LIMIT, url };

const within = (bodyText: string, status = 200, headers = {}): HttpResult => ({
  status,
  headers,
  byteLength: bodyText.length,
  overLimit: false,
  bodyText,
});

const over = (
  status = 200,
  headers: Record<string, string> = {},
  contentLength?: number,
): HttpResult => ({
  status,
  headers,
  byteLength: LIMIT + 1,
  overLimit: true,
  ...(contentLength === undefined ? {} : { contentLength }),
});

const TOO_LARGE = {
  title: 'The result is too large',
  detail:
    'Ask for less: a smaller page, fewer facets, no expanded relationships or a narrower filter.',
  limitBytes: LIMIT,
};
const SAVED = 'The change was saved. The result is too large to show. Do not repeat the call.';

describe('a successful body within the limit', () => {
  test('is returned parsed', () => {
    expect(shapeResult(within('{"name":"Alpha","tags":["a"]}'), read)).toEqual({
      ok: true,
      result: { name: 'Alpha', tags: ['a'] },
    });
  });

  test.each([
    ['an empty body gives null', '', null],
    ['a body that is not JSON gives its text', 'plain <text>', 'plain <text>'],
  ])('%s', (_name, body, result) => {
    expect(shapeResult(within(body), read)).toEqual({ ok: true, result });
  });
});

describe('a read over the limit', () => {
  test('is an error that names the limit and says how to ask for less', () => {
    expect(shapeResult(over(), read)).toEqual({ ok: false, error: TOO_LARGE });
  });

  test.each([
    ['gives the size when the server sent Content-Length', {}, 500, { sizeBytes: 500 }],
    ['gives no size for a compressed body', { 'content-encoding': 'gzip' }, 50, {}],
  ])('%s', (_name, headers, contentLength, size) => {
    expect(shapeResult(over(200, headers, contentLength), read)).toEqual({
      ok: false,
      error: { ...TOO_LARGE, ...size },
    });
  });
});

describe('a saved write over the limit', () => {
  test('of an add takes the id from the Location header and the version from ETag', () => {
    const headers = { location: '/api/objects/Project/a%20b', etag: '"1"' };

    expect(shapeResult(over(201, headers), write)).toEqual({
      ok: true,
      message: SAVED,
      id: 'a b',
      version: 1,
    });
  });

  test('of an edit or a fire takes the id that the caller sent', () => {
    expect(shapeResult(over(200, { etag: 'W/"5"' }), { ...write, sentId: '7' })).toEqual({
      ok: true,
      message: SAVED,
      id: '7',
      version: 5,
    });
  });

  test.each([
    ['no headers', {}],
    ['an ETag that is not a number', { etag: '"abc"' }],
    ['a Location that is not an address', { location: 'http://[' }],
    ['an empty Location', { location: '' }],
  ])('invents nothing with %s', (_name, headers) => {
    expect(shapeResult(over(201, headers), write)).toEqual({ ok: true, message: SAVED });
  });
});

describe('a failed call', () => {
  const problem = JSON.stringify({
    type: 'about:blank',
    status: 409,
    instance: '/api/objects/Project/7',
    title: 'Stale object version',
    detail: 'Expected 4',
    expectedVersion: 4,
  });
  const headers = { 'content-type': 'application/problem+json' };

  test('gives the title, detail and extensions of its problem document', () => {
    expect(shapeResult(within(problem, 409, headers), write)).toEqual({
      ok: false,
      error: { title: 'Stale object version', detail: 'Expected 4', expectedVersion: 4 },
    });
  });

  test.each([
    ['is not a problem document', within('{"message":"no"}', 500)],
    ['is empty', within('', 404)],
  ])('has a fixed title when its body %s', (_name, response) => {
    expect(shapeResult(response, read)).toEqual({
      ok: false,
      error: { title: 'The request failed.' },
    });
  });

  test.each([read, write])('over the limit gives the limit and no detail ($kind)', (context) => {
    expect(shapeResult(over(409, headers, 500), context)).toEqual({
      ok: false,
      error: { title: 'The request failed.', limitBytes: LIMIT },
    });
  });

  test.each([301, 400, 404, 409, 428, 500, 503])('never shows the status %d', (status) => {
    const bodies = [
      within('', status),
      over(status),
      within(`{"status":${status}}`, status, headers),
    ];

    for (const response of bodies) {
      expect(JSON.stringify(shapeResult(response, read))).not.toContain(String(status));
    }
  });
});

test.each([
  ['a timeout', new TransportError('timeout'), 'The request timed out.'],
  ['a network failure', new TransportError('network'), 'The server could not be reached.'],
  ['any other transport failure', new Error('ECONNRESET at 10.0.0.1'), 'The request failed.'],
])('%s has a one-line title and no detail', (_name, error, title) => {
  expect(shapeNoResponse(error)).toEqual({ ok: false, error: { title } });
});
