import { expect, test } from 'vitest';
import { entry, project } from '../install/project.js';

const dir = project();

test('init defaults to the local entry point, the name sequeless and the file ./.mcp.json', () => {
  dir.init();

  expect(dir.files()).toEqual(['.mcp.json']);
  expect(dir.json()).toEqual({
    mcpServers: { sequeless: entry('http://localhost:8080/api/entrypoint') },
  });
});

test('init accepts --entrypoint, --name and --file', () => {
  const result = dir.init(
    '--entrypoint',
    'https://api.example.test/entrypoint',
    '--name=staging',
    '--file',
    'other.json',
  );

  expect(result.code).toBe(0);
  expect(dir.files()).toEqual(['other.json']);
  expect(dir.json('other.json')).toEqual({
    mcpServers: { staging: entry('https://api.example.test/entrypoint') },
  });
});

test.each([
  ['an unknown option', ['--token', 'secret']],
  ['an argument that is not an option', ['staging']],
  ['an option without its value', ['--name']],
  ['an option with an empty value', ['--entrypoint=']],
])('init rejects %s with usage, and writes nothing', (_case, args) => {
  const result = dir.init(...args);

  expect(result.code).toBe(2);
  expect(result.err).toContain('Usage: sequeless-mcp init');
  expect(dir.files()).toEqual([]);
});

test('init prints what it did: the name, the file and the entry point', () => {
  const created = dir.init();
  const replaced = dir.init('--force');
  const added = dir.init('--name', 'second');

  expect(created.out).toContain(`Created ${dir.path()} with the server "sequeless"`);
  expect(created.out).toContain('http://localhost:8080/api/entrypoint');
  expect(replaced.out).toContain(`Replaced the server "sequeless" in ${dir.path()}`);
  expect(added.out).toContain(`Added the server "second" to ${dir.path()}`);
});

test('init reminds the user to set SEQUELESS_API_TOKEN when the API needs a token', () => {
  expect(dir.init().out).toContain(
    'If the API needs a token, set the environment variable SEQUELESS_API_TOKEN',
  );
});

test('the written entry runs npx -y @sequeless/mcp and passes the token as ${SEQUELESS_API_TOKEN}, not as its value', () => {
  process.env['SEQUELESS_API_TOKEN'] = 'secret-value';
  try {
    const result = dir.init();

    expect(dir.json()).toEqual({ mcpServers: { sequeless: entry() } });
    expect(dir.text()).toContain('"SEQUELESS_API_TOKEN": "${SEQUELESS_API_TOKEN}"');
    expect(dir.text() + result.out).not.toContain('secret-value');
  } finally {
    delete process.env['SEQUELESS_API_TOKEN'];
  }
});
