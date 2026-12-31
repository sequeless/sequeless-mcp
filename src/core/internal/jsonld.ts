/**
 * The only file that knows the shapes of expanded JSON-LD (decision 4). Every other file reads an
 * expanded document through these helpers.
 */
import jsonld from 'jsonld';

/** A node of an expanded document. Read it with the helpers, never by its keys. */
export interface Node {
  readonly [key: string]: unknown;
}

export interface RemoteDocument {
  documentUrl: string;
  document: unknown;
}

export type DocumentLoader = (url: string) => Promise<RemoteDocument>;

/** The loader that refuses every remote document (decision 2). */
export const refuseDocuments: DocumentLoader = (url) =>
  Promise.reject(new Error(`Remote documents are refused: ${url}`));

/** Expands a document as JSON-LD 1.1. `base` is the URL of the document. */
export async function expand(
  document: object,
  { base, documentLoader }: { base: string; documentLoader: DocumentLoader },
): Promise<Node[]> {
  // Without this check, the library would fall back to its own loader, which fetches.
  if (typeof documentLoader !== 'function') {
    throw new TypeError('Expansion needs a document loader from the caller.');
  }
  return jsonld.expand(document, { base, documentLoader, processingMode: 'json-ld-1.1' });
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function own(node: Node | undefined, key: string): unknown {
  return node && Object.hasOwn(node, key) ? node[key] : undefined;
}

/** The entries under a property, with the entries of a list in place of the list. */
function entries(node: Node | undefined, iri: string): Node[] {
  const found = own(node, iri);
  if (!Array.isArray(found)) return [];
  return found.filter(isNode).flatMap((entry) => {
    const list = own(entry, '@list');
    return Array.isArray(list) ? list.filter(isNode) : [entry];
  });
}

function scalar(node: Node | undefined, iri: string): unknown {
  return own(
    entries(node, iri).find((entry) => Object.hasOwn(entry, '@value')),
    '@value',
  );
}

/** The nodes under a property. */
export function nodes(node: Node | undefined, iri: string): Node[] | undefined {
  const found = entries(node, iri).filter((entry) => !Object.hasOwn(entry, '@value'));
  return found.length > 0 ? found : undefined;
}

/** The first node under a property. */
export function one(node: Node | undefined, iri: string): Node | undefined {
  return nodes(node, iri)?.[0];
}

export function string(node: Node | undefined, iri: string): string | undefined {
  const value = scalar(node, iri);
  return typeof value === 'string' ? value : undefined;
}

export function integer(node: Node | undefined, iri: string): number | undefined {
  const value = scalar(node, iri);
  return Number.isSafeInteger(value) ? (value as number) : undefined;
}

export function boolean(node: Node | undefined, iri: string): boolean | undefined {
  const value = scalar(node, iri);
  return typeof value === 'boolean' ? value : undefined;
}

/** The IRI of a node. For an IRI-valued property, `id(one(node, property))`. */
export function id(node: Node | undefined): string | undefined {
  const value = own(node, '@id');
  return typeof value === 'string' ? value : undefined;
}

/** The type IRIs of a node. */
export function types(node: Node | undefined): string[] | undefined {
  const value = own(node, '@type');
  if (!Array.isArray(value)) return undefined;
  const found = value.filter((entry): entry is string => typeof entry === 'string');
  return found.length > 0 ? found : undefined;
}
