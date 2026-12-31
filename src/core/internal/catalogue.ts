/**
 * Builds the operation catalogue from the entry point and its ApiDocumentation, and caches it.
 */
import {
  OperationError,
  type DiscoverQuery,
  type OperationDescription,
  type OperationPage,
} from '../api/index.js';
import { TransportError, type HttpPort, type HttpResult } from '../spi/http-port.js';
import { CursorError, pageAt } from './cursor.js';
import {
  API,
  bodyKeys,
  classTitle,
  HYDRA,
  inputSchema,
  localName,
  RDFS,
  type Classes,
  type Variable,
} from './input-shape.js';
import {
  boolean,
  expand,
  id,
  nodes,
  one,
  refuseDocuments,
  string,
  types,
  type Node,
} from './jsonld.js';
import { transportError } from './problem.js';
import { parseTemplate, type Template } from './template.js';

export const DOCUMENT_LIMIT_BYTES = 4 * 1024 * 1024;
export const ACCEPT = 'application/ld+json, application/json;q=0.9';

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
/** Names that would let a caller steer the request (decision 6). */
const DENIED = new Set(['url', 'method', 'path', 'template', 'header', 'headers', 'status']);

/** An operation with what a call of it needs. */
export interface CatalogueEntry extends OperationDescription {
  method: string;
  template: Template;
  /** The URL of the document that holds the template. */
  documentUrl: string;
  variables: Variable[];
  hasBody: boolean;
}

export interface Catalogue {
  discover(query?: DiscoverQuery): Promise<OperationPage>;
  /** The operation of a name. A name that the cache does not hold builds the catalogue again. */
  get(name: string): Promise<CatalogueEntry>;
}

export interface CatalogueOptions {
  http: HttpPort;
  entrypoint: string;
  ttlSeconds: number;
  warn: (message: string) => void;
  /** Milliseconds, from any fixed point. */
  now?: () => number;
}

interface Document {
  node: Node | undefined;
  headers: HttpResult['headers'];
}

/** Reads and expands one document. Every failure but a lost connection gives the same error. */
async function readDocument(http: HttpPort, url: string, name: string): Promise<Document> {
  const failed = new OperationError({ title: `The ${name} could not be read.` });
  let response: HttpResult;
  try {
    response = await http.request(
      { method: 'GET', url, headers: { Accept: ACCEPT } },
      DOCUMENT_LIMIT_BYTES,
    );
  } catch (error) {
    if (error instanceof TransportError) throw new OperationError(transportError(error.kind));
    throw failed;
  }
  const { status, headers, overLimit, bodyText } = response;
  if (status < 200 || status > 299 || overLimit) throw failed;
  try {
    const document: unknown = JSON.parse(bodyText ?? '');
    // The processor would take a string for the address of a document.
    if (typeof document !== 'object' || document === null) throw failed;
    const [node] = await expand(document, { base: url, documentLoader: refuseDocuments });
    return { node, headers };
  } catch {
    throw failed;
  }
}

/** The target of the Link header with the apiDocumentation relation. */
function linkedDocumentation(header: string | undefined, base: string): string | undefined {
  // Each link starts at a "<". A split reads a long header in linear time, unlike one pattern.
  for (const link of (header ?? '').split('<').slice(1)) {
    const end = link.indexOf('>');
    if (end < 0) continue;
    const target = link.slice(0, end);
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,]+))/i.exec(link.slice(end + 1));
    const relations = (rel?.[1] ?? rel?.[2])?.split(/\s+/);
    if (relations?.includes(HYDRA + 'apiDocumentation') && URL.canParse(target, base)) {
      return new URL(target, base).href;
    }
  }
  return undefined;
}

interface Source {
  entry: Node | undefined;
  entrypoint: string;
  classes: Classes;
  warn: (message: string) => void;
}

