import { describe, expect, test } from 'vitest';
import { expandTemplate, parseTemplate, TemplateVariableError } from './template.js';

const documentUrl = 'https://api.example.org/base/api/doc';

function parsed(template: string) {
  const result = parseTemplate(template);
  if (!result.supported) throw new Error(`unsupported: ${result.expression}`);
  return result.template;
}

function expanded(
  template: string,
  values: Record<string, unknown>,
  required: readonly string[] = [],
): string {
  return expandTemplate(parsed(template), { documentUrl, values, required });
}

function failure(run: () => unknown): TemplateVariableError {
  try {
    run();
  } catch (error) {
    if (error instanceof TemplateVariableError) return error;
    throw error;
  }
  throw new Error('nothing was thrown');
}

const host = 'https://h.example';

describe('the three forms', () => {
  test.each<[string, Record<string, unknown>, string]>([
    ['/t/{x}', { x: 'a' }, '/t/a'],
    ['/t/{x,y}', { x: 1024, y: true }, '/t/1024,true'],
    ['/t{?x,y}', { x: 1024, y: false }, '/t?x=1024&y=false'],
    ['/t/{x}/more{?y}', { x: 'a', y: 'b' }, '/t/a/more?y=b'],
  ])('%s with %j expands as specified', (template, values, path) => {
    expect(expanded(host + template, values)).toBe(host + path);
  });

  test('the variables of a template are listed in order', () => {
    expect(parsed('/t/{id}/{a,b}{?c,d}').variables).toEqual(['id', 'a', 'b', 'c', 'd']);
  });
});

describe('any other form', () => {
  test.each([
    '{+x}',
    '{#x}',
    '{/x}',
    '{;x}',
    '{.x}',
    '{&x}',
    '{x*}',
    '{x:3}',
    '{?x*}',
    '{?x:3}',
    '{}',
    '{?}',
    '{x,}',
    '{x y}',
    '{x',
    '{{x}}',
  ])('%s is reported as unsupported, so the operation can be dropped', (expression) => {
    expect(parseTemplate(`/t/${expression}`)).toMatchObject({ supported: false });
  });

  test('the report names the expression that is not supported', () => {
    expect(parseTemplate('/t/{id}{+rest}')).toEqual({ supported: false, expression: '{+rest}' });
  });

  test('a closing brace without an opening brace is reported as unsupported', () => {
    expect(parseTemplate('/t/x}')).toMatchObject({ supported: false });
  });

  test.each(['https://{x}/t', '//{x}', 'https://h.example{x}'])(
    '%s, where a value would reach the host name, is reported as unsupported',
    (template) => {
      expect(parseTemplate(template)).toMatchObject({ supported: false });
    },
  );
});

