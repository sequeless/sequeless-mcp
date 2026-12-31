import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import jsonld from 'jsonld';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { expand, refuseDocuments, type DocumentLoader } from '../../src/core/internal/jsonld.js';
import { readJson } from '../project.js';

const base = 'https://api.example.org/doc/';
const fixture = (): object => readJson<object>('test/fixtures/core/jsonld-1.1.json');

let server: Server;
let contextUrl: string;
let requests = 0;

beforeAll(async () => {
  server = createServer((_request, response) => {
    requests += 1;
    response.setHeader('Content-Type', 'application/ld+json');
    response.end('{"@context":{"name":"https://example.org/ns#name"}}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  contextUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/context`;
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

beforeEach(() => {
  requests = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const refusing = () => vi.fn<DocumentLoader>(refuseDocuments);

// A downgrade to a JSON-LD 1.0 processor fails these two tests. A 1.0 processor rejects
// "@version": 1.1, and without it would ignore the scoped contexts and give different output.
describe('expansion is JSON-LD 1.1', () => {
  test('a document with type-scoped, property-scoped and protected terms expands as 1.1 says', async () => {
    const expanded = await expand(fixture(), { base, documentLoader: refuseDocuments });

    expect(expanded).toEqual(readJson('test/fixtures/core/jsonld-1.1.expanded.json'));
  });

  test('the processing mode json-ld-1.1 is set in the call to the processor', async () => {
    const call = vi.spyOn(jsonld, 'expand');

    await expand(fixture(), { base, documentLoader: refuseDocuments });

    expect(call).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]?.[1]).toMatchObject({ processingMode: 'json-ld-1.1' });
  });

  test('a document that redefines a protected term fails to expand', async () => {
    const document = {
      '@context': { '@protected': true, name: 'https://example.org/ns#name' },
      'https://example.org/ns#child': { '@context': { name: 'https://example.org/ns#other' } },
    };

    await expect(expand(document, { base, documentLoader: refuseDocuments })).rejects.toThrow(
      /protected term/,
    );
  });
});

describe('remote documents are refused', () => {
  test.each<[string, () => object]>([
    ['the document context', () => ({ '@context': contextUrl, name: 'x' })],
    ['a context in a list', () => ({ '@context': [{}, contextUrl], name: 'x' })],
    ['an imported context', () => ({ '@context': { '@import': contextUrl }, name: 'x' })],
    [
      'a property-scoped context',
      () => ({
        '@context': { child: { '@id': 'https://example.org/ns#child', '@context': contextUrl } },
        child: { name: 'x' },
      }),
    ],
  ])('a remote URL as %s fails to expand and no request is made', async (_where, document) => {
    const loader = refusing();

    await expect(expand(document(), { base, documentLoader: loader })).rejects.toThrow();

    expect(loader).toHaveBeenCalledWith(contextUrl);
    expect(requests).toBe(0);
  });

  test('a document with an inline context expands and the loader is never called', async () => {
    const loader = refusing();

    const expanded = await expand(fixture(), { base, documentLoader: loader });

    expect(expanded).toHaveLength(1);
    expect(loader).not.toHaveBeenCalled();
  });

  test('the loader that the caller passes is the one the processor uses', async () => {
    const loader = vi.fn<DocumentLoader>((url) =>
      Promise.resolve({
        documentUrl: url,
        document: { '@context': { name: 'https://example.org/ns#from-the-loader' } },
      }),
    );

    const expanded = await expand(
      { '@context': `${contextUrl}/own`, name: 'x' },
      { base, documentLoader: loader },
    );

    expect(JSON.stringify(expanded)).toContain('https://example.org/ns#from-the-loader');
    expect(loader).toHaveBeenCalledOnce();
    expect(requests).toBe(0);
  });

  test('a call without a loader fails, so the default loader of the library is never used', async () => {
    const original = jsonld.documentLoader;
    const libraryDefault = vi.fn();
    jsonld.documentLoader = libraryDefault;
    const withoutLoader = { base } as unknown as Parameters<typeof expand>[1];

    try {
      await expect(expand({ '@context': contextUrl, name: 'x' }, withoutLoader)).rejects.toThrow(
        /document loader/,
      );
    } finally {
      jsonld.documentLoader = original;
    }

    expect(libraryDefault).not.toHaveBeenCalled();
    expect(requests).toBe(0);
  });
});
