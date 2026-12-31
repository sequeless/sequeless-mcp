import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createHttpAdapter } from '../../src/adapters/http/http-adapter.js';
import { TransportError, type HttpRequest } from '../../src/core/spi/http-port.js';
import { sendForever, serve, type TestServer } from '../fixtures/http/server.js';

const servers: TestServer[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function start(handler: Parameters<typeof serve>[0]): Promise<TestServer> {
  const server = await serve(handler);
  servers.push(server);
  return server;
}

const sending = (body: string | Buffer, headers: Record<string, string | string[]> = {}) =>
  start((_req, res) => res.writeHead(200, headers).end(body));

function adapter(entrypoint: string, options: { bearerToken?: string; timeoutMs?: number } = {}) {
  return createHttpAdapter({
    entrypoint: `${entrypoint}/api/entrypoint`,
    timeoutMs: 30_000,
    ...options,
  });
}

const get = (url: string, headers: Record<string, string> = {}): HttpRequest => ({
  method: 'GET',
  url,
  headers,
});

function fetchFrom(server: TestServer, limit: number) {
  return adapter(server.origin).request(get(server.origin), limit);
}

/** Counts the bytes that a reader takes from a response stream. */
function countPulledBytes(): () => number {
  let pulled = 0;
  const prototype = ReadableStreamBYOBReader.prototype;
  const read = Reflect.get(prototype, 'read') as (
    this: ReadableStreamBYOBReader,
    view: ArrayBufferView,
  ) => Promise<{ done: boolean; value?: ArrayBufferView }>;
  vi.spyOn(prototype, 'read').mockImplementation(async function (
    this: ReadableStreamBYOBReader,
    view,
  ) {
    const result = await read.call(this, view);
    pulled += result.value?.byteLength ?? 0;
    return result as never;
  });
  return () => pulled;
}

async function failureOf(promise: Promise<unknown>): Promise<TransportError> {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(TransportError);
  return error as TransportError;
}

describe('the size limit of a response body', () => {
  test('a body within the limit is returned whole, with its text', async () => {
    // Longer than one network chunk, with characters of more than one byte.
    const body = 'é€𝄞 sequeless '.repeat(20_000);
    const server = await sending(body);

    const result = await fetchFrom(server, 1024 * 1024);

    expect(result).toMatchObject({
      status: 200,
      overLimit: false,
      byteLength: Buffer.byteLength(body),
    });
    expect(result.bodyText).toBe(body);
  });

  test('a response without a body has empty text and is not over the limit', async () => {
    const server = await start((_req, res) => res.writeHead(204).end());

    const result = await fetchFrom(server, 10);

    expect(result).toMatchObject({ status: 204, overLimit: false, byteLength: 0, bodyText: '' });
  });

  test('a body of exactly the limit is not over the limit', async () => {
    const server = await sending('a'.repeat(1000));

    const result = await fetchFrom(server, 1000);

    expect(result).toMatchObject({ overLimit: false, byteLength: 1000 });
    expect(result.bodyText).toBe('a'.repeat(1000));
  });

  test('a body one byte over the limit is over the limit and has no text', async () => {
    const server = await sending('a'.repeat(1001));

    const result = await fetchFrom(server, 1000);

    expect(result).toMatchObject({ overLimit: true, byteLength: 1001 });
    expect(result).not.toHaveProperty('bodyText');
  });

  test('a body far over the limit is pulled from the stream up to one byte past the limit', async () => {
    const server = await start((_req, res) => sendForever(res));
    const pulled = countPulledBytes();

    const result = await fetchFrom(server, 100_000);

    expect(result).toMatchObject({ overLimit: true, byteLength: 100_001 });
    expect(pulled()).toBe(100_001);
  });

  // The deadline is far below the 30 s of the adapter, whose timeout would also close it.
  test('the stream is cancelled past the limit, and the server sees the connection close', async () => {
    let closed: Promise<boolean> | undefined;
    const server = await start((_req, res) => {
      closed = new Promise((resolve) => res.on('close', () => resolve(res.writableFinished)));
      sendForever(res);
    });

    await fetchFrom(server, 1000);

    await expect(closed).resolves.toBe(false);
  }, 5000);

  test('a character that straddles the limit is never decoded', async () => {
    // The euro sign takes the bytes 1000 to 1002.
    const server = await sending(`${'a'.repeat(999)}€`);
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');

    const result = await fetchFrom(server, 1000);

    expect(result).toMatchObject({ overLimit: true, byteLength: 1001 });
    expect(result).not.toHaveProperty('bodyText');
    expect(decode).not.toHaveBeenCalled();
  });
});

describe('the headers of a response', () => {
  test('contentLength is set from the header when the server sends one', async () => {
    const server = await sending('abcde', { 'Content-Length': '5' });

    expect((await fetchFrom(server, 100)).contentLength).toBe(5);
  });

  test('contentLength is absent when the server sends no header', async () => {
    const server = await start((_req, res) => {
      res.write('abc');
      res.end('de');
    });

    expect(await fetchFrom(server, 100)).not.toHaveProperty('contentLength');
  });

  test('a compressed body is measured on its decoded bytes, and its encoding is passed through', async () => {
    const compressed = gzipSync('a'.repeat(10_000));
    const server = await sending(compressed, {
      'Content-Encoding': 'gzip',
      'Content-Length': String(compressed.length),
    });
    expect(compressed.length).toBeLessThan(1000);

    const over = await fetchFrom(server, 1000);
    const within = await fetchFrom(server, 10_000);

    expect(over).toMatchObject({ overLimit: true, byteLength: 1001 });
    expect(within).toMatchObject({ overLimit: false, byteLength: 10_000 });
    expect(within.headers['content-encoding']).toBe('gzip');
    expect(within.contentLength).toBe(compressed.length);
  });

  test('header names are in lower case, and repeated headers are joined with ", "', async () => {
    const server = await sending('', {
      'X-Sequeless-Thing': ['one', 'two'],
      'Set-Cookie': ['a=1', 'b=2'],
    });

    const { headers } = await fetchFrom(server, 100);

    expect(headers['x-sequeless-thing']).toBe('one, two');
    expect(headers['set-cookie']).toBe('a=1, b=2');
    expect(Object.keys(headers)).toEqual(Object.keys(headers).map((name) => name.toLowerCase()));
  });
});

describe('the bearer token', () => {
  const token = { bearerToken: 'secret-token' };

  test('is sent to the entry origin and not to another origin', async () => {
    const entry = await sending('');
    const other = await sending('');
    const http = adapter(entry.origin, token);

    await http.request(get(`${entry.origin}/objects`), 100);
    await http.request(get(`${other.origin}/objects`), 100);

    expect(entry.requests[0]?.headers.authorization).toBe('Bearer secret-token');
    expect(other.requests[0]?.headers).not.toHaveProperty('authorization');
  });

  test('replaces an Authorization header that the caller passes for the entry origin', async () => {
    const entry = await sending('');

    await adapter(entry.origin, token).request(
      get(entry.origin, { authorization: 'Basic caller' }),
      100,
    );

    expect(entry.requests[0]?.headers.authorization).toBe('Bearer secret-token');
  });

  test('without a token, the Authorization header of the caller reaches the entry origin', async () => {
    const entry = await sending('');

    await adapter(entry.origin).request(get(entry.origin, { Authorization: 'Basic caller' }), 100);

    expect(entry.requests[0]?.headers.authorization).toBe('Basic caller');
  });

  test('an Authorization header of the caller is dropped for another origin', async () => {
    const entry = await sending('');
    const other = await sending('');

    await adapter(entry.origin, token).request(
      get(other.origin, { AuthoriZation: 'Bearer caller', Accept: 'text/plain' }),
      100,
    );

    expect(other.requests[0]?.headers).not.toHaveProperty('authorization');
    expect(other.requests[0]?.headers.accept).toBe('text/plain');
  });
});

describe('a request', () => {
  test('carries its method, headers and body', async () => {
    let body = '';
    const server = await start((req, res) => {
      req.setEncoding('utf8').on('data', (chunk: string) => (body += chunk));
      req.on('end', () => res.end());
    });

    await adapter(server.origin).request(
      { method: 'PUT', url: server.origin, headers: { 'If-Match': '"4"' }, body: '{"a":"é"}' },
      100,
    );

    expect(server.requests[0]).toMatchObject({ method: 'PUT', headers: { 'if-match': '"4"' } });
    expect(body).toBe('{"a":"é"}');
  });

  test('a redirect is returned as a result, and its target is not requested', async () => {
    const server = await start((req, res) => {
      if (req.url === '/target') res.end('followed');
      else res.writeHead(302, { Location: '/target' }).end('moved');
    });

    const result = await fetchFrom(server, 100);

    expect(result).toMatchObject({ status: 302, bodyText: 'moved' });
    expect(result.headers['location']).toBe('/target');
    expect(server.requests.map((req) => req.url)).toEqual(['/']);
  });

  test('a failed status is a result, and one call sends one request', async () => {
    const server = await start((_req, res) =>
      res.writeHead(503, { 'Retry-After': '0' }).end('busy'),
    );

    const result = await fetchFrom(server, 100);

    expect(result).toMatchObject({ status: 503, bodyText: 'busy' });
    expect(server.requests).toHaveLength(1);
  });

  test('a lost connection is not retried', async () => {
    const server = await start((req) => req.socket.destroy());

    await failureOf(fetchFrom(server, 100));

    expect(server.requests).toHaveLength(1);
  });
});

describe('a transport failure', () => {
  test.each([
    ['a server that does not answer', () => undefined],
    [
      'a body that stops half way',
      (_req: unknown, res: import('node:http').ServerResponse) => void res.write('half'),
    ],
  ])('%s is a timeout within the configured time', async (_case, handler) => {
    const server = await start(handler);
    const started = Date.now();

    const error = await failureOf(
      adapter(server.origin, { timeoutMs: 200 }).request(get(server.origin), 100),
    );

    expect(error.kind).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test('a refused connection is a network failure', async () => {
    const server = await serve(() => undefined);
    await server.close();

    expect((await failureOf(fetchFrom(server, 100))).kind).toBe('network');
  });

  test('a body that the server cuts off is a network failure', async () => {
    const server = await start((_req, res) => {
      res.writeHead(200, { 'Content-Length': '100' });
      res.write('half', () => res.destroy());
    });

    expect((await failureOf(fetchFrom(server, 1000))).kind).toBe('network');
  });

  test('a failure does not carry the token', async () => {
    const server = await sending('');
    const http = adapter(server.origin, { bearerToken: 'secret\ntoken' });

    const error = await failureOf(http.request(get(server.origin), 100));

    expect(error.kind).toBe('network');
    expect(error.cause).toBeUndefined();
  });
});
