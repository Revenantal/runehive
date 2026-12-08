import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evidenceEvent, monitorPlayer } from '../../tools/headless-client/monitor-player.mjs';

test('host observes action calls and evidence without changing results or capabilities', async () => {
  const events = [];
  const walkResult = { status: 'unknown', reason: 'timeout', requestSent: true };
  const interactionResult = {
    status: 'completed',
    reason: 'observed',
    requestSent: true,
    evidence: [
      { kind: 'message', text: 'example' },
      { kind: 'location-changed', before: 1, after: 2 },
    ],
  };
  const player = {
    position: () => ({ status: 'unknown' }),
    walkTo: async () => walkResult,
    interact: async () => interactionResult,
  };
  const observed = monitorPlayer(player, (method, event) => events.push([method, event]));
  assert.equal(observed.nearbyLocations, undefined);
  assert.equal(await observed.walkTo({ x: 1, z: 2, level: 0 }), walkResult);
  assert.equal(
    await observed.interact({ name: 'Tree', tile: { x: 1, z: 2 } }, 1),
    interactionResult,
  );
  assert.deepEqual(
    events.map(([, event]) => [event.type, event.name]),
    [
      ['movement', 'request'],
      ['movement', 'outcome'],
      ['interaction', 'request'],
      ['interaction', 'target-changed'],
      ['interaction', 'outcome'],
    ],
  );
  assert.equal(events[1][1].details.status, 'unknown');
  // Script calls are sourced to the script; the host's observation of the world is the bot's.
  assert.deepEqual(
    events.map(([, event]) => event.source ?? 'bot'),
    ['script', 'script', 'script', 'bot', 'script'],
  );
});

test('evidence becomes host-observed events, with the component for slot changes', () => {
  assert.deepEqual(
    evidenceEvent({
      kind: 'inventory',
      component: 1688,
      slot: 3,
      before: { item: null, count: 0 },
      after: { item: 1205, count: 1 },
    }),
    {
      type: 'inventory',
      name: 'slot-changed',
      details: {
        component: 1688,
        slot: 3,
        beforeItem: -1,
        beforeCount: 0,
        afterItem: 1205,
        afterCount: 1,
      },
    },
  );
  assert.equal(evidenceEvent({ kind: 'message', text: 'hi' }).type, 'message');
});

test('public chat reading and saying pass through, and a say is published as an event', async () => {
  const events = [];
  const outcome = { status: 'sent', reason: 'written', requestSent: true };
  const chat = { status: 'known', messages: [], missed: false };
  const observed = monitorPlayer(
    { publicChat: () => chat, say: async () => outcome },
    (method, event) => events.push([method, event]),
  );
  assert.equal(observed.publicChat(0), chat);
  assert.equal(await observed.say('Hello', undefined), outcome);
  assert.deepEqual(
    events
      .filter(([method]) => method === 'event')
      .map(([, event]) => [event.type, event.name, event.details.text]),
    [['message', 'say', 'Hello']],
  );
  // A sent message is also shown to viewers, whose client only echoes what a person types.
  assert.deepEqual(
    events.filter(([method]) => method === 'echoChat'),
    [['echoChat', 'Hello']],
  );
  assert.equal(monitorPlayer({}, () => {}).say, undefined);
});

test('run energy remains available through the monitored facade', () => {
  const view = { status: 'known', percent: 73 };
  const observed = monitorPlayer({ runEnergy: () => view }, () => {});
  assert.equal(observed.runEnergy(), view);
  assert.equal(monitorPlayer({}, () => {}).runEnergy, undefined);
});

test('run-mode requests and outcomes are published to the monitor', async () => {
  const events = [];
  const player = monitorPlayer(
    { setRunMode: async () => ({ status: 'unknown', reason: 'already-set', requestSent: false }) },
    (kind, event) => events.push([kind, event]),
  );
  await player.setRunMode('run', new AbortController().signal);
  assert.deepEqual(
    events.map(([, event]) => event.name),
    ['run-mode-request', 'run-mode-outcome'],
  );
  assert.equal(events[0][1].details.mode, 'run');
});

test('run mode remains available through the monitored facade', () => {
  const view = { status: 'known', mode: 'run' };
  assert.equal(monitorPlayer({ runMode: () => view }, () => {}).runMode(), view);
  assert.equal(monitorPlayer({}, () => {}).runMode, undefined);
});

test('local animation observations remain available through the monitored facade', () => {
  const snapshot = { status: 'known', instruction: { sequence: 1, animation: 42, delay: 0 } };
  const observed = monitorPlayer({ localAnimation: () => snapshot }, () => {});
  assert.equal(observed.localAnimation(), snapshot);
  assert.equal(monitorPlayer({}, () => {}).localAnimation, undefined);
});

test('monitor forwards an NPC interface-change observation policy', async () => {
  let received;
  const observed = monitorPlayer(
    {
      interactNpc: async (...args) => {
        received = args;
        return { status: 'completed', requestSent: true };
      },
    },
    () => {},
  );
  const signal = new AbortController().signal;
  const policy = { until: 'main-interface-changed' };
  await observed.interactNpc({ index: 1, type: 2 }, 3, signal, policy);
  assert.deepEqual(received, [{ index: 1, type: 2 }, 3, signal, policy]);
});

test('idle observations remain available through the monitored facade', () => {
  const snapshot = { status: 'known', idle: false, evidence: 'movement-step' };
  const observed = monitorPlayer({ isIdle: () => snapshot }, () => {});
  assert.equal(observed.isIdle(), snapshot);
  assert.equal(monitorPlayer({}, () => {}).isIdle, undefined);
});
