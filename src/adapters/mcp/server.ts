/** The MCP server of the three tools, on the low-level `Server` of the SDK (decision 1). */
import { ProtocolError, ProtocolErrorCode, Server } from '@modelcontextprotocol/server';
import type { Operations } from '../../core/api/index.js';
import { runTool, tools } from './tools.js';

export interface ServerOptions {
  operations: Operations;
  version: string;
  /** Takes one line for the operator. It must never write to standard output. */
  log: (message: string) => void;
}

export function createServer({ operations, version, log }: ServerOptions): Server {
  const server = new Server({ name: 'sequeless-mcp', version }, { capabilities: { tools: {} } });
  server.setRequestHandler('tools/list', () => ({ tools }));
  server.setRequestHandler('tools/call', async ({ params }) => {
    const result = await runTool(operations, params.name, params.arguments ?? {}, log);
    if (result) return result;
    throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Unknown tool: ${params.name}`);
  });
  return server;
}
