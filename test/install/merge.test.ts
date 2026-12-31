import { expect, test } from 'vitest';
import { addEntry } from '../../src/install/merge.js';

const entry = { command: 'npx' };

test('a server named __proto__ is written as an ordinary key', () => {
  const merged = addEntry(undefined, '__proto__', entry, false);

  expect(merged.ok && merged.text).toContain('"__proto__": {');
});

test('a server named toString is not taken for an entry that exists', () => {
  expect(addEntry('{"mcpServers":{}}', 'toString', entry, false)).toMatchObject({
    ok: true,
    replaced: false,
  });
});

test('the written file ends with a newline and is indented by two spaces when it is new', () => {
  expect(addEntry(undefined, 'a', entry, false)).toMatchObject({
    text: '{\n  "mcpServers": {\n    "a": {\n      "command": "npx"\n    }\n  }\n}\n',
  });
});
