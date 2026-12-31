# sequeless-mcp

An MCP server that discovers and calls the operations of a Sequeless API through Hydra.
It is a TypeScript package for npm, named `@sequeless/mcp`.

## Use it

The package is not published yet, so `npx` cannot fetch it today. The `init` command is built, and the
server is not: the entry that `init` writes starts nothing until the server is added.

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

If the API needs a token, set the environment variable `SEQUELESS_API_TOKEN`. The file holds only its
name. `init` keeps the other entries of an existing file. Its options are `--entrypoint <url>`,
`--name <name>`, `--file <path>` and `--force`. See [`init`](docs/architecture.md#init).

## Status

The server is built. It has the three tools `discover_operations`, `describe_operation` and `call_operation`.
The package is before version 1.0 and is not yet published. It will be published to npm.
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
