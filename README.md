# sequeless-mcp

An MCP server that discovers and calls the operations of a Sequeless API through Hydra.
It is a TypeScript package for npm, named `@sequeless/mcp`.

## Use it

The package is not published yet. It has no command yet, so the steps below do not work today.
They show how a person who uses an MCP host will add the server.

Run `init` in your project:

```bash
npx @sequeless/mcp init
```

It writes this entry into `.mcp.json`:

```json
{
  "mcpServers": {
    "sequeless": {
      "command": "npx",
      "args": ["-y", "@sequeless/mcp"],
      "env": {
        "SEQUELESS_API_ENTRYPOINT": "http://localhost:8080/api/entrypoint",
        "SEQUELESS_API_TOKEN": "${SEQUELESS_API_TOKEN}"
      }
    }
  }
}
```

## Status

The repository is set up and holds no feature code. The package is before version 1.0.
It is not published. It will be published to npm.
Versions come from `.release-please-manifest.json`, which holds no version yet.

## Build and test

You need Node.js and `make`. The file `.nvmrc` names the Node.js version.

```bash
make verify
```

## Documentation

- [Architecture decisions](docs/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Glossary](GLOSSARY.md)

## Related repositories

- `sequeless-home`: holds the production spec of this package and the shared agent guidance.
- `sequeless-prototype`: serves the Hydra API that this package calls.
- `sequeless-build`: holds the Renovate preset that this repository extends.
- `sequeless-template`: the source of the shared repository files.

## License

Apache License 2.0. See [LICENSE](LICENSE).