/** One catalogue entry, or the reason why the operation cannot be offered. */
function entryOf(
  operation: Node,
  name: string,
  template: Node | undefined,
  { entrypoint, classes }: Source,
): CatalogueEntry | string {
  const raw = string(template, HYDRA + 'template');
  if (raw === undefined) return 'the entry point has no URI template for it';
  const parsed = parseTemplate(raw);
  if (!parsed.supported) return 'its URI template has a form that is not supported';
  const method = string(operation, HYDRA + 'method');
  if (method === undefined || !METHODS.has(method)) return 'its method is not supported';
  const expects = id(one(operation, HYDRA + 'expects'));
  if (expects !== undefined && !classes.has(expects)) {
    return 'the class of its body is not in the API documentation';
  }

  const mappings = nodes(template, HYDRA + 'mapping') ?? [];
  const variables = [...new Set(parsed.template.variables)].map((variable): Variable => {
    const mapping = mappings.find((node) => string(node, HYDRA + 'variable') === variable);
    const description = string(mapping, RDFS + 'comment');
    return {
      name: variable,
      required: boolean(mapping, HYDRA + 'required') === true,
      ...(description === undefined ? {} : { description }),
    };
  });

  const body = expects === undefined ? [] : bodyKeys(classes, expects);
  const clash = variables.find((variable) => body.includes(variable.name));
  if (clash) return `"${clash.name}" is both a template variable and a body key`;
  const denied = [...variables.map((variable) => variable.name), ...body].find((key) =>
    DENIED.has(key),
  );
  if (denied !== undefined) return `the name "${denied}" is not allowed in an input`;

  const returns = id(one(operation, HYDRA + 'returns'));
  return {
    name,
    title: string(operation, HYDRA + 'title') ?? '',
    description: string(operation, HYDRA + 'description') ?? '',
    readOnly: method === 'GET',
    destructive: method === 'DELETE',
    method,
    template: parsed.template,
    documentUrl: entrypoint,
    variables,
    hasBody: expects !== undefined,
    input: inputSchema(variables, classes, expects),
    returns: returns === undefined ? null : classTitle(classes, returns),
    outcomes: (nodes(operation, HYDRA + 'possibleStatus') ?? []).flatMap(
      (status) => string(status, HYDRA + 'title') ?? [],
    ),
  };
}

/** The operations of every templated link of the entry point, in the order of the documentation. */
function entriesOf(source: Source): Map<string, CatalogueEntry> {
  const { entry, classes, warn } = source;
  const entries = new Map<string, CatalogueEntry>();
  const links = (types(entry) ?? [])
    .flatMap((type) => nodes(classes.get(type), HYDRA + 'supportedProperty') ?? [])
    .flatMap((supported) => nodes(supported, HYDRA + 'property') ?? [])
    .filter((link) => types(link)?.includes(HYDRA + 'TemplatedLink'));
  for (const link of links) {
    const iri = id(link) ?? '';
    for (const operation of nodes(link, HYDRA + 'supportedOperation') ?? []) {
      const name = string(operation, API + 'name');
      if (name === undefined) {
        warn(`Left out an operation of ${localName(iri)}: it has no name.`);
        continue;
      }
      const made = entries.has(name)
        ? 'an earlier operation has the same name'
        : entryOf(operation, name, one(entry, iri), source);
      if (typeof made === 'string') warn(`Left out the operation ${name}: ${made}.`);
      else entries.set(name, made);
    }
  }
  return entries;
}

export function createCatalogue({
  http,
  entrypoint,
  ttlSeconds,
  warn,
  now = Date.now,
}: CatalogueOptions): Catalogue {
  let cache: { entries: Map<string, CatalogueEntry>; expires: number } | undefined;

  async function build(): Promise<Map<string, CatalogueEntry>> {
    const entry = await readDocument(http, entrypoint, 'entry point');
    const documentationUrl =
      linkedDocumentation(entry.headers['link'], entrypoint) ??
      id(one(entry.node, HYDRA + 'apiDocumentation'));
    if (documentationUrl === undefined) {
      throw new OperationError({ title: 'The entry point names no API documentation.' });
    }
    const documentation = await readDocument(http, documentationUrl, 'API documentation');
    const classes: Classes = new Map(
      (nodes(documentation.node, HYDRA + 'supportedClass') ?? []).map((cls) => [
        id(cls) ?? '',
        cls,
      ]),
    );
    const entries = entriesOf({ entry: entry.node, entrypoint, classes, warn });
    // The server says no-store when a fault left the operations out.
    const degraded = [entry, documentation].some(({ headers }) =>
      /(^|,)\s*no-store\s*(,|$)/i.test(headers['cache-control'] ?? ''),
    );
    if (!degraded) cache = { entries, expires: now() + ttlSeconds * 1000 };
    return entries;
  }

  const cached = () => (cache && now() < cache.expires ? cache.entries : undefined);

  return {
    async discover({ text, readOnly, cursor } = {}) {
      const needle = text?.toLowerCase();
      const found = [...(cached() ?? (await build())).values()].filter(
        (entry) =>
          (readOnly === undefined || entry.readOnly === readOnly) &&
          (needle === undefined ||
            [entry.name, entry.title, entry.description].some((part) =>
              part.toLowerCase().includes(needle),
            )),
      );
      try {
        const { items, nextCursor } = pageAt(found, cursor);
        return {
          operations: items.map(({ name, title, description, readOnly, destructive }) => ({
            name,
            title,
            description,
            readOnly,
            destructive,
          })),
          nextCursor,
        };
      } catch (error) {
        if (!(error instanceof CursorError)) throw error;
        throw new OperationError({ title: error.title, detail: error.detail });
      }
    },

    async get(name) {
      const held = cached();
      // A catalogue that was just built needs no second build for a name it does not hold.
      const found = held?.get(name) ?? (await build()).get(name);
      if (!found) {
        throw new OperationError({ title: `The operation "${name}" does not exist.`, name });
      }
      return found;
    },
  };
}
