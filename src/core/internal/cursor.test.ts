import { describe, expect, test } from 'vitest';
import { CursorError, pageAt } from './cursor.js';

const operations = (count: number): number[] => Array.from({ length: count }, (_, index) => index);
const notOurs = 'The cursor is not one this server gave.';
const pastTheEnd = 'The cursor is past the end of the list.';

function failure(cursor: unknown, count = 120): CursorError {
  try {
    pageAt(operations(count), cursor);
  } catch (error) {
    if (error instanceof CursorError) return error;
    throw error;
  }
  throw new Error('nothing was thrown');
}

describe('a page', () => {
  test('holds at most 50 operations and gives the offset after it', () => {
    const first = pageAt(operations(120), undefined);

    expect(first.items).toEqual(operations(50));
    expect(first.nextCursor).toBe('50');
  });

  test('at offset 0 is the first page', () => {
    expect(pageAt(operations(120), '0')).toEqual(pageAt(operations(120), undefined));
  });

  test('at offset 50 starts with the 51st operation', () => {
    const second = pageAt(operations(120), '50');

    expect(second.items).toEqual(operations(100).slice(50));
    expect(second.nextCursor).toBe('100');
  });

  test('that reaches the end of the list has no next cursor', () => {
    expect(pageAt(operations(120), '100')).toEqual({
      items: operations(120).slice(100),
      nextCursor: null,
    });
    expect(pageAt(operations(50), undefined).nextCursor).toBeNull();
  });

  test('at an offset equal to the count is empty, with no next cursor', () => {
    expect(pageAt(operations(120), '120')).toEqual({ items: [], nextCursor: null });
    expect(pageAt([], '0')).toEqual({ items: [], nextCursor: null });
  });
});

describe('an invalid cursor', () => {
  test.each(['121', '99999999999999999999'])('%s, above the count, is past the end', (cursor) => {
    expect(failure(cursor)).toMatchObject({ title: 'Invalid cursor', detail: pastTheEnd });
  });

  test.each<[unknown]>([
    ['-1'],
    ['1.5'],
    ['abc'],
    ['05'],
    [''],
    [' 5'],
    ['5\n'],
    ['1e1'],
    [50],
    [null],
  ])('%j is refused as a cursor this server did not give', (cursor) => {
    expect(failure(cursor)).toMatchObject({ title: 'Invalid cursor', detail: notOurs });
  });
});
