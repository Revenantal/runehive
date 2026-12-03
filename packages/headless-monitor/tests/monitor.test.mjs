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
function create() {
  let time = 1000;
  return createHeadlessMonitor({ now: () => (time += 5) });
}
function request(monitor, url, method = 'GET', response = new Response()) {
  monitor.handle({ url, method }, response);
  return response;
}
/** Parses every server-sent message a viewer has received. */
function messages(response) {
  return response.chunks.map((chunk) => JSON.parse(chunk.slice(6)));
}
function frame(response) {
  return messages(response)
    .filter((message) => message.type === 'state')
    .at(-1);
}
function eventMessages(response, id) {
  return messages(response).filter((message) => message.type === 'events' && message.id === id);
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

test('automatically adds characters, keeps state isolated and retains a stopped run until replaced', async () => {
  const monitor = create();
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
  const afterStop = frame(viewer).characters;
  assert.deepEqual(
    afterStop.map((c) => [c.id, c.stopped]),
    [
      ['two', false],
      ['one', true],
    ],
  );
  assert.equal(afterStop[1].position.status, 'stale');
  assert.equal(afterStop[1].renderer, 'unavailable');
  assert.equal(monitor.snapshot().characters[1].events.at(-1).name, 'run-ended');
  assert.throws(() => first.publisher.record('late'), /MONITOR_CHARACTER_STOPPED/);
  const firstRun = afterStop[1].run;
  const again = start(monitor);
  const replaced = frame(viewer).characters;
  assert.deepEqual(
    replaced.map((c) => [c.id, c.stopped]),
    [
      ['two', false],
      ['one', false],
    ],
  );
  assert.notEqual(replaced[1].run, firstRun);
  assert.equal(monitor.snapshot().characters[1].events.length, 0);
  again.finish();
  await again.task;
  second.finish();
  await second.task;
  assert.deepEqual(
    frame(viewer).characters.map((c) => c.stopped),
    [true, true],
  );
  monitor.close();
  assert.equal(viewer.destroyed, true);
});

test('connected viewer count includes each live stream and updates on close or error', () => {
  const monitor = create();
  const first = request(monitor, '/events');
  assert.equal(frame(first).viewerCount, 1);
  const second = request(monitor, '/events');
  assert.equal(frame(first).viewerCount, 2);
  assert.equal(frame(second).viewerCount, 2);
  second.emit('error', new Error('synthetic disconnect'));
  assert.equal(frame(first).viewerCount, 1);
  second.emit('close');
  assert.equal(frame(first).viewerCount, 1);
  monitor.close();
});

test('keeps a failed run visible and rejects duplicate identifiers', async () => {
  const monitor = create();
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
    monitor.snapshot().characters.map((c) => [c.id, c.stopped]),
    [
      ['one', false],
      ['bad', true],
    ],
  );
  first.finish();
  await first.task;
  monitor.close();
});

test('bounds concurrent runs, retained stopped runs and old publishers', async () => {
  const monitor = create();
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
  assert.equal(monitor.snapshot().characters.length, 8);
  assert.ok(monitor.snapshot().characters.every((entry) => entry.stopped));
  for (let index = 0; index < 3; index++) {
    const extra = start(monitor, character(`extra-${index}`));
    extra.finish();
    await extra.task;
  }
  assert.equal(monitor.snapshot().characters.length, 8);
  assert.equal(
    monitor.snapshot().characters.some((entry) => entry.id === 'character-1'),
    false,
  );
  monitor.close();
});

test('requires an injected clock and rejects invalid time', async () => {
  assert.throws(() => createHeadlessMonitor(), /MONITOR_CLOCK_REQUIRED/);
  assert.throws(() => createHeadlessMonitor({}), /MONITOR_CLOCK_REQUIRED/);
  const monitor = createHeadlessMonitor({ now: () => -1 });
  const task = monitor.runCharacter(character(), async (publisher) => {
    assert.throws(() => publisher.record('x'), /INVALID_MONITOR_CLOCK/);
  });
  await assert.rejects(task, /INVALID_MONITOR_CLOCK/);
  monitor.close();
});

