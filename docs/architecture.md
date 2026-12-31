# Architecture

This page records the decisions that the code of `@sequeless/mcp` follows. They are decisions 1 to 11 of the
production spec, `docs/specs/sequeless-mcp-production.md` in sequeless-home. The spec builds on the proposal
`sequeless-mcp.md`, and it wins where the two differ. This repository keeps no ADR folder: record a change of
a decision here.

## Decisions

### 1. SDK and zod

- **Pin.** `@modelcontextprotocol/server` at exactly `2.4.0`, with no range. Renovate may open a pull request for a newer version. It never merges one by itself, because the 2.x line is young and its API moved between minors. The organization preset automerges patch and minor updates, so this repository's `renovate.json` needs an override that sets automerge to false for this package. `renovate.json` holds it.
- **Low-level server.** The adapter builds a `Server` and registers `tools/list` and `tools/call` with `setRequestHandler`. `serveStdio(factory)` starts it over stdio, with the SDK's own transport (decision 7). The higher-level tool registration helpers are not used.
- **Raw JSON Schema.** A tool's `inputSchema` is a plain JSON Schema object written in the adapter. This is what the proposal needs anyway: `describe_operation` derives schemas at run time, so no schema can be declared in code.
- **Rule about zod.** `zod` (^4.2.0) is a dependency of the SDK, not of this package.
  - `package.json` does not list `zod`.
  - No file in this repository imports `zod`. A dependency-cruiser rule and an ESLint `no-restricted-imports` rule both forbid it.
  - Nothing outside `src/adapters/mcp` imports the SDK, as the proposal already says.
  - The repository setup page says the runtime dependencies include "its schema library". That line is wrong for this package and is struck by this decision.
- **Reason.** One source of truth for shapes: the Hydra surface. A second, hand-written schema layer would drift from it. It would also tie our release to a zod major that the SDK controls.

### 2. JSON-LD

- **Pin.** `jsonld` at exactly `9.0.0`, with no range. Renovate is told not to propose a major: `renovate.json` holds a second override, which disables major updates of `jsonld`. Another major is its own issue and pull request, started by reading its changelog against the two tests below.
- **Reason.** A major bump changes the one parser the whole package depends on, so it needs its own evidence. The package started on the 8 line, which the prototype used, and moved to 9 on a security advisory (see "The move to `jsonld` 9").
- **Test that proves JSON-LD 1.1 expansion.** A fixture context uses features that exist only in 1.1: `"@version": 1.1`, a type-scoped context, a property-scoped context and `@protected`. The test expands the fixture and compares the output with the expected expanded document. A 1.0 processor either rejects the fixture or yields different output, so a downgrade fails the test. The processing mode is set to `json-ld-1.1` explicitly in the call and the test asserts that too.
- **Test that proves remote context loading is refused.** The document loader passed to `expand` always rejects. Two cases:
  - A document whose `"@context"` is the URL of a local test server makes expansion fail. The server counts every request. The test asserts the failure and asserts that the server counted zero requests. See the testing rules.
  - A document with an inline context expands, and the loader was never called.
- The rule is stated once more here because it is easy to lose: the loader is injected by the code that calls `expand`, never left as the library default.

### 3. URI templates

- **Three forms only.** The package supports `{x}`, `{x,y}` and `{?x,y}`. This narrows the proposal's "RFC 6570 level 4". Every template the prerequisite spec emits fits these three forms.
- **Any other form** (`{+x}`, `{#x}`, `{/x}`, `{;x}`, `{.x}`, modifiers `*` and `:n`) puts its operation out of the catalogue with a warning on standard error, as a variable and body key clash already does.
- **No template library.** Three forms take about forty lines and a test table. The proposal's "RFC 6570 library" runtime dependency is dropped. That is one dependency fewer to pin and audit.
- **Resolution.** `new URL(template, documentUrl)` percent-encodes the braces and the comma, and the template is spoiled. So the code:
  1. Cuts the template at the first `{`. The part before it is the prefix.
  2. Resolves the prefix against the URL of the document that holds it (RFC 3986).
  3. Expands the rest by hand, and appends it to the resolved prefix as a string.
  A template with no brace is resolved whole. A brace may not appear in the prefix of a form the package does not support, so a `{` is always the start of an expression.
- **Encoding.** Every character except the RFC 3986 unreserved set (`A-Z a-z 0-9 - . _ ~`) is percent-encoded, as UTF-8. `encodeURIComponent` leaves `! ' ( ) *` alone, so those five are encoded by hand.
- **Expansion rules.**
  - `{x}` and `{x,y}`: a missing variable is skipped, with its comma. A required variable that is missing was already an error before expansion.
  - `{?x,y}`: each present variable gives `name=value`, joined by `&`, behind one `?`. When none is present, nothing is appended, not even the `?`.
  - A value is a string, a number or a boolean, turned into text. An object or an array is an error that names the key. An empty string is present: it gives `x=`.
