import { describe, expect, test } from 'vitest';
import { OperationError } from '../api/index.js';
import { TransportError } from '../spi/http-port.js';
import {
  docUrl,
  documents,
  entrypointUrl,
  fakeApi,
  fakePort,
  origin,
  type Answer,
  type ClassSpec,
  type OperationSpec,
  type FakePort,
} from '../../../test/fixtures/discovery/api.js';
import { createCatalogue } from './catalogue.js';

const MIB_4 = 4 * 1024 * 1024;

function setUp(http: FakePort, ttlSeconds = 300) {
  const warnings: string[] = [];
  const clock = { time: 0 };
  const catalogue = createCatalogue({
    http,
    entrypoint: entrypointUrl,
    ttlSeconds,
    warn: (message) => warnings.push(message),
    now: () => clock.time,
  });
  const names = async () => (await catalogue.discover()).operations.map(({ name }) => name);
  return { catalogue, warnings, clock, names, http };
}

const of = (operations: OperationSpec[], classes: ClassSpec[] = []) =>
  setUp(fakeApi(documents(operations, classes)));

async function errorOf(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(OperationError);
  return (error as OperationError).error;
}

test('there is one operation for each supported operation of each templated link', async () => {
  const { names } = of([
    { name: 'Thing.read', link: 'thing' },
    { name: 'Thing.delete', link: 'thing', method: 'DELETE' },
    { name: 'Other.read' },
  ]);

  expect(await names()).toEqual(['Thing.read', 'Thing.delete', 'Other.read']);
});

describe('an operation that cannot be offered is left out with a warning', () => {
  const body: ClassSpec = {
    id: 'ref:Body',
    title: 'Body',
    properties: [{ name: 'code', range: 'xsd:string' }],
  };

  async function leftOut(spec: Omit<OperationSpec, 'name'>, classes: ClassSpec[] = []) {
    const { names, warnings } = of([{ name: 'Bad.op', ...spec }, { name: 'Good.op' }], classes);
    expect(await names()).toEqual(['Good.op']);
    expect(warnings).toEqual([expect.stringContaining('Bad.op')]);
    return warnings[0];
  }

  test('when a template variable has the name of a body key', async () => {
    await leftOut({ template: '/api/{code}', variables: [{ name: 'code' }], expects: 'ref:Body' }, [
      body,
    ]);
  });

  describe.each(['url', 'method', 'path', 'template', 'header', 'headers', 'status'])(
    'when the denied name "%s"',
    (denied) => {
      test('is a template variable', async () => {
        await leftOut({ template: `/api/{${denied}}`, variables: [{ name: denied }] });
      });

      test('is an envelope key', async () => {
        await leftOut({ method: 'POST', expects: 'ref:Body' }, [
          { ...body, properties: [{ name: denied, range: 'xsd:string' }] },
        ]);
      });
    },
  );

  test.each(['{+x}', '{#x}', '{/x}', '{;x}', '{.x}', '{x*}', '{x:3}'])(
    'when its template has the unsupported form %s',
    async (form) => {
      await leftOut({ template: `/api/${form}` });
    },
  );

  test('when its expected class is not in the document', async () => {
    await leftOut({ method: 'POST', expects: 'ref:Unknown' });
  });
});

test('a property name under the envelope may be a denied name, because it is data', async () => {
  const { names } = of(
    [{ name: 'Thing.add', method: 'POST', expects: 'ref:Request' }],
    [
      { id: 'ref:Request', title: 'Request', properties: [{ name: 'properties', range: 'ref:P' }] },
      { id: 'ref:P', title: 'P', properties: [{ name: 'status', range: 'xsd:string' }] },
    ],
  );

  expect(await names()).toEqual(['Thing.add']);
});

