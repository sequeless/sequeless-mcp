/** `HttpPort` on the `fetch` of Node.js. */
import {
  TransportError,
  type HttpPort,
  type HttpRequest,
  type HttpResult,
} from '../../core/spi/http-port.js';

export interface HttpAdapterOptions {
  /** The configured entry point. Only its origin receives credentials. */
  entrypoint: string;
  /** The time for one request, from its start to the end of its body. */
  timeoutMs: number;
  bearerToken?: string;
}

/** The first size of the read buffer. It grows as bytes arrive, so a large limit costs nothing. */
const FIRST_BUFFER_BYTES = 64 * 1024;

/**
 * Reads at most `max` bytes, and cancels the stream when it takes the last of them. A BYOB reader
 * takes no more than its buffer holds, where a default reader takes a chunk of any size.
 */
async function readUpTo(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
  const reader = stream.getReader({ mode: 'byob' });
  let buffer = new ArrayBuffer(Math.min(max, FIRST_BUFFER_BYTES));
  let length = 0;
  while (length < max) {
    if (length === buffer.byteLength) {
      const larger = new ArrayBuffer(Math.min(max, buffer.byteLength * 2));
      new Uint8Array(larger).set(new Uint8Array(buffer));
      buffer = larger;
    }
    // A read moves the buffer into the stream, and gives it back with the value.
    const { done, value } = await reader.read(new Uint8Array(buffer, length));
    if (value) buffer = value.buffer;
    if (done) return new Uint8Array(buffer, 0, length);
    length += value.byteLength;
  }
  // The result does not depend on how the connection closes.
  reader.cancel().catch(() => {});
  return new Uint8Array(buffer, 0, length);
}

export function createHttpAdapter({
  entrypoint,
  timeoutMs,
  bearerToken,
}: HttpAdapterOptions): HttpPort {
  const trustedOrigin = new URL(entrypoint).origin;

  function headersFor({ url, headers }: HttpRequest): Headers {
    const sent = new Headers(headers);
    if (new URL(url).origin !== trustedOrigin) sent.delete('authorization');
    else if (bearerToken) sent.set('authorization', `Bearer ${bearerToken}`);
    return sent;
  }

  async function send(req: HttpRequest, limit: number, signal: AbortSignal): Promise<HttpResult> {
    const response = await fetch(req.url, {
      method: req.method,
      headers: headersFor(req),
      ...(req.body === undefined ? {} : { body: req.body }),
      redirect: 'manual',
      signal,
    });
    const bytes = response.body ? await readUpTo(response.body, limit + 1) : new Uint8Array();
    const overLimit = bytes.byteLength > limit;

    const headers: Record<string, string> = {};
    // Only Set-Cookie comes more than once from this iterator.
    for (const [name, value] of response.headers) {
      headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
    }
    const contentLength = headers['content-length'];

    return {
      status: response.status,
      headers,
      byteLength: bytes.byteLength,
      overLimit,
      ...(overLimit ? {} : { bodyText: new TextDecoder().decode(bytes) }),
      ...(contentLength === undefined ? {} : { contentLength: Number(contentLength) }),
    };
  }

  return {
    async request(req, limit) {
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        return await send(req, limit, signal);
      } catch {
        // No cause: an error of `fetch` can quote a header, and so the token.
        throw new TransportError(signal.aborted ? 'timeout' : 'network');
      }
    },
  };
}