test('events carry a type, name, details, level, sequence and an injected timestamp', async () => {
  const monitor = create();
  const first = start(monitor);
  const second = start(monitor, character('two'));
  first.publisher.record('Narrative');
  first.publisher.event({
    type: 'inventory',
    name: 'slot-changed',
    details: { slot: 3, item: 1511, gained: true, note: 'logs' },
    level: 'success',
  });
  second.publisher.event({ type: 'message', name: 'game-message' });
  first.publisher.setStep('Chopping');
  const [one, two] = monitor.snapshot().characters;
  assert.deepEqual(
    one.events.map((event) => [event.sequence, event.type, event.name, event.level]),
    [
      [1, 'script', 'Narrative', 'info'],
      [2, 'inventory', 'slot-changed', 'success'],
      [3, 'script', 'step', 'info'],
    ],
  );
  assert.deepEqual(one.events[1].details, { slot: 3, item: 1511, gained: true, note: 'logs' });
  assert.deepEqual(one.events[2].details, { text: 'Chopping' });
  // Sources: the script's own calls are `script`, host observations default to `bot`.
  assert.deepEqual(
    one.events.map((event) => event.source),
    ['script', 'bot', 'script'],
  );
  first.publisher.event({ type: 'human-input', source: 'viewer', name: 'forwarded' });
  assert.equal(monitor.snapshot().characters[0].events.at(-1).source, 'viewer');
  assert.throws(
    () => first.publisher.event({ type: 'script', source: 'other', name: 'x' }),
    /INVALID_MONITOR_EVENT_SOURCE/,
  );
  assert.equal(two.events[0].sequence, 1);
  assert.ok(
    one.events.every((event, index, all) => index === 0 || event.time > all[index - 1].time),
  );
  assert.ok(one.events.every((event) => event.time > 1000));
  one.events[1].details.slot = 99;
  assert.equal(monitor.snapshot().characters[0].events[1].details.slot, 3);
  assert.throws(
    () => first.publisher.event({ type: 'other', name: 'x' }),
    /INVALID_MONITOR_EVENT_TYPE/,
  );
  assert.throws(
    () => first.publisher.event({ type: 'script', name: 'x', level: 'other' }),
    /INVALID_MONITOR_EVENT_LEVEL/,
  );
  for (const details of [
    { nested: {} },
    { 'bad key': 1 },
    { value: Number.NaN },
    { text: 'x'.repeat(501) },
    Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`k${index}`, index])),
    [],
  ])
    assert.throws(
      () => first.publisher.event({ type: 'script', name: 'x', details }),
      /INVALID_MONITOR_DETAILS/,
    );
  assert.throws(() => first.publisher.event({ type: 'script', name: ' ' }), /INVALID_MONITOR_TEXT/);
  first.finish();
  second.finish();
  await Promise.all([first.task, second.task]);
  monitor.close();
});

test('viewers receive the script once and then only new events', async () => {
  const monitor = create();
  const first = start(monitor);
  first.publisher.record('Before the viewer');
  const viewer = request(monitor, '/events');
  const initial = messages(viewer);
  assert.equal(initial[0].type, 'state');
  assert.equal(initial[0].characters[0].script.source, 'export const example = 1;');
  assert.match(initial[0].characters[0].script.hash, /^[0-9a-f]{16}$/);
  assert.deepEqual(
    eventMessages(viewer, 'one')[0].events.map((event) => event.name),
    ['Before the viewer'],
  );
  const seen = viewer.chunks.length;
  first.publisher.record('After the viewer');
  const fresh = messages(viewer).slice(seen);
  assert.equal(fresh[0].type, 'state');
  assert.equal(fresh[0].characters[0].script.source, undefined);
  assert.equal(fresh[0].characters[0].script.name, 'test.mjs');
  assert.deepEqual(
    fresh
      .filter((message) => message.type === 'events')
      .flatMap((m) => m.events.map((e) => e.name)),
    ['After the viewer'],
  );
  first.publisher.setPosition({ status: 'unknown' });
  assert.equal(
    messages(viewer)
      .slice(seen + 2)
      .every((message) => message.type === 'state'),
    true,
  );
  const late = request(monitor, '/events');
  assert.equal(frame(late).characters[0].script.source, 'export const example = 1;');
  assert.deepEqual(
    eventMessages(late, 'one').flatMap((m) => m.events.map((e) => e.name)),
    ['Before the viewer', 'After the viewer'],
  );
  first.finish();
  await first.task;
  monitor.close();
});