describe('values', () => {
  test.each([
    ['{x}', 'x'],
    ['{a,x}', 'x'],
    ['{?x}', 'x'],
  ])('a value of . or .. in %s is refused and the error names the key', (form, key) => {
    for (const value of ['.', '..']) {
      const error = failure(() => expanded(`/t/${form}`, { a: 'a', x: value }));

      expect(error.key).toBe(key);
      expect(error.message).toContain(`"${key}"`);
    }
  });

  test('a value that only holds dots among other characters is kept', () => {
    expect(expanded(`${host}/{x}/{y}`, { x: '...', y: '.a' })).toBe(`${host}/.../.a`);
  });

  test.each<[Record<string, unknown>, string]>([
    [{ y: 'b' }, '/t/b'],
    [{ x: 'a' }, '/t/a'],
    [{ x: 'a', y: undefined }, '/t/a'],
    [{}, '/t/'],
  ])('a missing variable of %j is skipped with its comma', (values, path) => {
    expect(expanded(`${host}/t/{x,y}`, values)).toBe(host + path);
  });

  test('a missing required variable is an error that names the key', () => {
    const error = failure(() => expanded('/t/{x,y}', { x: 'a' }, ['x', 'y']));

    expect(error.key).toBe('y');
    expect(error.message).toContain('"y"');
  });

  test('a missing required variable is reported before any value is read', () => {
    const error = failure(() => expanded('/t/{x,y}', { x: '..' }, ['y']));

    expect(error.key).toBe('y');
  });

  test('a variable with no value given is not read from the members of every object', () => {
    expect(expanded(`${host}/t{?constructor}`, {})).toBe(`${host}/t`);
  });

  test('a query with no present variable appends nothing, not even a question mark', () => {
    expect(expanded(`${host}/t{?x,y}`, { z: 'ignored' })).toBe(`${host}/t`);
  });

  test('a query gives only its present variables', () => {
    expect(expanded(`${host}/t{?x,y}`, { y: 'b' })).toBe(`${host}/t?y=b`);
  });

  test('an empty string is present and gives its name with nothing after it', () => {
    expect(expanded(`${host}/t{?x}`, { x: '' })).toBe(`${host}/t?x=`);
  });

  test.each<[string, unknown]>([
    ['an object', { a: 1 }],
    ['an array', ['a']],
    ['null', null],
    ['not a finite number', Number.NaN],
    ['half of a surrogate pair', '\ud800'],
  ])('a value that is %s is an error that names the key', (_kind, value) => {
    const error = failure(() => expanded('/t{?x}', { x: value }));

    expect(error.key).toBe('x');
    expect(error.message).toContain('"x"');
  });
});

describe('encoding', () => {
  test.each<[string, string]>([
    [' ', '%20'],
    ['/', '%2F'],
    ['?', '%3F'],
    ['#', '%23'],
    ['&', '%26'],
    ['%', '%25'],
    ['=', '%3D'],
    [',', '%2C'],
    ['é', '%C3%A9'],
    ['𝄞', '%F0%9D%84%9E'],
  ])('%j in a value is percent-encoded as UTF-8', (character, encoded) => {
    expect(expanded(`${host}/{x}{?y}`, { x: character, y: character })).toBe(
      `${host}/${encoded}?y=${encoded}`,
    );
  });

  test.each<[string, string]>([
    ['!', '%21'],
    ["'", '%27'],
    ['(', '%28'],
    [')', '%29'],
    ['*', '%2A'],
  ])(
    '%s, which encodeURIComponent leaves alone, is percent-encoded by hand',
    (character, encoded) => {
      expect(expanded(`${host}/{x}`, { x: character + character })).toBe(
        `${host}/${encoded}${encoded}`,
      );
    },
  );

  test('the unreserved characters are not encoded', () => {
    expect(expanded(`${host}/{x}`, { x: 'AZaz09-._~' })).toBe(`${host}/AZaz09-._~`);
  });

  test('the braces and the commas of the template are never percent-encoded', () => {
    const url = expanded('items/{x,y}{?a,b}', { x: '1', y: '2', a: '3', b: '4' });

    expect(url).toBe('https://api.example.org/base/api/items/1,2?a=3&b=4');
    expect(url).not.toMatch(/%7B|%7D|%2C|[{}]/i);
  });
});

describe('resolution', () => {
  test.each<[string, string]>([
    ['items/{id}', 'https://api.example.org/base/api/items/p1'],
    ['../items/{id}', 'https://api.example.org/base/items/p1'],
    ['/items/{id}', 'https://api.example.org/items/p1'],
    ['https://other.example/items/{id}', 'https://other.example/items/p1'],
    ['{id}', 'https://api.example.org/base/api/p1'],
    ['{?id}', 'https://api.example.org/base/api/doc?id=p1'],
  ])('the prefix of %s resolves against the URL of its document', (template, url) => {
    expect(expanded(template, { id: 'p1' })).toBe(url);
  });

  test.each<[string, string]>([
    ['items', 'https://api.example.org/base/api/items'],
    ['/api/doc?a=1', 'https://api.example.org/api/doc?a=1'],
    ['https://other.example/x', 'https://other.example/x'],
  ])('%s, a template with no brace, is resolved whole', (template, url) => {
    expect(expanded(template, {})).toBe(url);
  });
});
