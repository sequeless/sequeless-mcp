/** The types that callers of the core use. */

/** An operation as a list shows it. */
export interface OperationSummary {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
}

/** A JSON Schema, as far as the core builds one. */
export interface JsonSchema {
  $schema?: string;
  type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
  format?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
}

export interface OperationDescription extends OperationSummary {
  input: JsonSchema;
  /** The title of the class that the operation returns. */
  returns: string | null;
  outcomes: string[];
}

export interface DiscoverQuery {
  text?: string;
  readOnly?: boolean;
  cursor?: string;
}

export interface OperationPage {
  operations: OperationSummary[];
  nextCursor: string | null;
}

export interface ErrorBody {
  title: string;
  detail?: string;
  [extension: string]: unknown;
}

/** The outcome of a call. */
export type CallOutcome =
  | { ok: true; result: unknown }
  /** A change that was saved, with a result that is too large to show. */
  | { ok: true; message: string; id?: string; version?: number }
  | { ok: false; error: ErrorBody };

export interface Operations {
  /** Rejects with an `OperationError`. */
  discover(query?: DiscoverQuery): Promise<OperationPage>;
  /** Rejects with an `OperationError`. */
  describe(name: string): Promise<OperationDescription>;
  /** A failure of the call is an outcome, not a rejection. */
  call(name: string, input?: Readonly<Record<string, unknown>>): Promise<CallOutcome>;
}

/** A failure that the caller of the core can show as it is. */
export class OperationError extends Error {
  constructor(readonly error: ErrorBody) {
    super(error.title);
    this.name = 'OperationError';
  }
}
