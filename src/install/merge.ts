/** The pure half of `init`: the text of a `.mcp.json` file in, the new text or a refusal out. */

export interface ServerEntry {
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export type Merge = { ok: true; text: string; replaced: boolean } | { ok: false; reason: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Adds one server entry. `text` is undefined when the file does not exist. The file is parsed and
 * printed again, so every key and value stays and the indentation is kept, but not the line breaks.
 */
export function addEntry(
  text: string | undefined,
  name: string,
  entry: ServerEntry,
  force: boolean,
): Merge {
  let file: unknown = {};
  if (text !== undefined) {
    try {
      file = JSON.parse(text);
    } catch (error) {
      return { ok: false, reason: `is not valid JSON (${(error as Error).message})` };
    }
  }
  if (!isObject(file)) return { ok: false, reason: 'does not hold a JSON object' };

  const servers = Object.hasOwn(file, 'mcpServers') ? file['mcpServers'] : {};
  if (!isObject(servers)) return { ok: false, reason: 'has an mcpServers that is not an object' };

  const replaced = Object.hasOwn(servers, name);
  if (replaced && !force) {
    return {
      ok: false,
      reason: `already has a server "${name}". Use --force to replace it, or --name to add another`,
    };
  }

  // A computed key defines an own property, even for a name such as __proto__.
  const merged = { ...file, mcpServers: { ...servers, [name]: entry } };
  const indent = /\n([ \t]+)\S/.exec(text ?? '')?.[1] ?? '  ';
  return { ok: true, text: `${JSON.stringify(merged, null, indent)}\n`, replaced };
}
