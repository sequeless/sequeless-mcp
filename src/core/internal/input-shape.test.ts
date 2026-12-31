import { describe, expect, test } from 'vitest';
import { OperationError, type JsonSchema } from '../api/index.js';
import {
  documents,
  entrypointUrl,
  fakeApi,
  type ClassSpec,
  type OperationSpec,
} from '../../../test/fixtures/discovery/api.js';
import { createCatalogue } from './catalogue.js';
import { checkInput } from './input-shape.js';

async function inputOf(spec: Omit<OperationSpec, 'name'>, classes: ClassSpec[] = []) {
  const http = fakeApi(documents([{ name: 'Thing.edit', ...spec }], classes));
  const catalogue = createCatalogue({
    http,
    entrypoint: entrypointUrl,
    ttlSeconds: 300,
    warn: () => {},
  });
  return (await catalogue.get('Thing.edit')).input;
}

/** The schema of one property of the expected class, at the top of the input or nested. */
async function properties(classes: ClassSpec[]) {
  const input = await inputOf({ method: 'PUT', expects: 'ref:Request' }, classes);
  return input.properties ?? {};
}

const request = (...list: ClassSpec['properties']): ClassSpec => ({
  id: 'ref:Request',
  title: 'Request',
  properties: list,
});

describe('each xsd range maps to the JSON Schema of the table', () => {
  test.each([
    ['string', { type: 'string' }],
    ['integer', { type: 'integer' }],
    ['long', { type: 'integer' }],
    ['decimal', { type: 'number' }],
    ['double', { type: 'number' }],
    ['boolean', { type: 'boolean' }],
    ['date', { type: 'string', format: 'date' }],
    ['time', { type: 'string', format: 'time' }],
    ['dateTime', { type: 'string', format: 'date-time' }],
    ['duration', { type: 'string', format: 'duration' }],
    ['anyURI', { type: 'string', format: 'uri' }],
  ])('a range of xsd:%s has its schema', async (range, schema) => {
    const found = await properties([
      request({ name: 'value', title: 'Value', range: `xsd:${range}` }),
    ]);

    expect(found['value']).toEqual({ ...schema, description: 'Value' });
  });
});

test('a nested class becomes a nested object, built by the same rules', async () => {
  const found = await properties([
    request({ name: 'properties', title: 'Properties', range: 'ref:Nested', required: true }),
    {
      id: 'ref:Nested',
      title: 'Nested',
      properties: [
        { name: 'title', title: 'Title', range: 'xsd:string', required: true, multiple: false },
        { name: 'derived', range: 'xsd:string', writable: false },
      ],
    },
  ]);

  expect(found['properties']).toEqual({
    type: 'object',
    description: 'Properties',
    additionalProperties: false,
    required: ['title'],
    properties: { title: { type: 'string', description: 'Title' } },
  });
});

test('a hydra:Link becomes a string described as the id of its class', async () => {
  const found = await properties([
    request({ name: 'owner', title: 'Owner', range: 'ref:Person', link: true }),
    { id: 'ref:Person', title: 'Person', properties: [] },
  ]);

  expect(found['owner']).toEqual({ type: 'string', description: 'The id of a Person.' });
});

test('any other range is an empty object that names the class', async () => {
  const found = await properties([
    request({ name: 'year', range: 'xsd:gYear' }, { name: 'shape', range: 'ref:Shape' }),
  ]);

  expect(found['year']).toEqual({ description: 'A value of type gYear.' });
  expect(found['shape']).toEqual({ description: 'A value of type Shape.' });
});

test('a class already on the path is not expanded again', async () => {
  const found = await properties([
    request({ name: 'node', title: 'Node', range: 'ref:Node' }),
    {
      id: 'ref:Node',
      title: 'Node',
      properties: [{ name: 'parent', range: 'ref:Node', multiple: false }],
    },
  ]);

  expect(found['node']).toMatchObject({
    properties: { parent: { description: 'A value of type Node.' } },
  });
});

describe('api:multiple says the form of a value inside a nested object', () => {
  const scalar = { type: 'string', description: 'Tag' };
  const list = { type: 'array', items: scalar };

  test.each([
    ['true gives an array of the scalar schema', true, list],
    ['false gives the scalar schema', false, scalar],
    ['no marker gives either form', undefined, { anyOf: [scalar, list] }],
  ])('a marker of %s', async (_name, multiple, schema) => {
    const tag = { name: 'tag', title: 'Tag', range: 'xsd:string' };
    const found = await properties([
      request({ name: 'properties', range: 'ref:Nested' }),
      {
        id: 'ref:Nested',
        title: 'Nested',
        properties: [multiple === undefined ? tag : { ...tag, multiple }],
      },
    ]);

    expect(found['properties']).toMatchObject({ properties: { tag: schema } });
  });
});

test('envelope keys and template variables keep plain schemas', async () => {
  const input = await inputOf(
    {
      method: 'PUT',
      template: '/api/things/{id}{?expand}',
      variables: [
        { name: 'id', required: true, comment: 'The id of the Thing.' },
        { name: 'expand' },
      ],
      expects: 'ref:Request',
    },
    [request({ name: 'version', title: 'Version', range: 'xsd:long', required: true })],
  );

  expect(input.properties).toEqual({
    id: { type: 'string', description: 'The id of the Thing.' },
    expand: { type: 'string' },
    version: { type: 'integer', description: 'Version' },
  });
});

test('only writable properties appear, and required flags become required', async () => {
  const input = await inputOf({ method: 'POST', expects: 'ref:Request' }, [
    request(
      { name: 'title', range: 'xsd:string', required: true },
      { name: 'note', range: 'xsd:string' },
      { name: 'created', range: 'xsd:dateTime', writable: false, required: true },
    ),
  ]);

  expect(Object.keys(input.properties ?? {})).toEqual(['title', 'note']);
  expect(input.required).toEqual(['title']);
});

test('an operation with no variables and no body has an empty object schema', async () => {
  expect(await inputOf({})).toEqual({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {},
    additionalProperties: false,
  });
});

describe('the input of a call is checked for its keys only', () => {
  const schema: JsonSchema = {
    type: 'object',
    properties: { id: { type: 'string' }, version: { type: 'integer' } },
  };
  const variables = [{ name: 'id', required: true }];

  function errorOf(input: Record<string, unknown>) {
    try {
      checkInput({ input: schema, variables }, input);
    } catch (error) {
      expect(error).toBeInstanceOf(OperationError);
      return (error as OperationError).error;
    }
    return undefined;
  }

  test('a required variable that is missing is an error that names the key', () => {
    expect(errorOf({ version: 1 })).toEqual({ title: 'The input "id" is required.', key: 'id' });
  });

  test('an unknown key is an error that names the key', () => {
    expect(errorOf({ id: 'a', colour: 'red' })).toEqual({
      title: 'The input "colour" is not accepted.',
      key: 'colour',
    });
  });

  test('a key that every object inherits is unknown too', () => {
    expect(errorOf({ id: 'a', toString: 'x' })).toMatchObject({ key: 'toString' });
  });

  test('a value of the wrong type passes, because the server validates', () => {
    expect(errorOf({ id: 'a', version: 'not a number' })).toBeUndefined();
  });
});
