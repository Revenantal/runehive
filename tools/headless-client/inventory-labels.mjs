import { ClientArchive } from '../../packages/headless-client/src/navigation/client-archive.ts';
import { decodeInterfaces } from '../headless-experiment/interface-components.mjs';
import { decodeNpcDefinition } from '../headless-experiment/npc-definitions.mjs';
import {
  decodeObjectDefinition,
  objectDisplayName,
} from '../headless-experiment/object-definitions.mjs';

/** Reads a big-endian 32-bit checksum from the client's checksum table. */
function checksumAt(checksums, offset) {
  return new DataView(checksums.buffer, checksums.byteOffset, checksums.byteLength).getUint32(
    offset,
  );
}

/**
 * Classifies an inventory-style component from the client's interface data alone. Items in a
 * component whose items carry their own options behave like a backpack; a component with its own
 * options (such as Remove) behaves like worn equipment. These are descriptions of the data, not
 * game knowledge, and anything else stays `other` or `unknown`.
 */
export function describeContainer(component) {
  if (!component) return 'unknown';
  if (component.type !== 2) return 'other';
  if (component.objectOptions) return 'backpack-style';
  if (component.options.some(Boolean)) return 'equipment-style';
  return 'other';
}

/**
 * Resolves item names and container styles for the monitor from the client's own verified
 * configuration. Loading is lazy and optional: until it finishes, or if it fails, lookups return
 * null and events are shown with ids only.
 */
export function createInventoryLabels({ load }) {
  let items = null;
  let npcs = null;
  let components = null;
  let state = 'idle';
  const names = new Map();
  const npcLabels = new Map();
  return {
    /** Starts loading once; failure only leaves labels unavailable. */
    async prepare() {
      if (state !== 'idle') return state === 'ready';
      state = 'loading';
      try {
        const loaded = await load();
        items = loaded.items;
        npcs = loaded.npcs ?? null;
        components = loaded.components;
        state = 'ready';
      } catch {
        state = 'failed';
      }
      return state === 'ready';
    },
    /** Whether definitions finished loading. */
    ready() {
      return state === 'ready';
    },
    /** Client-visible backpack options for an item; null means definitions are unavailable. */
    inventoryOptions(id) {
      if (state !== 'ready' || !Number.isInteger(id) || id < 0) return null;
      try {
        const definition = decodeObjectDefinition(items.index, items.data, id);
        return definition.inventoryOptions.flatMap((label, index) => {
          const text = label || (index === 4 ? 'Drop' : null);
          return text ? [{ number: index + 1, label: text }] : [];
        });
      } catch {
        return null;
      }
    },
    /**
     * Client-visible options for an item lying on the ground. Like the client, an item with no
     * third option still offers `Take`. Null means definitions are unavailable.
     */
    groundOptions(id) {
      if (state !== 'ready' || !Number.isInteger(id) || id < 0) return null;
      try {
        const definition = decodeObjectDefinition(items.index, items.data, id);
        return definition.options.flatMap((label, index) => {
          const text = label || (index === 2 ? 'Take' : null);
          return text ? [{ number: index + 1, label: text }] : [];
        });
      } catch {
        return null;
      }
    },
    /** Whether the observed item uses a certificate template, or null when unavailable. */
    itemNoted(id) {
      if (state !== 'ready' || !Number.isInteger(id) || id < 0) return null;
      try {
        return (
          decodeObjectDefinition(items.index, items.data, id).certificateTemplate !== undefined
        );
      } catch {
        return null;
      }
    },
    /** The client's name for an item id, or null when unknown or not loaded. */
    itemName(id) {
      if (state !== 'ready' || !Number.isInteger(id) || id < 0) return null;
      if (names.has(id)) return names.get(id);
      let name;
      try {
        name = objectDisplayName(items.index, items.data, id);
      } catch {
        name = null;
      }
      names.set(id, name);
      return name;
    },
    /** The client's name and options for an NPC type id, or null when unknown or not loaded. */
    npc(id) {
      if (state !== 'ready' || !npcs || !Number.isInteger(id) || id < 0) return null;
      if (npcLabels.has(id)) return npcLabels.get(id);
      let label;
      try {
        const definition = decodeNpcDefinition(npcs.index, npcs.data, id);
        label = {
          name: definition.name,
          options: definition.options.flatMap((text, index) =>
            text ? [{ number: index + 1, label: text }] : [],
          ),
        };
      } catch {
        label = null;
      }
      npcLabels.set(id, label);
      return label;
    },
    /** `backpack-style`, `equipment-style`, `other`, or `unknown` when interface data is absent. */
    container(id) {
      return state === 'ready' ? describeContainer(components.get(id)) : 'unknown';
    },
  };
}

/** Loads the item and interface definitions from the client's checksum-verified archives. */
export function loadClientDefinitions({ source, checksums, signal }) {
  return async () => {
    const configCrc = checksumAt(checksums, 8);
    const interfaceCrc = checksumAt(checksums, 12);
    const config = new ClientArchive(
      await source.archive('config', configCrc | 0, signal),
      configCrc,
      source.bzip,
    );
    const interfaces = new ClientArchive(
      await source.archive('interface', interfaceCrc | 0, signal),
      interfaceCrc,
      source.bzip,
    );
    return {
      items: { index: config.get('obj.idx'), data: config.get('obj.dat') },
      npcs: { index: config.get('npc.idx'), data: config.get('npc.dat') },
      components: decodeInterfaces(interfaces.get('data')),
    };
  };
}
