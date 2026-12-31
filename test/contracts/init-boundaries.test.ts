import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { root } from '../project.js';

interface Report {
  modules: { source: string; dependencies: { resolved: string }[] }[];
  summary: { violations: unknown[] };
}

test('src/install imports no src/core module and no MCP SDK', () => {
  const output = execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
      '--config',
      join(root, '.dependency-cruiser.cjs'),
      '--output-type',
      'json',
      'src/install',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  const report = JSON.parse(output) as Report;
  const imported = report.modules.flatMap((module) =>
    module.dependencies.map((dependency) => dependency.resolved),
  );

  // Guards against passing on an empty folder.
  expect(report.modules.map((module) => module.source)).toContain('src/install/init.ts');
  expect(report.summary.violations).toEqual([]);
  expect(imported.filter((path) => /^src\/core\/|@modelcontextprotocol\//.test(path))).toEqual([]);
});
