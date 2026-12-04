import net from 'node:net';
import { loadStaticAssets } from '../../packages/headless-client/src/navigation/client-assets.ts';
import { activeZoneWindow } from '../../packages/headless-client/src/navigation/active-zone-window.ts';
import { buildCandidateScene } from '../../packages/headless-client/src/navigation/candidate-scene.ts';
import { localPerceptionRadius } from '../../packages/headless-client/src/navigation/local-perception.ts';
import { movementWindowOrigin } from '../../packages/headless-client/src/navigation/movement-window.ts';
import { planObservedDoorRoute } from '../../packages/headless-client/src/navigation/observed-door-route.ts';
import { buildWindowCollisionGrid } from '../../packages/headless-client/src/navigation/window-collision-grid.ts';
import { findRoute } from '../../packages/headless-client/src/navigation/route.ts';

const side = 64;
const west = 1;
const north = 2;
const east = 4;
const south = 8;

/** Whether a wall edge separates a tile from its neighbour in one direction. */
function walled(grid, x, z, dx, dz) {
  const from = grid.edges[x * side + z] ?? 0;
  const to = grid.edges[(x + dx) * side + (z + dz)] ?? 0;
  if (dx === 1) return Boolean(from & east || to & west);
  if (dx === -1) return Boolean(from & west || to & east);
  if (dz === 1) return Boolean(from & north || to & south);
  return Boolean(from & south || to & north);
}

/** Whether a local tile is outside the 64-by-64 region. */
const outside = (x, z) => x < 0 || z < 0 || x >= side || z >= side;

/**
 * Renders the model around a tile as ASCII with north at the top. Each tile is one character and
 * wall edges between tiles are drawn as `|` and `-`.
 */
export function renderScene({ grid, origin, center, radius, marks = [], doors = [] }) {
  const local = { x: center.x - origin.x, z: center.z - origin.z };
  const minX = Math.max(0, local.x - radius);
  const maxX = Math.min(side - 1, local.x + radius);
  const minZ = Math.max(0, local.z - radius);
  const maxZ = Math.min(side - 1, local.z + radius);
  const overlay = new Map();
  for (const door of doors) overlay.set(`${door.x - origin.x},${door.z - origin.z}`, 'D');
  for (const mark of marks) overlay.set(`${mark.x - origin.x},${mark.z - origin.z}`, mark.char);
  overlay.set(`${local.x},${local.z}`, '@');
  const lines = [];
  for (let z = maxZ; z >= minZ; z--) {
    let tiles = '';
    for (let x = minX; x <= maxX; x++) {
      const key = `${x},${z}`;
      tiles += overlay.get(key) ?? (grid.blocked[x * side + z] ? '#' : '.');
      if (x < maxX) tiles += walled(grid, x, z, 1, 0) ? '|' : ' ';
    }
    lines.push(`${String(origin.z + z).padStart(5)} ${tiles}`);
    if (z > minZ) {
      let between = '';
      for (let x = minX; x <= maxX; x++) {
        between += walled(grid, x, z, 0, -1) ? '-' : ' ';
        if (x < maxX) between += ' ';
      }
      lines.push(`      ${between}`);
    }
  }
  const header = [];
  for (let x = minX; x <= maxX; x++) header.push(String((origin.x + x) % 100).padStart(2, '0'));
  lines.push(`      ${header.join(' ').replace(/ /g, ' ')}`);
  return lines.join('\n');
}

/** Explains whether the model can reach a target tile and why, for a diagnosis. */
export function explainReach({ grid, origin, from, target }) {
  const start = { x: from.x - origin.x, z: from.z - origin.z };
  const goal = { x: target.x - origin.x, z: target.z - origin.z };
  if (outside(start.x, start.z) || outside(goal.x, goal.z))
    return ['target or start is outside this region'];
  const exact = findRoute(grid, start, goal);
  const lines = [
    `target tile (${target.x}, ${target.z}) is ${grid.blocked[goal.x * side + goal.z] ? 'BLOCKED' : 'free'} in the model`,
    `exact route from the start: ${exact ? `${exact.length} steps` : 'none'}`,
  ];
  const sides = [
    ['west', -1, 0],
    ['east', 1, 0],
    ['south', 0, -1],
    ['north', 0, 1],
  ];
  for (const [name, dx, dz] of sides) {
    const x = goal.x + dx;
    const z = goal.z + dz;
    if (outside(x, z)) {
      lines.push(`  ${name} neighbour: outside the region`);
      continue;
    }
    const blocked = Boolean(grid.blocked[x * side + z]);
    const wall = walled(grid, x, z, -dx, -dz);
    const route = blocked ? null : findRoute(grid, start, { x, z });
    lines.push(
      `  ${name} neighbour (${origin.x + x}, ${origin.z + z}): ${blocked ? 'blocked' : 'free'}` +
        `${wall ? ', WALL between it and the target' : ''}` +
        `${blocked ? '' : route ? `, reachable in ${route.length} steps` : ', not reachable from the start'}` +
        `${!blocked && !wall && route ? '  <- the server would count the target as reached from here' : ''}`,
    );
  }
  return lines;
}

