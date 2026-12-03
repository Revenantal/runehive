import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { createHeadlessMonitor } from '../src/index.ts';

class Response extends EventEmitter {
  headers = {};
  chunks = [];
  setHeader(name, value) {
    this.headers[name] = value;
  }
  writeHead() {}
  write(value) {
    this.chunks.push(value);
    return true;
  }
  end(value) {
    this.body = value;
  }
}
function node() {
  return {
    textContent: '',
    value: '',
    className: '',
    title: '',
    dataset: {},
    style: {
      setProperty(name, value) {
        this[name] = value;
      },
    },
    children: [],
    handlers: {},
    scrollTop: 0,
    replaceChildren(...children) {
      this.children = [...children];
    },
    append(...children) {
      this.children.push(...children);
    },
    setAttribute(name, value) {
      this[`attr:${name}`] = value;
    },
    removeAttribute(name) {
      if (name === 'src') this.src = '';
    },
    addEventListener(event, fn) {
      this.handlers[event] = fn;
    },
  };
}
function start(monitor, id, source = '<script>unsafe()</script>', routeKey) {
  let publisher;
  let finish;
  const task = monitor.runCharacter(
    { id, label: id, ...(routeKey ? { routeKey } : {}), script: { name: id, source } },
    (value) => {
      publisher = value;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  return { publisher, finish, task };
}
function rows(nodes) {
  return nodes.get('#events').children.filter((row) => row.className.startsWith('event '));
}
function cells(row) {
  return row.children.map((cell) => cell.textContent);
}

test('browser switches viewer routes between exact run generations', async () => {
  const monitor = createHeadlessMonitor({ now: () => 42 });
  const viewer = new Response();
  const scriptResponse = new Response();
  monitor.handle({ method: 'GET', url: '/monitor.js' }, scriptResponse);
  monitor.handle({ method: 'GET', url: '/events' }, viewer);
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
    createElement: node,
  };
  let stream;
  class EventSource {
    constructor() {
      stream = this;
    }
  }
  runInNewContext(scriptResponse.body.toString(), {
    document,
    EventSource,
    setTimeout: () => 1,
    setInterval: () => 1,
    clearTimeout: () => {},
    window: { addEventListener() {}, location: { origin: 'http://localhost' } },
  });
  let delivered = 0;
  const update = () => {
    while (delivered < viewer.chunks.length)
      stream.onmessage({ data: viewer.chunks[delivered++].slice(6) });
  };
  const firstKey = '00000000-0000-4000-8000-000000000001';
  const secondKey = '00000000-0000-4000-8000-000000000002';
  const first = start(monitor, 'test', 'first', firstKey);
  const second = start(monitor, 'adrian', 'second', secondKey);
  first.publisher.setSession('active');
  second.publisher.setSession('active');
  first.publisher.setViewerAvailable();
  second.publisher.setViewerAvailable();
  update();
  assert.equal(nodes.get('#viewer-screen')['attr:src'], `/runs/test/${firstKey}/viewer`);
  const selected = monitor.snapshot().characters.find((character) => character.id === 'adrian');
  nodes.get('#character').value = `adrian#${selected.run}`;
  nodes.get('#character').handlers.change();
  assert.equal(nodes.get('#viewer-screen')['attr:src'], `/runs/adrian/${secondKey}/viewer`);
  first.finish();
  second.finish();
  await Promise.all([first.task, second.task]);
  monitor.close();
});

test('browser applies incremental updates, filters events and keeps stopped runs', async () => {
  let time = 1_700_000_000_000;
  const monitor = createHeadlessMonitor({ now: () => (time += 1000) });
  const viewer = new Response();
  const scriptResponse = new Response();
  monitor.handle({ method: 'GET', url: '/monitor.js' }, scriptResponse);
  monitor.handle({ method: 'GET', url: '/events' }, viewer);
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
    createElement: node,
  };
  let stream;
  class EventSource {
    constructor() {
      stream = this;
    }
  }
  let messageHandler;
  let highlights = 0;
  runInNewContext(scriptResponse.body.toString(), {
    document,
    EventSource,
    setTimeout: () => 1,
    setInterval: () => 1,
    clearTimeout: () => {},
    window: {
      addEventListener(name, handler) {
        if (name === 'message') messageHandler = handler;
      },
      location: { origin: 'http://localhost' },
      Prism: {
        highlightElement: () => {
          highlights++;
        },
      },
    },
  });
  let delivered = 0;
  const update = () => {
    while (delivered < viewer.chunks.length)
      stream.onmessage({ data: viewer.chunks[delivered++].slice(6) });
  };
  update();
  assert.equal(nodes.get('#offline-title').textContent, 'No characters online');
  assert.equal(nodes.get('#offline').hidden, false);
  assert.equal(nodes.get('#monitor-content').hidden, true);
  assert.equal(nodes.get('#character').disabled, true);
  assert.equal(nodes.get('#viewer-count').textContent, '1');
  assert.equal(nodes.get('#type-chips').children.length, 12);
  assert.equal(nodes.get('#level-chips').children.length, 4);
  assert.equal(nodes.get('#source-chips').children.length, 3);
  const first = start(monitor, 'first');
  first.publisher.setSession('active');
  first.publisher.setPosition({ status: 'known', tile: { x: 12, z: 34, level: 0 } });
  update();
  assert.equal(nodes.get('#offline').hidden, true);
  assert.equal(nodes.get('#monitor-content').hidden, false);
  assert.equal(nodes.get('#position').textContent, '12, 34 · level 0');
  assert.equal(nodes.get('#position').dataset.state, 'known');
  assert.equal(nodes.get('#session').dataset.state, 'active');
  assert.equal(nodes.get('#mode-dev').textContent, 'enabled');
  assert.equal(nodes.get('#mode-debug').textContent, 'disabled');
  assert.equal(nodes.get('#mode-grants').textContent, 'disabled');
  assert.equal(nodes.get('#source').textContent, '<script>unsafe()</script>');
  assert.equal(nodes.get('#line-numbers').textContent, '1');
  nodes.get('#source-scroll').scrollTop = 17;
  nodes.get('#source-scroll').handlers.scroll();
  assert.equal(nodes.get('#line-numbers').scrollTop, 17);
  assert.equal(nodes.get('#view-state').textContent, 'Loading game view');
  const highlightCount = highlights;
  first.publisher.event({
    type: 'inventory',
    name: '<img onerror=bad()>',
    details: { slot: 3, item: 1511 },
    level: 'error',
  });
  update();
  assert.equal(highlights, highlightCount);
  assert.equal(nodes.get('#event-count').textContent, '1 of 1 event · latest first');
  const row = rows(nodes)[0];
  assert.equal(row.className, 'event event--error');
  assert.match(cells(row)[0], /^\d\d:\d\d:\d\d\.\d{3}$/);
  assert.deepEqual(cells(row).slice(1), [
    'error',
    'bot',
    'inventory',
    '<img onerror=bad()>',
    'slot=3 item=1511',
  ]);
  update();
  assert.equal(rows(nodes)[0], row);
  // Position events start hidden but can be shown; the text filter includes and excludes words.
  first.publisher.event({
    type: 'position',
    name: 'observed',
    details: { x: 12, z: 34, level: 0 },
  });
  update();
  assert.equal(rows(nodes).length, 1);
  assert.equal(nodes.get('#event-count').textContent, '1 of 2 events · latest first');
  const positionChip = nodes
    .get('#type-chips')
    .children.find((chip) => chip.children[1].textContent === 'position').children[0];
  assert.equal(positionChip.checked, false);
  positionChip.checked = true;
  positionChip.handlers.change();
  assert.equal(rows(nodes).length, 2);
  const filter = nodes.get('#event-filter');
  filter.value = 'slot=3';
  filter.handlers.input();
  assert.equal(rows(nodes).length, 1);
  filter.value = 'observed -x=12';
  filter.handlers.input();
  assert.equal(rows(nodes).length, 0);
  assert.equal(
    nodes.get('#events').children[0].children[0].textContent,
    'No events match the filters',
  );
  filter.value = '-observed';
  filter.handlers.input();
  assert.equal(rows(nodes).length, 1);
  filter.value = '';
  filter.handlers.input();
  const errorChip = nodes
    .get('#level-chips')
    .children.find((chip) => chip.children[1].textContent === 'error').children[0];
  errorChip.checked = false;
  errorChip.handlers.change();
  assert.equal(
    rows(nodes).every((entry) => !entry.className.includes('error')),
    true,
  );
  errorChip.checked = true;
  errorChip.handlers.change();
  first.publisher.setViewerAvailable();
  update();
  const iframe = nodes.get('#viewer-screen');
  assert.equal(iframe['attr:src'], '/viewer');
  assert.equal(iframe.hidden, false);
  iframe.contentWindow = {};
  messageHandler({
    origin: 'http://evil',
    source: iframe.contentWindow,
    data: { type: 'runehive-viewer-fps', fps: 42 },
  });
  assert.equal(nodes.get('#refresh-rate').textContent, '—');
  messageHandler({
    origin: 'http://localhost',
    source: iframe.contentWindow,
    data: { type: 'runehive-viewer-fps', fps: 42 },
  });
  assert.equal(nodes.get('#refresh-rate').textContent, '42');
  const second = start(monitor, 'second', 'export const two = 2;');
  update();
  const selector = nodes.get('#character');
  assert.equal(selector.children.length, 2);
  selector.value = selector.children[1].value;
  selector.handlers.change();
  assert.equal(nodes.get('#script-name').textContent, 'second');
  assert.equal(nodes.get('#source').textContent, 'export const two = 2;');
  assert.equal(iframe.hidden, true);
  assert.equal(iframe.src, '');
  assert.equal(nodes.get('#event-count').textContent.startsWith('0 of 0 events'), true);
  first.finish();
  await first.task;
  update();
  assert.equal(selector.value, 'second#2');
  assert.equal(selector.children[1].textContent, 'first (stopped)');
  second.finish();
  await second.task;
  update();
  // Retained runs remain in memory, while the offline placeholder replaces the UI.
  assert.equal(nodes.get('#offline-title').textContent, 'No characters online');
  assert.equal(nodes.get('#monitor-content').hidden, true);
  assert.equal(selector.disabled, false);
  assert.equal(selector.children[1].textContent, 'second (stopped)');
  assert.equal(nodes.get('#session').textContent, 'stopped');
  assert.equal(nodes.get('#view-state').textContent, 'Run ended');
  selector.value = selector.children[0].value;
  selector.handlers.change();
  assert.equal(nodes.get('#source').textContent, '<script>unsafe()</script>');
  assert.equal(rows(nodes).length >= 2, true);
  assert.equal(nodes.get('#position').textContent, 'stale · last 12, 34 · level 0');
  stream.onerror();
  assert.equal(nodes.get('#offline-title').textContent, 'Monitor disconnected');
  assert.match(nodes.get('#offline-detail').textContent, /reconnect/i);
  assert.equal(nodes.get('#position').textContent, 'Unknown (monitor disconnected)');
  assert.equal(nodes.get('#connection').dataset.state, 'disconnected');
  assert.equal(nodes.get('#viewer-count').textContent, '—');
  stream.onmessage({ data: '{bad json' });
  assert.equal(nodes.get('#connection').textContent, 'Invalid monitor update');
  stream.onmessage({
    data: JSON.stringify({ type: 'events', id: 'x', run: 1, droppedEvents: 0, events: [{}] }),
  });
  assert.equal(nodes.get('#connection').textContent, 'Invalid monitor update');
  monitor.close();
});

