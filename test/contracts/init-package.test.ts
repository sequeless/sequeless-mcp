import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readJson, root } from '../project.js';

// Builds into its own directory: package.test.ts rebuilds dist/ while the tests run.
let built = '';
beforeAll(() => {
  built = mkdtempSync(join(tmpdir(), 'init-build-'));
  writeFileSync(join(built, 'package.json'), '{"type":"module"}');
  execFileSync(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'),
    '-p',
    join(root, 'tsconfig.build.json'),
    '--outDir',
    join(built, 'dist'),
  ]);
});
afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

/** Runs the built binary as a terminal would, and leaves standard input open without an answer. */
function binary(args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  const terminal = 'data:text/javascript,process.stdin.isTTY=true;process.stdout.isTTY=true';
  const child = spawn(
    process.execPath,
    ['--import', terminal, join(built, 'dist/cli.js'), ...args],
    { cwd: built, timeout: 20_000 },
  );
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += String(chunk)));
  child.stderr.on('data', (chunk) => (err += String(chunk)));
  return new Promise((done) => child.on('close', (code) => done({ code, out, err })));
}

test('the package exposes the binary sequeless-mcp at dist/cli.js', () => {
  expect(readJson<{ bin?: unknown }>('package.json').bin).toEqual({
    'sequeless-mcp': 'dist/cli.js',
  });
  expect(readFileSync(join(built, 'dist/cli.js'), 'utf8')).toMatch(/^#!\/usr\/bin\/env node\n/);
});

test('init never asks a question, even in an interactive shell', async () => {
  const first = await binary(['init']);
  const second = await binary(['init']);
  const forced = await binary(['init', '--force']);

  expect([first.code, second.code, forced.code]).toEqual([0, 1, 0]);
  expect(first.out + second.err + forced.out).not.toContain('?');
});

test.each([
  ['no argument', []],
  ['an unknown command', ['serve-all']],
])(
  'the binary prints usage to standard error and exits with code 2 for %s',
  async (_case, args) => {
    const result = await binary(args);

    expect(result.code).toBe(2);
    expect(result.err).toContain('Usage: sequeless-mcp init');
    expect(result.out).toBe('');
  },
);
