import { execFileSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { read, readJson, root } from '../project.js';

interface Manifest {
  name?: string;
  type?: string;
  license?: string;
  bin?: unknown;
  repository?: { type: string; url: string };
  files?: string[];
  engines?: { node?: string };
  publishConfig?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  bundleDependencies?: string[] | boolean;
  bundledDependencies?: string[] | boolean;
}

const manifest = (): Manifest => readJson<Manifest>('package.json');

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { cwd: root, encoding: 'utf8' });
}

test('the package depends on @modelcontextprotocol/server at exactly 2.4.0', () => {
  expect(manifest().dependencies?.['@modelcontextprotocol/server']).toBe('2.4.0');
});

test('the package does not depend on zod, directly or in any list of its dependencies', () => {
  const json = manifest();
  const bundled = [json.bundleDependencies, json.bundledDependencies].flatMap((list) =>
    Array.isArray(list) ? list : [],
  );
  const names = [
    json.dependencies,
    json.devDependencies,
    json.peerDependencies,
    json.optionalDependencies,
  ].flatMap((list) => Object.keys(list ?? {}));

  // Guards against passing on a manifest that lists no dependencies at all.
  expect(names).toContain('@modelcontextprotocol/server');
  expect([...names, ...bundled]).not.toContain('zod');
});

test('the package depends on jsonld with the range ~8.3.3', () => {
  expect(manifest().dependencies?.['jsonld']).toBe('~8.3.3');
});

test('the package has no runtime dependency other than the MCP SDK and jsonld', () => {
  expect(Object.keys(manifest().dependencies ?? {}).sort()).toEqual([
    '@modelcontextprotocol/server',
    'jsonld',
  ]);
});

test('the package requires Node.js 22 or later', () => {
  expect(manifest().engines?.node).toBe('>=22');
});

test('the package is an ES module under the Apache-2.0 licence', () => {
  expect(manifest()).toMatchObject({ type: 'module', license: 'Apache-2.0' });
});

test('the package is published as @sequeless/mcp with public access and provenance', () => {
  const json = manifest();

  expect(json.name).toBe('@sequeless/mcp');
  expect(json.publishConfig).toEqual({ access: 'public', provenance: true });
});

test('the package names this repository, so that npm can check its provenance', () => {
  expect(manifest().repository).toEqual({
    type: 'git',
    url: 'git+https://github.com/sequeless/sequeless-mcp.git',
  });
});

describe('the packed tarball', () => {
  test('the package publishes only dist, README.md, LICENSE and package.json', () => {
    run('npm', ['run', 'build']);
    const [pack] = JSON.parse(run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'])) as [
      { files: { path: string }[] },
    ];
    const paths = pack.files.map((file) => file.path);

    expect(paths.filter((path) => !path.startsWith('dist/')).sort()).toEqual([
      'LICENSE',
      'README.md',
      'package.json',
    ]);
    expect(paths.filter((path) => path.startsWith('dist/'))).not.toEqual([]);
    expect(paths.filter((path) => path.includes('.test.'))).toEqual([]);
  });
});

test('the compiler checks types with strict, noUncheckedIndexedAccess and exactOptionalPropertyTypes', () => {
  const shown = JSON.parse(
    run('npx', ['--no-install', 'tsc', '-p', 'tsconfig.build.json', '--showConfig']),
  ) as { compilerOptions: Record<string, unknown> };

  expect(shown.compilerOptions).toMatchObject({
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    module: 'nodenext',
  });
});

test('make offers the help, verify, test and fmt targets, and none for decision records', () => {
  const targets = [...read('Makefile').matchAll(/^([a-z][a-z-]*):/gm)].map((match) => match[1]);

  expect(targets.sort()).toEqual(['fmt', 'help', 'test', 'verify']);
});
