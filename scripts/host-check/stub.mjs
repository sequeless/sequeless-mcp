// A stub API for the host shutdown check (docs/architecture.md). It offers one operation, an add,
// which waits before it stores the object. The objects are kept in memory.
//
//   node scripts/host-check/stub.mjs [--port 4010] [--delay 20]
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '4010' },
    delay: { type: 'string', default: '20' },
  },
});

const context = {
  hydra: 'http://www.w3.org/ns/hydra/core#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  api: 'https://sequeless.org/ns/api#',
  ref: 'https://sequeless.org/ns/ref#',
};

/** A writable property of a class. */
const property = (name, range) => ({
  '@type': 'hydra:SupportedProperty',
  'api:name': name,
  'hydra:title': name,
  'hydra:writable': true,
  'hydra:required': true,
  'api:multiple': false,
  'hydra:property': {
    '@id': `ref:${name}`,
    '@type': 'rdf:Property',
    'rdfs:range': { '@id': range },
  },
});

const hydraClass = (id, title, properties) => ({
  '@id': id,
  '@type': 'hydra:Class',
  'hydra:title': title,
  'hydra:supportedProperty': properties,
});

const entryPoint = {
  '@context': context,
  '@type': ['hydra:Resource', 'api:EntryPoint'],
  'api:Project.add': {
    '@type': 'hydra:IriTemplate',
    'hydra:template': '/api/objects/Project',
  },
};

const apiDocumentation = {
  '@context': { ...context, rdfs: 'http://www.w3.org/2000/01/rdf-schema#' },
  '@type': 'hydra:ApiDocumentation',
  'hydra:supportedClass': [
    hydraClass('api:EntryPoint', 'Entry point', [
      {
        '@type': 'hydra:SupportedProperty',
        'hydra:property': {
          '@id': 'api:Project.add',
          '@type': 'hydra:TemplatedLink',
          'hydra:supportedOperation': [
            {
              '@type': 'hydra:Operation',
              'api:name': 'Project.add',
              'hydra:title': 'Add a Project',
              'hydra:description': 'Add a Project.',
              'hydra:method': 'POST',
              'hydra:expects': { '@id': 'api:Project.AddRequest' },
              'hydra:returns': { '@id': 'ref:Project' },
            },
          ],
        },
      },
    ]),
    hydraClass('api:Project.AddRequest', 'Project add request', [
      property('properties', 'api:Project.Properties'),
    ]),
    hydraClass('api:Project.Properties', 'Project properties', [property('name', 'xsd:string')]),
    hydraClass('ref:Project', 'Project', [property('name', 'xsd:string')]),
  ],
};

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const objects = [];

async function add(req, res) {
  const body = await text(req);
  log(`add received: ${body}`);
  res.on('close', () => {
    if (!res.writableFinished) log('caller closed the connection before the answer');
  });
  // The store does not depend on the caller: it happens even when the connection is gone.
  setTimeout(
    () => {
      objects.push(body);
      const id = objects.length;
      const stored = `add stored: ${id} (${objects.length} stored)`;
      if (res.destroyed) return log(`${stored}, nobody to answer`);
      const location = `/api/objects/Project/${id}`;
      res.writeHead(201, { Location: location, ETag: '"1"' }).end();
      log(`${stored}, answered 201 ${location}`);
    },
    Number(values.delay) * 1000,
  );
}

function document(res, body) {
  res.writeHead(200, {
    'Content-Type': 'application/ld+json',
    Link: '</api/doc>; rel="http://www.w3.org/ns/hydra/core#apiDocumentation"',
  });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/entrypoint') return document(res, entryPoint);
  if (req.method === 'GET' && req.url === '/api/doc') return document(res, apiDocumentation);
  if (req.method === 'POST' && req.url === '/api/objects/Project') return void add(req, res);
  res.writeHead(404).end();
});

server.listen(Number(values.port), '127.0.0.1', () => {
  const { port } = server.address();
  log(`listening on http://127.0.0.1:${port}/api/entrypoint (add delay ${values.delay} s)`);
});