- **Dot segments.** A template variable whose value is `.` or `..` is an error that names the key. A URL parser removes such a segment, encoded or not, so the request would reach another address.
- **Test.** A table test with these rows at least: the three forms; the values `.` and `..`; a missing variable; a space, `/`, `?`, `#`, `&`, `%`, a non-ASCII letter and each of `! ' ( ) *` in a value; a relative prefix with a base path; an absolute prefix; and the proof that the braces of the template are never percent-encoded.

### 4. Expanded JSON-LD: read through helpers

- Expansion wraps every scalar as `[{"@value": …}]`, every IRI as `[{"@id": …}]`, and every key is a full IRI. Code that reads the output by hand gets this wrong in small ways.
- **Decision.** `src/core/internal/jsonld.ts` is the only file that knows these shapes. It exports small functions: `nodes(node, iri)`, `one(node, iri)`, `string`, `integer`, `boolean`, `id`, `types`. A missing value gives `undefined`, never an exception.
- **Rule.** No other file contains the text `@value`, `@id` or `@type`. ESLint's `no-restricted-syntax` forbids those string literals outside `jsonld.ts`, its test, and test fixtures with the tests that read them (see the testing rules).
- **Reason.** The format has one wrapper rule. Keeping it in one file means a change of processor, or of the way lists are expanded, touches one place.

### 5. Value schemas: the form that `api:multiple` gives

- **The problem.** The server takes a list for a property that allows more than one value and a bare scalar for one that does not. It refuses the other form.
- **Decision.** Each property of `api:T.Properties` carries `api:multiple`. Inside the `properties` object of an input, `true` gives `{"type": "array", "items": <scalar schema>}` and `false` gives `<scalar schema>`. A `format` goes in the scalar schema.
- **No marker.** When a property carries no `api:multiple`, its schema is `{"anyOf": [<scalar schema>, {"type": "array", "items": <scalar schema>}]}`, because the package cannot tell.
- **Envelope keys keep plain schemas.** The template variables (`id` and the query variables) and the envelope keys of the expected class (`version`, `expectedVersion`) sit at the top of the input and keep `{"type": "string"}` or `{"type": "integer"}`, as in the proposal. The server knows their cardinality.
- **Values pass through unchanged.** The package does not wrap a scalar in an array, unwrap an array, or coerce a type. It sends what the model sent. The server validates, as the proposal says.
- **Reason.** The schema then shows the one form the server accepts, so a model does not spend a call to find out.
- **Test.** One property with `api:multiple: true`, one with `false` and one without the marker.

### 6. No HTTP in tool input

- **Rule.** No tool input schema exposes `method`, `url`, `path`, `template`, `header`, `headers` or `status` as a property name. This holds for the three tools and for every schema `describe_operation` builds.
- **Scope.** The check covers the keys the package writes itself: the tool inputs, the output envelope of `describe_operation`, and the top-level keys of a built input (template variables and expected class envelope keys). It does not cover the names of Ontology properties under `properties`: those are data, and an Ontology may legitimately have a property called `status`. Names under `properties` are data, so `describe_operation` does not warn about them.
- **Variables.** An operation whose template variable or envelope key is on the list is left out of the catalogue with a warning, like a name clash. The API does not promise to avoid these names, so the package makes the check itself.
- **Tool output may contain small leaks.** The proposal's test that no output holds a URL, method or Hydra term is relaxed to: no tool *input schema* and no tool *description* holds one. Outputs are shaped as the proposal says (the `@` keys, and `type`, `status` and `instance` of a problem, are removed) but are not scanned. Data values may hold anything the user stored, including text that looks like a URL.
- **Test.** The in-memory client lists the tools and walks each `inputSchema`, and walks the `input` of `describe_operation` for every operation of the fixture, and fails on a denied key at the scoped levels. A second test builds an operation with a variable called `url` and asserts it is absent from the catalogue.

### 7. Stdio: the SDK default at shutdown

- **Decision.** The package adds no shutdown code. It uses the SDK's stdio transport as it is, and it installs no signal handler.
- **What happens.** When stdin closes, the SDK closes its transport, even while a `call_operation` is waiting on the API. The answer to a request in flight is lost, and the process exits with code 0. The API can still finish the call, so a write can take effect without the host knowing. A signal or a crash loses the answer in the same way.
- **Why this is accepted.**
  - Edit, fire and delete need a version. When one of them took effect, a repeat with the same input carries an old version, so the API answers 409 and changes nothing.
  - A host that closes stdin is usually stopping, and probably does not read a late answer.
  - Waiting for open requests does not cover a crash, a forced stop or a network failure.
- **Known limit.** An add has no version. A repeated add can make a second object.
- **What the model is told.** The description of `call_operation` gains two sentences: "If a call times out or ends without an answer, the change may still have been saved. Look for the object before you add it again."
- **Rejected: answer every open request before exit.** An earlier draft of this page tracked the id of each open request behind a wrapped transport, and waited for the answers. It depends on how the SDK queues requests and closes its transport, so each SDK update could break it. Its wait could reach 155 seconds at the default timeout, and a host can stop the process before that.
- **Revisit** when one of these is seen:
  - Duplicate objects in real use. The answer is then an add in the API that is safe to repeat, because it also covers a crash.
  - A host that waits for a late answer and reads it. The answer is then a short, fixed wait for open requests.