describe('an unknown operation name', () => {
  test('is an error that names it', async () => {
    const { catalogue } = of([{ name: 'Thing.read' }]);

    expect(await errorOf(catalogue.get('Thing.fly'))).toEqual({
      title: 'The operation "Thing.fly" does not exist.',
      name: 'Thing.fly',
    });
  });

  test('builds the catalogue again once, and a second miss is an error', async () => {
    const { catalogue, names, http } = of([{ name: 'Thing.read' }]);
    await names();

    await errorOf(catalogue.get('Thing.fly'));

    expect(http.requests).toHaveLength(4);
  });

  test('finds an operation that appeared after the catalogue was built', async () => {
    let operations: OperationSpec[] = [{ name: 'Thing.read' }];
    const http = fakePort((url) => {
      const { entry, apidoc } = documents(operations);
      return { body: url === entrypointUrl ? entry : apidoc };
    });
    const { catalogue, names } = setUp(http);
    await names();
    operations = [{ name: 'Thing.read' }, { name: 'Thing.new' }];

    await expect(catalogue.get('Thing.new')).resolves.toMatchObject({ name: 'Thing.new' });
  });
});

describe('the catalogue is cached', () => {
  test('until its time to live ends', async () => {
    const { names, clock, http } = of([{ name: 'Thing.read' }]);
    await names();
    clock.time = 299_999;
    await names();
    expect(http.requests).toHaveLength(2);

    clock.time = 300_000;
    await names();
    expect(http.requests).toHaveLength(4);
  });

  test('and stays when a rebuild for an unknown name fails', async () => {
    let down = false;
    const { entry, apidoc } = documents([{ name: 'Thing.read' }]);
    const { catalogue, names } = setUp(
      fakePort((url) => {
        if (down) return new TransportError('network');
        return { body: url === entrypointUrl ? entry : apidoc };
      }),
    );
    await names();
    down = true;
    await errorOf(catalogue.get('Thing.fly'));

    expect(await names()).toEqual(['Thing.read']);
  });

  test.each([
    ['the entry point', entrypointUrl],
    ['the ApiDocumentation', docUrl],
  ])('not when %s says Cache-Control: no-store', async (_name, degraded) => {
    const { entry, apidoc } = documents([]);
    const { names, http } = setUp(
      fakePort((url) => ({
        headers: url === degraded ? { 'cache-control': 'private, No-Store' } : {},
        body: url === entrypointUrl ? entry : apidoc,
      })),
    );

    await names();
    await names();

    expect(http.requests).toHaveLength(4);
  });
});

describe('discovery reads', () => {
  const { entry, apidoc } = documents([{ name: 'Thing.read' }]);
  const serve = (answers: { entry?: Answer | Error; apidoc?: Answer | Error }) =>
    setUp(
      fakePort((url) =>
        url === entrypointUrl
          ? (answers.entry ?? { body: entry })
          : (answers.apidoc ?? { body: apidoc }),
      ),
    );
  const large = (document: object) => ({ ...document, padding: 'x'.repeat(MIB_4) });

  test('each document with a limit of 4 MiB and no body', async () => {
    const { names, http } = serve({});
    await names();

    expect(
      http.requests.map(({ method, url, limit, body }) => ({ method, url, limit, body })),
    ).toEqual([
      { method: 'GET', url: entrypointUrl, limit: MIB_4, body: undefined },
      { method: 'GET', url: docUrl, limit: MIB_4, body: undefined },
    ]);
    expect(http.requests[0]?.headers).toEqual({
      Accept: 'application/ld+json, application/json;q=0.9',
    });
  });

  test.each([
    ['the entry point is over 4 MiB', { entry: { body: large(entry) } }, 'entry point'],
    [
      'the ApiDocumentation is over 4 MiB',
      { apidoc: { body: large(apidoc) } },
      'API documentation',
    ],
    ['the entry point is not a success', { entry: { status: 500, body: entry } }, 'entry point'],
    ['the ApiDocumentation is not JSON', { apidoc: { body: '<html>' } }, 'API documentation'],
    ['the ApiDocumentation is a bare string', { apidoc: { body: '"x"' } }, 'API documentation'],
    [
      'the entry point has a remote context',
      { entry: { body: { '@context': `${origin}/context` } } },
      'entry point',
    ],
  ])('fail with a read error when %s', async (_name, answers, document) => {
    const { catalogue } = serve(answers);

    expect(await errorOf(catalogue.discover())).toEqual({
      title: `The ${document} could not be read.`,
    });
  });

  test('fail with the transport title when no response arrives', async () => {
    const { catalogue } = serve({ entry: new TransportError('timeout') });

    expect(await errorOf(catalogue.discover())).toEqual({ title: 'The request timed out.' });
  });

  test('cache nothing after a failure', async () => {
    let fail = true;
    const { catalogue, names } = setUp(
      fakePort((url) => {
        if (fail && url === docUrl) return { status: 503 };
        return { body: url === entrypointUrl ? entry : apidoc };
      }),
    );
    await errorOf(catalogue.discover());
    fail = false;

    expect(await names()).toEqual(['Thing.read']);
  });
});

