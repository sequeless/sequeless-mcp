/** The cursor: a decimal offset into the filtered, ordered list (decision 8). */

export const PAGE_SIZE = 50;

export class CursorError extends Error {
  readonly title = 'Invalid cursor';

  constructor(readonly detail: string) {
    super(detail);
    this.name = 'CursorError';
  }
}

export interface Page<T> {
  items: T[];
  /** The offset after this page, or null at the end of the list. */
  nextCursor: string | null;
}

function offsetOf(cursor: unknown): number {
  if (cursor === undefined) return 0;
  if (typeof cursor !== 'string' || !/^(0|[1-9]\d*)$/.test(cursor)) {
    throw new CursorError('The cursor is not one this server gave.');
  }
  return Number(cursor);
}

/** The page at a cursor. No cursor gives the first page. */
export function pageAt<T>(list: readonly T[], cursor: unknown): Page<T> {
  const offset = offsetOf(cursor);
  if (offset > list.length) throw new CursorError('The cursor is past the end of the list.');
  const end = offset + PAGE_SIZE;
  return {
    items: list.slice(offset, end),
    nextCursor: end < list.length ? String(end) : null,
  };
}
