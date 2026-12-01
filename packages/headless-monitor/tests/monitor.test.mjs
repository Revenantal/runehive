import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHeadlessMonitor } from '../src/index.ts';
import { run } from '../../../tools/headless-monitor/observe-position.mjs';

class Response extends EventEmitter {
  headers = {};
  chunks = [];
  status = 200;
  destroyed = false;
  writable = true;
  setHeader(name, value) {
    this.headers[name] = value;
  }
  writeHead(status, headers = {}) {
    this.status = status;
    Object.assign(this.headers, headers);
  }
  write(value) {
    this.chunks.push(value);
    return this.writable;
  }
  end(value) {
    if (value !== undefined) this.chunks.push(value);
    this.destroyed = true;
    this.emit('close');
  }
}
function request(monitor, url, method = 'GET', response = new Response()) {
  monitor.handle({ url, method }, response);
  return response;
}
function frame(response) {
  return JSON.parse(response.chunks.at(-1).slice(6));
}
function character(id = 'one', label = 'Character one') {
  return { id, label, script: { name: 'test.mjs', source: 'export const example = 1;' } };
}
function start(monitor, spec = character()) {
  let publisher;
  let finish;
  const task = monitor.runCharacter(spec, (value) => {
    publisher = value;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  return { publisher, finish, task };
}

test('automatically adds and removes characters and keeps their state isolated', async () => {
  const monitor = createHeadlessMonitor();
  const viewer = request(monitor, '/events');
  assert.deepEqual(frame(viewer).characters, []);
  const first = start(monitor);
  assert.deepEqual(
    frame(viewer).characters.map((c) => c.id),
    ['one'],
  );
  first.publisher.setSession('active');
  const input = { status: 'known', tile: { x: 3200, z: 3201, level: 0 } };
  first.publisher.setPosition(input);
  input.tile.x = 1;
  const second = start(monitor, character('two', 'Character two'));
  second.publisher.setStep('Second character');
  const copy = monitor.snapshot();
  copy.characters[0].position.tile.x = 5;
  assert.equal(frame(viewer).characters[0].position.tile.x, 3200);
  assert.equal(frame(viewer).characters[1].script.step, 'Second character');
  first.publisher.setSession('closed');
  assert.deepEqual(frame(viewer).characters[0].position, { status: 'stale' });
  assert.throws(() => first.publisher.setPosition(input), /MONITOR_SESSION_NOT_ACTIVE/);
  first.finish();
  await first.task;
  assert.deepEqual(
    frame(viewer).characters.map((c) => c.id),
    ['two'],
  );
  assert.throws(() => first.publisher.record('late'), /MONITOR_CHARACTER_STOPPED/);
  second.finish();
  await second.task;
  assert.deepEqual(frame(viewer).characters, []);
  monitor.close();
  assert.equal(viewer.destroyed, true);
});

test('removes a character after an exception and rejects duplicate identifiers', async () => {
  const monitor = createHeadlessMonitor();
  const first = start(monitor);
  await assert.rejects(
    monitor.runCharacter(character(), async () => {}),
    /MONITOR_CHARACTER_EXISTS/,
  );
  await assert.rejects(
    monitor.runCharacter(character('bad'), async () => {
      throw new Error('failed');
    }),
    /failed/,
  );
  assert.deepEqual(
    monitor.snapshot().characters.map((c) => c.id),
    ['one'],
  );
  first.finish();
  await first.task;
  monitor.close();
});

test('bounds concurrent characters and does not let an old publisher affect a replacement', async () => {
  const monitor = createHeadlessMonitor();
  const running = Array.from({ length: 8 }, (_, index) =>
    start(monitor, character(`character-${index}`)),
  );
  await assert.rejects(
    monitor.runCharacter(character('overflow'), async () => {}),
    /MONITOR_CHARACTER_LIMIT/,
  );
  running[0].finish();
  await running[0].task;
  const replacement = start(monitor, character('character-0'));
  assert.throws(() => running[0].publisher.setStep('stale write'), /MONITOR_CHARACTER_STOPPED/);
  assert.equal(
    monitor.snapshot().characters.find((entry) => entry.id === 'character-0').script.step,
    'Waiting for the host',
  );
  replacement.finish();
  await replacement.task;
  for (const entry of running.slice(1)) entry.finish();
  await Promise.all(running.slice(1).map((entry) => entry.task));
  monitor.close();
});

test('allows only static read-only routes and renders script source as text', async () => {
  const monitor = createHeadlessMonitor();
  const first = start(monitor, {
    id: 'one',
    label: '<img>',
    script: { name: 'test', source: '<script>alert(1)</script>' },
  });
  const html = request(monitor, '/');
  assert.equal(html.status, 200);
  const page = html.chunks[0].toString();
  assert.match(page, /Waiting for a character/);
  assert.doesNotMatch(page, /<header/);
  const topBar = page.slice(page.indexOf('class="overlay-bar"'), page.indexOf('id="screen"'));
  for (const id of ['character', 'session', 'position', 'refresh-rate'])
    assert.match(topBar, new RegExp(`id="${id}"`));
  assert.equal((topBar.match(/<code class="status"/g) ?? []).length, 3);
  assert.match(topBar, /<code id="connection" class="status"/);
  assert.doesNotMatch(page, /Current step|id="step"|id="last-known"/);
  assert.match(page, /width="765"\s+height="503"/);
  const css = request(monitor, '/monitor.css').chunks[0].toString();
  assert.match(css, /\.scene img \{[^}]*width: 765px;[^}]*height: 503px;/);
  assert.doesNotMatch(css, /object-fit|width: 100%/);
  assert.match(html.headers['Content-Security-Policy'], /default-src 'self'/);
  const prism = request(monitor, '/prism.js');
  assert.equal(prism.status, 200);
  assert.match(prism.chunks[0].toString(), /Prism/);
  const script = request(monitor, '/monitor.js');
  assert.match(script.chunks[0].toString(), /source\.textContent/);
  assert.doesNotMatch(script.chunks[0].toString(), /innerHTML/);
  assert.equal(request(monitor, '/events', 'POST').status, 405);
  assert.equal(request(monitor, '/does-not-exist').status, 404);
  assert.equal(
    frame(request(monitor, '/events')).characters[0].script.source,
    '<script>alert(1)</script>',
  );
  first.finish();
  await first.task;
  monitor.close();
  assert.equal(request(monitor, '/').status, 503);
});

test('bounds state, validates observations and coalesces slow viewers', async () => {
  const monitor = createHeadlessMonitor();
  const first = start(monitor);
  assert.throws(
    () => first.publisher.setPosition({ status: 'known', tile: { x: -1, z: 0, level: 0 } }),
    /INVALID_MONITOR_POSITION/,
  );
  assert.throws(() => first.publisher.setSession('anything'), /INVALID_MONITOR_SESSION/);
  assert.throws(() => first.publisher.record('x'.repeat(501)), /INVALID_MONITOR_TEXT/);
  assert.throws(() => first.publisher.record('text', 'other'), /INVALID_MONITOR_EVENT_LEVEL/);
  for (let i = 0; i < 110; i++) first.publisher.record(`Event ${i}`);
  assert.equal(monitor.snapshot().characters[0].events.length, 100);
  assert.equal(monitor.snapshot().characters[0].events[0].text, 'Event 10');
  const viewers = Array.from({ length: 15 }, () => request(monitor, '/events'));
  const slow = new Response();
  slow.writable = false;
  request(monitor, '/events', 'GET', slow);
  assert.equal(request(monitor, '/events').status, 503);
  first.publisher.setStep('Old');
  first.publisher.setStep('Latest');
  assert.equal(slow.chunks.length, 1);
  slow.writable = true;
  slow.emit('drain');
  assert.equal(slow.chunks.length, 2);
  assert.equal(frame(slow).characters[0].script.step, 'Latest');
  viewers[0].emit('close');
  assert.equal(request(monitor, '/events').status, 200);
  first.finish();
  await first.task;
  monitor.close();
});

test('publishes only bounded PNG frames and removes them when the session closes', async () => {
  const monitor = createHeadlessMonitor();
  const first = start(monitor);
  first.publisher.setSession('active');
  assert.equal(request(monitor, '/frame?id=one').status, 404);
  assert.throws(() => first.publisher.setFrame(Uint8Array.of(1, 2)), /INVALID_MONITOR_FRAME/);
  const frame = Buffer.alloc(45);
  frame.set([137, 80, 78, 71, 13, 10, 26, 10]);
  frame.writeUInt32BE(13, 8);
  frame.write('IHDR', 12);
  frame.writeUInt32BE(765, 16);
  frame.writeUInt32BE(503, 20);
  frame.write('IEND', frame.length - 8);
  first.publisher.setFrame(frame);
  frame[0] = 0;
  const response = request(monitor, '/frame?id=one&v=1');
  assert.equal(response.status, 200);
  assert.equal(response.headers['Content-Type'], 'image/png');
  assert.equal(response.chunks[0][0], 137);
  assert.equal(monitor.snapshot().characters[0].renderer, 'available');
  assert.doesNotMatch(JSON.stringify(monitor.snapshot()), /IHDR/);
  first.publisher.setSession('closed');
  assert.equal(monitor.snapshot().characters[0].renderer, 'unavailable');
  assert.equal(request(monitor, '/frame?id=one').status, 404);
  first.finish();
  await first.task;
  monitor.close();
});

test('trusted sample receives only the read-only player capability', async () => {
  const monitor = createHeadlessMonitor();
  const controller = new AbortController();
  const session = {
    player: { position: () => ({ status: 'known', tile: { x: 10, z: 20, level: 0 } }) },
  };
  const task = monitor.runCharacter(character(), async (publisher) => {
    publisher.setSession('active');
    const running = run(session.player, publisher, controller.signal);
    controller.abort();
    await running;
    assert.equal(monitor.snapshot().characters[0].position.status, 'known');
    assert.equal(monitor.snapshot().characters[0].events[0].text, 'Position observation: known');
  });
  await task;
  assert.equal(monitor.snapshot().characters.length, 0);
  monitor.close();
});
