import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { shapeProblem, transportError } from './problem.js';

const fixtures = join(import.meta.dirname, '../../../test/fixtures/core');
const fixture = (name: string): string => readFileSync(join(fixtures, name), 'utf8');

const problemType = 'application/problem+json';
const shaped = () => shapeProblem(fixture('problem.json'), problemType);
const failed = { title: 'The request failed.' };

describe('a problem document', () => {
  test('keeps its extensions of each JSON type', () => {
    expect(shaped()).toEqual(JSON.parse(fixture('problem.error.json')));
  });

  test('loses its type, status and instance, and names its title and detail', () => {
    const error = shaped();

    expect(Object.keys(error).slice(0, 2)).toEqual(['title', 'detail']);
    expect(error).not.toHaveProperty('type');
    expect(error).not.toHaveProperty('status');
    expect(error).not.toHaveProperty('instance');
  });

  test('loses every key that starts with an at sign, at any depth', () => {
    expect(JSON.stringify(shaped())).not.toContain('"@');
  });

  test('is recognised when its media type has parameters and another case', () => {
    expect(shapeProblem('{"title":"No"}', 'Application/Problem+JSON; charset=utf-8')).toEqual({
      title: 'No',
    });
  });

  test.each(['{"detail":"why"}', '{"title":"","detail":"why"}', '{"title":7,"detail":"why"}'])(
    'without a usable title, as in %s, gets the fixed title and keeps its detail',
    (body) => {
      expect(shapeProblem(body, problemType)).toEqual({ ...failed, detail: 'why' });
    },
  );

  test('with a detail that is not a string has no detail', () => {
    expect(shapeProblem('{"title":"No","detail":{"a":1}}', problemType)).toEqual({ title: 'No' });
  });
});

describe('a body that is not a problem document', () => {
  test.each<[string, string, string | undefined]>([
    ['empty', '', problemType],
    ['not JSON', '<html>Bad gateway</html>', problemType],
    ['a JSON array', '[{"title":"x"}]', problemType],
    ['a JSON string', '"x"', problemType],
    ['JSON null', 'null', problemType],
    ['JSON of another media type', '{"title":"x","path":"/a"}', 'application/json'],
    ['sent with no media type', '{"title":"x"}', undefined],
  ])('that is %s gets the fixed title and no detail', (_kind, body, contentType) => {
    expect(shapeProblem(body, contentType)).toEqual(failed);
  });
});

describe('a request with no response', () => {
  test.each(['network', 'timeout'] as const)(
    'because of a %s failure gets a one-line title and no detail',
    (kind) => {
      const error = transportError(kind);

      expect(Object.keys(error)).toEqual(['title']);
      expect(error.title).toMatch(/^[^\n]+\.$/);
    },
  );

  test('has a different title for a timeout than for a network failure', () => {
    expect(transportError('timeout').title).not.toBe(transportError('network').title);
  });
});
