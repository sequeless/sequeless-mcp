/** An MCP client for the tests: JSON-RPC by hand, in memory or over the stdio of a child process. */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { createHttpAdapter } from '../../../src/adapters/http/http-adapter.js';
import { createServer } from '../../../src/adapters/mcp/server.js';
import { createOperations } from '../../../src/core/internal/operations.js';
import { root } from '../../project.js';

export interface Response {
  jsonrpc: '2.0';
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

export interface ToolResult {
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, unknown>;
}

export interface Client {
  request(method: string, params?: object): Promise<Response>;
  notify(method: string): void;
}

export const initializeParams = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'test', version: '1' },
};

export async function handshake(client: Client): Promise<Response> {
  const answer = await client.request('initialize', initializeParams);
  client.notify('notifications/initialized');
  return answer;
}

export async function listTools(client: Client): Promise<Tool[]> {
  const { result } = await client.request('tools/list');
  return result?.['tools'] as Tool[];
}

/** Calls a tool, and checks the result rule that holds for every result (decision 10). */
export async function callTool(client: Client, name: string, args: object): Promise<ToolResult> {
  const response = await client.request('tools/call', { name, arguments: args });
  expect(response.error).toBeUndefined();
  const result = response.result as unknown as ToolResult;
  expect(result.content).toHaveLength(1);
  expect(result.content[0]?.type).toBe('text');
  expect(JSON.parse(result.content[0]?.text ?? '')).toStrictEqual(result.structuredContent);
  expect(result.content[0]?.text).toBe(JSON.stringify(result.structuredContent));
  return result;
}

export const callOperation = (client: Client, name: string, input?: object) =>
  callTool(client, 'call_operation', input === undefined ? { name } : { name, input });

interface Pending {
  send(message: object): void;
  deliver(message: Response): void;
}

function requests(send: (message: object) => void): Client & Pick<Pending, 'deliver'> {
  const waiting = new Map<number, (response: Response) => void>();
  let next = 0;
  return {
    request(method, params = {}) {
      const id = ++next;
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        send({ jsonrpc: '2.0', id, method, params });
      });
    },
    notify(method) {
      send({ jsonrpc: '2.0', method });
    },
    deliver(message) {
      if (message.id !== undefined) waiting.get(message.id)?.(message);
    },
  };
}

export interface ConnectOptions {
  entrypoint: string;
  resultLimitBytes?: number;
  timeoutMs?: number;
  bearerToken?: string;
}

/** A client of a server that is wired as the binary wires it, without a process. */
export async function connect({
  entrypoint,
  resultLimitBytes = 262_144,
  timeoutMs = 5_000,
  bearerToken,
}: ConnectOptions): Promise<Client> {
  const operations = createOperations({
    http: createHttpAdapter({
      entrypoint,
      timeoutMs,
      ...(bearerToken === undefined ? {} : { bearerToken }),
    }),
    entrypoint,
    ttlSeconds: 300,
    resultLimitBytes,
    warn: () => {},
  });
  type Transport = Parameters<ReturnType<typeof createServer>['connect']>[0];
  const transport: Transport = {
    start: () => Promise.resolve(),
    close: () => Promise.resolve(),
    send: (message) => {
      // As on a wire, only what JSON holds arrives.
      client.deliver(JSON.parse(JSON.stringify(message)) as Response);
      return Promise.resolve();
    },
  };
  const client = requests((message) => transport.onmessage?.(message as never));
  await createServer({ operations, version: '0.0.0', log: () => {} }).connect(transport);
  await handshake(client);
  return client;
}

/** Builds the package into its own directory, so no other test can remove it. */
export function build(): { bin: string; remove(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-build-'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  execFileSync(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'),
    '-p',
    join(root, 'tsconfig.build.json'),
    '--outDir',
    join(dir, 'dist'),
  ]);
  return {
    bin: join(dir, 'dist/cli.js'),
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export interface Child extends Client {
  stdin: NodeJS.WritableStream;
  out(): string;
  err(): string;
  closed: Promise<number | null>;
  stop(): void;
}

/** Runs the built binary with only the given SEQUELESS variables. */
export function run(bin: string, env: Record<string, string>, args: string[] = []): Child {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('SEQUELESS_')),
  );
  const child = spawn(process.execPath, [bin, ...args], {
    env: { ...inherited, ...env },
    timeout: 20_000,
  });
  let out = '';
  let err = '';
  let line = '';
  const client = requests((message) => child.stdin.write(`${JSON.stringify(message)}\n`));
  child.stdout.on('data', (chunk) => {
    out += String(chunk);
    const lines = (line + String(chunk)).split('\n');
    line = lines.pop() ?? '';
    for (const text of lines) {
      try {
        client.deliver(JSON.parse(text) as Response);
      } catch {
        // A line that is no message fails the test that reads `out`.
      }
    }
  });
  child.stderr.on('data', (chunk) => (err += String(chunk)));
  return {
    ...client,
    stdin: child.stdin,
    out: () => out,
    err: () => err,
    closed: new Promise((done) => child.on('close', (code) => done(code))),
    stop: () => void child.kill(),
  };
}
