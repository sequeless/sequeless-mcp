# Discovery fixtures

Every document in this folder is written by hand. The folder `captured` holds documents from a running
server.

The `entrypoint-*.json` and `apidoc-*.json` pairs come from the JavaScript prototype, where they were
also written by hand, from the code of the prototype API. `api.ts` builds the documents that a single
test needs, in the same form, and gives a fake HTTP port.

| Pair | What it covers |
|---|---|
| `ops` | Browse, read, edit and delete of a `Project`, with a request class and possible statuses. |
| `absolute` | One operation with every IRI under the token `__BASE__`, which a test replaces. |
| `clash` | A template variable with the name of a body key, and two operations with one name. |
| `unsupported` | A template form that is not supported, and a link with no template. |
| `cycle` | Two nested classes that refer to each other. |
