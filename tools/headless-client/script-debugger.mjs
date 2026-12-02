import inspector from 'node:inspector';

const variables = new Set(['start', 'origin', 'forward', 'destination', 'north', 'south']);
const fields = new Set(['status', 'tile', 'x', 'z', 'level']);

/** Observes executable locations in one verified trusted sample without changing its source. */
export async function createScriptDebugger({ url, source, onSnapshot }) {
  const session = new inspector.Session();
  const scripts = new Map();
  const breakpoints = new Set();
  let active = true;
  let pending = null;
  let timer;
  session.connect();
  /** Sends an inspector request and rejects protocol errors. */
  function post(method, params = {}) {
    return new Promise((resolve, reject) =>
      session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))),
    );
  }
  /** Reads inspector properties synchronously while the local debugger pause is active. */
  function properties(objectId) {
    let result;
    session.post('Runtime.getProperties', { objectId, ownProperties: true }, (error, value) => {
      if (!error) result = value.result;
    });
    return result ?? [];
  }
  /** Copies only bounded plain position-shaped data, without invoking getters. */
  function copyValue(value, depth = 0) {
    if (!value) return undefined;
    if (value.type === 'string' && typeof value.value === 'string') return value.value.slice(0, 80);
    if (value.type === 'number' && Number.isFinite(value.value)) return value.value;
    if (value.type === 'boolean') return value.value;
    if (value.subtype === 'null') return null;
    if (
      value.type !== 'object' ||
      value.subtype ||
      value.className !== 'Object' ||
      !value.objectId ||
      depth >= 2
    )
      return undefined;
    const copy = {};
    for (const property of properties(value.objectId)) {
      if (!fields.has(property.name) || !property.value || property.get || property.set) continue;
      const child = copyValue(property.value, depth + 1);
      if (child !== undefined) copy[property.name] = child;
    }
    return Object.keys(copy).length ? copy : undefined;
  }
  /** Captures only the documented safe sample variables from script-local lexical scopes. */
  function copyLocals(frame) {
    const result = {};
    for (const scope of frame.scopeChain) {
      if (scope.type !== 'local' && scope.type !== 'block') continue;
      if (!scope.object.objectId) continue;
      for (const property of properties(scope.object.objectId)) {
        if (!variables.has(property.name) || property.name in result || !property.value) continue;
        const value = copyValue(property.value);
        if (value !== undefined) result[property.name] = value;
      }
    }
    return result;
  }
  session.on('Debugger.scriptParsed', ({ params }) => {
    if (params.url === url) scripts.set(params.scriptId, params);
  });
  session.on('Debugger.paused', ({ params }) => {
    if (!params.hitBreakpoints?.some((id) => breakpoints.has(id))) return;
    try {
      const frame = params.callFrames[0];
      if (active && frame && scripts.has(frame.location.scriptId)) {
        pending = { line: frame.location.lineNumber + 1, locals: copyLocals(frame) };
        if (!timer)
          timer = setTimeout(() => {
            timer = undefined;
            if (active && pending) {
              try {
                onSnapshot(pending);
              } catch {
                // An optional observer cannot break the running script.
              }
            }
          }, 100);
      }
    } catch {
      // Inspection is advisory; resume even if the inspector cannot read a scope.
    } finally {
      session.post('Debugger.resume');
    }
  });
  try {
    await post('Debugger.enable');
    let scriptId;
    for (const id of scripts.keys()) {
      const result = await post('Debugger.getScriptSource', { scriptId: id });
      if (result.scriptSource === source) scriptId = id;
    }
    if (!scriptId) throw new Error('DEBUG_SOURCE_MISMATCH');
    const result = await post('Debugger.getPossibleBreakpoints', {
      start: { scriptId, lineNumber: 0, columnNumber: 0 },
      restrictToFunction: false,
    });
    if (result.locations.length > 1000) throw new Error('DEBUG_SCRIPT_TOO_LARGE');
    for (const location of result.locations) {
      const breakpoint = await post('Debugger.setBreakpoint', { location });
      breakpoints.add(breakpoint.breakpointId);
    }
  } catch (error) {
    active = false;
    session.disconnect();
    throw error;
  }
  return Object.freeze({
    /** Stops publishing and removes the local inspector session and its breakpoints. */
    close() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      session.disconnect();
    },
  });
}
