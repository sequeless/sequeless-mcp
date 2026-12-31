// Fails when `npm pack` would publish anything but dist/, README.md, LICENSE and package.json.
import { execFileSync } from 'node:child_process';

// Run it through `npm run`, which names its own CLI here. So no program is looked up on PATH.
const npm = process.env.npm_execpath;
const output = execFileSync(
  process.execPath,
  [npm, 'pack', '--dry-run', '--json', '--ignore-scripts'],
  {
    encoding: 'utf8',
  },
);
const paths = JSON.parse(output)[0].files.map((file) => file.path);
const allowed = new Set(['README.md', 'LICENSE', 'package.json']);
const extra = paths.filter((path) => !path.startsWith('dist/') && !allowed.has(path));
const missing = [...allowed].filter((path) => !paths.includes(path));
if (!paths.some((path) => path.startsWith('dist/'))) missing.push('dist/');

if (extra.length > 0 || missing.length > 0) {
  console.error(
    `Unexpected: ${extra.join(', ') || 'none'}. Missing: ${missing.join(', ') || 'none'}.`,
  );
  process.exit(1);
}
console.log(`The package holds ${paths.length} files, all expected.`);