- **Check with a real host.** How a host behaves is not tested. Before the release, start a slow add in Claude Code, close the session before it ends, and record in `docs/architecture.md` whether the host waited for the answer. The result does not block the release.
- **Test.** Start the built `bin` as a child process, list the tools, close stdin with no request open, and assert exit code 0 and that stdout held protocol messages only. A second test asserts that the description of `call_operation` holds the two sentences.

### 8. The cursor

- **Form.** A decimal offset into the filtered, ordered operation list, as a string: `0`, `50`, `100`. It matches `^(0|[1-9][0-9]*)$`. The first page has no cursor.
- **Page.** At most 50 operations. `nextCursor` is the offset after the page, or `null` when the page reaches the end of the list.
- **Offset equal to the count** returns an empty `operations` list and `nextCursor: null`. It is the natural end of a walk.
- **Offset above the count** is an error: title "Invalid cursor", detail "The cursor is past the end of the list."
- **A string that does not match** the form is the same error with the detail "The cursor is not one this server gave."
- **Reason.** A number is the smallest cursor that works, and it needs no state. An opaque token would add encoding and no benefit.
- **Known cost.** The catalogue can be rebuilt between two pages, and then offsets can shift. The package accepts that. The cursor is an offset, not a snapshot.
- **Test.** Offsets 0, 50, count, count + 1, `-1`, `1.5`, `abc`, `05` and the empty string.

### 9. Errors keep their extensions

