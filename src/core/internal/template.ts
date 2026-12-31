/** The three URI template forms, `{x}`, `{x,y}` and `{?x,y}` (decision 3). */

interface Expression {
  query: boolean;
  names: readonly string[];
}

export interface Template {
  /** The text before the first brace. It is the only part that is resolved as a URL. */
  prefix: string;
  parts: readonly (string | Expression)[];
  variables: readonly string[];
}

export type ParsedTemplate =
  { supported: true; template: Template } | { supported: false; expression: string };

export class TemplateVariableError extends Error {
  constructor(
    readonly key: string,
    problem: string,
  ) {
    super(`The variable "${key}" ${problem}.`);
    this.name = 'TemplateVariableError';
  }
}

const NAME = String.raw`(?:\w|%[\dA-Fa-f]{2})(?:\.?(?:\w|%[\dA-Fa-f]{2}))*`;
const EXPRESSION = new RegExp(String.raw`^\{(\??)(${NAME}(?:,${NAME})*)\}$`);
/** A prefix that stops inside the host name, such as `https://` or `//example.org`. */
const OPEN_AUTHORITY = /^(?:[a-z][a-z\d+.-]*:)?\/\/[^/?#]*$/i;

function parseExpression(piece: string): Expression | undefined {
  const match = EXPRESSION.exec(piece);
  if (!match) return undefined;
  return { query: match[1] === '?', names: (match[2] ?? '').split(',') };
}

export function parseTemplate(template: string): ParsedTemplate {
  const start = template.indexOf('{');
  const prefix = start < 0 ? template : template.slice(0, start);
  if (prefix.includes('}')) return { supported: false, expression: prefix };

  const parts: (string | Expression)[] = [];
  const variables: string[] = [];
  // A split on a captured pattern puts the expressions at the odd places.
  const pieces = start < 0 ? [] : template.slice(start).split(/(\{[^{}]*\})/);
  for (const [index, piece] of pieces.entries()) {
    if (index % 2 === 0) {
      if (/[{}]/.test(piece)) return { supported: false, expression: piece };
      if (piece) parts.push(piece);
      continue;
    }
    const expression = parseExpression(piece);
    const reachesHost = index === 1 && !expression?.query && OPEN_AUTHORITY.test(prefix);
    if (!expression || reachesHost) return { supported: false, expression: piece };
    parts.push(expression);
    variables.push(...expression.names);
  }
  return { supported: true, template: { prefix, parts, variables } };
}

/** Percent-encodes everything but the unreserved characters of RFC 3986. */
function encode(key: string, value: unknown): string {
  const text =
    typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)
      ? String(value)
      : undefined;
  if (text === undefined) {
    throw new TemplateVariableError(key, 'must be a string, a number or a boolean');
  }
  // A URL parser removes such a segment, so the request would reach another address.
  if (text === '.' || text === '..') {
    throw new TemplateVariableError(key, 'must not be "." or ".."');
  }
  // With the u flag, a surrogate matches only when it has no partner.
  if (/\p{Surrogate}/u.test(text)) {
    throw new TemplateVariableError(key, 'holds a character that UTF-8 cannot encode');
  }
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (character) => `%${character.codePointAt(0)!.toString(16).toUpperCase()}`,
  );
}

function present(values: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.hasOwn(values, key) && values[key] !== undefined;
}

function expandExpression(
  { query, names }: Expression,
  values: Readonly<Record<string, unknown>>,
): string {
  const given = names.filter((name) => present(values, name));
  if (!query) return given.map((name) => encode(name, values[name])).join(',');
  if (given.length === 0) return '';
  const pairs = given.map((name) => `${name}=${encode(name, values[name])}`);
  return `?${pairs.join('&')}`;
}

/** The URL of a template. `documentUrl` is the URL of the document that holds the template. */
export function expandTemplate(
  { prefix, parts }: Template,
  {
    documentUrl,
    values,
    required = [],
  }: {
    documentUrl: string;
    values: Readonly<Record<string, unknown>>;
    required?: readonly string[];
  },
): string {
  const missing = required.find((key) => !present(values, key));
  if (missing !== undefined) throw new TemplateVariableError(missing, 'is required');

  const rest = parts
    .map((part) => (typeof part === 'string' ? part : expandExpression(part, values)))
    .join('');
  // With no prefix, the expanded text is itself the relative reference.
  if (prefix === '') return new URL(rest, documentUrl).href;
  return new URL(prefix, documentUrl).href + rest;
}
