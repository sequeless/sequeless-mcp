/** The stub API of the host shutdown check, which docs/architecture.md describes. */
import { spawn, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { build, callOperation, handshake, run, type Child } from '../fixtures/mcp/client.js';
import { root } from '../project.js';

const delayMs = 500;

let built: ReturnType<typeof build>;
beforeAll(() => {
  built = build();
}, 60_000);
afterAll(() => built.remove());

const processes: (ChildProcess | Child)[] = [];
afterEach(() => {
  processes.splice(0).forEach((child) => ('stop' in child ? child.stop() : child.kill()));
});

async function startStub() {
  const child = spawn(
    process.execPath,
    [join(root, 'scripts/host-check/stub.mjs'), '--port', '0', '--delay', String(delayMs / 1000)],
    { timeout: 20_000 },
  );
  processes.push(child);
  let out = '';
  child.stdout.on('data', (chunk) => (out += String(chunk)));
  const entrypoint = await vi.waitFor(() => {
    const url = /listening on (\S+)/.exec(out)?.[1];
    expect(url).toBeDefined();
    return url!;
  });
  return { entrypoint, out: () => out };
}

const time = (out: string, line: string) =>
  Date.parse(
    out
      .split('\n')
      .find((text) => text.includes(line))
      ?.split(' ')[0] ?? '',
  );

test('the built server adds an object to the host check stub, which logs the arrival and then, after the delay, the store', async () => {
  const stub = await startStub();
  const server = run(built.bin, { SEQUELESS_API_ENTRYPOINT: stub.entrypoint });
  processes.push(server);
  await handshake(server);

  const result = await callOperation(server, 'Project.add', { properties: { name: 'Lamp' } });

  expect(result.structuredContent).toMatchObject({ ok: true });
  await vi.waitFor(() => expect(stub.out()).toContain('answered 201'));
  expect(stub.out()).toContain('add received: {"properties":{"name":"Lamp"}}');
  expect(stub.out()).toContain('add stored: 1 (1 stored), answered 201 /api/objects/Project/1');
  expect(time(stub.out(), 'add stored') - time(stub.out(), 'add received')).toBeGreaterThanOrEqual(
    delayMs - 50,
  );
});

test('the host check stub stores the object and says so when the caller leaves during the delay', async () => {
  const stub = await startStub();
  const call = request(new URL('/api/objects/Project', stub.entrypoint), { method: 'POST' });
  call.on('error', () => {});
  call.end('{}');
  await vi.waitFor(() => expect(stub.out()).toContain('add received'));
  call.destroy();

  await vi.waitFor(() => expect(stub.out()).toContain('add stored'));
  expect(stub.out()).toContain('caller closed the connection before the answer');
  expect(stub.out()).toContain('add stored: 1 (1 stored), nobody to answer');
});
