/**
 * The three tools: what a host lists, and what each one does with its arguments. The input schemas
 * are plain JSON Schema, and they name nothing of the way the API is reached (decision 6).
 */
import type { CallToolResult, Tool } from '@modelcontextprotocol/server';
import { OperationError, type Operations } from '../../core/api/index.js';
import { toolResult } from './result.js';

type Arguments = Readonly<Record<string, unknown>>;

interface Argument {
  type: 'string' | 'boolean' | 'object';
  description: string;
  required?: boolean;
}

interface ToolSpec {
  name: string;
  description: string;
  arguments: Record<string, Argument>;
  annotations: NonNullable<Tool['annotations']>;
  /** Runs with arguments that fit `arguments`. */
  run(operations: Operations, given: Arguments): Promise<CallToolResult>;
}

const readOnly = { readOnlyHint: true, openWorldHint: true };

const specs: ToolSpec[] = [
  {
    name: 'discover_operations',
    description:
      'List the operations available in this Sequeless workspace. Filter by words or by whether an operation changes data. Call describe_operation to learn the input of an operation before you call it.',
    arguments: {
      text: {
        type: 'string',
        description:
          'Keep operations whose name, title or description contains the text, ignoring case.',
      },
      readOnly: {
        type: 'boolean',
        description: 'true keeps operations that change no data. false keeps the others.',
      },
      cursor: { type: 'string', description: 'The nextCursor of an earlier call.' },
    },
    annotations: readOnly,
    run: async (operations, given) => toolResult(await operations.discover(given)),
  },
  {
    name: 'describe_operation',
    description:
      'Give the input of one operation as JSON Schema, and what it returns. Build the input of call_operation from it.',
    arguments: {
      name: { type: 'string', description: 'A name from discover_operations.', required: true },
    },
    annotations: readOnly,
    run: async (operations, given) =>
      toolResult(await operations.describe(given['name'] as string)),
  },
  {
    name: 'call_operation',
    description:
      'Run one operation with an input that matches its describe_operation schema. Operations that are not read-only change data. If a call times out or ends without an answer, the change may still have been saved. Look for the object before you add it again.',
    arguments: {
      name: { type: 'string', description: 'A name from discover_operations.', required: true },
      input: { type: 'object', description: 'The input, shaped as describe_operation gives it.' },
    },
    // One tool serves every operation, so the annotations cover the most dangerous case.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    async run(operations, given) {
      const outcome = await operations.call(
        given['name'] as string,
        given['input'] as Arguments | undefined,
      );
      return toolResult(outcome, !outcome.ok);
    },
  },
];

export const tools: Tool[] = specs.map(({ name, description, arguments: taken, annotations }) => {
  const required = Object.keys(taken).filter((key) => taken[key]?.required);
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(taken).map(([key, { type, description: text }]) => [
          key,
          { type, description: text },
        ]),
      ),
      additionalProperties: false,
      ...(required.length > 0 ? { required } : {}),
    },
    annotations,
  };
});

const KINDS = { string: 'text', boolean: 'true or false', object: 'an object' };

function fits(value: unknown, type: Argument['type']): boolean {
  if (type !== 'object') return typeof value === type;
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The SDK checks no arguments against a raw schema, so the tool does. */
function checkArguments({ arguments: taken }: ToolSpec, given: Arguments): void {
  const refuse = (key: string, problem: string) => {
    throw new OperationError({ title: `The argument "${key}" ${problem}.`, key });
  };
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(taken, key)) refuse(key, 'is not accepted');
  }
  for (const [key, { type, required }] of Object.entries(taken)) {
    if (given[key] === undefined) {
      if (required) refuse(key, 'is required');
    } else if (!fits(given[key], type)) refuse(key, `must be ${KINDS[type]}`);
  }
}

/** Runs a tool, or gives undefined when there is no tool of that name. */
export async function runTool(
  operations: Operations,
  name: string,
  given: Arguments,
  log: (message: string) => void,
): Promise<CallToolResult | undefined> {
  const spec = specs.find((candidate) => candidate.name === name);
  if (!spec) return undefined;
  try {
    checkArguments(spec, given);
    return await spec.run(operations, given);
  } catch (error) {
    if (error instanceof OperationError) return toolResult({ ok: false, error: error.error }, true);
    log(`The tool ${name} failed: ${error instanceof Error ? error.message : String(error)}`);
    return toolResult({ ok: false, error: { title: 'The request failed.' } }, true);
  }
}
