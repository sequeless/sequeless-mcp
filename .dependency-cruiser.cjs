/** The layer rules of the package. See docs/architecture.md. */
const sdk = '(^|/)node_modules/@modelcontextprotocol/|^@modelcontextprotocol/';
const zod = '(^|/)node_modules/zod(/|$)|^zod(/|$)';

module.exports = {
  forbidden: [
    {
      name: 'core-stays-inside',
      comment: 'src/core imports no adapter, no src/install and no MCP SDK.',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: `^src/adapters/|^src/install/|${sdk}` },
    },
    {
      name: 'core-has-no-node-modules',
      comment: 'src/core imports no node: module. Its tests may.',
      severity: 'error',
      from: { path: '^src/core/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'ports-do-not-import-internal',
      severity: 'error',
      from: { path: '^src/core/(api|spi)/' },
      to: { path: '^src/core/internal/' },
    },
    {
      name: 'only-the-mcp-adapter-imports-the-sdk',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/adapters/mcp/' },
      to: { path: sdk },
    },
    {
      name: 'nothing-imports-the-cli',
      severity: 'error',
      from: {},
      to: { path: '^src/cli\\.ts$' },
    },
    {
      name: 'no-zod',
      severity: 'error',
      from: {},
      to: { path: zod },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { conditionNames: ['import', 'types', 'default'] },
  },
};
