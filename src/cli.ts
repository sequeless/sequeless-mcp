#!/usr/bin/env node
import { initUsage, runInit } from './install/init.js';

const usage = `Usage: sequeless-mcp            start the MCP server over stdio
       sequeless-mcp init ...   add the server to a .mcp.json file

${initUsage}`;

const [command, ...args] = process.argv.slice(2);
// Standard output carries the protocol, so every line for a person goes to standard error.
const log = (message: string) => process.stderr.write(`${message}\n`);

if (command === 'init') {
  // Setting the code, not calling exit, lets the output drain.
  process.exitCode = runInit(args, {
    cwd: process.cwd(),
    out: (text) => process.stdout.write(`${text}\n`),
    err: log,
  });
} else if (command === undefined) {
  await startServer();
} else {
  log(usage);
  process.exitCode = 2;
}

/** The imports are dynamic, so `init` loads neither the MCP SDK nor the JSON-LD processor. */
async function startServer(): Promise<void> {
  const { ConfigError, readConfig } = await import('./adapters/mcp/config.js');
  let config;
  try {
    config = readConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    log(`sequeless-mcp: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  const [{ createHttpAdapter }, { createOperations }, { serve }, { readFileSync }] =
    await Promise.all([
      import('./adapters/http/http-adapter.js'),
      import('./core/internal/operations.js'),
      import('./adapters/mcp/stdio.js'),
      import('node:fs'),
    ]);
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { version?: string };
  const warn = (message: string) => log(`sequeless-mcp: ${message}`);
  serve({
    operations: createOperations({
      ...config,
      http: createHttpAdapter(config),
      warn,
    }),
    version: manifest.version ?? '0.0.0',
    log: warn,
  });
}
