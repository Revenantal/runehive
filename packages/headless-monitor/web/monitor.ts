import type {
  MonitorCharacter,
  MonitorEventLevel,
  MonitorPosition,
  MonitorSnapshot,
} from '../src/index.ts';

/** The locally served Prism script highlights text without evaluating it. */
declare global {
  interface Window {
    Prism?: { highlightElement: (element: Element) => void };
  }
}

/** Locates a required monitor element. */
function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) throw new Error('MONITOR_MARKUP_MISSING');
  return found;
}
/** Locates the character selector with its specific DOM type. */
function characterSelector(): HTMLSelectElement {
  const found = document.querySelector<HTMLSelectElement>('#character');
  if (!found) throw new Error('MONITOR_MARKUP_MISSING');
  return found;
}
const selector = characterSelector();
const connection = element('#connection');
const viewState = element('#view-state');
const viewDetail = element('#view-detail');
const sceneMessage = element('#scene-message');
/** Locates the image element used exclusively for host-rendered PNG frames. */
function screenElement(): HTMLImageElement {
  const found = document.querySelector<HTMLImageElement>('#screen');
  if (!found) throw new Error('MONITOR_MARKUP_MISSING');
  return found;
}
const screen = screenElement();
const session = element('#session');
const position = element('#position');
const overlayBar = element('#overlay-bar');
const barToggle = element('#bar-toggle');
const refreshRate = element('#refresh-rate');
const scriptName = element('#script-name');
const source = element('#source');
const events = element('#events');
const eventCount = element('#event-count');
let current: MonitorSnapshot | null = null;
let selected = '';
let frameCharacter = '';
let frameRequested = '';
let connected = false;
let renderedEventsKey = '';

