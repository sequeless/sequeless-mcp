/** The port through which the core sends every request. An HTTP adapter implements it. */

export interface HttpRequest {
  method: string;
  url: string;
  headers: Readonly<Record<string, string>>;
  body?: string;
}

export interface HttpResult {
  status: number;
  /** Every header name is in lower case. */
  headers: Readonly<Record<string, string>>;
  /** The bytes read: at most the limit plus one. */
  byteLength: number;
  /** True when the body is longer than the limit. */
  overLimit: boolean;
  /** The body as text. It is absent when the body is over the limit. */
  bodyText?: string;
  /** The Content-Length of the response, when the server sent it. */
  contentLength?: number;
}

export interface HttpPort {
  /**
   * Sends a request and reads at most `limit + 1` bytes of the response body. Every status is a
   * result. The promise rejects with a `TransportError` when no complete response arrives.
   */
  request(req: HttpRequest, limit: number): Promise<HttpResult>;
}

export class TransportError extends Error {
  constructor(
    readonly kind: 'timeout' | 'network',
    options?: ErrorOptions,
  ) {
    super(`Transport failure: ${kind}`, options);
    this.name = 'TransportError';
  }
}
