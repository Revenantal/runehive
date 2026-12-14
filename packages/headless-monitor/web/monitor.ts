import type {
  MonitorEvent,
  MonitorEventDetails,
  MonitorEventLevel,
  MonitorEventSource,
  MonitorEventType,
  MonitorEventScript,
  MonitorEventScripts,
  MonitorPosition,
} from '../src/index.ts';

/** The locally served Prism script highlights text without evaluating it. */
declare global {
  interface Window {
    Prism?: { highlightElement: (element: Element) => void };
  }
}

/** What the page keeps per run: small state from the stream, plus its source and events. */
type RunView = {
  id: string;
  label: string;
  run: number;
  routeKey?: string;
  session: string;
  position: MonitorPosition;
  lastKnown: Readonly<{ x: number; z: number; level: number }> | null;
  renderer: 'loading' | 'available' | 'unavailable';
  stopped: boolean;
  devGrantsEnabled: boolean;
  devGrantUsed: boolean;
  debug: {
    enabled: boolean;
    status: 'off' | 'idle' | 'active' | 'unavailable';
    line: number | null;
    variables: string;
  };
  droppedEvents: number;
  scriptName: string;
  hash: string;
  source: string;
  choices: string[];
  eventScripts: MonitorEventScripts;
  events: MonitorEvent[];
};

