import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { runInit } from '../../src/install/init.js';

/** A fresh project directory for each test, and a way to run `init` in it. */
export function project() {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'init-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  return {
    path: (name = '.mcp.json') => join(dir, name),
    text: (name = '.mcp.json') => readFileSync(join(dir, name), 'utf8'),
    json: (name = '.mcp.json') => JSON.parse(readFileSync(join(dir, name), 'utf8')) as unknown,
    files: () => readdirSync(dir).sort(),
    init(...args: string[]) {
      let out = '';
      let err = '';
      const code = runInit(args, {
        cwd: dir,
        out: (text) => (out += `${text}\n`),
        err: (text) => (err += `${text}\n`),
      });
      return { code, out, err };
    },
  };
}

export const entry = (entrypoint = 'http://localhost:8080/api/entrypoint') => ({
  command: 'npx',
  args: ['-y', '@sequeless/mcp'],
  env: {
    SEQUELESS_API_ENTRYPOINT: entrypoint,
    SEQUELESS_API_TOKEN: '${SEQUELESS_API_TOKEN}',
  },
});
