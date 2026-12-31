import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { expect, test } from 'vitest';
import { root } from '../project.js';

/** Runs the repository's dependency rules on a small source tree, and names the rules it breaks. */
function broken(fixture: string): string[] {
  const args = [
    join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
    '--config',
    join(root, '.dependency-cruiser.cjs'),
    '--output-type',
    'json',
    'src',
  ];
  const output = execFileSync(process.execPath, args, {
    cwd: join(root, 'test/fixtures/boundaries', fixture),
    encoding: 'utf8',
  });
  const report = JSON.parse(output) as { summary: { violations: { rule: { name: string } }[] } };
  return [...new Set(report.summary.violations.map((violation) => violation.rule.name))];
}

// Each row: the contract, then the rules that each fixture must break.
test.each<[string, Record<string, string[]>]>([
  [
    'the dependency rules forbid src/core from importing an adapter or the MCP SDK',
    {
      'core-imports-adapter': ['core-stays-inside'],
      'core-imports-sdk': ['core-stays-inside', 'only-the-mcp-adapter-imports-the-sdk'],
    },
  ],
  [
    'the dependency rules forbid src/core from importing a Node.js module',
    { 'core-imports-node': ['core-has-no-node-modules'] },
  ],
  [
    'the dependency rules forbid src/core/api and src/core/spi from importing src/core/internal',
    { 'api-imports-internal': ['ports-do-not-import-internal'] },
  ],
  [
    'the dependency rules let only the MCP adapter import the MCP SDK',
    { 'adapter-imports-sdk': ['only-the-mcp-adapter-imports-the-sdk'] },
  ],
  [
    'the dependency rules forbid any folder from importing src/cli.ts',
    { 'imports-cli': ['nothing-imports-the-cli'] },
  ],
  ['the dependency rules forbid an import of zod', { 'imports-zod': ['no-zod'] }],
  ['the dependency rules accept the imports that the layers allow', { allowed: [] }],
])('%s', (_contract, expected) => {
  for (const [fixture, rules] of Object.entries(expected)) {
    expect(broken(fixture).sort()).toEqual(rules);
  }
});

const existing = join(root, 'src/core/api/index.ts');

async function lintRules(code: string): Promise<(string | null)[]> {
  const [result] = await new ESLint({ cwd: root }).lintText(code, { filePath: existing });
  return (result?.messages ?? []).map((message) => message.ruleId);
}

test('lint forbids an import of zod', async () => {
  expect(await lintRules("export * from 'zod';\n")).toContain('no-restricted-imports');
});

test('lint forbids the JSON-LD keywords outside the JSON-LD helpers', async () => {
  for (const keyword of ['@value', '@id', '@type']) {
    expect(await lintRules(`export const key = '${keyword}';\n`)).toContain('no-restricted-syntax');
    expect(await lintRules(`export const key = \`\${1}${keyword}\`;\n`)).toContain(
      'no-restricted-syntax',
    );
  }
  const helpers = (await new ESLint({ cwd: root }).calculateConfigForFile(
    join(root, 'src/core/internal/jsonld.ts'),
  )) as { rules: Record<string, unknown[] | undefined> };
  expect(helpers.rules['no-restricted-syntax']?.[0] ?? 0).toBe(0);
});
