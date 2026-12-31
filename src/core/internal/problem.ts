/** Shapes a failed request into the error of a tool result (decision 9). */

export interface ShapedError {
  title: string;
  detail?: string;
  [extension: string]: unknown;
}

const FAILED = 'The request failed.';
const TRANSPORT_TITLES = {
  network: 'The server could not be reached.',
  timeout: 'The request timed out.',
};
const NOT_EXTENSIONS = new Set(['type', 'status', 'instance', 'title', 'detail']);

/** Removes every key that starts with "@", at any depth. */
export function withoutAtKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAtKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !key.startsWith('@'))
      .map(([key, inner]) => [key, withoutAtKeys(inner)]),
  );
}

/** The members of a problem document, or undefined when the body is not one. */
function problemOf(
  body: string,
  contentType: string | undefined,
): Record<string, unknown> | undefined {
  if (contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/problem+json') {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  return parsed as Record<string, unknown>;
}

/** The error of a response that is not a success. */
export function shapeProblem(body: string, contentType: string | undefined): ShapedError {
  const problem = problemOf(body, contentType);
  if (!problem) return { title: FAILED };
  const { title, detail } = problem;
  const extensions = Object.entries(problem).filter(([key]) => !NOT_EXTENSIONS.has(key));
  return {
    title: typeof title === 'string' && title !== '' ? title : FAILED,
    ...(typeof detail === 'string' ? { detail } : {}),
    ...(withoutAtKeys(Object.fromEntries(extensions)) as Record<string, unknown>),
  };
}

/** The error of a request that got no response. */
export function transportError(kind: keyof typeof TRANSPORT_TITLES): ShapedError {
  return { title: TRANSPORT_TITLES[kind] };
}
