/**
 * The stdio transport. The SDK's own behaviour ends the process when standard input closes, so
 * there is no shutdown code here and no signal handler (decision 7).
 */
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer, type ServerOptions } from './server.js';

export function serve(options: ServerOptions): void {
  // The factory can run twice on one connection. Both servers share the catalogue cache.
  serveStdio(() => createServer(options), {
    onerror: (error) => options.log(error.message),
  });
}
