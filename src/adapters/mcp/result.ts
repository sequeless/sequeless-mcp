/** The shape of every tool result (decision 10). */
import type { CallToolResult } from '@modelcontextprotocol/server';

/** The same object twice: as data, and as the one text item for a host that reads only text. */
export function toolResult(value: object, isError = false): CallToolResult {
  return {
    structuredContent: value,
    content: [{ type: 'text', text: JSON.stringify(value) }],
    ...(isError ? { isError } : {}),
  };
}
