import { chmodSync, lstatSync, mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { read } from '../project.js';
import { entry, project } from '../install/project.js';

const dir = project();
const existing = read('test/fixtures/install/other-servers.mcp.json');

test('init creates the file with the one entry when the file does not exist', () => {
  expect(dir.init().code).toBe(0);

  expect(dir.json()).toEqual({ mcpServers: { sequeless: entry() } });
  expect(dir.files()).toEqual(['.mcp.json']);
});

test('init keeps every other key and value when the file exists, and does not expand ${VAR} text', () => {
  writeFileSync(dir.path(), existing);

  expect(dir.init().code).toBe(0);

  const before = JSON.parse(existing) as { mcpServers: Record<string, unknown> };
  expect(dir.json()).toEqual({
    ...before,
    mcpServers: { ...before.mcpServers, sequeless: entry() },
  });
  for (const placeholder of ['${PROJECT_ROOT}', '${OTHER_TOKEN:-none}', '${REGION}', '${HOME}']) {
    expect(dir.text()).toContain(placeholder);
  }
});

test('init adds mcpServers to a file that has none', () => {
  writeFileSync(dir.path(), '{ "extra": true }');

  expect(dir.init().code).toBe(0);

  expect(dir.json()).toEqual({ extra: true, mcpServers: { sequeless: entry() } });
});

test('init keeps the indentation of an existing file', () => {
  writeFileSync(dir.path(), '{\n\t"extra": true\n}\n');

  dir.init();

  expect(dir.text()).toContain('\n\t"extra": true');
});

test('init stops with a message when an entry of that name exists', () => {
  const text = '{"mcpServers":{"sequeless":{"command":"mine"}}}';
  writeFileSync(dir.path(), text);

  const result = dir.init();

  expect(result.code).toBe(1);
  expect(result.err).toContain('"sequeless"');
  expect(result.err).toContain('--force');
  expect(dir.text()).toBe(text);
});

test('init with --force replaces only the entry of that name', () => {
  writeFileSync(
    dir.path(),
    '{"mcpServers":{"a":{"command":"a"},"sequeless":{"command":"mine","cwd":"x"},"z":{}},"k":1}',
  );

  expect(dir.init('--force').code).toBe(0);

  expect(dir.json()).toEqual({
    mcpServers: { a: { command: 'a' }, sequeless: entry(), z: {} },
    k: 1,
  });
});

test.each([
  ['is not valid JSON', '{ "mcpServers": {'],
  ['is empty', ''],
  ['holds a JSON value that is not an object', '[]'],
  ['has an mcpServers that is not an object', '{"mcpServers": []}'],
])('init stops and changes nothing when the file %s, even with --force', (_case, text) => {
  writeFileSync(dir.path(), text);

  const result = dir.init('--force');

  expect(result.code).toBe(1);
  expect(result.err).toContain(dir.path());
  expect(dir.text()).toBe(text);
  expect(dir.files()).toEqual(['.mcp.json']);
});

test('init stops with a message when the file cannot be read', () => {
  mkdirSync(dir.path());

  const result = dir.init();

  expect(result.code).toBe(1);
  expect(result.err).toContain(dir.path());
});

test('init stops with a message when the directory of the file does not exist', () => {
  const result = dir.init('--file', 'absent/.mcp.json');

  expect(result.code).toBe(1);
  expect(result.err).toContain(dir.path('absent/.mcp.json'));
  expect(dir.files()).toEqual([]);
});

test('init keeps the permissions of an existing file', () => {
  writeFileSync(dir.path(), '{}');
  chmodSync(dir.path(), 0o600);

  dir.init();

  expect(statSync(dir.path()).mode & 0o777).toBe(0o600);
});

test('init changes the target of a symbolic link, and keeps the link', () => {
  writeFileSync(dir.path('shared.json'), '{}');
  symlinkSync(dir.path('shared.json'), dir.path());

  expect(dir.init().code).toBe(0);

  expect(lstatSync(dir.path()).isSymbolicLink()).toBe(true);
  expect(dir.json('shared.json')).toEqual({ mcpServers: { sequeless: entry() } });
});
