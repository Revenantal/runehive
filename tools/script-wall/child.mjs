// Runs inside the sealed wall. It has no credentials, session or network; it only exchanges
// plain JSON lines with the host over stdio. See docs/decisions/0018.
import { withScriptHelpers } from './helpers.mjs';

const scriptPath = process.argv[2];
const controller = new AbortController();
let views = {};
let nextId = 1;
const pending = new Map();

/** Sends one JSON line to the host. */
function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

/** Returns a copy of a cached view so a script cannot change shared state. */
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

/** Filters a cached log view like the host's `messages(after)` / `publicChat(after)`. */
function logView(name, after) {
  const view = views[name];
  if (!view) return { status: 'unknown', messages: [], missed: false };
  const since = Number.isSafeInteger(after) && after > 0 ? after : 0;
  const first = view.messages[0];
  return {
    status: view.status,
    messages: copy(view.messages.filter((item) => item.seq > since)),
    missed: since === 0 ? view.missed : first !== undefined && first.seq > since + 1,
  };
}

/** Sends an action request to the host and resolves with its validated outcome. */
function call(method, args, signal) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const cancel = () => send({ t: 'cancel', id });
    pending.set(id, {
      resolve: (value) => {
        signal.removeEventListener('abort', cancel);
        resolve(value);
      },
      reject: (error) => {
        signal.removeEventListener('abort', cancel);
        reject(error);
      },
    });
    send({ t: 'call', id, method, args });
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
}

/** Freezes a copied event so a handler cannot mutate shared data. */
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/** Builds the script-facing player from the host's announcement. */
function buildPlayer(init) {
  const player = {};
  for (const name of init.names) player[name] = () => copy(views[name]);
  if (init.names.includes('nearbyObjects'))
    player.nearbyObjects = (filter) => {
      const view = copy(views.nearbyObjects);
      const kind = filter?.kind;
      if (kind === undefined || !view || view.status !== 'known') return view;
      if (kind !== 'location' && kind !== 'ground-item') return { status: 'unknown' };
      return {
        ...view,
        objects: view.objects.filter((object) => object.kind === kind),
        sources: {
          locations: kind === 'ground-item' ? false : view.sources.locations,
          groundItems: kind === 'location' ? false : view.sources.groundItems,
        },
      };
    };
  for (const name of ['messages', 'publicChat']) player[name] = (after) => logView(name, after);
  for (const name of ['levelChanges', 'localHitmarks'])
    player[name] = (after = 0) => {
      const view = copy(views[name]);
      if (!view) return { status: 'unknown', events: [], missed: false };
      const since = Number.isSafeInteger(after) && after > 0 ? after : 0;
      const first = view.events[0];
      return {
        status: view.status,
        events: view.events.filter((event) => event.seq > since),
        missed: since === 0 ? view.missed : first !== undefined && first.seq > since + 1,
      };
    };
  if (init.names.includes('navigationProgress'))
    player.navigationProgress = (after = 0) => {
      const view = copy(views.navigationProgress);
      if (!view || view.status !== 'available') return view ?? { status: 'unavailable' };
      const since = Number.isSafeInteger(after) && after > 0 ? after : 0;
      const first = view.events[0];
      return {
        ...view,
        events: view.events.filter((event) => event.seq > since),
        missed: since === 0 ? view.missed : first !== undefined && first.seq > since + 1,
      };
    };
  const signalIndexes = {
    say: 1,
    walkTo: 1,
    interact: 2,
    interactNpc: 2,
    continueDialogue: 0,
    chooseDialogue: 1,
    pressMainButton: 1,
    setRunMode: 1,
    setBankMode: 1,
    scrollContainer: 2,
    interactContainer: 1,
    withdrawX: 2,
    interactInventory: 1,
    useInventoryOnInventory: 2,
    navigateTo: 1,
    cancelNavigation: 0,
  };
  for (const name of init.actions)
    player[name] = (...args) => {
      const signalIndex = signalIndexes[name];
      if (name === 'cancelNavigation') return call(name, args, controller.signal);
      const signal = args[signalIndex] ?? controller.signal;
      if (!(signal instanceof AbortSignal)) return Promise.reject(new Error('INVALID_SIGNAL'));
      const forwarded = [...args.slice(0, signalIndex), ...args.slice(signalIndex + 1)];
      if (
        [
          'interact',
          'interactNpc',
          'continueDialogue',
          'chooseDialogue',
          'interactContainer',
          'withdrawX',
          'useInventoryOnInventory',
        ].includes(name) &&
        forwarded.at(-1) === undefined
      )
        forwarded.pop();
      return call(name, forwarded, signal);
    };
  return Object.freeze(player);
}

/** Handles one host message. */
async function handle(message) {
  if (message.t === 'view') views = message.views;
  else if (message.t === 'abort') controller.abort();
  else if (message.t === 'resp') {
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.ok) entry.resolve(message.value);
    else entry.reject(new Error(String(message.error ?? 'REQUEST_FAILED')));
  } else if (message.t === 'init') {
    views = message.snapshot;
    const player = withScriptHelpers(buildPlayer(message), controller.signal);
    try {
      const module = await import(scriptPath);
      if (typeof module.run !== 'function') throw new Error('INVALID_SCRIPT');
      const result = await module.run(
        player,
        controller.signal,
        message.event === undefined ? undefined : deepFreeze(structuredClone(message.event)),
      );
      const value = {};
      if (typeof result?.status === 'string') value.status = result.status.slice(0, 100);
      if (typeof result?.message === 'string') value.message = result.message.slice(0, 200);
      send({ t: 'done', ok: true, ...(Object.keys(value).length ? { value } : {}) });
    } catch (error) {
      send({
        t: 'done',
        ok: false,
        reason: String(error?.message ?? 'SCRIPT_FAILED').slice(0, 100),
      });
    }
    process.exit(0);
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  if (buffer.length > 8 * 1024 * 1024) process.exit(3);
  let end;
  while ((end = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    try {
      void handle(JSON.parse(line));
    } catch {
      process.exit(4);
    }
  }
});
process.stdin.on('end', () => process.exit(5));
