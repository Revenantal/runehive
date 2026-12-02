import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { Isaac } from '../../packages/headless-client/src/protocol/isaac.ts';
import { CLIENT_PACKETS } from '../../packages/headless-client/src/protocol/client-packets.ts';
import { attachViewerControl } from '../../tools/headless-monitor/viewer-control.mjs';

const opcodeOf = (name) =>
  [...CLIENT_PACKETS].find(([, definition]) => definition.name === name)?.[0];
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts a synthetic monitor server with the control endpoint and a recording writer. */
async function setup(options = {}) {
  const server = createServer((_request, response) => response.writeHead(404).end());
  const events = [];
  const readied = [];
  const forwarded = [];
  const control = attachViewerControl(server, {
    onEvent: (event) => (event.name === 'viewer-ready' ? readied : events).push(event),
    ...options,
  });
  control.setForward(async (packets) => {
    forwarded.push(
      packets.map((packet) => ({ opcode: packet.opcode, payload: [...packet.payload] })),
    );
    return { status: 'sent' };
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${server.address().port}`;
  return { server, control, events, readied, forwarded, host };
}
/** Opens a viewer with its own zero-seed outgoing cipher, like the patched graphical client. */
async function viewer(fixture, headers = { origin: `http://${fixture.host}` }) {
  const socket = new WebSocket(`ws://${fixture.host}/control`, 'runehive-control', { headers });
  await once(socket, 'open');
  const cipher = new Isaac([0, 0, 0, 0]);
  /** Frames one packet the way the client does. */
  const frame = (name, payload = []) => {
    const opcode = opcodeOf(name);
    const length = CLIENT_PACKETS.get(opcode).length;
    return Buffer.from([
      (opcode + cipher.nextInt) & 255,
      ...(length === -1 ? [payload.length] : []),
      ...payload,
    ]);
  };
  return { socket, frame };
}
/** Disposes the synthetic listener. */
async function cleanup(fixture) {
  fixture.control.close();
  fixture.server.closeAllConnections();
  await new Promise((resolve) => fixture.server.close(resolve));
}
const ready = (socket) => socket.send(JSON.stringify({ type: 'ready' }));

test('run-scoped sockets stay bound to their own writer and close independently', async () => {
  const server = createServer((_request, response) => response.writeHead(404).end());
  const aPath = '/runs/test/00000000-0000-4000-8000-000000000001/control';
  const bPath = '/runs/adrian/00000000-0000-4000-8000-000000000002/control';
  const a = attachViewerControl(server, { path: aPath });
  const b = attachViewerControl(server, { path: bPath });
  const receivedA = [];
  const receivedB = [];
  a.setForward(async (packets) => {
    receivedA.push(packets);
    return { status: 'sent' };
  });
  b.setForward(async (packets) => {
    receivedB.push(packets);
    return { status: 'sent' };
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${server.address().port}`;
  const socketA = new WebSocket(`ws://${host}${aPath}`, 'runehive-control', {
    headers: { origin: `http://${host}` },
  });
  const socketB = new WebSocket(`ws://${host}${bPath}`, 'runehive-control', {
    headers: { origin: `http://${host}` },
  });
  try {
    await Promise.all([once(socketA, 'open'), once(socketB, 'open')]);
    ready(socketA);
    ready(socketB);
    await wait();
    const opcode = opcodeOf('CLOSE_MODAL');
    const frame = () => Buffer.from([(opcode + new Isaac([0, 0, 0, 0]).nextInt) & 255]);
    socketA.send(frame());
    socketB.send(frame());
    await wait();
    assert.equal(receivedA.length, 1);
    assert.equal(receivedB.length, 1);
    a.close();
    assert.equal(b.connections(), 1);
    assert.equal(receivedB.length, 1);
  } finally {
    socketA.terminate();
    socketB.terminate();
    a.close();
    b.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('packets before ready are dropped but keep the cipher in step with later ones', async () => {
  const fixture = await setup();
  try {
    const { socket, frame } = await viewer(fixture);
    socket.send(Buffer.concat([frame('NO_TIMEOUT'), frame('CLOSE_MODAL')]));
    await wait();
    assert.deepEqual(fixture.forwarded, []);
    ready(socket);
    await wait();
    assert.deepEqual(
      fixture.readied.map((event) => event.details.viewer),
      ['viewer-1'],
    );
    socket.send(Buffer.concat([frame('EVENT_MOUSE_MOVE', [1, 2, 3]), frame('NO_TIMEOUT')]));
    socket.send(frame('MOVE_GAMECLICK', [0, 0, 5, 0, 6, 1, 2]));
    await wait();
    assert.deepEqual(fixture.forwarded, [
      [{ opcode: opcodeOf('MOVE_GAMECLICK'), payload: [0, 0, 5, 0, 6, 1, 2] }],
    ]);
    assert.deepEqual(
      fixture.events.map((event) => [event.type, event.name]),
      [['human-input', 'forwarded']],
    );
    assert.equal(fixture.events[0].details.kinds, 'MOVE_GAMECLICK');
    assert.equal(fixture.events[0].details.viewer, 'viewer-1');
    socket.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('a packet split across messages is decoded once, in order', async () => {
  const fixture = await setup();
  try {
    const { socket, frame } = await viewer(fixture);
    ready(socket);
    await wait();
    const bytes = frame('OPLOC1', [0, 1, 0, 2, 0, 3]);
    socket.send(bytes.subarray(0, 3));
    await wait(10);
    assert.deepEqual(fixture.forwarded, []);
    socket.send(bytes.subarray(3));
    socket.send(frame('CLOSE_MODAL'));
    await wait();
    assert.deepEqual(
      fixture.forwarded.map((batch) => batch.map((packet) => packet.opcode)),
      [[opcodeOf('OPLOC1')], [opcodeOf('CLOSE_MODAL')]],
    );
    socket.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('console, report and social packets are blocked once per kind and never forwarded', async () => {
  const fixture = await setup();
  try {
    const { socket, frame } = await viewer(fixture);
    ready(socket);
    await wait();
    socket.send(frame('CLIENT_CHEAT', [65, 66]));
    socket.send(frame('CLIENT_CHEAT', [65, 66]));
    socket.send(frame('REPORT_ABUSE', new Array(10).fill(0)));
    await wait();
    assert.deepEqual(fixture.forwarded, []);
    assert.deepEqual(
      fixture.events.map((event) => [event.name, event.details.packet]),
      [
        ['blocked', 'CLIENT_CHEAT'],
        ['blocked', 'REPORT_ABUSE'],
      ],
    );
    assert.equal(
      fixture.events.every((event) => event.level === 'warning'),
      true,
    );
    socket.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('malformed walks are rejected and event details never contain packet contents', async () => {
  const fixture = await setup();
  try {
    const { socket, frame } = await viewer(fixture);
    ready(socket);
    await wait();
    socket.send(frame('MOVE_GAMECLICK', [0, 0, 5, 0, 6, 1]));
    socket.send(frame('MESSAGE_PUBLIC', [1, 2, 99, 98, 97]));
    await wait();
    assert.equal(fixture.forwarded.length, 1);
    assert.equal(fixture.events[0].name, 'invalid');
    assert.doesNotMatch(JSON.stringify(fixture.events), /99/);
    socket.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('a viewer over the rate limit has extra packets dropped and is told once', async () => {
  const fixture = await setup({ maximumPerSecond: 3, now: () => 1000 });
  try {
    const { socket, frame } = await viewer(fixture);
    ready(socket);
    await wait();
    for (let i = 0; i < 6; i++) socket.send(frame('CLOSE_MODAL'));
    await wait();
    assert.equal(fixture.forwarded.length, 3);
    assert.equal(fixture.events.filter((event) => event.name === 'throttled').length, 1);
    socket.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('an unknown opcode ends that viewer without forwarding anything', async () => {
  const fixture = await setup();
  try {
    const first = await viewer(fixture);
    const second = await viewer(fixture);
    ready(first.socket);
    ready(second.socket);
    await wait();
    const closed = once(first.socket, 'close');
    // Opcode 3 is not a client packet after the cipher mask is removed.
    first.socket.send(Buffer.from([(3 + new Isaac([0, 0, 0, 0]).nextInt) & 255]));
    await closed;
    second.socket.send(second.frame('CLOSE_MODAL'));
    await wait();
    assert.equal(fixture.forwarded.length, 1);
    assert.equal(
      fixture.events.some((event) => event.name === 'framing-lost'),
      true,
    );
    second.socket.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('cross-origin pages and other protocols cannot connect', async () => {
  const fixture = await setup();
  try {
    for (const [path, protocol, headers] of [
      ['/control', 'runehive-control', { origin: 'http://evil.example' }],
      ['/control', 'binary', { origin: `http://${fixture.host}` }],
    ]) {
      const socket = new WebSocket(`ws://${fixture.host}${path}`, protocol, { headers });
      await new Promise((resolve) => {
        socket.on('error', () => {});
        socket.on('close', resolve);
      });
    }
    assert.equal(fixture.control.connections(), 0);
    const noOrigin = new WebSocket(`ws://${fixture.host}/control`, 'runehive-control');
    await once(noOrigin, 'open');
    noOrigin.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('without a host writer, after it is removed, or on a bad message nothing is forwarded', async () => {
  const fixture = await setup();
  try {
    const { socket, frame } = await viewer(fixture);
    ready(socket);
    await wait();
    fixture.control.setForward(null);
    socket.send(frame('CLOSE_MODAL'));
    await wait();
    assert.deepEqual(fixture.forwarded, []);
    const closed = once(socket, 'close');
    socket.send('not json');
    await closed;
  } finally {
    await cleanup(fixture);
  }
});

test('a failed or refused write is reported as a warning or error event', async () => {
  const fixture = await setup();
  try {
    const { socket, frame } = await viewer(fixture);
    ready(socket);
    await wait();
    fixture.control.setForward(async () => ({ status: 'refused' }));
    socket.send(frame('CLOSE_MODAL'));
    await wait();
    fixture.control.setForward(async () => {
      throw new Error('SESSION_CLOSED');
    });
    socket.send(frame('CLOSE_MODAL'));
    await wait();
    assert.deepEqual(
      fixture.events.map((event) => [event.name, event.level]),
      [
        ['refused', 'warning'],
        ['failed', 'error'],
      ],
    );
    socket.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('a viewer reaching the monitor through another address keeps working when origin and host agree', async () => {
  // A forwarder such as socat relays bytes, so the browser's Host and Origin both name the LAN
  // address while the monitor listens on loopback.
  const fixture = await setup();
  try {
    const lan = '192.0.2.10:4310';
    const socket = new WebSocket(`ws://${fixture.host}/control`, 'runehive-control', {
      headers: { host: lan, origin: `http://${lan}` },
    });
    await once(socket, 'open');
    socket.terminate();
    const mismatched = new WebSocket(`ws://${fixture.host}/control`, 'runehive-control', {
      headers: { host: lan, origin: 'http://198.51.100.7:4310' },
    });
    await new Promise((resolve) => {
      mismatched.on('error', () => {});
      mismatched.on('close', resolve);
    });
  } finally {
    await cleanup(fixture);
  }
});