test('script picker tracks running script but preserves a pending choice', async () => {
  const monitor = createHeadlessMonitor({ now: () => 1700000000000 });
  const response = new Response();
  const script = new Response();
  monitor.handle({ method: 'GET', url: '/monitor.js' }, script);
  monitor.handle({ method: 'GET', url: '/events' }, response);
  const nodes = new Map();
  const document = {
    querySelector(key) {
      if (!nodes.has(key)) nodes.set(key, node());
      return nodes.get(key);
    },
    createElement: node,
  };
  let stream;
  class EventSource {
    constructor() {
      stream = this;
    }
  }
  runInNewContext(script.body.toString(), {
    document,
    EventSource,
    setTimeout: () => 1,
    setInterval: () => 1,
    clearTimeout: () => {},
    window: { addEventListener() {}, location: { origin: 'http://localhost' } },
  });
  let publisher;
  let finish;
  const task = monitor.runCharacter(
    {
      id: 'bot',
      label: 'Bot',
      script: { name: 'idle.mjs', source: 'idle' },
      scriptChoices: ['walk-loop.mjs', 'idle.mjs'],
    },
    (p) => {
      publisher = p;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  let delivered = 0;
  const update = () => {
    while (delivered < response.chunks.length)
      stream.onmessage({ data: response.chunks[delivered++].slice(6) });
  };
  update();
  assert.equal(nodes.get('#script-state').textContent, 'Unavailable', 'no live session yet');
  publisher.setSession('active');
  update();
  assert.equal(nodes.get('#script-choice').value, 'idle.mjs');
  assert.equal(nodes.get('#script-state').textContent, 'Running');
  assert.equal(nodes.get('#script-state').dataset.run, 'running');
  const toggle = nodes.get('#script-toggle');
  assert.equal(toggle.dataset.mode, 'stop', 'one button: stop while a script runs');
  assert.equal(toggle.textContent, '■');
  nodes.get('#script-choice').value = 'walk-loop.mjs';
  publisher.setPosition({ status: 'known', tile: { x: 1, z: 1, level: 0 } });
  update();
  assert.equal(
    nodes.get('#script-choice').value,
    'walk-loop.mjs',
    'a pending choice survives updates',
  );
  publisher.setScript({ name: 'walk-loop.mjs', source: 'walk' });
  update();
  assert.equal(nodes.get('#script-choice').value, 'walk-loop.mjs');
  assert.equal(toggle.dataset.mode, 'stop');
  publisher.setScript(null);
  update();
  assert.equal(nodes.get('#script-state').textContent, 'Stopped');
  assert.equal(nodes.get('#script-state').dataset.run, 'stopped');
  assert.equal(toggle.dataset.mode, 'play', 'play once nothing runs');
  assert.equal(toggle.textContent, '▶');
  assert.equal(toggle.disabled, false);
  finish();
  await task;
  monitor.close();
});

test('script picker groups category folders and labels their scripts', async () => {
  const monitor = createHeadlessMonitor({ now: () => 1700000000000 });
  const response = new Response();
  const script = new Response();
  monitor.handle({ method: 'GET', url: '/monitor.js' }, script);
  monitor.handle({ method: 'GET', url: '/events' }, response);
  const nodes = new Map();
  const document = {
    querySelector(key) {
      if (!nodes.has(key)) nodes.set(key, node());
      return nodes.get(key);
    },
    createElement: node,
  };
  let stream;
  class EventSource {
    constructor() {
      stream = this;
    }
  }
  runInNewContext(script.body.toString(), {
    document,
    EventSource,
    setTimeout: () => 1,
    setInterval: () => 1,
    clearTimeout: () => {},
    window: { addEventListener() {}, location: { origin: 'http://localhost' } },
    fetch: async (url, init) => {
      posts.push([url, JSON.parse(init.body)]);
      return { ok: true };
    },
  });
  const posts = [];
  let publisher;
  let finish;
  const task = monitor.runCharacter(
    {
      id: 'bot',
      label: 'Bot',
      script: { name: 'general/idle.mjs', source: 'idle' },
      scriptChoices: [
        'general/idle.mjs',
        'navigation/walk.mjs',
        'navigation/walk-loop.mjs',
        'random-events/strange-box.mjs',
      ],
    },
    (p) => {
      publisher = p;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  let delivered = 0;
  const update = () => {
    while (delivered < response.chunks.length)
      stream.onmessage({ data: response.chunks[delivered++].slice(6) });
  };
  update();
  assert.equal(nodes.get('#script-state').textContent, 'Unavailable', 'no live session yet');
  publisher.setSession('active');
  update();
  const [general, navigation, chat] = nodes.get('#script-choice').children;
  assert.equal(general.label, 'General');
  assert.deepEqual(
    general.children.map((option) => [option.value, option.textContent]),
    [['general/idle.mjs', 'Idle']],
  );
  assert.equal(navigation.label, 'Navigation');
  assert.deepEqual(
    navigation.children.map((option) => [option.value, option.textContent]),
    [
      ['navigation/walk.mjs', 'Walk'],
      ['navigation/walk-loop.mjs', 'Walk Loop'],
    ],
  );
  assert.equal(chat.label, 'Random Events');
  assert.equal(chat.children[0].textContent, 'Strange Box');
  assert.equal(nodes.get('#script-choice').children.length, 3);
  // The searchable list opens grouped, filters by words in the category or name, and picks with the keyboard.
  const search = nodes.get('#script-search');
  const list = nodes.get('#script-list');
  assert.equal(list.hidden, true);
  assert.equal(search.value, 'Idle', 'closed, it shows the selected script');
  search.handlers.focus();
  assert.equal(list.hidden, false);
  assert.deepEqual(
    list.children.map((row) => row.textContent),
    [
      'General',
      'Idle · running',
      'Navigation',
      'Walk',
      'Walk Loop',
      'Random Events',
      'Strange Box',
    ],
  );
  search.value = 'nav loop';
  search.handlers.input();
  assert.deepEqual(
    list.children.map((row) => row.textContent),
    ['Navigation', 'Walk Loop'],
  );
  const key = (name) => search.handlers.keydown({ key: name, preventDefault() {} });
  key('Enter');
  assert.equal(nodes.get('#script-choice').value, 'navigation/walk-loop.mjs');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    posts.map(([, body]) => body),
    [{ action: 'start', script: 'navigation/walk-loop.mjs' }],
    'choosing a script starts it immediately',
  );
  assert.equal(list.hidden, true);
  assert.equal(search.value, 'Walk Loop');
  search.handlers.focus();
  search.value = 'zzz';
  search.handlers.input();
  assert.deepEqual(
    list.children.map((row) => row.textContent),
    ['No matching script'],
  );
  key('Escape');
  assert.equal(list.hidden, true);
  assert.equal(search.value, 'Walk Loop');
  finish();
  await task;
  monitor.close();
});

test('event scripts list their state and equip through the selected run only', async () => {
  const monitor = createHeadlessMonitor({ now: () => 1700000000000 });
  const response = new Response();
  const script = new Response();
  monitor.handle({ method: 'GET', url: '/monitor.js' }, script);
  monitor.handle({ method: 'GET', url: '/events' }, response);
  const nodes = new Map();
  const document = {
    querySelector(key) {
      if (!nodes.has(key)) nodes.set(key, node());
      return nodes.get(key);
    },
    createElement: node,
  };
  let stream;
  class EventSource {
    constructor() {
      stream = this;
    }
  }
  runInNewContext(script.body.toString(), {
    document,
    EventSource,
    setTimeout: () => 1,
    setInterval: () => 1,
    clearTimeout: () => {},
    window: { addEventListener() {}, location: { origin: 'http://localhost' } },
    fetch: async (url, init) => {
      if (String(url).includes('/event-script-source')) {
        fetched.push(url);
        return { ok: true, json: async () => ({ source: '// reply code' }) };
      }
      posts.push([url, JSON.parse(init.body)]);
      return { ok: true };
    },
  });
  const posts = [];
  const fetched = [];
  let publisher;
  let finish;
  const task = monitor.runCharacter(
    {
      id: 'bot',
      label: 'Bot',
      routeKey: '11111111-1111-4111-8111-111111111111',
      script: { name: 'general/idle.mjs', source: 'idle' },
      scriptChoices: [
        'general/idle.mjs',
        'navigation/walk.mjs',
        'navigation/walk-loop.mjs',
        'random-events/strange-box.mjs',
      ],
    },
    (p) => {
      publisher = p;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  let delivered = 0;
  const update = () => {
    while (delivered < response.chunks.length)
      stream.onmessage({ data: response.chunks[delivered++].slice(6) });
  };
  update();
  assert.equal(nodes.get('#script-state').textContent, 'Unavailable', 'no live session yet');
  publisher.setSession('active');
  update();
  const item = (name, equipped) => ({
    name,
    label: name.split('/')[1],
    description: `About ${name}`,
    priority: name.includes('flee') ? 'emergency' : 'normal',
    when: 'something happens',
    equipped,
    state: equipped ? 'idle' : 'unequipped',
    fires: equipped ? 3 : 0,
    suppressed: 0,
    lastFiredAt: null,
  });
  assert.equal(nodes.get('#event-script-controls').hidden, true, 'nothing offered yet');
  publisher.setEventScripts({
    slots: 1,
    items: [item('chat/reply.mjs', false), item('combat/flee.mjs', false)],
  });
  update();
  assert.equal(nodes.get('#event-script-controls').hidden, false);
  const list = nodes.get('#event-script-list');
  assert.deepEqual(
    list.children.map((row) => row.textContent),
    ['No equipped event scripts'],
  );
  publisher.setEventScripts({
    slots: 1,
    items: [item('chat/reply.mjs', true), item('combat/flee.mjs', false)],
  });
  update();
  assert.equal(nodes.get('#event-script-slots').textContent, '1 of 1 equipped');
  assert.equal(list.children.length, 1, 'only equipped scripts are listed');
  const [name, activity, icon, eye] = list.children[0].children;
  assert.equal(activity.textContent, '×3');
  assert.match(activity.title, /3 triggers started or waiting/);
  assert.equal(name.textContent, 'reply.mjs');
  assert.match(icon.title, /^Normal: waits/);
  assert.equal(icon.textContent, '⏱');
  assert.equal(eye.title, 'View reply.mjs code');
  for (const [state, label] of [
    ['queued', 'Queued'],
    ['running', 'Running'],
  ]) {
    publisher.setEventScripts({
      slots: 1,
      items: [{ ...item('chat/reply.mjs', true), state }, item('combat/flee.mjs', false)],
    });
    update();
    assert.equal(list.children[0].children[1].textContent, label);
  }
  publisher.setEventScripts({
    slots: 1,
    items: [item('chat/reply.mjs', true), item('combat/flee.mjs', false)],
  });
  update();
  // The picker is a multi-select grouped by folder, with a checkbox per script.
  const search = nodes.get('#event-script-search');
  const picker = nodes.get('#event-script-picker');
  assert.equal(picker.hidden, true);
  search.handlers.focus();
  assert.equal(picker.hidden, false);
  assert.deepEqual(
    picker.children.map((row) =>
      row.className === 'combo-group' ? row.textContent : row.children[1].textContent,
    ),
    ['Chat', 'reply.mjs', 'Combat', 'flee.mjs'],
  );
  const [, replyRow, , fleeRow] = picker.children;
  assert.equal(replyRow.children[0].checked, true);
  assert.equal(fleeRow.children[0].checked, false);
  assert.equal(fleeRow.children[0].disabled, true, 'no free slot left');
  const press = (row) =>
    picker.handlers.mousedown({ preventDefault() {}, target: { closest: () => row } });
  press(fleeRow);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(posts, [], 'a full set cannot take another script');
  press(replyRow);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(posts, [
    [
      '/runs/bot/11111111-1111-4111-8111-111111111111/event-scripts',
      { action: 'unequip', name: 'chat/reply.mjs' },
    ],
  ]);
  // The eye shows that event script's code in the one code pane; pressing it again goes back.
  assert.equal(nodes.get('#source').textContent, 'idle');
  eye.handlers.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(fetched, [
    '/runs/bot/11111111-1111-4111-8111-111111111111/event-script-source?name=chat%2Freply.mjs',
  ]);
  assert.equal(nodes.get('#source').textContent, '// reply code');
  assert.match(nodes.get('#tab-label').textContent, /^Event script · reply\.mjs/);
  list.children[0].children[3].handlers.click();
  assert.equal(nodes.get('#source').textContent, 'idle');
  list.children[0].children[3].handlers.click();
  assert.equal(nodes.get('#source').textContent, '// reply code', 'cached, not fetched again');
  assert.equal(fetched.length, 1);
  finish();
  await task;
  monitor.close();
});

test('timeline seeks a read-only historical viewer and returns to live', async () => {
  let now = 2000;
  const monitor = createHeadlessMonitor({ now: () => now });
  const response = new Response();
  const script = new Response();
  monitor.handle({ method: 'GET', url: '/monitor.js' }, script);
  monitor.handle({ method: 'GET', url: '/events' }, response);
  const nodes = new Map();
  const document = {
    querySelector(key) {
      if (!nodes.has(key)) nodes.set(key, node());
      return nodes.get(key);
    },
    createElement: node,
  };
  let stream;
  let tick;
  class EventSource {
    constructor() {
      stream = this;
    }
  }
  runInNewContext(script.body.toString(), {
    document,
    EventSource,
    fetch: async () => ({ ok: true, json: async () => ({ replay: { start: 1000, end: 3000 } }) }),
    setTimeout: () => 1,
    setInterval: (callback) => {
      tick = callback;
      return 1;
    },
    clearTimeout: () => {},
    window: { addEventListener() {}, location: { origin: 'http://localhost' } },
  });
  let publisher;
  let finish;
  const task = monitor.runCharacter(
    {
      id: 'bot',
      label: 'Bot',
      script: { name: 'idle.mjs', source: 'idle' },
      scriptChoices: ['idle.mjs'],
      devGrantsEnabled: true,
      debugEnabled: true,
    },
    (p) => {
      publisher = p;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  publisher.setSession('active');
  publisher.setViewerAvailable();
  publisher.setDebug({
    status: 'active',
    line: 1,
    variables: '{"start":{"x":10,"status":"<img>"}}',
  });
  publisher.event({ type: 'message', name: 'sample-event' });
  now = 4000;
  publisher.event({ type: 'message', name: 'outside-range' });
  let delivered = 0;
  while (delivered < response.chunks.length)
    stream.onmessage({ data: response.chunks[delivered++].slice(6) });
  tick();
  await new Promise((resolve) => setImmediate(resolve));
  const position = nodes.get('#timeline-position');
  assert.equal(nodes.get('#mode-grants').textContent, 'enabled');
  assert.equal(nodes.get('#mode-debug').textContent, 'enabled');
  assert.equal(nodes.get('#source').dataset.debug, 'observed');
  assert.equal(nodes.get('#source').style['--debug-line'], '0');
  const variableTokens = nodes.get('#debug-values').children;
  assert.ok(
    variableTokens.some(
      (token) => token.textContent === '"start"' && token.className === 'variable-key',
    ),
  );
  assert.ok(
    variableTokens.some(
      (token) => token.textContent === '10' && token.className === 'variable-number',
    ),
  );
  assert.ok(
    variableTokens.some(
      (token) => token.textContent === '"<img>"' && token.className === 'variable-string',
    ),
  );
  assert.equal(nodes.get('#timeline').hidden, false);
  position.value = '2000';
  position.handlers.input();
  position.handlers.change();
  assert.equal(nodes.get('#viewer-screen')['attr:src'], '/viewer?at=2000');
  assert.equal(nodes.get('#timeline-mode').textContent, 'HISTORY');
  assert.equal(nodes.get('#script-toggle').disabled, true);
  nodes.get('#timeline-live').handlers.click();
  assert.equal(nodes.get('#viewer-screen')['attr:src'], '/viewer');
  assert.equal(nodes.get('#timeline-mode').textContent, 'LIVE');
  const eventRow = rows(nodes).find((row) => row.className.includes('event--seekable'));
  assert.ok(eventRow);
  const unavailable = rows(nodes).find((row) => cells(row).includes('outside-range'));
  assert.equal(unavailable.handlers.click, undefined);
  eventRow.handlers.click();
  assert.equal(nodes.get('#viewer-screen')['attr:src'], '/viewer?at=2000');
  assert.match(nodes.get('#replay-badge').textContent, /^HISTORY · .* local$/);
  assert.match(
    nodes.get('#timeline-note').textContent,
    /Viewing replay through .*events and status are live/,
  );
  assert.ok(rows(nodes).some((row) => row.className.includes('event--selected')));
  finish();
  await task;
  monitor.close();
});
