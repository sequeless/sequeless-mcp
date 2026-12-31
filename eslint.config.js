import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const jsonldKeyword = '/@(value|id|type)/';
const jsonldMessage = 'Only src/core/internal/jsonld.ts reads the JSON-LD keywords.';

export default defineConfig(
  globalIgnores(['dist/', 'coverage/', 'test/fixtures/boundaries/']),
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
  {
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^zod($|/)',
              message: 'This package does not depend on zod. Write plain JSON Schema.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/core/internal/jsonld.ts', 'src/core/internal/jsonld.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `Literal[value=${jsonldKeyword}]`, message: jsonldMessage },
        { selector: `TemplateElement[value.raw=${jsonldKeyword}]`, message: jsonldMessage },
      ],
    },
  },
);
