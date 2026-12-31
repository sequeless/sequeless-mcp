import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parse } from 'yaml';
import { read, readJson, root } from '../project.js';

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}

interface Job {
  needs?: string;
  if?: string;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  strategy?: { matrix?: Record<string, unknown> };
  steps: Step[];
}

interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

interface Rule {
  matchPackageNames?: string[];
  matchUpdateTypes?: string[];
  automerge?: boolean;
  enabled?: boolean;
}

const workflow = (name: string): Workflow => parse(read(`.github/workflows/${name}`)) as Workflow;

const commands = (job: Job | undefined): string =>
  (job?.steps ?? []).map((step) => step.run ?? '').join('\n');

const renovate = () => readJson<{ extends: string[]; packageRules: Rule[] }>('renovate.json');

/** The value Renovate ends up with: a later matching rule wins over an earlier one. */
function setting(name: string, updateType: string, key: 'automerge' | 'enabled') {
  return renovate()
    .packageRules.filter(
      (rule) =>
        (rule.matchPackageNames?.includes(name) ?? false) &&
        (rule.matchUpdateTypes?.includes(updateType) ?? true),
    )
    .reduce<boolean | undefined>((value, rule) => rule[key] ?? value, undefined);
}

test('release-please uses the node type, component mcp, initial version 0.1.0, and tags of the form mcp-v<version>', () => {
  const config = readJson<Record<string, unknown>>('release-please-config.json');

  expect(config).toMatchObject({
    'release-type': 'node',
    'include-component-in-tag': true,
    packages: {
      '.': { component: 'mcp', 'package-name': '@sequeless/mcp', 'initial-version': '0.1.0' },
    },
  });
  // Both would change the mcp-v<version> form if they were overridden.
  expect(config).not.toHaveProperty('include-v-in-tag');
  expect(config).not.toHaveProperty('tag-separator');
});

test('Renovate extends the organization preset', () => {
  expect(renovate().extends).toEqual(['github>sequeless/sequeless-build']);
});

test('Renovate does not propose a jsonld major update', () => {
  expect(setting('jsonld', 'major', 'enabled')).toBe(false);
  expect(setting('jsonld', 'patch', 'enabled')).toBeUndefined();
});

test('Renovate does not automerge the MCP SDK', () => {
  for (const updateType of ['major', 'minor', 'patch']) {
    expect(setting('@modelcontextprotocol/server', updateType, 'automerge')).toBe(false);
  }
});

test('the release workflow publishes only when release-please reports a created release', () => {
  const release = workflow('release.yml');
  const publishing = Object.entries(release.jobs).filter(([, job]) =>
    commands(job).includes('npm publish'),
  );

  expect(Object.keys(release.on)).toEqual(['push']);
  expect(publishing.map(([name]) => name)).toEqual(['publish']);
  expect(release.jobs['publish']).toMatchObject({
    needs: 'release-please',
    if: "needs.release-please.outputs.release_created == 'true'",
  });
  expect(release.jobs['release-please']?.outputs?.['release_created']).toBe(
    '${{ steps.release.outputs.release_created }}',
  );
});

test('the release workflow verifies the released tag before it publishes it', () => {
  const publish = workflow('release.yml').jobs['publish'];
  const run = commands(publish);

  expect(publish?.steps[0]?.with?.['ref']).toBe('${{ needs.release-please.outputs.tag_name }}');
  expect(run.indexOf('npm run verify')).toBeGreaterThan(-1);
  expect(run.indexOf('npm run verify')).toBeLessThan(run.indexOf('npm publish'));
});

test('only the publish job may ask for an identity token, and no npm token is used', () => {
  const release = workflow('release.yml');

  expect(release.permissions).toEqual({});
  expect(release.jobs['publish']?.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
  expect(release.jobs['release-please']?.permissions).not.toHaveProperty('id-token');
  expect(read('.github/workflows/release.yml')).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/);
});

test('every GitHub Action is pinned by commit SHA with a version comment', () => {
  const directory = '.github/workflows';
  const uses = readdirSync(join(root, directory)).flatMap((file) =>
    read(`${directory}/${file}`)
      .split('\n')
      .filter((line) => /^\s*(- )?uses:/.test(line)),
  );

  expect(uses).not.toEqual([]);
  for (const line of uses) {
    expect(line).toMatch(/uses: [\w./-]+@[0-9a-f]{40} # v\d/);
  }
});

test('CI verifies on the Node.js version in .nvmrc and on the oldest line that engines allows', () => {
  const build = workflow('ci.yml').jobs['build'];

  expect(build?.strategy?.matrix?.['node']).toEqual(['.nvmrc', '22']);
  expect(commands(build)).toContain('npm ci');
  expect(commands(build)).toContain('npm run verify');
});

test('CI lints every commit of a pull request as a Conventional Commit', () => {
  expect(commands(workflow('ci.yml').jobs['commits'])).toMatch(/commitlint .*--from .*--to /);
});

test('the required checks are named CI, CodeQL and PR title', () => {
  const names = ['ci.yml', 'codeql.yml', 'pr-title.yml'].map(
    (file) => (parse(read(`.github/workflows/${file}`)) as { name: string }).name,
  );

  expect(names).toEqual(['CI', 'CodeQL', 'PR title']);
});

test('CODEOWNERS gives package.json to the maintainers', () => {
  expect(read('CODEOWNERS')).toMatch(/^\/package\.json\s+@sequeless\/maintainers$/m);
});
