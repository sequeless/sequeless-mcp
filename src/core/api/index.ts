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

/** A failure that the caller of the core can show as it is. */
export class OperationError extends Error {
  constructor(readonly error: ErrorBody) {
    super(error.title);
    this.name = 'OperationError';
  }
}
