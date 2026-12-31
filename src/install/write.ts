import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Writes a temporary file beside `path` and renames it over `path`, so a failed write leaves the
 * old file whole. `mode` is the permission bits of the old file, when there is one.
 */
export function writeWhole(path: string, text: string, mode: number | undefined): void {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    // Created closed to others when the old file is, before any of its content is written.
    writeFileSync(temporary, text, { flag: 'wx', mode: mode ?? 0o666 });
    // The mode given at creation passes through the umask, so set the old bits again.
    if (mode !== undefined) chmodSync(temporary, mode);
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
