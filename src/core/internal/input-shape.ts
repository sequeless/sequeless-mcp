/** Builds the JSON Schema of the input of an operation, and checks the keys of a given input. */
import { OperationError, type JsonSchema } from '../api/index.js';
import { boolean, id, nodes, one, string, types, type Node } from './jsonld.js';

/** The namespaces of the discovery documents. */

export const HYDRA = 'http://www.w3.org/ns/hydra/core#';
export const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
export const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
export const XSD = 'http://www.w3.org/2001/XMLSchema#';
export const API = 'https://sequeless.org/ns/api#';

/** The text after the last "#" or "/" of an IRI. */
export function localName(iri: string): string {
  return iri.slice(Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/')) + 1);
}

export interface Variable {
  name: string;
  required: boolean;
  description?: string;
}

/** The classes of an ApiDocumentation, by IRI. */
export type Classes = ReadonlyMap<string, Node>;

const XSD_SCHEMAS = new Map<string, JsonSchema>(
  Object.entries({
    string: { type: 'string' },
    integer: { type: 'integer' },
    long: { type: 'integer' },
    decimal: { type: 'number' },
    double: { type: 'number' },
    boolean: { type: 'boolean' },
    date: { type: 'string', format: 'date' },
    time: { type: 'string', format: 'time' },
    dateTime: { type: 'string', format: 'date-time' },
    duration: { type: 'string', format: 'duration' },
    anyURI: { type: 'string', format: 'uri' },
  } satisfies Record<string, JsonSchema>).map(([name, schema]) => [XSD + name, schema]),
);

export function classTitle(classes: Classes, iri: string): string {
  return string(classes.get(iri), HYDRA + 'title') ?? localName(iri);
}

/** The writable properties of a class that have a name, keyed by that name. */
function writableProperties(cls: Node | undefined): [string, Node][] {
  return (nodes(cls, HYDRA + 'supportedProperty') ?? []).flatMap((supported) => {
    const name = string(supported, API + 'name');
    const writable = boolean(supported, HYDRA + 'writable') === true;
    return name !== undefined && writable ? [[name, supported] as [string, Node]] : [];
  });
}

/** `path` holds the classes that are open above this property. */
function valueSchema(supported: Node, classes: Classes, path: ReadonlySet<string>): JsonSchema {
  const property = one(supported, HYDRA + 'property');
  const range = id(one(property, RDFS + 'range'));
  const description = string(supported, HYDRA + 'title');
  const titled = description === undefined ? {} : { description };
  if (range === undefined) return { description: 'A value of any type.' };

  const propertyTypes = types(property) ?? [];
  if (propertyTypes.includes(HYDRA + 'Link')) {
    return { type: 'string', description: `The id of a ${classTitle(classes, range)}.` };
  }
  const datatype = XSD_SCHEMAS.get(range);
  if (datatype) return { ...datatype, ...titled };

  const cls = classes.get(range);
  if (cls && !path.has(range) && propertyTypes.includes(RDF + 'Property')) {
    return { ...objectSchema(cls, classes, new Set(path).add(range), true), ...titled };
  }
  return { description: `A value of type ${classTitle(classes, range)}.` };
}

/** The form that `api:multiple` gives to a value inside a nested object. */
function withCardinality(scalar: JsonSchema, multiple: boolean | undefined): JsonSchema {
  if (multiple === false) return scalar;
  const list: JsonSchema = { type: 'array', items: scalar };
  return multiple ? list : { anyOf: [scalar, list] };
}

/** The keys of the envelope keep plain schemas, so only a nested object reads `api:multiple`. */
function objectSchema(
  cls: Node | undefined,
  classes: Classes,
  path: ReadonlySet<string>,
  nested: boolean,
): JsonSchema {
  const properties = writableProperties(cls);
  const required = properties
    .filter(([, supported]) => boolean(supported, HYDRA + 'required') === true)
    .map(([name]) => name);
  return {
    type: 'object',
    properties: Object.fromEntries(
      properties.map(([name, supported]) => {
        const schema = valueSchema(supported, classes, path);
        const multiple = boolean(supported, API + 'multiple');
        return [name, nested ? withCardinality(schema, multiple) : schema];
      }),
    ),
    additionalProperties: false,
    ...(required.length > 0 ? { required } : {}),
  };
}

/** The keys of the body of a request with the expected class. */
export function bodyKeys(classes: Classes, expects: string): string[] {
  return writableProperties(classes.get(expects)).map(([name]) => name);
}

/** The template variables come first, then the writable properties of the expected class. */
export function inputSchema(
  variables: readonly Variable[],
  classes: Classes,
  expects: string | undefined,
): JsonSchema {
  const body =
    expects === undefined
      ? undefined
      : objectSchema(classes.get(expects), classes, new Set([expects]), false);
  const required = [
    ...variables.filter((variable) => variable.required).map((variable) => variable.name),
    ...(body?.required ?? []),
  ];
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      ...Object.fromEntries(
        variables.map(({ name, description }): [string, JsonSchema] => [
          name,
          { type: 'string', ...(description === undefined ? {} : { description }) },
        ]),
      ),
      ...body?.properties,
    },
    additionalProperties: false,
    ...(required.length > 0 ? { required } : {}),
  };
}

/**
 * Refuses a missing required variable and a key that the operation does not take. It checks
 * nothing else, because the server validates.
 */
export function checkInput(
  { input, variables }: { input: JsonSchema; variables: readonly Variable[] },
  given: Readonly<Record<string, unknown>>,
): void {
  const missing = variables.find(
    ({ name, required }) => required && (!Object.hasOwn(given, name) || given[name] === undefined),
  );
  if (missing) {
    throw new OperationError({
      title: `The input "${missing.name}" is required.`,
      key: missing.name,
    });
  }
  const unknown = Object.keys(given).find((key) => !Object.hasOwn(input.properties ?? {}, key));
  if (unknown !== undefined) {
    throw new OperationError({ title: `The input "${unknown}" is not accepted.`, key: unknown });
  }
}
