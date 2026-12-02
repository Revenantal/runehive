import { ClientArchive } from '../navigation/client-archive.ts';
import type { ClientAssetSource } from '../navigation/client-assets.ts';

/** The client's button type for "click here to continue". */
const BUTTON_CONTINUE = 6;
/** The client's button type for a selectable text option. */
const BUTTON_CHOICE = 1;

/** The structural fields of one interface component; graphics and styling are skipped. */
export type InterfaceComponent = Readonly<{
  id: number;
  type: number;
  buttonType: number;
  children: readonly number[];
}>;
/** Every component of the client's interface archive, by id. */
export type InterfaceComponents = ReadonlyMap<number, InterfaceComponent>;

/** Decodes the structural fields of the client's interface archive, as the ordinary client reads it. */
export function decodeInterfaceComponents(data: Uint8Array): InterfaceComponents {
  if (data.length < 2) throw new Error('INVALID_INTERFACE_DATA');
  let cursor = 0;
  const take = (n: number): number => {
    if (cursor + n > data.length) throw new Error('TRUNCATED_INTERFACE_DATA');
    const start = cursor;
    cursor += n;
    return start;
  };
  const g1 = (): number => data[take(1)] ?? 0;
  const g2 = (): number => {
    const start = take(2);
    return ((data[start] ?? 0) << 8) | (data[start + 1] ?? 0);
  };
  const skipString = (): void => {
    while (g1() !== 10) {
      // Scan to the terminator.
    }
  };
  const count = g2();
  const components = new Map<number, InterfaceComponent>();
  let highest = 0;
  while (cursor < data.length) {
    let id = g2();
    if (id === 65535) {
      g2(); // parent layer
      id = g2();
    }
    const type = g1();
    const buttonType = g1();
    g2(); // client code
    g2(); // width
    g2(); // height
    take(1); // transparency
    if (g1() !== 0) g1(); // over-layer
    for (let i = g1(); i > 0; i--) take(3); // script comparators
    for (let i = g1(); i > 0; i--) take(g2() * 2); // scripts
    const children: number[] = [];
    if (type === 0) {
      g2(); // scroll height
      g1(); // hidden
      for (let i = g2(); i > 0; i--) {
        children.push(g2());
        take(4); // child x and y
      }
    }
    if (type === 1) take(3);
    if (type === 2) {
      take(1 + 1 + 1 + 1 + 2); // swap, options flag, use flag, replace flag, margins
      for (let i = 0; i < 20; i++) {
        if (g1() === 1) {
          take(4);
          skipString();
        }
      }
      for (let i = 0; i < 5; i++) skipString();
    }
    if (type === 3) take(1);
    if (type === 4 || type === 1) take(3);
    if (type === 4) {
      skipString();
      skipString();
    }
    if (type === 1 || type === 3 || type === 4) take(4);
    if (type === 3 || type === 4) take(12);
    if (type === 5) {
      skipString();
      skipString();
    }
    if (type === 6) {
      for (let i = 0; i < 4; i++) if (g1() !== 0) g1();
      take(6);
    }
    if (type === 7) {
      take(3 + 4 + 4 + 1);
      for (let i = 0; i < 5; i++) skipString();
    }
    if (buttonType === 2 || type === 2) {
      skipString();
      skipString();
      take(2);
    }
    if ([1, 4, 5, 6].includes(buttonType)) skipString();
    components.set(id, { id, type, buttonType, children });
    highest = Math.max(highest, id);
  }
  if (components.size === 0 || count <= highest) throw new Error('INVALID_INTERFACE_DATA');
  return components;
}

/** Loads the interface archive, verified against the checksum the server advertised. */
export async function loadInterfaceComponents(
  source: ClientAssetSource,
  checksums: Uint8Array,
  signal: AbortSignal,
): Promise<InterfaceComponents> {
  if (checksums.length < 16) throw new Error('INVALID_CHECKSUMS');
  const view = new DataView(checksums.buffer, checksums.byteOffset, checksums.byteLength);
  const crc = view.getUint32(12);
  const bytes = await source.archive('interface', crc | 0, signal);
  const archive = new ClientArchive(bytes, crc, source.bzip);
  return decodeInterfaceComponents(archive.get('data'));
}

/** Returns a root interface and every component below it, without revisiting cycles. */
export function interfaceMembers(components: InterfaceComponents, rootId: number): Set<number> {
  const found = new Set<number>();
  const visit = (id: number): void => {
    if (found.has(id)) return;
    const component = components.get(id);
    if (!component) return;
    found.add(id);
    component.children.forEach(visit);
  };
  visit(rootId);
  return found;
}

/** Lists the continue buttons below an interface, in component order. */
export function findContinueButtons(
  components: InterfaceComponents,
  members: Set<number>,
): number[] {
  return [...members]
    .filter((id) => components.get(id)?.buttonType === BUTTON_CONTINUE)
    .sort((a, b) => a - b);
}

/** Lists the selectable text options below an interface, in component order. */
export function findChoiceButtons(components: InterfaceComponents, members: Set<number>): number[] {
  return [...members]
    .filter((id) => {
      const component = components.get(id);
      return component?.buttonType === BUTTON_CHOICE && component.type === 4;
    })
    .sort((a, b) => a - b);
}
