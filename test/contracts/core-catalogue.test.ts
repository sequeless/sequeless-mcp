import { describe, expect, test } from 'vitest';
import { createCatalogue } from '../../src/core/internal/catalogue.js';
import { expandTemplate } from '../../src/core/internal/template.js';
import { fixtureApi, origin, type FakePort } from '../fixtures/discovery/api.js';

function catalogueOf(http: FakePort, entrypoint = `${origin}/api/entrypoint`) {
  const warnings: string[] = [];
  const catalogue = createCatalogue({
    http,
    entrypoint,
    ttlSeconds: 300,
    warn: (message) => warnings.push(message),
  });
  const names = async () => (await catalogue.discover()).operations.map(({ name }) => name);
  return { catalogue, names, warnings };
}

describe('the operations of the Project documents', () => {
  const ops = () => catalogueOf(fixtureApi('ops'));

  test('are browse, read, edit and delete, in the order of the ApiDocumentation', async () => {
    const { names, warnings } = ops();

    expect(await names()).toEqual([
      'Project.browse',
      'Project.read',
      'Project.edit',
      'Project.delete',
    ]);
    expect(warnings).toEqual([]);
  });

  test('describe the edit with its input, what it returns and its outcomes', async () => {
    const edit = await ops().catalogue.get('Project.edit');

    expect(edit.returns).toBe('Project');
    expect(edit.outcomes[0]).toBe('The updated object');
    expect(edit.input.required).toEqual(['id', 'version', 'properties']);
    expect(edit.input.properties).toMatchObject({
      id: { type: 'string', description: 'The id of the Project.' },
      version: { type: 'integer' },
      properties: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          budget: { anyOf: [{ type: 'number' }, { type: 'array' }] },
          owner: { type: 'array', items: { description: 'The id of a User.' } },
          sponsor: { anyOf: [{ description: 'The id of a Org.' }, { type: 'array' }] },
        },
      },
    });
  });

  test('name no transport key at the top of any input', async () => {
    const { catalogue, names } = ops();
    const denied = ['url', 'method', 'path', 'template', 'header', 'headers', 'status'];

    for (const name of await names()) {
      const { input } = await catalogue.get(name);
      expect(Object.keys(input.properties ?? {}).filter((key) => denied.includes(key))).toEqual([]);
    }
  });
});

test('a name clash and a second operation of one name are left out', async () => {
  const { names, warnings } = catalogueOf(fixtureApi('clash'));

  expect(await names()).toEqual(['Thing.read']);
  expect(warnings).toHaveLength(2);
});

test('an unsupported template and a link with no template are left out', async () => {
  const { names, warnings } = catalogueOf(fixtureApi('unsupported'));

  expect(await names()).toEqual(['Thing.read']);
  expect(warnings).toHaveLength(2);
});

test('classes that refer to each other end at the class already on the path', async () => {
  const edit = await catalogueOf(fixtureApi('cycle')).catalogue.get('Node.edit');

  expect(edit.input.properties?.['properties']).toMatchObject({
    properties: {
      parent: { anyOf: [{ description: 'A value of type Node properties.' }, {}] },
      peer: {
        anyOf: [
          {
            properties: {
              back: { anyOf: [{ description: 'A value of type Node properties.' }, {}] },
            },
          },
          {},
        ],
      },
    },
  });
});

describe('relative IRIs resolve against the document that holds them', () => {
  async function urlOfRead(http: FakePort, entrypoint: string) {
    const { catalogue } = catalogueOf(http, entrypoint);
    const read = await catalogue.get('Project.read');
    return expandTemplate(read.template, { documentUrl: read.documentUrl, values: { id: '1' } });
  }

  test('with a relative base', async () => {
    const http = fixtureApi('ops');

    const url = await urlOfRead(http, `${origin}/api/entrypoint`);

    expect(url).toBe(`${origin}/api/objects/Project/1`);
    expect(http.requests[1]?.url).toBe(`${origin}/api/doc`);
  });

  test('with an absolute base on another origin', async () => {
    const http = fixtureApi('absolute', 'https://public.example.net');
    const url = await urlOfRead(http, `${origin}/api/entrypoint`);

    expect(url).toBe('https://public.example.net/api/objects/Project/1');
    expect(http.requests[1]?.url).toBe('https://public.example.net/api/doc');
  });
});