describe('the ApiDocumentation is found', () => {
  const rel = 'http://www.w3.org/ns/hydra/core#apiDocumentation';

  test('by the Link header first', async () => {
    const { entry, apidoc } = documents([]);
    const link = `<other>; rel="next", </api/linked>; rel="${rel}"`;
    const { names, http } = setUp(
      fakePort((url) =>
        url === entrypointUrl ? { headers: { link }, body: entry } : { body: apidoc },
      ),
    );
    await names();

    expect(http.requests[1]?.url).toBe(`${origin}/api/linked`);
  });

  test('by the body when the Link header holds no usable address', async () => {
    const { entry, apidoc } = documents([]);
    const link = `<http://[>; rel="${rel}"`;
    const { names, http } = setUp(
      fakePort((url) =>
        url === entrypointUrl ? { headers: { link }, body: entry } : { body: apidoc },
      ),
    );
    await names();

    expect(http.requests[1]?.url).toBe(docUrl);
  });

  test('or else it is an error when the body names none either', async () => {
    const { catalogue } = setUp(fakePort(() => ({ body: {} })));

    expect(await errorOf(catalogue.discover())).toEqual({
      title: 'The entry point names no API documentation.',
    });
  });
});

describe('discover', () => {
  const numbered = (count: number) =>
    of(Array.from({ length: count }, (_, index) => ({ name: `Thing.${index}` })));

  test('returns at most 50 operations per page, and nextCursor is null at the end', async () => {
    const { catalogue } = numbered(120);

    const first = await catalogue.discover();
    const last = await catalogue.discover({ cursor: '100' });

    expect([first.operations.length, first.nextCursor]).toEqual([50, '50']);
    expect([last.operations.length, last.nextCursor]).toEqual([20, null]);
    expect(last.operations[0]?.name).toBe('Thing.100');
  });

  test('refuses a cursor it did not give', async () => {
    const { catalogue } = numbered(1);

    expect(await errorOf(catalogue.discover({ cursor: '05' }))).toEqual({
      title: 'Invalid cursor',
      detail: 'The cursor is not one this server gave.',
    });
  });

  const some = () =>
    of([
      { name: 'Project.read', title: 'Read', description: 'One project.' },
      { name: 'Task.edit', title: 'Edit a PROJECT task', method: 'PUT' },
      { name: 'User.delete', title: 'Delete', description: 'Removes.', method: 'DELETE' },
    ]);

  test.each([
    [{ text: 'project' }, ['Project.read', 'Task.edit']],
    [{ text: 'removes' }, ['User.delete']],
    [{ text: 'USER.' }, ['User.delete']],
    [{ readOnly: true }, ['Project.read']],
    [{ readOnly: false }, ['Task.edit', 'User.delete']],
    [{ text: 'project', readOnly: false }, ['Task.edit']],
  ])('filters by %o', async (query, expected) => {
    const { catalogue } = some();

    const { operations } = await catalogue.discover(query);

    expect(operations.map(({ name }) => name)).toEqual(expected);
  });

  test('gives the flags of an operation and nothing about how it is sent', async () => {
    const { catalogue } = some();

    const { operations } = await catalogue.discover({ text: 'User' });

    expect(operations).toEqual([
      {
        name: 'User.delete',
        title: 'Delete',
        description: 'Removes.',
        readOnly: false,
        destructive: true,
      },
    ]);
  });
});