/** Lists placements in the window with the client's own name, options, shape and rotation. */
export function describeLocations({ assets, level, center, radius }) {
  const rows = [];
  for (const { region, placement } of assets.regions.flatMap((entry) =>
    entry.placements.map((item) => ({ region: entry, placement: item })),
  )) {
    const x = assets.origin.x + region.dx * side + placement.x;
    const z = assets.origin.z + region.dz * side + placement.z;
    if (
      placement.level !== level ||
      Math.abs(x - center.x) > radius ||
      Math.abs(z - center.z) > radius
    )
      continue;
    const label = assets.labels.get(placement.id);
    const definition = assets.definitions.get(placement.id);
    const options = (label?.options ?? []).filter(Boolean).join('/');
    if (!label?.name && !options) continue;
    rows.push({
      x,
      z,
      id: placement.id,
      name: label?.name ?? '(unnamed)',
      options,
      shape: placement.shape,
      rotation: placement.rotation,
      blockwalk: Boolean(definition?.blockwalk),
    });
  }
  return rows.sort((a, b) => a.x - b.x || a.z - b.z);
}

/** Reads a character's observed tile from the running monitor's first state message. */
export async function readMonitorPosition(name, url = 'http://127.0.0.1:4310/events') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const decoder = new TextDecoder();
    let buffer = '';
    let found = null;
    for await (const chunk of response.body) {
      if (found) break;
      buffer += decoder.decode(chunk, { stream: true });
      for (const line of buffer.split('\n')) {
        if (!line.startsWith('data: ')) continue;
        let message;
        try {
          message = JSON.parse(line.slice(6));
        } catch {
          continue;
        }
        const character = message?.characters?.find((entry) => entry.label === name);
        if (character?.position?.status === 'known') {
          found = character.position.tile;
          break;
        }
      }
      if (found) break;
    }
    return found;
  } catch (error) {
    if (process.env.RUNEHIVE_DEBUG_DUMP) console.error(error);
    return null;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Plans offline from the static assets with an assumed fully refreshed scene. This explains the
 * planner's reasoning only; it is not live scene evidence.
 */
export function explainPlan({ assets, center, target, level }) {
  const window = movementWindowOrigin(assets.origin, center);
  if (!window) return ['the position is outside the loaded assets or too close to a window edge'];
  const area = { x: Math.floor(center.x / 8) * 8 - 48, z: Math.floor(center.z / 8) * 8 - 48 };
  const centerZone = { x: Math.floor(center.x / 8) * 8, z: Math.floor(center.z / 8) * 8 };
  const journal = {
    status: 'available',
    origin: area,
    centerZone,
    level,
    events: [
      ...activeZoneWindow(area, centerZone, level).map((zone) => ({ kind: 'reset', zone })),
      { kind: 'player-update-boundary' },
    ],
  };
  const candidate = buildCandidateScene(assets, journal, assets.origin, level, window);
  if (candidate.status !== 'candidate') return [`no candidate scene: ${candidate.reason}`];
  for (let x = 0; x < side; x++)
    for (let z = 0; z < side; z++)
      if (
        Math.abs(window.x + x - center.x) > localPerceptionRadius ||
        Math.abs(window.z + z - center.z) > localPerceptionRadius
      )
        candidate.grid.blocked[x * side + z] = 1;
  const scene = { origin: window, level, grid: candidate.grid, ticket: { isCurrent: () => true } };
  const result = planObservedDoorRoute(assets, journal, scene, center, { ...target, level });
  if (result.status === 'unknown') return [`planner unknown: ${result.reason}`];
  if (result.route.status === 'none') return ['planner: no route in the assumed-refreshed scene'];
  return [
    `planner: route of ${result.route.path.length} tiles with ${result.route.crossings.length} door crossings`,
    ...result.route.crossings.map(
      (crossing) =>
        `  door #${crossing.door.id} at (${window.x + crossing.door.tile.x}, ${window.z + crossing.door.tile.z}) from (${window.x + crossing.from.x}, ${window.z + crossing.from.z}) to (${window.x + crossing.to.x}, ${window.z + crossing.to.z})`,
    ),
  ];
}

/** Parses `x,z[,char]` command-line coordinates. */
function parseTile(text, level) {
  const [x, z, char] = String(text).split(',');
  const tile = { x: Number(x), z: Number(z), level };
  if (!Number.isSafeInteger(tile.x) || !Number.isSafeInteger(tile.z))
    throw new Error('INVALID_TILE');
  return { ...tile, char: (char ?? '*').slice(0, 1) };
}

/** Command-line entry: rebuilds the static model for a position and prints a diagnosis. */
export async function main(argv, env = process.env) {
  const options = new Map();
  const marks = [];
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith('--') || value === undefined) throw new Error('USAGE');
    if (key === '--mark') marks.push(value);
    else options.set(key, value);
  }
  const host = env.RUNEHIVE_EXPERIMENT_HOST;
  if (!host) throw new Error('RUNEHIVE_EXPERIMENT_HOST_REQUIRED');
  const level = Number(options.get('--level') ?? 0);
  const radius = Math.min(Number(options.get('--radius') ?? 14), 31);
  let center;
  if (options.has('--bot')) {
    center = await readMonitorPosition(options.get('--bot'));
    if (!center) throw new Error('POSITION_UNKNOWN: is the bot online and the monitor running?');
  } else if (options.has('--at')) center = parseTile(options.get('--at'), level);
  else throw new Error('USAGE');
  const cacheHost = net.isIP(host) === 6 ? `[${host}]` : host;
  const response = await fetch(`http://${cacheHost}:8888/crc`);
  if (!response.ok) throw new Error('CACHE_UNAVAILABLE');
  const checksums = new Uint8Array(await response.arrayBuffer());
  const { createClientAssetSource } =
    await import('../headless-experiment/client-assets-source.mjs');
  const assets = await loadStaticAssets(
    createClientAssetSource(host),
    checksums,
    Math.floor(center.x / 64),
    Math.floor(center.z / 64),
    AbortSignal.timeout(60000),
  );
  const window = movementWindowOrigin(assets.origin, center) ?? assets.origin;
  const grid = buildWindowCollisionGrid(
    assets.regions,
    assets.definitions,
    assets.origin,
    window,
    level,
  );
  const locations = describeLocations({ assets, level, center, radius });
  const doors = locations.filter((row) => /open/i.test(row.options));
  const parsedMarks = marks.map((mark) => parseTile(mark, level));
  const out = [];
  out.push(
    `Static model for the window at ${window.x},${window.z} (assets ${assets.origin.x},${assets.origin.z}); level ${level}.`,
  );
  out.push(
    `@ = character (${center.x}, ${center.z}); D = location with an Open option; # blocked; | - wall edges.`,
  );
  out.push(renderScene({ grid, origin: window, center, radius, marks: parsedMarks, doors }));
  out.push('\nNamed locations in the window (id name [options] shape rot blockwalk):');
  for (const row of locations)
    out.push(
      `  (${row.x}, ${row.z}) #${row.id} ${row.name} [${row.options}] shape ${row.shape} rot ${row.rotation} ${row.blockwalk ? 'blocks' : 'no-block'}`,
    );
  if (options.has('--reach')) {
    const target = parseTile(options.get('--reach'), level);
    out.push(`\nReach check toward (${target.x}, ${target.z}):`);
    out.push(...explainReach({ grid, origin: window, from: center, target }));
  }
  if (options.has('--plan')) {
    const target = parseTile(options.get('--plan'), level);
    out.push(`\nOffline plan toward (${target.x}, ${target.z}):`);
    out.push(...explainPlan({ assets, center, target, level }));
  }
  out.push(
    '\nThis is the static model only: it has no live door changes, and the server is the authority.',
  );
  return out.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (text) => console.log(text),
    (error) => {
      console.error(
        error.message === 'USAGE'
          ? 'Usage: node tools/headless-client/scene-dump.mjs (--bot <name> | --at x,z) [--level 0] [--radius 14] [--mark x,z,char]... [--reach x,z] [--plan x,z]'
          : `Failed: ${error.message}`,
      );
      process.exitCode = 1;
    },
  );
}
