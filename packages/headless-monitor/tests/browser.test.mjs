import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { createHeadlessMonitor } from '../src/index.ts';
class Response extends EventEmitter {
  setHeader() {}
  writeHead() {}
  end(value) {
    this.body = value;
  }
}
function start(monitor, id) {
  let publisher;
  let finish;
  const task = monitor.runCharacter(
    { id, label: id, script: { name: id, source: '<script>unsafe()</script>' } },
    (value) => {
      publisher = value;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  return { publisher, finish, task };
}
test('browser updates character choices and preserves selection until that character stops', async () => {
  const monitor = createHeadlessMonitor();
  const response = new Response();
  monitor.handle({ method: 'GET', url: '/monitor.js' }, response);
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector))
        nodes.set(selector, {
          textContent: '',
          value: '',
          dataset: {},
          children: [],
          handlers: {},
          replaceChildren() {
            this.children = [];
          },
          append(...children) {
            this.children.push(...children);
          },
          setAttribute() {},
          removeAttribute(name) {
            if (name === 'src') this.src = '';
          },
          addEventListener(event, fn) {
            this.handlers[event] = fn;
          },
        });
      return nodes.get(selector);
    },
    createElement() {
      return {
        textContent: '',
        value: '',
        children: [],
        append(...children) {
          this.children.push(...children);
        },
      };
    },
  };
  let stream;
  class EventSource {
    constructor() {
      stream = this;
    }
  }
  let poll;
  let highlights = 0;
  runInNewContext(response.body.toString(), {
    document,
    EventSource,
    window: {
      Prism: {
        highlightElement: () => {
          highlights++;
        },
      },
    },
    setInterval: (callback) => {
      poll = callback;
    },
  });
  const update = () => stream.onmessage({ data: JSON.stringify(monitor.snapshot()) });
  update();
  assert.equal(nodes.get('#character').disabled, true);
  const first = start(monitor, 'first');
  first.publisher.setSession('active');
  first.publisher.setPosition({ status: 'known', tile: { x: 12, z: 34, level: 0 } });
  update();
  assert.equal(nodes.get('#position').textContent, '12, 34 · level 0');
  assert.equal(nodes.get('#source').textContent, '<script>unsafe()</script>');
  assert.equal(nodes.get('#view-state').textContent, 'Loading game view');
  const highlightCount = highlights;
  first.publisher.record('<img onerror=bad()>', 'error');
  update();
  assert.equal(highlights, highlightCount);
  assert.equal(nodes.get('#event-count').textContent, '1 event · latest first');
  const row = nodes.get('#events').children[0];
  assert.equal(row.className, 'event event--error');
  assert.equal(row.children[1].textContent, '<img onerror=bad()>');
  assert.equal(row.children[2].textContent, 'error');
  update();
  assert.equal(nodes.get('#events').children[0], row);
  const frame = Buffer.alloc(45);
  frame.set([137, 80, 78, 71, 13, 10, 26, 10]);
  frame.writeUInt32BE(13, 8);
  frame.write('IHDR', 12);
  frame.writeUInt32BE(765, 16);
  frame.writeUInt32BE(503, 20);
  frame.write('IEND', frame.length - 8);
  first.publisher.setFrame(frame);
  update();
  poll();
  assert.equal(nodes.get('#refresh-rate').textContent, 'target 1 fps');
  assert.match(nodes.get('#screen').src, /^\/frame\?id=first&v=/);
  nodes.get('#screen').onload();
  assert.equal(nodes.get('#screen').hidden, false);
  const second = start(monitor, 'second');
  update();
  const selector = nodes.get('#character');
  assert.equal(selector.children.length, 2);
  selector.value = 'second';
  selector.handlers.change();
  assert.equal(nodes.get('#script-name').textContent, 'second');
  assert.equal(nodes.get('#screen').hidden, true);
  assert.equal(nodes.get('#screen').src, '');
  first.finish();
  await first.task;
  update();
  assert.equal(selector.value, 'second');
  second.finish();
  await second.task;
  update();
  assert.equal(selector.disabled, true);
  assert.equal(nodes.get('#view-state').textContent, 'Waiting for a character');
  stream.onerror();
  assert.equal(nodes.get('#position').textContent, 'Unknown (monitor disconnected)');
  stream.onmessage({ data: '{bad json' });
  assert.equal(nodes.get('#connection').textContent, 'Invalid monitor update');
  monitor.close();
});