const eventTypes: readonly MonitorEventType[] = [
  'session',
  'position',
  'movement',
  'interaction',
  'message',
  'experience',
  'inventory',
  'script',
  'renderer',
  'human-input',
  'world',
  'error',
];
const eventSources: readonly MonitorEventSource[] = ['script', 'bot', 'viewer'];
const eventLevels: readonly MonitorEventLevel[] = ['info', 'success', 'warning', 'error'];
const maximumEvents = 2000;
const maximumRows = 500;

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
/** Locates the event filter input. */
function filterInput(): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>('#event-filter');
  if (!found) throw new Error('MONITOR_MARKUP_MISSING');
  return found;
}
const offline = element('#offline');
const offlineTitle = element('#offline-title');
const offlineDetail = element('#offline-detail');
const monitorContent = element('#monitor-content');
const selector = characterSelector();
const connection = element('#connection');
const modeDev = element('#mode-dev');
const modeDebug = element('#mode-debug');
const modeGrants = element('#mode-grants');
const debugVariables = element('#debug-variables');
const debugValues = element('#debug-values');
const viewerCount = element('#viewer-count');
const viewState = element('#view-state');
const viewDetail = element('#view-detail');
const sceneMessage = element('#scene-message');
const viewerScreen = element('#viewer-screen');
const timeline = document.querySelector<HTMLElement>('#timeline');
const timelinePosition = document.querySelector<HTMLInputElement>('#timeline-position');
const timelineTooltip = document.querySelector<HTMLElement>('#timeline-tooltip');
const timelineMode = document.querySelector<HTMLElement>('#timeline-mode');
const timelineTime = document.querySelector<HTMLElement>('#timeline-time');
const timelineLive = document.querySelector<HTMLButtonElement>('#timeline-live');
const timelineNote = document.querySelector<HTMLElement>('#timeline-note');
const replayBadge = document.querySelector<HTMLElement>('#replay-badge');
let replayRange: { start: number; end: number } | null = null;
let reviewAt: number | null = null;
let draggingTimeline = false;
let replayRequestBusy = false;
const session = element('#session');
const position = element('#position');
const refreshRate = element('#refresh-rate');
const scriptName = element('#script-name');
const scriptControls = element('#script-controls');
const scriptChoice = document.querySelector<HTMLSelectElement>('#script-choice');
const eventScriptControls = document.querySelector<HTMLElement>('#event-script-controls');
const eventScriptSearch = document.querySelector<HTMLInputElement>('#event-script-search');
const eventScriptPicker = document.querySelector<HTMLElement>('#event-script-picker');
/** The eventScript picker's search text while it is open, or null while it is closed. */
let eventScriptQuery: string | null = null;
const eventScriptSlots = document.querySelector<HTMLElement>('#event-script-slots');
const eventScriptList = document.querySelector<HTMLElement>('#event-script-list');
const eventScriptStatus = document.querySelector<HTMLElement>('#event-script-status');
let eventScriptRequestBusy = false;
const tabLabel = document.querySelector<HTMLElement>('#tab-label');
/** Whether the code pane shows a event script instead of the active one. */
let codeTab: 'active' | 'eventScript' = 'active';
/** The event script chosen for the code pane, and the code fetched so far for each. */
let viewedEventScript = '';
const eventScriptSources = new Map<string, string>();
const scriptSearch = document.querySelector<HTMLInputElement>('#script-search');
const scriptList = document.querySelector<HTMLElement>('#script-list');
/** The search text while the script list is open, or null while it is closed. */
let comboQuery: string | null = null;
/** The highlighted choice while the list is open. */
let comboActive = '';
const scriptToggle = document.querySelector<HTMLButtonElement>('#script-toggle');
const scriptStatus = element('#script-status');
const scriptState = element('#script-state');
const devTools = document.querySelector<HTMLElement>('#dev-tools');
const grantDialog = document.querySelector<HTMLDialogElement>('#dev-grant-dialog');
const grantOpen = document.querySelector<HTMLButtonElement>('#dev-grant-open');
const grantCancel = document.querySelector<HTMLButtonElement>('#dev-grant-cancel');
const grantTarget = document.querySelector<HTMLElement>('#dev-grant-target');
const grantForm = document.querySelector<HTMLFormElement>('#dev-grant-controls');
const grantItem = document.querySelector<HTMLInputElement>('#dev-grant-item');
const grantCount = document.querySelector<HTMLInputElement>('#dev-grant-count');
const grantSubmit = document.querySelector<HTMLButtonElement>('#dev-grant-submit');
const grantStatus = document.querySelector<HTMLElement>('#dev-grant-status');
const grantEvidence = document.querySelector<HTMLElement>('#dev-grant-evidence');
let grantBusy = false;
const source = element('#source');
const lineNumbers = element('#line-numbers');
const sourceScroll = element('#source-scroll');
const events = element('#events');
const scroller = element('#events-scroll');
const eventCount = element('#event-count');
const typeChips = element('#type-chips');
const sourceChips = element('#source-chips');
const levelChips = element('#level-chips');
const textFilter = filterInput();
const runs = new Map<string, RunView>();
let order: string[] = [];
let selected = '';
let selectionEpoch = 0;
let connected = false;
let viewerRun = '';
let fpsTimeout: ReturnType<typeof setTimeout> | undefined;
let renderedEventsKey = '';
let renderedSource = '';
let followedLine = '';
let renderedChoices = '';
let renderedVariables = '';
let renderedRunningScript = '';
let scriptRequestBusy = false;
// Position events fire on every movement, so they start hidden; every type can be toggled.
const hiddenTypes = new Set<string>(['position']);
const hiddenLevels = new Set<string>();
const hiddenSources = new Set<string>();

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
/** Reads one event, accepting only the known shape, type and level. */
function parseEvent(item: unknown): MonitorEvent | null {
  if (
    !record(item) ||
    typeof item.sequence !== 'number' ||
    typeof item.time !== 'number' ||
    typeof item.name !== 'string' ||
    !eventTypes.includes(item.type as MonitorEventType) ||
    !eventLevels.includes(item.level as MonitorEventLevel) ||
    !eventSources.includes(item.source as MonitorEventSource) ||
    !record(item.details)
  )
    return null;
  const details: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(item.details)) {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
      return null;
    details[key] = value;
  }
  return {
    sequence: item.sequence,
    time: item.time,
    type: item.type as MonitorEventType,
    source: item.source as MonitorEventSource,
    name: item.name,
    details,
    level: item.level as MonitorEventLevel,
  };
}
/** Applies one `state` message: small run state, plus a script only when it is new to this page. */
function applyState(value: Record<string, unknown>): boolean {
  if (
    typeof value.viewerCount !== 'number' ||
    !Number.isSafeInteger(value.viewerCount) ||
    value.viewerCount < 0 ||
    value.viewerCount > 16 ||
    !Array.isArray(value.characters)
  )
    return false;
  const seen: string[] = [];
  const parsed: RunView[] = [];
  for (const item of value.characters) {
    if (!record(item) || !record(item.position) || !record(item.script)) return false;
    const { position: pos, script } = item;
    if (
      typeof item.id !== 'string' ||
      typeof item.label !== 'string' ||
      typeof item.run !== 'number' ||
      (item.routeKey !== undefined &&
        (typeof item.routeKey !== 'string' ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
            item.routeKey,
          ) ||
          !/^[A-Za-z0-9_-]{1,64}$/.test(item.id))) ||
      typeof item.stopped !== 'boolean' ||
      typeof item.droppedEvents !== 'number' ||
      (item.renderer !== 'loading' &&
        item.renderer !== 'available' &&
        item.renderer !== 'unavailable') ||
      typeof item.session !== 'string' ||
      typeof script.name !== 'string' ||
      typeof script.hash !== 'string'
    )
      return false;
    let checkedPosition: MonitorPosition;
    if (pos.status === 'known') {
      const known = readTile(pos.tile);
      if (!known) return false;
      checkedPosition = { status: 'known', tile: known };
    } else if (pos.status === 'unknown' || pos.status === 'stale')
      checkedPosition = { status: pos.status };
    else return false;
    const checkedLast = item.lastKnown === null ? null : readTile(item.lastKnown);
    if (item.lastKnown !== null && !checkedLast) return false;
    const debug = item.debug;
    if (
      !record(debug) ||
      typeof debug.enabled !== 'boolean' ||
      (debug.status !== 'off' &&
        debug.status !== 'idle' &&
        debug.status !== 'active' &&
        debug.status !== 'unavailable') ||
      (debug.line !== null &&
        (typeof debug.line !== 'number' || !Number.isSafeInteger(debug.line) || debug.line < 1)) ||
      typeof debug.variables !== 'string' ||
      debug.variables.length > 2000
    )
      return false;
    const choices = Array.isArray(script.choices) ? script.choices : [];
    if (choices.length > 32 || choices.some((choice) => typeof choice !== 'string')) return false;
    const checkedEventScripts = readEventScripts(item.eventScripts);
    if (!checkedEventScripts) return false;
    const key = `${item.id}#${item.run}`;
    const previous = runs.get(key);
    parsed.push({
      id: item.id,
      label: item.label,
      run: item.run,
      ...(typeof item.routeKey === 'string' ? { routeKey: item.routeKey } : {}),
      session: item.session,
      position: checkedPosition,
      lastKnown: checkedLast,
      renderer: item.renderer,
      stopped: item.stopped,
      devGrantsEnabled: item.devGrantsEnabled === true,
      devGrantUsed: item.devGrantUsed === true,
      debug: {
        enabled: debug.enabled,
        status: debug.status,
        line: debug.line,
        variables: debug.variables,
      },
      droppedEvents: item.droppedEvents,
      scriptName: script.name,
      hash: script.hash,
      source: typeof script.source === 'string' ? script.source : (previous?.source ?? ''),
      choices: choices,
      eventScripts: checkedEventScripts,
      events: previous?.events ?? [],
    });
    seen.push(key);
  }
  for (const key of [...runs.keys()]) if (!seen.includes(key)) runs.delete(key);
  for (const view of parsed) runs.set(`${view.id}#${view.run}`, view);
  order = seen;
  viewerCount.textContent = String(value.viewerCount);
  return true;
}
/** Validates the event scripts view from the stream; an absent one means none are offered. */
function readEventScripts(value: unknown): MonitorEventScripts | null {
  if (value === undefined) return { slots: 0, items: [] };
  if (!record(value) || !Array.isArray(value.items) || value.items.length > 32) return null;
  if (typeof value.slots !== 'number' || !Number.isSafeInteger(value.slots)) return null;
  const items: MonitorEventScript[] = [];
  for (const item of value.items) {
    if (
      !record(item) ||
      typeof item.name !== 'string' ||
      typeof item.label !== 'string' ||
      typeof item.description !== 'string' ||
      typeof item.when !== 'string' ||
      (item.priority !== 'normal' && item.priority !== 'emergency') ||
      typeof item.equipped !== 'boolean' ||
      !['unequipped', 'idle', 'queued', 'running'].includes(item.state as string) ||
      typeof item.fires !== 'number' ||
      typeof item.suppressed !== 'number' ||
      (item.lastFiredAt !== null && typeof item.lastFiredAt !== 'number')
    )
      return null;
    items.push(item as unknown as MonitorEventScript);
  }
  return { slots: value.slots, items };
}

/** Resolves routes only from validated state for the currently selected run. */
function routePrefix(character: RunView | undefined): string {
  return character?.routeKey ? `/runs/${character.id}/${character.routeKey}` : '';
}

