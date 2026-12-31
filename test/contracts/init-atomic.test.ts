import { renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test, vi } from 'vitest';
import { project } from '../install/project.js';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

const dir = project();

test('init writes a temporary file beside the target and then renames it over the target', () => {
  writeFileSync(dir.path(), '{}');
  vi.mocked(renameSync).mockClear();

  expect(dir.init().code).toBe(0);

  expect(renameSync).toHaveBeenCalledOnce();
  const [from, to] = vi.mocked(renameSync).mock.calls[0] as [string, string];
  expect(from).not.toBe(to);
  expect(dirname(from)).toBe(dirname(to));
  expect(to.endsWith('.mcp.json')).toBe(true);
  expect(dir.files()).toEqual(['.mcp.json']);
});

test('init leaves the old file whole, and no temporary file, when the rename fails', () => {
  const text = '{"mcpServers":{"other":{"command":"a"}}}';
  writeFileSync(dir.path(), text);
  vi.mocked(renameSync).mockImplementationOnce(() => {
    throw new Error('rename refused');
  });

  const result = dir.init();

  expect(result.code).toBe(1);
  expect(result.err).toContain('rename refused');
  expect(dir.text()).toBe(text);
  expect(dir.files()).toEqual(['.mcp.json']);
});
