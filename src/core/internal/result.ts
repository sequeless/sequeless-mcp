/** Decides the outcome of a call (decision 10). Nothing is ever cut. */
import type { CallOutcome } from '../api/index.js';
import { TransportError, type HttpResult } from '../spi/http-port.js';
import { shapeProblem, transportError, withoutAtKeys } from './problem.js';

export interface CallContext {
  /** A read changes no data. */
  kind: 'read' | 'write';
  limit: number;
  /** The address that the request went to. */
  url: string;
  /** The id that the caller put in the address. */
  sentId?: string;
}

const FAILED = 'The request failed.';
const TOO_LARGE = 'The result is too large';
const ASK_FOR_LESS =
  'Ask for less: a smaller page, fewer facets, no expanded relationships or a narrower filter.';
const SAVED = 'The change was saved. The result is too large to show. Do not repeat the call.';

/** The last path segment of the Location header. */
function createdId(location: string | undefined, url: string): string | undefined {
  // An empty value would resolve to the address of the request.
  if (!location || !URL.canParse(location, url)) return undefined;
  const segment = new URL(location, url).pathname.split('/').findLast((part) => part !== '');
  try {
    return segment === undefined ? undefined : decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The version that an ETag such as `"4"` holds. */
function versionOf(etag: string | undefined): number | undefined {
  const digits = /^(?:W\/)?"(\d+)"$/.exec(etag ?? '')?.[1];
  return digits === undefined ? undefined : Number(digits);
}

function savedWithoutObject({ headers }: HttpResult, { url, sentId }: CallContext): CallOutcome {
  const savedId = createdId(headers['location'], url) ?? sentId;
  const version = versionOf(headers['etag']);
  return {
    ok: true,
    message: SAVED,
    ...(savedId === undefined ? {} : { id: savedId }),
    ...(version === undefined ? {} : { version }),
  };
}

function tooLargeToRead({ headers, contentLength }: HttpResult, limit: number): CallOutcome {
  // Content-Length of a compressed body is its compressed size.
  const sized = contentLength !== undefined && headers['content-encoding'] === undefined;
  return {
    ok: false,
    error: {
      title: TOO_LARGE,
      detail: ASK_FOR_LESS,
      limitBytes: limit,
      ...(sized ? { sizeBytes: contentLength } : {}),
    },
  };
}

function parsed(body: string): unknown {
  if (body === '') return null;
  try {
    return withoutAtKeys(JSON.parse(body));
  } catch {
    return body;
  }
}

export function shapeResult(response: HttpResult, context: CallContext): CallOutcome {
  const { status, headers, overLimit, bodyText = '' } = response;
  if (status < 200 || status > 299) {
    const error = overLimit
      ? { title: FAILED, limitBytes: context.limit }
      : shapeProblem(bodyText, headers['content-type']);
    return { ok: false, error };
  }
  if (!overLimit) return { ok: true, result: parsed(bodyText) };
  return context.kind === 'read'
    ? tooLargeToRead(response, context.limit)
    : savedWithoutObject(response, context);
}

/** The outcome of a request that got no response. */
export function shapeNoResponse(error: unknown): CallOutcome {
  return {
    ok: false,
    error: error instanceof TransportError ? transportError(error.kind) : { title: FAILED },
  };
}