- **Shape.** `error` is `{title, detail?, ...extensions}`. `title` and `detail` come from the problem document. Every other member of the problem document stays, at the same level, except `type`, `status` and `instance`, which are removed. `@` keys are removed at any depth, as for results.
- **Example.** A stale write gives
  ```json
  { "ok": false, "error": { "title": "Stale object version", "detail": "Stale version for ObjectId[value=<id>]: expected 4", "expectedVersion": 4 } }
  ```
  `expectedVersion` is the version the caller sent, not the current one. To retry, the model reads the object again and takes its version. The API sends `currentVersion` only for a conflict on an ontology import. The prototype already keeps extensions, and its tests cover that. The `ObjectId[value=…]` text is a defect in the message: see [sequeless-store issue 28](https://github.com/sequeless/sequeless-store/issues/28).
- **A member named `title` or `detail`** in the extensions cannot exist, since they are the problem's own members.
- **A response that is not a problem document** (empty, or not JSON) gives the fixed title "The request failed." and no `detail`. The HTTP reason phrase is not used, because it can be empty. The status number stays out, per rule 6.
- **A network error or a timeout** gives a one-line `title` and no `detail`, as the proposal says.
- **Errors raised by the package itself** (unknown operation, missing variable, unknown key, bad cursor) use the same shape, and add one extension where it helps: `key` for a missing or unknown key, `name` for an unknown operation.
- **All errors** come back as a tool result with `isError: true`, not as a protocol error. A protocol error is for a malformed MCP request only.
- **Test.** A fixture problem document with extensions of each JSON type, including a nested object that holds an `@id`.

### 10. Results: structured and text

- **Decision.** Every tool result, success or failure, carries `structuredContent` and exactly one `content` item of type `text`. The text is `JSON.stringify` of the same object that is `structuredContent`, with no indentation. Hosts that read only text and hosts that read only structured data see the same thing.
- **No `outputSchema`.** The tools declare none. The shapes vary by operation, and a declared schema would make the SDK reject our own results. Revisit when the result shapes are stable. Adding the schema later is additive.
- **Size limit.** `SEQUELESS_MCP_MAX_RESULT_BYTES` (default 262144) limits the raw response body of a call, in bytes, before the `@` keys are removed. The body is read as a stream with a cap. The reader stops at `limit + 1` bytes. When the cap is passed, the stream is cancelled and the body is never parsed. Within the limit, the body is parsed, its `@` keys are removed, and the result is returned. Nothing is cut.
  - **A read over the limit** is an error, with `isError: true`: title "The result is too large", a `detail` that says how to ask for less, and the extension `limitBytes`. The detail is "Ask for less: a smaller page, fewer facets, no expanded relationships or a narrower filter." The extension `sizeBytes` is added only when the response has a `Content-Length` header and no `Content-Encoding` header. `Content-Length` is the compressed size of a compressed body, so it is not reported otherwise.
  - **A successful add, edit or fire over the limit** is a success, because the change is saved. The output is `ok: true`, a `message`, and the `id` and `version`, with no `result`. An error here would make the model repeat the write. The sources are: add takes the `id` from the last path segment of the `Location` header; edit and fire take it from the URL the caller sent; all three take the `version` from the `ETag` header.
    ```json
    { "ok": true, "message": "The change was saved. The result is too large to show. Do not repeat the call.", "id": "<id>", "version": 5 }
    ```
  - **A failed call stays an error**, for a read and for a write. When its body is within the limit, the rules of decision 9 apply. When its body is over the limit, the body is not parsed, so the title is the fixed "The request failed.", with no `detail` and no other extensions. The extension `limitBytes` is added.
  - These outputs follow the first rule of this decision: the text is the same JSON as `structuredContent`.
  - **Discovery documents** use the same streaming reader with their own cap of 4 MiB, the prototype's `DOCUMENT_MAX_BYTES`. Over the cap, discovery fails with its own read error, and the catalogue is not built. Nothing is cut.
- **Reason.** Streaming bounds the memory a response can use to the limit. The limit still bounds what the tool returns to the model and the host, and only partial output loses data.
- **Why nothing is cut.** An edit replaces all properties. A model that reads a shortened list and sends it back deletes the missing values. The version is current, so the version check passes, and the store does not keep the old values. [Issue 24](https://github.com/sequeless/sequeless-home/issues/24) holds the finding and the operations that can cause it. For a write, this decision replaces its proposal to return an error.
- **Test.** For every tool and every outcome: `JSON.parse(content[0].text)` deep-equals `structuredContent`, and `content.length === 1`. For the limit, with a stub API that streams:
  - A stub sends far more than the limit. The reader stops at `limit + 1` bytes, and the test counts the bytes it pulled.
  - A browse and a read over the limit each give the error, with `limitBytes` and no `result`. With a `Content-Length` header, `sizeBytes` is present too.
  - A compressed body over the limit gives the error with no `sizeBytes`.
  - An add, an edit and a fire over the limit each give `ok: true`, the message, the `id` and the `version`, and no `result`.
  - A failed write whose body is over the limit gives `ok: false`, the title "The request failed.", and `limitBytes`.
  - A body of exactly the limit is returned whole.

### 11. Packaging: TypeScript stays

- **Decision.** The production package is TypeScript on Node.js, as the proposal and the repository setup say. The prototype's plain JavaScript is not carried over.
- **Reasons.**
  - `npx @sequeless/mcp` is the install path, and consumers get `.d.ts` files if they ever embed the core.
  - The hexagonal layout of the proposal (`api`, `spi`, `internal`, enforced by dependency-cruiser) needs types to say what a port is. In JavaScript the `spi` folder would be a comment.
  - The organization's Angular UI already uses TypeScript 6, ESLint, Prettier and Vitest.
  - The part of the code that went wrong in the prototype is the shape of expanded JSON-LD and of Hydra documents. Types, with the helpers of decision 4, make that class of error a compile error.
- **What it costs.**
  - A build step. The `bin` runs `dist/cli.js`, not source. Node's built-in type stripping does not work for files under `node_modules`, so `dist/` is always shipped.
  - A larger toolchain than the prototype's: `tsconfig` files, type-checked ESLint, `publint`, a pack check. The repository setup already budgets for it, but it is more to keep current than a bare `package.json`.
  - Friction at the JSON-LD edge. The parser returns `unknown`-shaped data. Every read goes through a helper with a narrowing step, and `exactOptionalPropertyTypes` makes the helpers stricter than a JavaScript author would write.
  - A rewrite, not a port. The prototype's code cannot be copied over without typing it. The prototype's tests can be, and are the best fixtures.
  - Slower start for a contributor who knows JavaScript but not strict TypeScript.
- **Rejected alternative.** JavaScript with JSDoc types checked by `tsc --checkJs`. It would drop the build step but keep most of the typing cost, and it would fight the declared layer rules and the SDK's types. It is not chosen.

## Layers

`.dependency-cruiser.cjs` enforces these rules. Each has a contract test.

- `src/core` imports no adapter, no `src/install`, no MCP SDK and no `node:` module. Tests in `src/core` may import `node:` modules.
- `src/core/api` and `src/core/spi` do not import `src/core/internal`.
- Only `src/adapters/mcp` imports the MCP SDK.
- No folder imports `src/cli.ts`.
- Nothing imports `zod`.

| Folder | Purpose |
|---|---|
| `src/core/api` | The types that callers use, and the `Operations` facade. |
| `src/core/spi` | The port `HttpPort`. |
| `src/core/internal` | The catalogue, input shapes, template expansion, cursor, problem shaping and result decisions. `jsonld.ts` is the only reader of the JSON-LD keywords. |
| `src/adapters/http` | `HttpPort` on `fetch`, the streaming reader, and the token and redirect rules. |
| `src/adapters/mcp` | The three tools, the stdio transport and the result shape. |
| `src/install` | The `init` command. |
| `src/cli.ts` | The `bin`. With no argument it starts the server, and it dispatches `init`. |
| `test/contracts` | Contract tests. |

## `init`

`sequeless-mcp init` writes one server entry into a `.mcp.json` file. The rules are in the proposal,
"Install and `.mcp.json`", and the production spec settles that `init` never asks a question.
`test/contracts/init-*.test.ts` holds the contracts. `src/install` uses only Node.js built-in modules.

| Option | Default |
|---|---|
| `--entrypoint <url>` | `http://localhost:8080/api/entrypoint` |
| `--name <name>` | `sequeless` |
| `--file <path>` | `./.mcp.json` |
| `--force` | off |

The exit code of `init` is 0 on success, 1 when nothing could be changed, and 2 for wrong usage.

These points go beyond the proposal:

- **Printed again.** The file is parsed and printed again. Every key and value stays, and so does the
  indentation. Line breaks and spacing inside a line can change. A number that JavaScript cannot hold
  exactly is rounded, and of two equal keys the last one stays.
- **Refused files.** A file that does not hold a JSON object, or whose `mcpServers` is not an object,
  is left as it is, like a file that is not valid JSON. `--force` does not override this.
- **The old file.** The temporary file is beside the target, so the rename stays on one file system.
  The new file keeps the permission bits of the old one. A symbolic link stays, and its target changes.
- **No new directories.** `--file` in a directory that does not exist is an error.
- **Token reminder.** `init` sends no request, so it cannot know whether the API needs a token. It
  always prints the reminder, as a condition.
- **Values.** An empty option value is wrong usage. The entry point is not checked further.

## Core helpers

Four modules in `src/core/internal` hold the rules that every later step of the core uses. They are pure,
except that expansion calls the loader it is given.

| Module | What it gives | Decision |
|---|---|---|
| `jsonld.ts` | `expand`, `refuseDocuments` and the readers `nodes`, `one`, `string`, `integer`, `boolean`, `id` and `types`. | 2, 4 |
| `template.ts` | `parseTemplate` and `expandTemplate`. | 3 |
| `cursor.ts` | `pageAt`, with pages of 50. | 8 |
| `problem.ts` | `shapeProblem`, `transportError` and `withoutAtKeys`. | 9 |

- **Loader.** `expand` takes the loader from its caller and fails without one, because the library's own loader fetches. `jsonld-module.d.ts` declares the few parts of `jsonld` in use, since the library ships no types.
- **Readers.** They take a missing node as well as a missing property, so calls chain. `id` and `types` read a node itself. An IRI-valued property is read with `id(one(node, property))`. A list is read like repeated values. `integer` takes a whole JSON number only and coerces nothing.
- **Templates.** A template with no prefix is expanded first and then resolved, so `{id}` names a sibling of the document and `{?q}` queries the document itself. A path expression after a prefix that stops inside the host name, such as `https://{x}`, is unsupported. A value of `null`, or a number that is not finite, is an error like an object.
- **Problems.** A body is a problem document only when its media type is `application/problem+json` and it holds a JSON object. Other JSON, such as a framework's own error body, can name a path, so none of it is passed on. A problem document with no usable title gets "The request failed." and keeps its detail.

## Catalogue and input shapes

The core sends every request through `HttpPort` (`src/core/spi/http-port.ts`). The caller of the port sets
the limit of each response. Header names are in lower case. A request with no complete response rejects
with a `TransportError`. The adapter owns the token, the redirects and the timeout.

`catalogue.ts` reads the two discovery documents, each with a limit of 4 MiB, and caches the operations.
`input-shape.ts` builds the JSON Schema of an input and checks the keys of a given input.

These points go beyond the proposal:

- **Entry point class.** It is each class of the ApiDocumentation that is a type of the entry point. The
  code names no `api:EntryPoint`.
- **Left out.** An operation is also left out, with a warning, when it has no name, its link has no URI
  template, its method is not GET, POST, PUT, PATCH or DELETE, the class of its body is not in the
  ApiDocumentation, or an earlier operation has its name.
- **Variables.** The template names the variables. A mapping gives the description and the required flag.
- **Lost connection.** A discovery request that gets no response gives the title of the transport failure,
  such as "The request timed out.", and not the read error of the document.
- **Cache.** `no-store` on either document keeps the catalogue out of the cache. A rebuild that fails or
  is not cached leaves an earlier catalogue until its time to live ends.
- **Redirects.** The result of the port names no final URL, so relative IRIs resolve against the URL that
  the core asked for.

## Results and the operations facade

`operations.ts` is the facade that an adapter calls: `discover`, `describe` and `call`. `result.ts` decides the
outcome of a call from the result of the port, the limit and the kind of the operation.

- **Kinds.** An operation with the method GET is a read. Every other operation is a write.
- **Saved write.** The `id` is the last path segment of the `Location` header. With no such header, it is the
  value that the caller gave for the template variable `id`. The `version` is the number in the `ETag` header.
  A header that is absent or that does not hold such a value gives no member.
- **Size.** `sizeBytes` is the `Content-Length`, and only when there is no `Content-Encoding` header.
- **Status.** Only a status from 200 to 299 is a success.
- **Body.** A request has a body, and `Content-Type: application/json`, when the operation expects a class.
  An empty object is still a body.

## HTTP adapter

`src/adapters/http/http-adapter.ts` is `HttpPort` on the `fetch` of Node.js. `createHttpAdapter` takes the
entry point, the time for one request and the bearer token.

- **Limit.** A BYOB reader takes at most `limit + 1` bytes from the body stream, then cancels the stream. A
  default reader takes whole chunks, so it can pass the limit. The read buffer starts at 64 KiB and grows.
- **Decoded bytes.** `fetch` decompresses a body, so the limit counts decoded bytes. `contentLength` is the
  header as the server sent it, which is the compressed size of a compressed body.
- **Token.** For the entry origin, the configured token replaces an `Authorization` header of the caller.
  Without a token, that header passes. For every other origin, the adapter drops it.
- **Timeout.** One time limit covers the request and the read of its body.
- **Failures.** A `TransportError` has no cause, because an error of `fetch` can quote a header, and so the
  token.
- **One request.** The adapter follows no redirect and has no retry.

## MCP adapter and the binary

`src/adapters/mcp` holds the three tools (`tools.ts`), the result shape (`result.ts`), the server
(`server.ts`), the stdio transport (`stdio.ts`) and the configuration (`config.ts`). It imports
`src/core/api`, the MCP SDK and nothing else. `src/cli.ts` wires the HTTP adapter, the core and the server.
`test/contracts/mcp-*.test.ts` holds the contracts.

These points go beyond the proposal:

- **Arguments of a tool.** The SDK checks no arguments against a raw JSON Schema, so the adapter does. A
  missing, unknown or mistyped argument is an error result with the extension `key`.
- **Unknown tool.** It is a protocol error, `-32602`, because the request itself is wrong. An unknown
  operation is an error result (decision 9).
- **Binary.** No argument starts the server, `init` runs `init`, and every other argument prints usage and
  exits with code 2. The server's modules load only on the server path, so `init` needs no dependency.
- **Configuration.** The server reads it once, at start. A missing or malformed variable is one line on
  standard error that names it, and exit code 1. The line never holds the value. An empty variable counts
  as unset. The entry point must be an `http` or `https` URL. The numbers are whole: the time to live is 0
  or more, where 0 keeps no catalogue, and the timeout and the result limit are 1 or more.
- **Version.** The server reports the version in the `package.json` of the package.
- **Logs.** Warnings of the catalogue and errors of the SDK go to standard error, one line each, behind
  `sequeless-mcp:`.
- **Closing standard input.** With a request to the API still open, the process stays until that request
  ends or times out, then exits with code 0. The answer is lost, as decision 7 says. Seen with the packed
  package on Node.js 26 on 2026-12-31. This is not the host check of decision 7, which is still to do.

## Host shutdown check

The check that decision 7 asks for: does the host wait for an add in flight before it stops the server? It
takes about ten minutes and needs an interactive Claude Code session, Node.js, and no Sequeless API. The stub
in `scripts/host-check/` offers one operation, `Project.add`. It waits before it stores the object, and it
stores the object even when its caller is gone. The stub is not part of the package.

### What is known without a host

These were measured on Linux, with the packed tarball run through `npx` and an add in flight. They are not
verified on a host:

- When only standard input closes, the server does not exit at once. It stays until the request to the API
  ends, then exits with code 0, and it sends no answer. So the stub logs `answered 201` although no answer
  reaches the host.
- SIGINT, SIGTERM and SIGHUP, sent to the process group, stop the server at once. The stub logs
  `caller closed the connection before the answer`.

So a `201` in the stub log does not prove that the host waited. Compare the times.

### Steps

Use the tarball of `npm pack`, run through `npx`, because a user starts the published package that way. The
steps use port 4010 and a delay of 20 seconds (`--port`, `--delay`). Keep the delay below
`SEQUELESS_MCP_TIMEOUT`, which is 30 seconds by default.

To run a tarball with `npx`, name it with `--package=`, then name the command: `npx -y --package=<tarball>
sequeless-mcp`. With the bare path, `npx -y <tarball>`, the shell tries to run the file and fails with
`Permission denied`.

1. In terminal 1, at the root of this repository, start the stub and leave it running:

   ```bash
   node scripts/host-check/stub.mjs
   ```

2. In terminal 2, at the root of this repository, build and pack, then make an empty project and run `init`
   in it. The last command makes the entry start the tarball, since the package is not on npm.

   ```bash
   npm ci && npm run build
   work=$(mktemp -d)
   tgz="$work/$(npm pack --silent --pack-destination "$work")"
   mkdir "$work/project" && cd "$work/project"
   npx -y --package="$tgz" sequeless-mcp init --entrypoint http://127.0.0.1:4010/api/entrypoint
   node -e 'const fs = require("fs"); const file = JSON.parse(fs.readFileSync(".mcp.json"));
   file.mcpServers.sequeless.args = ["-y", "--package=" + process.argv[1], "sequeless-mcp"];
   fs.writeFileSync(".mcp.json", JSON.stringify(file, null, 2));' "$tgz"
   ```

3. In the same terminal, start an interactive session. The stub ignores the token, but the entry names the
   variable, so set it. The last command prints the time at which the host gave the terminal back.

   ```bash
   SEQUELESS_API_TOKEN=unused claude; date -u +%T
   ```

   Accept the folder and the `sequeless` server when asked. `/mcp` shows the server as connected.

4. Ask: `Use the sequeless server to add one Project with the name Lamp.`
5. Approve the tool calls. When terminal 1 shows `add received`, close the session within 20 seconds. Do not
   press Esc: that cancels the call, which is another case.
   - Run A: type `/exit` and press Enter. If the host holds the command until the call returns, note that in
     the table, repeat the run, and press Ctrl+C until the session ends.
   - Run B: close the terminal window. Then open a new terminal, go to the same project and go on.
6. Wait until terminal 1 shows `add stored`. Its times are in UTC, like the time of step 3.
7. Run `claude --resume`, open the session, and see whether it holds a result for the add.
8. For run B, repeat steps 3 to 7. To finish, stop the stub with Ctrl+C.

### Results

| | Run A: `/exit` | Run B: close the window |
|---|---|---|
| Claude Code version and operating system | | |
| Line after `add received`: `caller closed the connection` or none | | |
| End of the `add stored` line: `answered 201` or `nobody to answer` | | |
| Time of `add stored` | | |
| Time the terminal came back (run A), or time the window closed (run B) | | |
| Did the host wait until `add stored`? | | |
| Does the resumed session hold the result of the add? | | |

### What each outcome means

The stub always stores the object. A real API may or may not, so the words "may still have been saved" stay
correct in every outcome.

| Outcome | Description of `call_operation` | Decision 7 |
|---|---|---|
| `caller closed the connection`: the host stopped the server during the add. | Keep it. | Holds: the answer is lost and the change can be saved. |
| `answered 201`, and the host did not wait: the server outlived the host and finished the request. | Keep it. | Holds. Correct "What happens": the process exits when the request ends, not when standard input closes. |
| The host waited, and the resumed session holds the result. | Keep it: a call can still end without an answer, for example on a crash. | Holds: the answer arrived, with no drain code. |
| The host waited, and the resumed session holds no result. | Keep it. | See "Revisit": the host waits for an answer that the closed transport does not send. Decide on a short, fixed wait. |
| `/exit` only takes effect after the call returns. | Keep it. | Holds for that way of closing. Record the result of Ctrl+C too. |

## Kept from the proposal

Two rules of the proposal are easy to lose in a rewrite. Each needs a test.

- **Token.** `Authorization` goes only to the origin of the configured entry point. A template can point at another origin when `sequeless.api.base-iri` is set.
- **Degraded discovery.** A catalogue built from a response with `Cache-Control: no-store` is not cached. The prototype does not do this yet, so one fault can hide every operation until the catalogue expires.

## Testing rules

- **Test names are sentences.** A test name states a behaviour, such as "a read over the limit is an error that names the limit". The test report then reads as the contract of the package.
- **Contract tests** live under `test/contracts`. They check what a caller can rely on: the tool list and its annotations, the input shapes, the result rules, the exit of the stdio server, and the dependency pins. Unit tests sit beside their source, as the repository setup says.
- **Red first.** The tests of a unit are committed and seen to fail before the code that passes them. The commit history shows red, then green.
- **Remote context.** The test of decision 2 points the context at a local test server that counts requests. It does not use a host that does not resolve.
- **Fixtures.** The lint rule of decision 4 does not apply to test fixtures or to the tests that read them.
- **Packed package.** The `npx` check installs a tarball made by `npm pack`, because the registry does not hold the package before release.

## Changes to the proposal

These changes apply. Where the proposal or the repository setup page says otherwise, this table wins.

| Place | Proposal or setup says | This page |
|---|---|---|
| Template expansion | RFC 6570 level 4, an RFC 6570 library | Three forms, hand-written, no library (3) |
| Runtime dependencies | MCP SDK, its schema library, JSON-LD processor, RFC 6570 library | `@modelcontextprotocol/server` 2.4.0 and `jsonld` 9.0.0 only (1, 2, 3) |
| Input shape for a value | `{"type": "string"}` and the like | A list or a scalar inside `properties`, as `api:multiple` says, plain at the envelope (5) |
| MCP adapter | "The three tools on the MCP TypeScript SDK" | The low-level `Server`, raw JSON Schema, no zod (1) |
| Tests of the MCP adapter | No output holds a URL, a method or a Hydra term | Input schemas and descriptions only (6) |
| Error output | `title`, `detail` and extensions | The same, with extensions pinned as a rule and tested (9) |
| Result text | "The same JSON as text content" | Pinned: one text item, the same serialisation (10) |
| Result over the size limit | The body is cut and the output gains `"truncated": true` | Replaced. The body is streamed with a cap and never cut: a read is an error, and a saved write is a success without the object (10) |
| Discovery documents | Not stated | Streamed with their own 4 MiB cap, separate from the result limit. Over the cap, discovery fails. Nothing is cut (10) |
| Repository settings | Squash merge only | Rebase merge only, and every commit is a Conventional Commit (spec, Repository settings) |
| Decision records | ADRs in `docs/adr/` of the new repository | `docs/architecture.md` holds the decisions of this page. No ADR is written for them (spec, Delivery order, step 2) |
| Shutdown | not stated | The SDK default. An answer in flight is lost (7) |
| Description of `call_operation` | Two sentences | Two more, on a call that times out or ends without an answer (7) |
| First release | `0.1.0` holds the two read-only tools | `0.1.0` holds all three tools, writes included, and `init` |
| Paging | `nextCursor`, 50 per page | The cursor is a decimal offset, with edge rules (8) |

## SDK changelogs

The pin stays at `@modelcontextprotocol/server` 2.4.0. On 2026-12-31 the latest version was 2.6.0.
The GitHub release notes for 2.4.0, 2.5.0 and 2.6.0 were read. The notes of the other SDK packages were not.

- No entry is labelled as a security fix.
- 2.5.0 adds OpenTelemetry, opt-in, with a new runtime dependency on `@opentelemetry/api`. It also adds experimental extensions.
- 2.6.0 adds the experimental Events and Tasks extensions, on protocol 2026-07-28 only. It also changes some error codes.
- 2.6.0 matches host and origin allowlists without regard to case. This concerns HTTP transports, and this package uses stdio.
- 2.6.0 reads large stdio messages in linear time, and skips a line that is too long. These are the changes nearest to this package.

The rule is to move the pin only for a security fix or for a protocol feature that a host needs.
Neither was found, so the pin stays. Read the notes again when the adapter is built (spec, delivery step 6).

## The move to `jsonld` 9

On 2026-12-31, `npm audit --omit=dev` reported 2 high and 2 moderate advisories with `jsonld` 8.3.3. They came
from `@digitalbazaar/http-client` 3, which uses `undici` 5 and `@fastify/busboy`. Decision 2 refuses every remote
load, so the package used none of the affected paths, but every installer received them. The spec moves off the
8 line only on such an advisory, and the owner approved the move in
[issue 2](https://github.com/sequeless/sequeless-mcp/issues/2).

With `jsonld` 9.0.0 the same audit reports no findings. It resolves `@digitalbazaar/http-client` 4.4.0 and
`undici` 6.29.2.

The changelog entry for 9.0.0 names these breaking changes:

- Node.js below 18 is dropped. This package requires 22.
- Dependencies are upgraded: `@digitalbazaar/http-client` 4, `canonicalize` 2 and `rdf-canonize` 5.
- Only the JavaScript canonicalisation of `rdf-canonize` is supported, and the `application/nquads` alias is
  gone. This package only expands, so it uses neither.

The two tests of decision 2 pass without a change. The default document loader of the library still fetches,
so `expand` still requires a loader from its caller.

## Prototype run

On 2026-12-31 the packed package ran against the API of sequeless-prototype at commit
`2b48b197df56092029c1c6232e741ca48f15ac98`, with its reference Ontology and PostgreSQL 18, all local. The
tarball of `main` at `200316a` was installed into an empty directory, and the installed binary was driven over
stdio on Node.js 26.15.1. A local proxy between the two recorded what the API sent. The Sequeless libraries of
the prototype were built from their release sources, not taken from GitHub Packages.

Discovery built the catalogue with no warning. `discover_operations`, `describe_operation` of `Person.read`,
`Person.add` and `Person.read` succeeded. The captured discovery documents are in
`test/fixtures/discovery/captured`. No transition was fired.

### Headers

| Response | `Location` | `ETag` | `Content-Length` |
|---|---|---|---|
| `Person.add`, 201 | `/api/objects/Person/<id>` (relative) | `"1"` | not sent |
| `Person.read`, 200 | not sent | `"1"` | not sent |
| `Person.edit`, 409 | not sent | not sent | not sent |

Every response was sent with `Transfer-Encoding: chunked`, and none had `Content-Encoding`. The discovery
documents had `Cache-Control: private`, `Vary: Authorization` and no `ETag`.

### Stale edit

The object was at version 1, and the edit sent version 99. The result was an error:

```json
{ "ok": false, "error": { "title": "Stale object version", "detail": "Stale version for ObjectId[value=<id>]: expected 99", "expectedVersion": 99 } }
```

### Size limit

With `SEQUELESS_MCP_MAX_RESULT_BYTES=10`:

- A read of a 501 byte object was an error with the title "The result is too large", the detail of decision 10
  and `limitBytes: 10`. It had no `sizeBytes`, because the API sent no `Content-Length`. Against this API a
  caller therefore does not learn the size.
- An add was a success: `ok: true`, "The change was saved. The result is too large to show. Do not repeat the
  call.", the `id` from `Location` and `version: 1` from `ETag`.

Discovery still worked, with documents of 14,030 and 44,026 bytes, because it has its own limit.

### Defects

- **In the prototype.** An edit with `version: 0` gets status 500 and an error body that is not a problem
  document. The log shows an unhandled `IllegalArgumentException`: "Update expectedVersion must be at least 1".
  The package reported "The request failed.", as decision 9 says.
- **In this package.** None was found.