test('allows only static read-only routes and renders script source as text', async () => {
  const monitor = create();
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
  const topBar = page.slice(page.indexOf('class="status-panel"'), page.indexOf('class="script"'));
  for (const id of ['character', 'session', 'position', 'refresh-rate'])
    assert.match(topBar, new RegExp(`id="${id}"`));
  assert.equal((topBar.match(/<code class="status"/g) ?? []).length, 4);
  assert.match(topBar, /data-label="state"[\s\S]*?id="session"[\s\S]*?id="connection"/);
  assert.doesNotMatch(page, /Current step|id="step"|id="last-known"/);
  assert.match(page, /width="765"\s+height="503"/);
  for (const id of ['event-filter', 'type-chips', 'level-chips', 'events-scroll'])
    assert.match(page, new RegExp(`id="${id}"`));
  for (const heading of ['Type', 'Event', 'Details', 'Level'])
    assert.match(page, new RegExp(`<th>${heading}</th>`));
  const css = request(monitor, '/monitor.css').chunks[0].toString();
  assert.match(css, /\.scene iframe \{[^}]*width: 765px;[^}]*height: 503px;/);
  assert.match(css, /\.token\.keyword/);
  assert.match(page, /<summary>Filters<\/summary>/);
  assert.doesNotMatch(css, /\.scene img \{[^}]*(object-fit|width: 100%)/);
  assert.match(html.headers['Content-Security-Policy'], /default-src 'self'/);
  for (const name of ['check', 'x', 'eye', 'timer', 'zap']) {
    const icon = request(monitor, `/icons/${name}.svg`);
    assert.equal(icon.status, 200);
    assert.match(icon.headers['Content-Type'], /image\/svg\+xml/);
    assert.match(icon.chunks[0].toString(), /<svg/);
  }
  assert.equal(request(monitor, '/icons/not-allowed.svg').status, 404);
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

test('bounds state, retains a window of events and coalesces slow viewers', async () => {
  const monitor = create();
  const first = start(monitor);
  assert.throws(
    () => first.publisher.setPosition({ status: 'known', tile: { x: -1, z: 0, level: 0 } }),
    /INVALID_MONITOR_POSITION/,
  );
  assert.throws(() => first.publisher.setSession('anything'), /INVALID_MONITOR_SESSION/);
  assert.throws(() => first.publisher.record('x'.repeat(501)), /INVALID_MONITOR_TEXT/);
  assert.throws(() => first.publisher.record('text', 'other'), /INVALID_MONITOR_EVENT_LEVEL/);
  for (let i = 0; i < 2100; i++) first.publisher.record(`Event ${i}`);
  const snapshot = monitor.snapshot().characters[0];
  assert.equal(snapshot.events.length, 2000);
  assert.equal(snapshot.events[0].name, 'Event 100');
  assert.equal(snapshot.events[0].sequence, 101);
  assert.equal(snapshot.droppedEvents, 100);
  const viewers = Array.from({ length: 15 }, () => request(monitor, '/events'));
  const slow = new Response();
  slow.writable = false;
  request(monitor, '/events', 'GET', slow);
  assert.equal(request(monitor, '/events').status, 503);
  const stalled = slow.chunks.length;
  first.publisher.setStep('Old');
  first.publisher.setStep('Latest');
  first.publisher.record('Missed while stalled');
  assert.equal(slow.chunks.length, stalled);
  slow.writable = true;
  slow.emit('drain');
  assert.ok(slow.chunks.length > stalled);
  assert.equal(frame(slow).characters[0].script.step, 'Latest');
  assert.ok(
    eventMessages(slow, 'one')
      .flatMap((message) => message.events)
      .some((event) => event.name === 'Missed while stalled'),
  );
  viewers[0].emit('close');
  assert.equal(request(monitor, '/events').status, 200);
  first.finish();
  await first.task;
  monitor.close();
});

test('trusted idle sample stops without a reporter', async () => {
  const controller = new AbortController();
  const running = run({ position: () => ({ status: 'unknown' }) }, controller.signal);
  controller.abort();
  await running;
});

test('debug snapshots are opt-in, bounded and cleared when the script changes', async () => {
  const monitor = create();
  const normal = start(monitor);
  assert.throws(
    () => normal.publisher.setDebug({ status: 'active', line: 1, variables: '{}' }),
    /INVALID_MONITOR_DEBUG/,
  );
  normal.finish();
  await normal.task;
  const traced = start(monitor, { ...character(), debugEnabled: true });
  assert.throws(
    () => traced.publisher.setDebug({ status: 'active', line: 2, variables: '{}' }),
    /INVALID_MONITOR_DEBUG/,
  );
  assert.throws(
    () => traced.publisher.setDebug({ status: 'active', line: 1, variables: 'x'.repeat(2001) }),
    /INVALID_MONITOR_DEBUG/,
  );
  traced.publisher.setDebug({ status: 'active', line: 1, variables: '{"start":1}' });
  assert.equal(monitor.snapshot().characters[0].debug.line, 1);
  traced.publisher.setScript(null);
  assert.deepEqual(monitor.snapshot().characters[0].debug, {
    enabled: true,
    status: 'idle',
    line: null,
    variables: '',
  });
  traced.finish();
  await traced.task;
  monitor.close();
});

test('event scripts are validated, bounded and shown per character', async () => {
  const monitor = create();
  const viewer = request(monitor, '/events');
  const first = start(monitor, character('one'));
  const second = start(monitor, character('two'));
  const item = {
    name: 'chat/reply-when-named.mjs',
    label: 'Reply when named',
    description: 'Greets whoever says the name.',
    priority: 'normal',
    when: 'another player says this character name',
    equipped: true,
    state: 'idle',
    fires: 2,
    suppressed: 1,
    lastFiredAt: 5,
  };
  assert.deepEqual(frame(viewer).characters[0].eventScripts, { slots: 0, items: [] });
  second.publisher.setEventScripts({ slots: 8, items: [item] });
  const characters = frame(viewer).characters;
  assert.deepEqual(
    characters[0].eventScripts,
    { slots: 0, items: [] },
    'another character is untouched',
  );
  assert.deepEqual(characters[1].eventScripts, { slots: 8, items: [item] });
  for (const bad of [
    { slots: 99, items: [] },
    { slots: 8, items: [{ ...item, priority: 'urgent' }] },
    { slots: 8, items: [{ ...item, state: 'asleep' }] },
    { slots: 8, items: [{ ...item, fires: -1 }] },
    { slots: 8, items: Array.from({ length: 33 }, () => item) },
  ])
    assert.throws(() => second.publisher.setEventScripts(bad), {
      message: 'INVALID_MONITOR_EVENT_SCRIPTS',
    });
  first.finish();
  second.finish();
  await Promise.all([first.task, second.task]);
});
