/** The facade of the core: discover, describe and call the operations of one API. */
import { OperationError, type CallOutcome, type Operations } from '../api/index.js';
import type { HttpPort, HttpRequest, HttpResult } from '../spi/http-port.js';
import {
  ACCEPT,
  createCatalogue,
  type CatalogueEntry,
  type CatalogueOptions,
} from './catalogue.js';
import { checkInput } from './input-shape.js';
import { shapeNoResponse, shapeResult } from './result.js';
import { expandTemplate, TemplateVariableError } from './template.js';

export interface OperationsOptions extends CatalogueOptions {
  http: HttpPort;
  /** The largest body of a call that is returned, in bytes. */
  resultLimitBytes: number;
}

/** The template variables go into the address, and every other key goes into the body. */
function requestOf(
  { method, template, documentUrl, variables, hasBody }: CatalogueEntry,
  input: Readonly<Record<string, unknown>>,
): HttpRequest {
  const names = new Set(variables.map((variable) => variable.name));
  const url = expandTemplate(template, {
    documentUrl,
    values: Object.fromEntries(Object.entries(input).filter(([key]) => names.has(key))),
  });
  if (!hasBody) return { method, url, headers: { Accept: ACCEPT } };
  return {
    method,
    url,
    headers: { Accept: ACCEPT, 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(Object.entries(input).filter(([k]) => !names.has(k)))),
  };
}

/** The error of a call that was refused before it was sent. */
function refused(error: unknown): CallOutcome {
  if (error instanceof OperationError) return { ok: false, error: error.error };
  if (error instanceof TemplateVariableError) {
    return { ok: false, error: { title: error.message, key: error.key } };
  }
  return { ok: false, error: { title: 'The request failed.' } };
}

export function createOperations({ resultLimitBytes, ...options }: OperationsOptions): Operations {
  const catalogue = createCatalogue(options);

  return {
    discover: (query) => catalogue.discover(query),

    async describe(name) {
      const { title, description, readOnly, destructive, input, returns, outcomes } =
        await catalogue.get(name);
      return { name, title, description, readOnly, destructive, input, returns, outcomes };
    },

    async call(name, input = {}) {
      let entry: CatalogueEntry;
      let request: HttpRequest;
      try {
        entry = await catalogue.get(name);
        checkInput(entry, input);
        request = requestOf(entry, input);
      } catch (error) {
        return refused(error);
      }
      let response: HttpResult;
      try {
        response = await options.http.request(request, resultLimitBytes);
      } catch (error) {
        return shapeNoResponse(error);
      }
      const sentId = input['id'];
      return shapeResult(response, {
        kind: entry.readOnly ? 'read' : 'write',
        limit: resultLimitBytes,
        url: request.url,
        ...(entry.variables.some((variable) => variable.name === 'id') &&
        (typeof sentId === 'string' || typeof sentId === 'number')
          ? { sentId: String(sentId) }
          : {}),
      });
    },
  };
}
