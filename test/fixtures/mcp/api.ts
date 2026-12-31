/** A stub API over HTTP: the two discovery documents and the objects behind them. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { serve, type TestServer } from '../http/server.js';
import { documents, type ClassSpec, type OperationSpec } from '../discovery/api.js';

const item = '/api/objects/Project/{id}';
const id = { name: 'id', required: true, comment: 'The id of the Project.' };
const version = { name: 'version', required: true };

export const operations: OperationSpec[] = [
  {
    name: 'Project.browse',
    title: 'Browse Project',
    template: '/api/objects/Project{?q}',
    variables: [{ name: 'q' }],
  },
  {
    name: 'Project.read',
    title: 'Read a Project',
    description: 'Read the Project.',
    template: item,
    variables: [id],
    returns: 'ref:Project',
    statuses: ['The matching object', 'No such type, or no such object'],
  },
  {
    name: 'Project.add',
    title: 'Add a Project',
    method: 'POST',
    template: '/api/objects/Project',
    expects: 'api:AddRequest',
    returns: 'ref:Project',
  },
  {
    name: 'Project.edit',
    title: 'Edit a Project',
    method: 'PUT',
    template: item,
    variables: [id],
    expects: 'api:EditRequest',
    returns: 'ref:Project',
  },
  {
    name: 'Project.close',
    title: 'Close a Project',
    method: 'POST',
    template: `${item}/close`,
    variables: [id],
    expects: 'api:CloseRequest',
    returns: 'ref:Project',
  },
  {
    name: 'Project.delete',
    title: 'Delete a Project',
    method: 'DELETE',
    template: `${item}{?version}`,
    variables: [id, version],
  },
];

const string = 'xsd:string';
const long = 'xsd:long';

export const classes: ClassSpec[] = [
  { id: 'ref:Project', title: 'Project', properties: [{ name: 'name', range: string }] },
  {
    id: 'api:AddRequest',
    title: 'Project add request',
    properties: [{ name: 'name', range: string, required: true }],
  },
  {
    id: 'api:EditRequest',
    title: 'Project edit request',
    properties: [
      { name: 'expectedVersion', range: long, required: true },
      { name: 'name', range: string },
    ],
  },
  {
    id: 'api:CloseRequest',
    title: 'Project close request',
    properties: [{ name: 'expectedVersion', range: long, required: true }],
  },
];

export interface Reply {
  status?: number;
  headers?: Record<string, string>;
  /** A string is sent as it is, anything else as JSON. */
  body?: unknown;
}

export interface Received {
  method: string;
  path: string;
  authorization: string | undefined;
  body: string;
}

export interface StubApi {
  entrypoint: string;
  origin: string;
  /** Every request for something other than the two discovery documents. */
  calls: Received[];
  /** Every request, the discovery requests included. */
  server: TestServer;
  close(): Promise<void>;
}

export interface StubOptions {
  operations?: OperationSpec[];
  classes?: ClassSpec[];
  /** The answer to a call. No answer leaves the request open. */
  answer?: (call: Received) => Reply | undefined;
}

export const problem = (status: number, members: Record<string, unknown>): Reply => ({
  status,
  headers: { 'Content-Type': 'application/problem+json' },
  body: { type: 'about:blank', status, instance: '/api/objects', ...members },
});

function send(res: ServerResponse, { status = 200, headers = {}, body }: Reply): void {
  const text = body === undefined || typeof body === 'string' ? (body ?? '') : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/ld+json', ...headers });
  res.end(text);
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function stubApi(options: StubOptions = {}): Promise<StubApi> {
  const { entry, apidoc } = documents(options.operations ?? operations, options.classes ?? classes);
  const calls: Received[] = [];
  const server = await serve((req, res) => {
    const path = req.url ?? '';
    if (path === '/api/entrypoint') return send(res, { body: entry });
    if (path === '/api/doc') return send(res, { body: apidoc });
    void bodyOf(req).then((body) => {
      const call = {
        method: req.method ?? '',
        path,
        authorization: req.headers.authorization,
        body,
      };
      calls.push(call);
      const reply = options.answer?.(call);
      if (reply) send(res, reply);
    });
  });
  return {
    entrypoint: `${server.origin}/api/entrypoint`,
    origin: server.origin,
    calls,
    server,
    close: () => server.close(),
  };
}
