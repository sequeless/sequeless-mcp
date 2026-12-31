import { describe, expect, test } from 'vitest';
import {
  boolean,
  expand,
  id,
  integer,
  nodes,
  one,
  refuseDocuments,
  string,
  types,
  type Node,
} from './jsonld.js';

const ex = (name: string): string => `https://example.org/ns#${name}`;

async function expanded(document: object): Promise<Node> {
  const [node] = await expand(
    { '@context': { ex: ex('') }, ...document },
    { base: 'https://api.example.org/doc', documentLoader: refuseDocuments },
  );
  if (!node) throw new Error('the document expanded to nothing');
  return node;
}

describe('reading wrapped values', () => {
  test('a scalar wrapped as a value object is read as a string, an integer or a boolean', async () => {
    const node = await expanded({ 'ex:name': 'x', 'ex:count': 3, 'ex:open': false });

    expect(string(node, ex('name'))).toBe('x');
    expect(integer(node, ex('count'))).toBe(3);
    expect(boolean(node, ex('open'))).toBe(false);
  });

  test('an empty string, zero and false are values and are not read as missing', async () => {
    const node = await expanded({ 'ex:name': '', 'ex:count': 0, 'ex:open': false });

    expect([
      string(node, ex('name')),
      integer(node, ex('count')),
      boolean(node, ex('open')),
    ]).toEqual(['', 0, false]);
  });

  test('an IRI wrapped as an identifier is read from the node that holds it', async () => {
    const node = await expanded({ '@id': 'things/1', 'ex:owner': { '@id': 'users/u1' } });

    expect(id(node)).toBe('https://api.example.org/things/1');
    expect(id(one(node, ex('owner')))).toBe('https://api.example.org/users/u1');
  });

  test('the types of a node are read as a list of IRIs', async () => {
    const node = await expanded({ '@type': ['ex:A', 'ex:B'] });

    expect(types(node)).toEqual([ex('A'), ex('B')]);
  });

  test('every node under a property is read in order, also from a JSON-LD list', async () => {
    const node = await expanded({
      'ex:plain': [{ 'ex:name': 'a' }, { 'ex:name': 'b' }],
      'ex:listed': { '@list': [{ 'ex:name': 'c' }, { 'ex:name': 'd' }] },
    });

    const names = (iri: string) => nodes(node, iri)?.map((child) => string(child, ex('name')));
    expect(names(ex('plain'))).toEqual(['a', 'b']);
    expect(names(ex('listed'))).toEqual(['c', 'd']);
  });

  test('a scalar in a JSON-LD list is read like a scalar outside one', async () => {
    const node = await expanded({ 'ex:name': { '@list': ['first', 'second'] } });

    expect(string(node, ex('name'))).toBe('first');
  });
});

describe('a missing value', () => {
  const readers: [string, (node: Node | undefined) => unknown][] = [
    ['nodes', (node) => nodes(node, ex('missing'))],
    ['one', (node) => one(node, ex('missing'))],
    ['string', (node) => string(node, ex('missing'))],
    ['integer', (node) => integer(node, ex('missing'))],
    ['boolean', (node) => boolean(node, ex('missing'))],
    ['id', (node) => id(node)],
    ['types', (node) => types(node)],
  ];

  test.each(readers)('%s gives undefined for it, and for a missing node', async (_name, read) => {
    const node = await expanded({ 'ex:name': 'x' });

    expect(read(node)).toBeUndefined();
    expect(read(undefined)).toBeUndefined();
  });

  test('a value of another kind is read as missing', async () => {
    const node = await expanded({ 'ex:name': 'x', 'ex:count': 1.5, 'ex:owner': { '@id': 'u1' } });

    expect(string(node, ex('count'))).toBeUndefined();
    expect(integer(node, ex('count'))).toBeUndefined();
    expect(integer(node, ex('name'))).toBeUndefined();
    expect(boolean(node, ex('name'))).toBeUndefined();
    expect(string(node, ex('owner'))).toBeUndefined();
    expect(nodes(node, ex('name'))).toBeUndefined();
    expect(one(node, ex('name'))).toBeUndefined();
  });

  test('a property named like a member of every object is read as missing', async () => {
    const node = await expanded({ 'ex:name': 'x' });

    expect(nodes(node, 'constructor')).toBeUndefined();
    expect(string(node, '__proto__')).toBeUndefined();
  });
});