/** Resets view and outstanding request state before changing the selected run. */
function selectRun(key: string): void {
  if (selected === key) return;
  selected = key;
  selectionEpoch++;
  reviewAt = null;
  replayRange = null;
  draggingTimeline = false;
  replayRequestBusy = false;
  scriptRequestBusy = false;
  grantBusy = false;
  viewerRun = '';
  viewerScreen.removeAttribute('src');
  refreshRate.textContent = '—';
  clearTimeout(fpsTimeout);
  scriptStatus.textContent = '';
  if (eventScriptStatus) eventScriptStatus.textContent = '';
  eventScriptRequestBusy = false;
  if (grantStatus) grantStatus.textContent = '';
  if (grantDialog?.open) grantDialog.close();
}

/** Turns `walk-loop` into `Walk Loop` for display. */
function titleCase(text: string): string {
  return text
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Builds the script picker's contents: choices named `category/file.mjs` are grouped under their
 * category, and a name with no folder is listed on its own. The option value stays the full name.
 */
function scriptOptions(choices: readonly string[]): HTMLElement[] {
  const result: HTMLElement[] = [];
  const groups = new Map<string, HTMLElement>();
  for (const choice of choices) {
    const option = document.createElement('option');
    option.value = choice;
    const slash = choice.indexOf('/');
    if (slash <= 0) {
      option.textContent = choice;
      result.push(option);
      continue;
    }
    const category = choice.slice(0, slash);
    option.textContent = titleCase(choice.slice(slash + 1).replace(/\.mjs$/, ''));
    let group = groups.get(category);
    if (!group) {
      group = document.createElement('optgroup');
      (group as HTMLOptGroupElement).label = titleCase(category);
      groups.set(category, group);
      result.push(group);
    }
    group.append(option);
  }
  return result;
}

/** Splits `category/file.mjs` into display strings, e.g. `Navigation` and `Walk Loop`. */
function scriptLabel(choice: string): { category: string; label: string } {
  const slash = choice.indexOf('/');
  if (slash <= 0) return { category: '', label: choice };
  return {
    category: titleCase(choice.slice(0, slash)),
    label: titleCase(choice.slice(slash + 1).replace(/\.mjs$/, '')),
  };
}

/** Choices whose category or name contains every word typed, in their original order. */
function scriptMatches(choices: readonly string[], query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return choices.filter((choice) => {
    const { category, label } = scriptLabel(choice);
    const text = `${category} ${label}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Chooses one script in the picker, closes the list and starts it. */
function chooseScript(value: string): void {
  if (!scriptChoice) return;
  scriptChoice.value = value;
  comboQuery = null;
  codeTab = 'active';
  render();
  // Picking a script starts it straight away; picking the one already running changes nothing.
  if (value !== runs.get(selected)?.scriptName)
    void requestScript({ action: 'start', script: value });
}

/** Draws the searchable, grouped script list over the hidden native select. */
function renderScriptCombo(
  choices: readonly string[],
  running: string | undefined,
  enabled: boolean,
): void {
  if (!scriptSearch || !scriptList || !scriptChoice) return;
  scriptSearch.disabled = !enabled;
  if (!enabled) comboQuery = null;
  const selectedChoice = scriptChoice.value;
  scriptSearch.value = comboQuery ?? (selectedChoice ? scriptLabel(selectedChoice).label : '');
  scriptSearch.setAttribute('aria-expanded', String(comboQuery !== null));
  scriptList.hidden = comboQuery === null;
  if (comboQuery === null) return;
  const matches = scriptMatches(choices, comboQuery);
  if (!matches.includes(comboActive)) comboActive = matches[0] ?? '';
  const rows: HTMLElement[] = [];
  let lastCategory: string | null = null;
  for (const choice of matches) {
    const { category, label } = scriptLabel(choice);
    if (category !== lastCategory) {
      lastCategory = category;
      if (category) {
        const heading = document.createElement('li');
        heading.className = 'combo-group';
        heading.textContent = category;
        heading.setAttribute('role', 'presentation');
        rows.push(heading);
      }
    }
    const row = document.createElement('li');
    row.className = `combo-option${choice === comboActive ? ' active' : ''}${choice === running ? ' running' : ''}`;
    row.textContent = choice === running ? `${label} · running` : label;
    row.dataset.value = choice;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(choice === selectedChoice));
    rows.push(row);
  }
  if (rows.length === 0) {
    const none = document.createElement('li');
    none.className = 'combo-empty';
    none.textContent = 'No matching script';
    rows.push(none);
  }
  scriptList.replaceChildren(...rows);
}

/** The folder a event script is filed under, e.g. `Chat` for `chat/reply.mjs`. */
function eventScriptCategory(name: string): string {
  const slash = name.indexOf('/');
  return slash > 0 ? titleCase(name.slice(0, slash)) : 'Other';
}

/** What a event script's priority means, shown as the icon's tooltip. */
const priorityHelp: Record<MonitorEventScript['priority'], { icon: string; text: string }> = {
  normal: {
    icon: '⏱',
    text: "Normal: waits for the active script's current action to finish before it runs",
  },
  emergency: {
    icon: '⚡',
    text: "Emergency: interrupts the active script's current action, which then reports as unknown",
  },
};

/** Draws the event script picker (multi-select, grouped by folder) and the equipped list. */
function renderEventScripts(character: RunView | undefined, live: boolean): void {
  if (
    !eventScriptControls ||
    !eventScriptList ||
    !eventScriptSlots ||
    !eventScriptSearch ||
    !eventScriptPicker
  )
    return;
  const eventScripts = character?.eventScripts;
  const offered = Boolean(eventScripts && eventScripts.items.length > 0);
  eventScriptControls.hidden = !offered;
  eventScriptList.hidden = !offered;
  if (!eventScripts || !offered) return;
  const equippedItems = eventScripts.items.filter((item) => item.equipped);
  eventScriptSlots.textContent = `${equippedItems.length} of ${eventScripts.slots} equipped`;
  const enabled = live && !eventScriptRequestBusy;
  eventScriptSearch.disabled = !live;
  if (!live) eventScriptQuery = null;
  eventScriptSearch.value = eventScriptQuery ?? '';
  eventScriptSearch.placeholder =
    equippedItems.length > 0
      ? `${equippedItems.length} equipped · select to change`
      : 'Select event scripts';
  eventScriptSearch.setAttribute('aria-expanded', String(eventScriptQuery !== null));
  eventScriptPicker.hidden = eventScriptQuery === null;
  if (eventScriptQuery !== null) {
    const words = eventScriptQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = eventScripts.items.filter((item) => {
      const text = `${eventScriptCategory(item.name)} ${item.label}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
    const rows: HTMLElement[] = [];
    let lastCategory = '';
    for (const item of shown) {
      const category = eventScriptCategory(item.name);
      if (category !== lastCategory) {
        lastCategory = category;
        const heading = document.createElement('li');
        heading.className = 'combo-group';
        heading.textContent = category;
        heading.setAttribute('role', 'presentation');
        rows.push(heading);
      }
      const row = document.createElement('li');
      const full = !item.equipped && equippedItems.length >= eventScripts.slots;
      row.className = `combo-option${item.equipped ? ' checked' : ''}${full || !enabled ? ' disabled' : ''}`;
      row.dataset.name = item.name;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(item.equipped));
      row.title = full ? 'All event script slots are in use' : item.description;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = item.equipped;
      box.disabled = full || !enabled;
      box.tabIndex = -1;
      const label = document.createElement('span');
      label.textContent = item.label;
      row.append(box, label);
      rows.push(row);
    }
    if (rows.length === 0) {
      const none = document.createElement('li');
      none.className = 'combo-empty';
      none.textContent = 'No matching event script';
      rows.push(none);
    }
    eventScriptPicker.replaceChildren(...rows);
  }
  const lines: HTMLElement[] = equippedItems.map((item) => {
    const row = document.createElement('li');
    row.className = `event-script${item.name === viewedEventScript && codeTab === 'eventScript' ? ' viewed' : ''}`;
    row.dataset.state = item.state;
    const name = document.createElement('span');
    name.className = 'event-script-name';
    name.textContent = item.label;
    name.title = `${item.description} Watches for: ${item.when}. Fired ${item.fires} time${item.fires === 1 ? '' : 's'}.`;
    const activity = document.createElement('span');
    activity.className = 'event-script-activity';
    activity.textContent =
      item.state === 'running'
        ? 'Running'
        : item.state === 'queued'
          ? 'Queued'
          : item.fires
            ? `×${item.fires}`
            : '';
    activity.title = `${item.fires} trigger${item.fires === 1 ? '' : 's'} started or waiting; ${item.suppressed} suppressed`;
    const help = priorityHelp[item.priority];
    const icon = document.createElement('span');
    icon.className = `event-script-icon ${item.priority}`;
    icon.textContent = help.icon;
    icon.title = help.text;
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', help.text);
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'event-script-eye';
    eye.textContent = '👁';
    eye.title = `View ${item.label} code`;
    eye.setAttribute('aria-label', `View ${item.label} code`);
    eye.addEventListener('click', () => void viewEventScript(item.name));
    row.append(name, activity, icon, eye);
    return row;
  });
  if (lines.length === 0) {
    const none = document.createElement('li');
    none.className = 'event-script-none';
    none.textContent = 'No equipped event scripts';
    lines.push(none);
  }
  eventScriptList.replaceChildren(...lines);
}

/** Shows one event script's code in the code pane, fetching it the first time. */
async function viewEventScript(name: string): Promise<void> {
  // Pressing the eye of the event script already shown returns the pane to the active script.
  if (codeTab === 'eventScript' && viewedEventScript === name) {
    codeTab = 'active';
    render();
    return;
  }
  viewedEventScript = name;
  codeTab = 'eventScript';
  render();
  if (eventScriptSources.has(name)) return;
  const character = runs.get(selected);
  if (!character) return;
  const epoch = selectionEpoch;
  try {
    const response = await fetch(
      `${routePrefix(character)}/event-script-source?name=${encodeURIComponent(name)}`,
    );
    const body: unknown = response.ok ? await response.json() : null;
    if (record(body) && typeof body.source === 'string' && body.source.length <= 65536)
      eventScriptSources.set(name, body.source);
    else eventScriptSources.set(name, "// This event script's code is not available.");
  } catch {
    if (epoch !== selectionEpoch) return;
    eventScriptSources.set(name, "// This event script's code could not be loaded.");
  }
  if (epoch === selectionEpoch) render();
}

/** Asks the host to equip or unequip one event script; the stream shows the result. */
async function requestEventScript(action: 'equip' | 'unequip', name: string): Promise<void> {
  const character = runs.get(selected);
  if (!character || character.stopped || character.session !== 'active' || !eventScriptStatus)
    return;
  const epoch = selectionEpoch;
  eventScriptRequestBusy = true;
  eventScriptStatus.textContent = action === 'equip' ? 'Equipping…' : 'Unequipping…';
  render();
  try {
    const response = await fetch(`${routePrefix(character)}/event-scripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, name }),
    });
    if (epoch === selectionEpoch)
      eventScriptStatus.textContent = response.ok ? '' : 'The event scripts did not change';
  } catch {
    if (epoch === selectionEpoch)
      eventScriptStatus.textContent = 'The event scripts did not change';
  } finally {
    if (epoch === selectionEpoch) {
      eventScriptRequestBusy = false;
      render();
    }
  }
}

/** Shows the sample-script picker, enabled only while the selected run's session is active. */
function renderScriptControls(character: RunView | undefined): void {
  if (devTools) devTools.hidden = !character?.devGrantsEnabled;
  if (grantTarget) grantTarget.textContent = character?.label ?? 'current character';
  if (grantOpen)
    grantOpen.disabled =
      reviewAt !== null || !character || character.stopped || character.session !== 'active';
  if (grantEvidence) grantEvidence.hidden = !character?.devGrantUsed;
  if (grantSubmit)
    grantSubmit.disabled =
      reviewAt !== null ||
      grantBusy ||
      !character ||
      character.stopped ||
      character.session !== 'active';
  if (!scriptChoice || !scriptToggle) return;
  const choices = character?.choices ?? [];
  scriptControls.hidden = choices.length === 0;
  const key = `${selected}:${choices.join('|')}`;
  if (renderedChoices !== key) {
    renderedChoices = key;
    scriptChoice.replaceChildren(...scriptOptions(choices));
  }
  const runningKey = `${selected}:${character?.scriptName ?? ''}`;
  if (renderedRunningScript !== runningKey || renderedChoices !== key) {
    renderedRunningScript = runningKey;
    if (character?.scriptName && choices.includes(character.scriptName))
      scriptChoice.value = character.scriptName;
  }
  const live =
    reviewAt === null &&
    character !== undefined &&
    !character.stopped &&
    character.session === 'active';
  scriptChoice.disabled = !live || scriptRequestBusy;
  renderScriptCombo(choices, character?.scriptName, live && !scriptRequestBusy);
  renderEventScripts(character, live);
  const running = Boolean(character?.scriptName);
  const runState = !live ? 'unavailable' : running ? 'running' : 'stopped';
  scriptState.dataset.run = runState;
  scriptState.textContent =
    runState === 'running'
      ? 'Running'
      : runState === 'stopped'
        ? 'Stopped'
        : reviewAt !== null
          ? 'Unavailable · viewing history'
          : character?.stopped
            ? 'Unavailable · run ended'
            : 'Unavailable';
  // One button: stop while a script runs, otherwise play the selected one.
  scriptToggle.dataset.mode = running ? 'stop' : 'play';
  scriptToggle.textContent = running ? '■' : '▶';
  scriptToggle.title = running ? 'Stop the script' : 'Start the selected script';
  scriptToggle.setAttribute(
    'aria-label',
    running ? 'Stop the script' : 'Start the selected script',
  );
  scriptToggle.disabled = !live || scriptRequestBusy || (!running && !scriptChoice.value);
}
/** Asks the host to start or stop a fixed sample script; the stream shows the result. */
async function requestScript(body: { action: 'start'; script: string } | { action: 'stop' }) {
  const character = runs.get(selected);
  if (!character || character.stopped || character.session !== 'active') return;
  const epoch = selectionEpoch;
  scriptRequestBusy = true;
  scriptStatus.textContent = body.action === 'start' ? 'Starting…' : 'Stopping…';
  render();
  try {
    const response = await fetch(`${routePrefix(character)}/script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (epoch === selectionEpoch)
      scriptStatus.textContent = response.ok ? '' : 'The script did not change';
  } catch {
    if (epoch === selectionEpoch) scriptStatus.textContent = 'The script did not change';
  } finally {
    if (epoch === selectionEpoch) {
      scriptRequestBusy = false;
      render();
    }
  }
}
scriptChoice?.addEventListener('change', () => render());
scriptSearch?.addEventListener('focus', () => {
  if (comboQuery !== null || scriptSearch.disabled) return;
  comboQuery = '';
  scriptSearch.select?.();
  render();
});
scriptSearch?.addEventListener('click', () => {
  if (comboQuery !== null || scriptSearch.disabled) return;
  comboQuery = '';
  scriptSearch.select?.();
  render();
});
scriptSearch?.addEventListener('input', () => {
  comboQuery = scriptSearch.value;
  comboActive = '';
  render();
});
scriptSearch?.addEventListener('blur', () => {
  if (comboQuery === null) return;
  comboQuery = null;
  render();
});
scriptSearch?.addEventListener('keydown', (event) => {
  const choices = runs.get(selected)?.choices ?? [];
  if (event.key === 'Escape') {
    comboQuery = null;
    render();
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
  event.preventDefault();
  if (comboQuery === null) {
    comboQuery = '';
    render();
    return;
  }
  const matches = scriptMatches(choices, comboQuery);
  if (event.key === 'Enter') {
    if (comboActive && matches.includes(comboActive)) chooseScript(comboActive);
    return;
  }
  const at = matches.indexOf(comboActive);
  const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
  comboActive = matches[(next + matches.length) % matches.length] ?? '';
  render();
});
// Choosing on mousedown keeps the input from blurring first, which would close the list.
scriptList?.addEventListener('mousedown', (event) => {
  event.preventDefault();
  const row = (event.target as HTMLElement | null)?.closest?.('[data-value]') as HTMLElement | null;
  if (row?.dataset.value) chooseScript(row.dataset.value);
});
scriptToggle?.addEventListener('click', () => {
  if (runs.get(selected)?.scriptName) void requestScript({ action: 'stop' });
  else if (scriptChoice?.value) void requestScript({ action: 'start', script: scriptChoice.value });
});
eventScriptSearch?.addEventListener('focus', () => {
  if (eventScriptQuery !== null || eventScriptSearch.disabled) return;
  eventScriptQuery = '';
  render();
});
eventScriptSearch?.addEventListener('click', () => {
  if (eventScriptQuery !== null || eventScriptSearch.disabled) return;
  eventScriptQuery = '';
  render();
});
eventScriptSearch?.addEventListener('input', () => {
  eventScriptQuery = eventScriptSearch.value;
  render();
});
eventScriptSearch?.addEventListener('blur', () => {
  if (eventScriptQuery === null) return;
  eventScriptQuery = null;
  render();
});
eventScriptSearch?.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    eventScriptQuery = null;
    render();
  }
});
// Toggling on mousedown keeps the search box focused, so the list stays open for more changes.
eventScriptPicker?.addEventListener('mousedown', (event) => {
  event.preventDefault();
  const row = (event.target as HTMLElement | null)?.closest?.('[data-name]') as HTMLElement | null;
  const character = runs.get(selected);
  const item = character?.eventScripts.items.find((entry) => entry.name === row?.dataset.name);
  if (!character || !item || eventScriptRequestBusy) return;
  const equippedCount = character.eventScripts.items.filter((entry) => entry.equipped).length;
  const live = !character.stopped && character.session === 'active' && reviewAt === null;
  // Rows the picker shows as disabled do nothing: no free slot, or no live session.
  if (!live || (!item.equipped && equippedCount >= character.eventScripts.slots)) return;
  void requestEventScript(item.equipped ? 'unequip' : 'equip', item.name);
});
grantOpen?.addEventListener('click', () => grantDialog?.showModal());
grantCancel?.addEventListener('click', () => grantDialog?.close());
grantForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!grantItem || !grantCount || !grantStatus || grantBusy) return;
  const character = runs.get(selected);
  if (
    !character ||
    !character.devGrantsEnabled ||
    character.stopped ||
    character.session !== 'active'
  )
    return;
  const epoch = selectionEpoch;
  grantBusy = true;
  grantStatus.textContent = 'Sending…';
  render();
  void (async () => {
    try {
      const response = await fetch(`${routePrefix(character)}/dev-grant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: grantItem.value, count: Number(grantCount.value) }),
      });
      const result: unknown = await response.json();
      if (epoch !== selectionEpoch) return;
      grantStatus.textContent =
        response.ok && record(result) && result.status === 'observed'
          ? 'Expected inventory change observed; cause not confirmed'
          : response.ok && record(result) && result.status === 'submitted'
            ? 'Request sent; item change not confirmed'
            : 'Grant outcome unknown or refused';
    } catch {
      if (epoch === selectionEpoch) grantStatus.textContent = 'Grant outcome unknown';
    } finally {
      if (epoch === selectionEpoch) {
        grantBusy = false;
        render();
      }
    }
  })();
});
/** Applies one `events` message by appending only events this page has not seen. */
function applyEvents(value: Record<string, unknown>): boolean {
  if (
    typeof value.id !== 'string' ||
    typeof value.run !== 'number' ||
    typeof value.droppedEvents !== 'number' ||
    !Array.isArray(value.events)
  )
    return false;
  const fresh: MonitorEvent[] = [];
  for (const item of value.events) {
    const parsed = parseEvent(item);
    if (!parsed) return false;
    fresh.push(parsed);
  }
  const view = runs.get(`${value.id}#${value.run}`);
  if (!view) return true;
  const last = view.events.at(-1)?.sequence ?? 0;
  for (const parsed of fresh) if (parsed.sequence > last) view.events.push(parsed);
  if (view.events.length > maximumEvents) view.events.splice(0, view.events.length - maximumEvents);
  view.droppedEvents = value.droppedEvents;
  return true;
}
/** Updates the in-memory replay bounds without moving a user's historical selection. */
async function refreshReplayRange(): Promise<void> {
  if (!connected || replayRequestBusy) return;
  const character = runs.get(selected);
  if (!character) return;
  const epoch = selectionEpoch;
  replayRequestBusy = true;
  try {
    const response = await fetch(`${routePrefix(character)}/replay-info`, { cache: 'no-store' });
    const value: unknown = await response.json();
    if (epoch !== selectionEpoch) return;
    if (
      !response.ok ||
      !record(value) ||
      !record(value.replay) ||
      !Number.isSafeInteger(value.replay.start) ||
      !Number.isSafeInteger(value.replay.end) ||
      typeof value.replay.start !== 'number' ||
      typeof value.replay.end !== 'number' ||
      value.replay.start > value.replay.end
    )
      replayRange = null;
    else replayRange = { start: value.replay.start, end: value.replay.end };
  } catch {
    if (epoch === selectionEpoch) replayRange = null;
  } finally {
    if (epoch === selectionEpoch) {
      replayRequestBusy = false;
      renderTimeline();
      renderEvents();
    }
  }
}
/** Renders review state separately from the still-live character status and events. */
function renderTimeline(): void {
  if (!timeline || !timelinePosition || !timelineMode || !timelineTime || !timelineLive) return;
  timeline.hidden = replayRange === null;
  if (replayBadge) {
    replayBadge.hidden = reviewAt === null;
    if (reviewAt !== null) replayBadge.textContent = `HISTORY · ${clock(reviewAt)} local`;
  }
  if (timelineNote) {
    timelineNote.hidden = reviewAt === null;
    if (reviewAt !== null)
      timelineNote.textContent = `Viewing replay through ${clock(reviewAt)} local · game view is read-only · events and status are live`;
  }
  timelineMode.textContent = reviewAt === null ? 'LIVE' : 'HISTORY';
  timelineLive.disabled = reviewAt === null;
  if (!replayRange) return;
  timelinePosition.min = String(replayRange.start);
  timelinePosition.max = String(replayRange.end);
  if (!draggingTimeline) timelinePosition.value = String(reviewAt ?? replayRange.end);
  timelineTime.textContent =
    reviewAt === null && !draggingTimeline
      ? 'Live'
      : `${clock(Number(timelinePosition.value))} local`;
}
timelinePosition?.addEventListener('mousemove', (event: MouseEvent) => {
  if (!timelinePosition || !timelineTooltip || !replayRange) return;
  const bounds = timelinePosition.getBoundingClientRect();
  if (bounds.width <= 0) return;
  const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  const at = Math.round(replayRange.start + fraction * (replayRange.end - replayRange.start));
  const events = runs.get(selected)?.events ?? [];
  let nearest: MonitorEvent | undefined;
  for (const item of events) {
    if (!nearest || Math.abs(item.time - at) < Math.abs(nearest.time - at)) nearest = item;
  }
  const detail =
    nearest && Math.abs(nearest.time - at) <= 5000
      ? `\nNearest event (${clock(nearest.time)}): ${nearest.source} · ${nearest.type} · ${nearest.name}${Object.keys(nearest.details).length ? `\n${detailText(nearest.details).slice(0, 240)}` : ''}`
      : '\nNo retained event within 5s';
  timelineTooltip.textContent = `${clock(at)}${detail}`;
  timelineTooltip.style.left = `${Math.max(0, Math.min(bounds.width, event.clientX - bounds.left))}px`;
  timelineTooltip.hidden = false;
});
timelinePosition?.addEventListener('mouseleave', () => {
  if (timelineTooltip) timelineTooltip.hidden = true;
});
timelinePosition?.addEventListener('input', () => {
  draggingTimeline = true;
  renderTimeline();
});
/** Opens a read-only replay prefix when the requested moment is still retained. */
function seekReplay(at: number): void {
  if (!replayRange || !Number.isSafeInteger(at) || at < replayRange.start || at > replayRange.end)
    return;
  const character = runs.get(selected);
  if (!character || character.stopped || character.renderer !== 'available') return;
  reviewAt = at;
  viewerScreen.setAttribute('src', `${routePrefix(character)}/viewer?at=${at}`);
  renderedEventsKey = '';
  render();
}
timelinePosition?.addEventListener('change', () => {
  draggingTimeline = false;
  if (timelinePosition) seekReplay(Number(timelinePosition.value));
});
timelineLive?.addEventListener('click', () => {
  reviewAt = null;
  renderedEventsKey = '';
  viewerScreen.setAttribute('src', `${routePrefix(runs.get(selected))}/viewer`);
  render();
});
setInterval(() => void refreshReplayRange(), 5000);

/** Formats an observed coordinate without assuming its location name. */
function tile(value: Readonly<{ x: number; z: number; level: number }>): string {
  return `${value.x}, ${value.z} · level ${value.level}`;
}
/** Pads a clock field to two digits. */
function two(value: number): string {
  return String(value).padStart(2, '0');
}
/** Formats monitor time (not game time) as a local clock with milliseconds. */
function clock(time: number): string {
  const date = new Date(time);
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}.${String(date.getMilliseconds()).padStart(3, '0')}`;
}
/** Flattens event details to compact key=value text. */
function detailText(details: MonitorEventDetails): string {
  return Object.entries(details)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
}
/** Applies the text filter: plain words must all match, and words starting with `-` must not. */
function matches(event: MonitorEvent, words: readonly string[]): boolean {
  const haystack = `${event.type} ${event.name} ${detailText(event.details)}`.toLowerCase();
  for (const word of words) {
    if (word.startsWith('-')) {
      if (word.length > 1 && haystack.includes(word.slice(1))) return false;
    } else if (!haystack.includes(word)) return false;
  }
  return true;
}
/** Builds an accessible checkbox for one event filter. */
function chip(label: string, hidden: Set<string>): HTMLElement {
  const wrapper = document.createElement('label');
  wrapper.className = 'filter-option';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = !hidden.has(label);
  const text = document.createElement('span');
  text.textContent = label;
  input.addEventListener('change', () => {
    if (input.checked) hidden.delete(label);
    else hidden.add(label);
    renderedEventsKey = '';
    renderEvents();
  });
  wrapper.append(input, text);
  return wrapper;
}
/** Builds the type and level filter options. */
function renderChips(): void {
  typeChips.replaceChildren(...eventTypes.map((type) => chip(type, hiddenTypes)));
  sourceChips.replaceChildren(...eventSources.map((source) => chip(source, hiddenSources)));
  levelChips.replaceChildren(...eventLevels.map((level) => chip(level, hiddenLevels)));
}
/** Shows the selected run's events, newest first, after the chips and text filter. */
function renderEvents(): void {
  const view = runs.get(selected);
  const all = view?.events ?? [];
  const words = textFilter.value.toLowerCase().split(/\s+/).filter(Boolean);
  const key = JSON.stringify([
    selected,
    all.at(-1)?.sequence ?? 0,
    replayRange?.start ?? null,
    replayRange?.end ?? null,
    reviewAt,
    textFilter.value,
    [...hiddenTypes],
    [...hiddenLevels],
    [...hiddenSources],
  ]);
  if (key === renderedEventsKey) return;
  renderedEventsKey = key;
  const visible = all.filter(
    (event) =>
      !hiddenTypes.has(event.type) &&
      !hiddenLevels.has(event.level) &&
      !hiddenSources.has(event.source) &&
      matches(event, words),
  );
  const shown = visible.slice(-maximumRows).reverse();
  const dropped = view?.droppedEvents ? ` · ${view.droppedEvents} older dropped` : '';
  eventCount.textContent = `${visible.length} of ${all.length} ${all.length === 1 ? 'event' : 'events'}${dropped} · latest first`;
  const scrollTop = scroller.scrollTop;
  events.replaceChildren();
  if (shown.length === 0) {
    const row = document.createElement('tr');
    row.className = 'event-empty';
    const cell = document.createElement('td');
    cell.textContent = all.length === 0 ? 'No events yet' : 'No events match the filters';
    row.append(cell);
    events.append(row);
  } else {
    for (const event of shown) {
      const row = document.createElement('tr');
      row.className = `event event--${event.level}`;
      const seekable =
        replayRange !== null &&
        event.time >= replayRange.start &&
        event.time <= replayRange.end &&
        !view?.stopped &&
        view?.renderer === 'available';
      if (seekable) {
        row.className += ' event--seekable';
        if (event.time === reviewAt) row.className += ' event--selected';
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.setAttribute('aria-label', `Review ${event.name} at ${clock(event.time)} local`);
        row.title = 'Review the replay through this event time';
        row.addEventListener('click', () => seekReplay(event.time));
        row.addEventListener('keydown', (key: KeyboardEvent) => {
          if (key.key === 'Enter' || key.key === ' ') {
            key.preventDefault();
            seekReplay(event.time);
          }
        });
      } else row.title = 'This event is outside the available replay';
      const cells = [
        ['event-time', clock(event.time)],
        ['event-level', event.level],
        ['event-source', event.source],
        ['event-type', event.type],
        ['event-name', event.name],
        ['event-details', detailText(event.details)],
      ] as const;
      for (const [className, text] of cells) {
        const cell = document.createElement('td');
        cell.className = className;
        cell.textContent = text;
        if (className === 'event-details') cell.title = text;
        row.append(cell);
      }
      events.append(row);
    }
  }
  scroller.scrollTop = scrollTop;
}
/** Renders bounded JSON snapshots as text-only tokens, preserving whitespace and escapes. */
function renderVariables(value: string): void {
  if (renderedVariables === value) return;
  renderedVariables = value;
  const pattern =
    /"(?:\\.|[^"\\])*"\s*(?=:)|"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b|[{}[\],:]/g;
  const nodes: HTMLElement[] = [];
  let offset = 0;
  /** Adds literal text without allowing HTML interpretation. */
  function add(text: string, className = ''): void {
    if (!text) return;
    const span = document.createElement('span');
    span.textContent = text;
    span.className = className;
    nodes.push(span);
  }
  for (const match of value.matchAll(pattern)) {
    const token = match[0];
    add(value.slice(offset, match.index));
    const isKey =
      token.startsWith('"') &&
      value
        .slice(match.index + token.length)
        .trimStart()
        .startsWith(':');
    const type = isKey
      ? 'key'
      : token.startsWith('"')
        ? 'string'
        : /^(true|false|null)$/.test(token)
          ? 'literal'
          : /^-?\d/.test(token)
            ? 'number'
            : 'punctuation';
    add(token, `variable-${type}`);
    offset = match.index + token.length;
  }
  add(value.slice(offset));
  debugValues.replaceChildren(...nodes);
}
/** Renders the currently selected character; falling back when it has stopped. */
function render(): void {
  const online =
    connected &&
    [...runs.values()].some(
      (view) => !view.stopped && view.session !== 'closed' && view.session !== 'error',
    );
  offline.hidden = online;
  monitorContent.hidden = !online;
  offlineTitle.textContent = connected ? 'No characters online' : 'Monitor disconnected';
  offlineDetail.textContent = connected
    ? 'Waiting for a character to come online.'
    : 'Trying to reconnect to the monitor…';
  if (!runs.has(selected))
    selectRun(order.find((key) => key.startsWith(`${selected.split('#')[0]}#`)) ?? order[0] ?? '');
  selector.replaceChildren();
  if (order.length === 0) {
    const option = document.createElement('option');
    option.textContent = 'No characters running';
    option.value = '';
    selector.append(option);
  } else {
    for (const key of order) {
      const view = runs.get(key);
      if (!view) continue;
      const option = document.createElement('option');
      option.value = key;
      option.textContent = view.stopped ? `${view.label} (stopped)` : view.label;
      selector.append(option);
    }
  }
  selector.disabled = order.length === 0;
  selector.value = selected;
  const character = runs.get(selected);
  modeDev.textContent = connected ? 'enabled' : 'unknown';
  modeDev.dataset.state = modeDev.textContent;
  const debugStatus =
    !connected || !character
      ? 'unknown'
      : character.debug.status === 'unavailable'
        ? 'unavailable'
        : character.debug.enabled
          ? 'enabled'
          : 'disabled';
  modeDebug.textContent = debugStatus;
  modeDebug.dataset.state = debugStatus;
  debugVariables.hidden =
    !connected || !character?.debug.enabled || character.debug.status !== 'active';
  renderVariables(character?.debug.variables || 'No supported variables observed yet');
  modeGrants.textContent =
    !connected || !character
      ? 'unknown'
      : !character.devGrantsEnabled ||
          character.stopped ||
          character.session === 'closed' ||
          character.session === 'error'
        ? 'disabled'
        : character.session === 'active'
          ? 'enabled'
          : 'pending';
  modeGrants.dataset.state = modeGrants.textContent;
  const available = character?.renderer === 'available';
  if (available && !character.stopped && viewerRun !== selected) {
    viewerRun = selected;
    refreshRate.textContent = '—';
    viewerScreen.setAttribute('src', `${routePrefix(character)}/viewer`);
    viewerScreen.hidden = false;
    sceneMessage.hidden = true;
  } else if (!available || character?.stopped) {
    viewerRun = '';
    viewerScreen.removeAttribute('src');
    viewerScreen.hidden = true;
    sceneMessage.hidden = false;
  }
  viewState.textContent = !character
    ? 'Waiting for a character'
    : character.stopped
      ? 'Run ended'
      : character.renderer !== 'unavailable'
        ? 'Loading game view'
        : 'Game view unavailable';
  viewDetail.textContent = !character
    ? 'Characters appear here automatically when started by the shared host.'
    : character.stopped
      ? 'The session has ended. Its events stay here until a new run starts.'
      : character.renderer !== 'unavailable'
        ? 'Starting your browser’s graphical client.'
        : 'The game view or its bounded replay is unavailable. Restart the bot to restore the view; this discards the current replay.';
  session.textContent = character?.stopped ? 'stopped' : (character?.session ?? '—');
  session.dataset.state = character?.session ?? 'none';
  position.textContent = character
    ? character.position.status === 'known'
      ? tile(character.position.tile)
      : `${character.position.status}${character.lastKnown ? ` · last ${tile(character.lastKnown)}` : ''}`
    : 'Unknown';
  position.dataset.state = character?.position.status ?? 'unknown';
  if (!available) refreshRate.textContent = '—';
  scriptName.textContent = character?.scriptName || '—';
  renderScriptControls(character);
  renderTimeline();
  const debugLine =
    connected && codeTab === 'active' && character?.debug.status === 'active'
      ? character.debug.line
      : null;
  source.dataset.debug = debugLine === null ? 'off' : 'observed';
  source.style.setProperty('--debug-line', String(debugLine === null ? 0 : debugLine - 1));
  const followKey = `${selected}:${character?.hash}:${debugLine}`;
  if (debugLine !== null && followKey !== followedLine && sourceScroll.clientHeight > 0) {
    const lineHeight = Number.parseFloat(window.getComputedStyle(sourceScroll).lineHeight);
    const top = 12 + (debugLine - 1) * lineHeight;
    if (
      Number.isFinite(top) &&
      (top < sourceScroll.scrollTop ||
        top + lineHeight > sourceScroll.scrollTop + sourceScroll.clientHeight)
    ) {
      sourceScroll.scrollTop = Math.max(0, top - sourceScroll.clientHeight / 2);
      lineNumbers.scrollTop = sourceScroll.scrollTop;
    }
  }
  followedLine = followKey;
  const showingEventScript = codeTab === 'eventScript';
  const viewedItem = character?.eventScripts.items.find((item) => item.name === viewedEventScript);
  if (tabLabel)
    tabLabel.textContent = showingEventScript
      ? viewedItem
        ? `Event script · ${viewedItem.label} · press its eye again to return`
        : ''
      : (character?.scriptName ?? '');
  const sourceText = showingEventScript
    ? viewedEventScript
      ? (eventScriptSources.get(viewedEventScript) ?? 'Loading…')
      : 'Choose an event script and press View to read its code'
    : character?.source || 'No script running';
  const sourceKey = showingEventScript
    ? `eventScript:${viewedEventScript}:${sourceText.length}`
    : `${selected}:${character?.hash}:${sourceText.length}`;
  if (renderedSource !== sourceKey) {
    renderedSource = sourceKey;
    source.textContent = sourceText;
    lineNumbers.textContent = sourceText
      .split('\n')
      .map((_, index) => String(index + 1))
      .join('\n');
    try {
      window.Prism?.highlightElement(source);
    } catch {
      source.textContent = sourceText;
    }
  }
  renderEvents();
}
window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (
    !connected ||
    event.origin !== window.location.origin ||
    event.source !== (viewerScreen as HTMLIFrameElement).contentWindow ||
    !record(event.data) ||
    event.data.type !== 'runehive-viewer-fps' ||
    (runs.get(selected)?.routeKey !== undefined &&
      event.data.runPrefix !== routePrefix(runs.get(selected))) ||
    typeof event.data.fps !== 'number' ||
    !Number.isInteger(event.data.fps) ||
    event.data.fps < 0 ||
    event.data.fps > 1000
  )
    return;
  refreshRate.textContent = String(event.data.fps);
  clearTimeout(fpsTimeout);
  fpsTimeout = setTimeout(() => {
    refreshRate.textContent = '—';
  }, 2000);
});
sourceScroll.addEventListener('scroll', () => {
  lineNumbers.scrollTop = sourceScroll.scrollTop;
});
selector.addEventListener('change', () => {
  selectRun(selector.value);
  renderedEventsKey = '';
  render();
});
textFilter.addEventListener('input', () => renderEvents());
renderChips();
const stream = new EventSource('/events');
stream.onopen = () => {
  connection.textContent = 'Connected';
  connection.dataset.state = 'connected';
  void refreshReplayRange();
};
stream.onerror = () => {
  connected = false;
  selectRun('');
  modeDev.textContent = 'unknown';
  modeDebug.textContent = 'unknown';
  modeGrants.textContent = 'unknown';
  for (const mode of [modeDev, modeDebug, modeGrants]) mode.dataset.state = 'unknown';
  source.dataset.debug = 'off';
  debugVariables.hidden = true;
  connection.dataset.state = 'disconnected';
  position.dataset.state = 'stale';
  viewerScreen.removeAttribute('src');
  viewerScreen.hidden = true;
  viewerRun = '';
  connection.textContent = 'Disconnected';
  viewerCount.textContent = '—';
  refreshRate.textContent = '—';
  position.textContent = 'Unknown (monitor disconnected)';
  viewState.textContent = 'Monitor disconnected';
  viewDetail.textContent = 'The last received character state may be stale.';
  sceneMessage.hidden = false;
  offline.hidden = false;
  monitorContent.hidden = true;
  offlineTitle.textContent = 'Monitor disconnected';
  offlineDetail.textContent = 'Trying to reconnect to the monitor…';
};
stream.onmessage = (message: MessageEvent<string>) => {
  let ok = false;
  try {
    const value: unknown = JSON.parse(message.data);
    if (record(value)) {
      if (value.type === 'state') ok = applyState(value);
      else if (value.type === 'events') ok = applyEvents(value);
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    connection.textContent = 'Invalid monitor update';
    connection.dataset.state = 'invalid';
    return;
  }
  connected = true;
  connection.textContent = 'Connected';
  connection.dataset.state = 'connected';
  render();
};
