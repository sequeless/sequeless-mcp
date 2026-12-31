import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { root } from '../project.js';

interface Report {
  modules: { source: string; dependencies: { module: string }[] }[];
  summary: { violations: unknown[] };
}

test('the MCP SDK is imported only from src/adapters/mcp, and zod is not imported at all', () => {
  const output = execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
      '--config',
      join(root, '.dependency-cruiser.cjs'),
      '--output-type',
      'json',
      'src',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  const report = JSON.parse(output) as Report;
  const imports = report.modules
    .filter(({ source }) => source.startsWith('src/'))
    .flatMap(({ source, dependencies }) => dependencies.map(({ module }) => ({ source, module })));
  const sdk = imports.filter(({ module }) => module.startsWith('@modelcontextprotocol/'));

  expect(report.summary.violations).toEqual([]);
  // Guards against passing while nothing imports the SDK.
  expect(sdk).not.toEqual([]);
  expect(sdk.filter(({ source }) => !source.startsWith('src/adapters/mcp/'))).toEqual([]);
  expect(imports.filter(({ module }) => /^zod($|\/)/.test(module))).toEqual([]);
});

test('the MCP adapter imports only src/core/api, the MCP SDK and itself', () => {
  const output = execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
      '--config',
      join(root, '.dependency-cruiser.cjs'),
      '--output-type',
      'json',
      'src/adapters/mcp',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  const report = JSON.parse(output) as Report;
  const imported = report.modules
    .filter(({ source }) => source.startsWith('src/adapters/mcp/'))
    .flatMap(({ dependencies }) => dependencies.map(({ module }) => module));

  expect(imported).not.toEqual([]);
  expect(
    imported.filter(
      (module) => !/^(\.\/|\.\.\/\.\.\/core\/api\/|@modelcontextprotocol\/)/.test(module),
    ),
  ).toEqual([]);
});
