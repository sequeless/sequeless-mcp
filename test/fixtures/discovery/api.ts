import type { HttpPort, HttpRequest, HttpResult } from '../../../src/core/spi/http-port.js';
import { read } from '../../project.js';

export const origin = 'https://api.example.org';
export const entrypointUrl = `${origin}/api/entrypoint`;
export const docUrl = `${origin}/api/doc`;

export const context = {
  hydra: 'http://www.w3.org/ns/hydra/core#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  api: 'https://sequeless.org/ns/api#',
  ref: 'https://sequeless.org/ns/ref#',
};

export interface VariableSpec {
  name: string;
  required?: boolean;
  comment?: string;
}

export interface OperationSpec {
  name: string;
  /** Operations with the same link share one templated link. The default is the name. */
  link?: string;
  template?: string;
  variables?: VariableSpec[];
  method?: string;
  title?: string;
  description?: string;
  expects?: string;
  returns?: string;
  statuses?: string[];
}

export interface PropertySpec {
  name: string;
  range: string;
  link?: boolean;
  title?: string;
  writable?: boolean;
  required?: boolean;
  multiple?: boolean;
}

export interface ClassSpec {
  id: string;
  title: string;
  properties: PropertySpec[];
}

function supportedProperty(spec: PropertySpec): object {
  return {
    '@type': 'hydra:SupportedProperty',
    'api:name': spec.name,
    'hydra:title': spec.title ?? spec.name,
    'hydra:writable': spec.writable ?? true,
    ...(spec.required === undefined ? {} : { 'hydra:required': spec.required }),
    ...(spec.multiple === undefined ? {} : { 'api:multiple': spec.multiple }),
    'hydra:property': {
      '@id': `ref:${spec.name}`,
      '@type': spec.link ? 'hydra:Link' : 'rdf:Property',
      'rdfs:range': { '@id': spec.range },
    },
  };
}

function operation(spec: OperationSpec): object {
  return {
    '@type': 'hydra:Operation',
    'api:name': spec.name,
    'hydra:title': spec.title ?? spec.name,
    'hydra:description': spec.description ?? '',
    'hydra:method': spec.method ?? 'GET',
    ...(spec.expects === undefined ? {} : { 'hydra:expects': { '@id': spec.expects } }),
    ...(spec.returns === undefined ? {} : { 'hydra:returns': { '@id': spec.returns } }),
    'hydra:possibleStatus': (spec.statuses ?? []).map((title, index) => ({
      '@type': 'hydra:Status',
      'hydra:statusCode': 200 + index,
      'hydra:title': title,
    })),
  };
}

/** The entry point and the ApiDocumentation that hold the given operations and classes. */
export function documents(operations: OperationSpec[], classes: ClassSpec[] = []) {
  const links = new Map<string, OperationSpec[]>();
  for (const spec of operations) {
    const link = spec.link ?? spec.name;
    links.set(link, [...(links.get(link) ?? []), spec]);
  }
  const entry: Record<string, unknown> = {
    '@context': context,
    '@type': ['hydra:Resource', 'api:EntryPoint'],
    'hydra:apiDocumentation': { '@id': '/api/doc' },
  };
  for (const [link, [first]] of links) {
    entry[`api:${link}`] = {
      '@type': 'hydra:IriTemplate',
      'hydra:template': first?.template ?? '/api/things',
      'hydra:mapping': (first?.variables ?? []).map((variable) => ({
        '@type': 'hydra:IriTemplateMapping',
        'hydra:variable': variable.name,
        'hydra:required': variable.required ?? false,
        ...(variable.comment === undefined ? {} : { 'rdfs:comment': variable.comment }),
      })),
    };
  }
  const apidoc = {
    '@context': context,
    '@type': 'hydra:ApiDocumentation',
    'hydra:supportedClass': [
      ...classes.map((spec) => ({
        '@id': spec.id,
        '@type': 'hydra:Class',
        'hydra:title': spec.title,
        'hydra:supportedProperty': spec.properties.map(supportedProperty),
      })),
      {
        '@id': 'api:EntryPoint',
        '@type': 'hydra:Class',
        'hydra:supportedProperty': [...links].map(([link, specs]) => ({
          '@type': 'hydra:SupportedProperty',
          'hydra:property': {
            '@id': `api:${link}`,
            '@type': 'hydra:TemplatedLink',
            'hydra:supportedOperation': specs.map(operation),
          },
        })),
      },
    ],
  };
  return { entry, apidoc };
}

/** An answer of the fake server. A string body is sent as it is, anything else as JSON. */
export interface Answer {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  contentLength?: number;
}

export interface FakePort extends HttpPort {
  requests: (HttpRequest & { limit: number })[];
}

/** A port that reads at most the limit plus one byte, as the port contract says. */
export function fakePort(answer: (url: string) => Answer | Error): FakePort {
  const requests: FakePort['requests'] = [];
  return {
    requests,
    request(req, limit) {
      requests.push({ ...req, limit });
      const given = answer(req.url);
      if (given instanceof Error) return Promise.reject(given);
      const { status = 200, headers = {}, body = '', contentLength } = given;
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      const bytes = new TextEncoder().encode(text).length;
      const overLimit = bytes > limit;
      const result: HttpResult = {
        status,
        headers,
        byteLength: overLimit ? limit + 1 : bytes,
        overLimit,
        ...(overLimit ? {} : { bodyText: text }),
        ...(contentLength === undefined ? {} : { contentLength }),
      };
      return Promise.resolve(result);
    },
  };
}

/** A server of the two discovery documents. */
export function fakeApi(
  { entry, apidoc }: { entry: object; apidoc: object },
  headers: Record<string, string> = {},
): FakePort {
  return fakePort((url) => ({ headers, body: url === entrypointUrl ? entry : apidoc }));
}

/** A server of one fixture pair, with `__BASE__` replaced. */
export function fixtureApi(pair: string, base = origin): FakePort {
  const load = (kind: string) =>
    JSON.parse(
      read(`test/fixtures/discovery/${kind}-${pair}.json`).replaceAll('__BASE__', base),
    ) as object;
  return fakeApi({ entry: load('entrypoint'), apidoc: load('apidoc') });
}
