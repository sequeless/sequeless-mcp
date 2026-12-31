import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { addEntry, type ServerEntry } from './merge.js';
import { writeWhole } from './write.js';

export const initUsage = `Usage: sequeless-mcp init [options]

  --entrypoint <url>  value of SEQUELESS_API_ENTRYPOINT
                      (default http://localhost:8080/api/entrypoint)
  --name <name>       key under mcpServers (default sequeless)
  --file <path>       file to create or change (default ./.mcp.json)
  --force             replace an entry that already has the name`;

export interface Io {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
}

function options(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      entrypoint: { type: 'string', default: 'http://localhost:8080/api/entrypoint' },
      name: { type: 'string', default: 'sequeless' },
      file: { type: 'string', default: '.mcp.json' },
      force: { type: 'boolean', default: false },
    },
  });
  for (const [option, value] of Object.entries(values)) {
    if (value === '') throw new Error(`Option '--${option}' needs a value`);
  }
  return values;
}

function serverEntry(entrypoint: string): ServerEntry {
  return {
    command: 'npx',
    args: ['-y', '@sequeless/mcp'],
    env: {
      SEQUELESS_API_ENTRYPOINT: entrypoint,
      // The text of a placeholder, which the host expands. The token never reaches the file.
      SEQUELESS_API_TOKEN: '${SEQUELESS_API_TOKEN}',
    },
  };
}

/** The file at `path`, or undefined when there is none. A symbolic link gives its target. */
function existingFile(path: string): { path: string; text: string; mode: number } | undefined {
  try {
    const target = realpathSync(path);
    return {
      path: target,
      text: readFileSync(target, 'utf8'),
      mode: statSync(target).mode & 0o7777,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function summary(created: boolean, replaced: boolean, name: string, path: string): string {
  if (created) return `Created ${path} with the server "${name}"`;
  if (replaced) return `Replaced the server "${name}" in ${path}`;
  return `Added the server "${name}" to ${path}`;
}

/** Runs `init` and returns the exit code. It reads no input, so it never asks a question. */
export function runInit(args: string[], io: Io): number {
  let chosen: ReturnType<typeof options>;
  try {
    chosen = options(args);
  } catch (error) {
    io.err(`${(error as Error).message}\n\n${initUsage}`);
    return 2;
  }
  const { entrypoint, name, force } = chosen;
  const path = resolve(io.cwd, chosen.file);

  try {
    const file = existingFile(path);
    const merged = addEntry(file?.text, name, serverEntry(entrypoint), force);
    if (!merged.ok) {
      io.err(`Nothing changed: ${path} ${merged.reason}.`);
      return 1;
    }
    writeWhole(file?.path ?? path, merged.text, file?.mode);

    io.out(
      `${summary(file === undefined, merged.replaced, name, path)}, with the entry point ${entrypoint}.`,
    );
    io.out(
      'If the API needs a token, set the environment variable SEQUELESS_API_TOKEN before you start your MCP host. The file holds only its name.',
    );
    return 0;
  } catch (error) {
    io.err(`Nothing changed: could not write ${path}: ${(error as Error).message}`);
    return 1;
  }
}