/** Checks an unknown value is a record before reading its fields. */
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
/** Accepts only coordinate-shaped records from the event stream. */
function readTile(input: unknown): Readonly<{ x: number; z: number; level: number }> | null {
  if (
    !record(input) ||
    typeof input.x !== 'number' ||
    typeof input.z !== 'number' ||
    typeof input.level !== 'number' ||
    !Number.isSafeInteger(input.x) ||
    !Number.isSafeInteger(input.z) ||
    !Number.isSafeInteger(input.level)
  )
    return null;
  return { x: input.x, z: input.z, level: input.level };
}
/** Parses one character at the event-stream boundary. */
function parseCharacter(value: unknown): MonitorCharacter | null {
  if (
    !record(value) ||
    !record(value.position) ||
    !record(value.script) ||
    !Array.isArray(value.events)
  )
    return null;
  const { position: pos, script, events: rows } = value;
  if (
    typeof value.id !== 'string' ||
    typeof value.label !== 'string' ||
    (value.renderer !== 'loading' &&
      value.renderer !== 'available' &&
      value.renderer !== 'unavailable') ||
    (value.session !== 'waiting' &&
      value.session !== 'connecting' &&
      value.session !== 'active' &&
      value.session !== 'closed' &&
      value.session !== 'error')
  )
    return null;
  if (
    typeof script.name !== 'string' ||
    typeof script.source !== 'string' ||
    typeof script.step !== 'string'
  )
    return null;
  let checkedPosition: MonitorPosition;
  if (pos.status === 'known') {
    const known = readTile(pos.tile);
    if (!known) return null;
    checkedPosition = { status: 'known', tile: known };
  } else if (pos.status === 'unknown' || pos.status === 'stale')
    checkedPosition = { status: pos.status };
  else return null;
  const checkedLast = value.lastKnown === null ? null : readTile(value.lastKnown);
  if (value.lastKnown !== null && !checkedLast) return null;
  const checkedEvents: Array<{ sequence: number; text: string; level: MonitorEventLevel }> = [];
  for (const item of rows) {
    if (
      !record(item) ||
      typeof item.sequence !== 'number' ||
      typeof item.text !== 'string' ||
      (item.level !== 'info' &&
        item.level !== 'success' &&
        item.level !== 'warning' &&
        item.level !== 'error')
    )
      return null;
    checkedEvents.push({ sequence: item.sequence, text: item.text, level: item.level });
  }
  return {
    id: value.id,
    label: value.label,
    session: value.session,
    position: checkedPosition,
    lastKnown: checkedLast,
    renderer: value.renderer,
    script: { name: script.name, source: script.source, step: script.step },
    events: checkedEvents,
  };
}
/** Validates the full supervisor update before rendering any part of it. */
function parseSnapshot(value: unknown): MonitorSnapshot | null {
  if (
    !record(value) ||
    typeof value.version !== 'number' ||
    typeof value.refreshIntervalMs !== 'number' ||
    !Number.isSafeInteger(value.refreshIntervalMs) ||
    value.refreshIntervalMs < 100 ||
    value.refreshIntervalMs > 60000 ||
    !Array.isArray(value.characters)
  )
    return null;
  const characters: MonitorCharacter[] = [];
  for (const item of value.characters) {
    const character = parseCharacter(item);
    if (!character) return null;
    characters.push(character);
  }
  return { version: value.version, refreshIntervalMs: value.refreshIntervalMs, characters };
}
/** Formats an observed coordinate without assuming its location name. */
function tile(value: Readonly<{ x: number; z: number; level: number }>): string {
  return `${value.x}, ${value.z} · level ${value.level}`;
}
/** Renders the currently selected character; falling back when it has stopped. */
function render(snapshot: MonitorSnapshot): void {
  if (!snapshot.characters.some((character) => character.id === selected))
    selected = snapshot.characters[0]?.id ?? '';
  selector.replaceChildren();
  if (snapshot.characters.length === 0) {
    const option = document.createElement('option');
    option.textContent = 'No characters running';
    option.value = '';
    selector.append(option);
  } else {
    for (const character of snapshot.characters) {
      const option = document.createElement('option');
      option.value = character.id;
      option.textContent = character.label;
      selector.append(option);
    }
  }
  selector.disabled = snapshot.characters.length === 0;
  selector.value = selected;
  const character = snapshot.characters.find((entry) => entry.id === selected);
  const available = character?.renderer === 'available';
  if (!available || frameCharacter !== character?.id) {
    screen.hidden = true;
    sceneMessage.hidden = false;
    screen.removeAttribute('src');
    frameCharacter = character?.id ?? '';
    frameRequested = '';
  }
  if (available && !screen.hidden) sceneMessage.hidden = true;
  viewState.textContent = !character
    ? 'Waiting for a character'
    : character.renderer !== 'unavailable'
      ? 'Loading game view'
      : 'Game view unavailable';
  viewDetail.textContent = !character
    ? 'Characters appear here automatically when started by the shared host.'
    : character.renderer !== 'unavailable'
      ? 'Starting the host-side graphical renderer.'
      : 'The renderer or its packet replay is unavailable.';
  session.textContent = character?.session ?? '—';
  session.dataset.state = character?.session ?? 'none';
  position.textContent = character
    ? character.position.status === 'known'
      ? tile(character.position.tile)
      : `${character.position.status}${character.lastKnown ? ` · last ${tile(character.lastKnown)}` : ''}`
    : 'Unknown';
  position.dataset.state = character?.position.status ?? 'unknown';
  refreshRate.textContent = available
    ? `target ${Number((1000 / snapshot.refreshIntervalMs).toFixed(2))} fps`
    : '—';
  scriptName.textContent = character?.script.name ?? '—';
  const sourceText = character?.script.source ?? 'No script running';
  if (source.textContent !== sourceText) {
    source.textContent = sourceText;
    try {
      window.Prism?.highlightElement(source);
    } catch {
      source.textContent = sourceText;
    }
  }
  const entries = character?.events ?? [];
  eventCount.textContent = `${entries.length} ${entries.length === 1 ? 'event' : 'events'} · latest first`;
  const eventKey = JSON.stringify([character?.id ?? '', entries]);
  if (eventKey !== renderedEventsKey) {
    renderedEventsKey = eventKey;
    const scrollTop = events.scrollTop;
    events.replaceChildren();
    if (entries.length === 0) {
      const row = document.createElement('li');
      row.className = 'event-empty';
      row.textContent = 'No events yet';
      events.append(row);
    } else {
      for (const event of entries.slice().reverse()) {
        const row = document.createElement('li');
        row.className = `event event--${event.level}`;
        const sequence = document.createElement('span');
        sequence.className = 'event-sequence';
        sequence.textContent = `#${event.sequence}`;
        const message = document.createElement('span');
        message.className = 'event-message';
        message.textContent = event.text;
        const level = document.createElement('span');
        level.className = 'event-level';
        level.textContent = event.level;
        row.append(sequence, message, level);
        events.append(row);
      }
    }
    events.scrollTop = scrollTop;
  }
}
barToggle.addEventListener('click', () => {
  const collapsed = overlayBar.dataset.collapsed !== 'true';
  overlayBar.dataset.collapsed = String(collapsed);
  barToggle.setAttribute('aria-pressed', String(collapsed));
  barToggle.textContent = collapsed ? 'show' : 'hide';
});
selector.addEventListener('change', () => {
  selected = selector.value;
  if (current) render(current);
});
let frameVersion = 0;
screen.onload = () => {
  if (
    connected &&
    selected === frameRequested &&
    current?.characters.some(
      (character) => character.id === selected && character.renderer === 'available',
    )
  ) {
    screen.hidden = false;
    sceneMessage.hidden = true;
  }
};
screen.onerror = () => {
  if (selected === frameRequested) {
    screen.hidden = true;
    sceneMessage.hidden = false;
    viewState.textContent = 'Game view unavailable';
    viewDetail.textContent = 'The latest image could not be loaded.';
  }
};
setInterval(() => {
  const character = current?.characters.find((entry) => entry.id === selected);
  if (connected && character?.renderer === 'available') {
    frameVersion++;
    frameRequested = character.id;
    screen.src = `/frame?id=${encodeURIComponent(character.id)}&v=${frameVersion}`;
  }
}, 1000);
const stream = new EventSource('/events');
stream.onopen = () => {
  connection.textContent = 'Connected';
  connection.dataset.state = 'connected';
};
stream.onerror = () => {
  connected = false;
  connection.dataset.state = 'disconnected';
  position.dataset.state = 'stale';
  frameRequested = '';
  screen.removeAttribute('src');
  connection.textContent = 'Disconnected';
  refreshRate.textContent = '—';
  position.textContent = 'Unknown (monitor disconnected)';
  viewState.textContent = 'Monitor disconnected';
  viewDetail.textContent = 'The last received character state may be stale.';
  screen.hidden = true;
  sceneMessage.hidden = false;
};
stream.onmessage = (message: MessageEvent<string>) => {
  let snapshot: MonitorSnapshot | null;
  try {
    snapshot = parseSnapshot(JSON.parse(message.data));
  } catch {
    snapshot = null;
  }
  if (!snapshot) {
    connection.textContent = 'Invalid monitor update';
    connection.dataset.state = 'invalid';
    return;
  }
  current = snapshot;
  connected = true;
  connection.textContent = 'Connected';
  connection.dataset.state = 'connected';
  render(snapshot);
};
