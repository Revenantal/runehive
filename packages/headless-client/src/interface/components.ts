import { createHash } from 'node:crypto';
import { ClientArchive } from '../navigation/client-archive.ts';
import type { ClientAssetSource } from '../navigation/client-assets.ts';

/** The client's button type for "click here to continue". */
const BUTTON_CONTINUE = 6;
/** The client's button type for a selectable text option. */
const BUTTON_CHOICE = 1;

/** A bounded media reference, an empty graphic, or a form not safely interpreted. */
export type InterfaceGraphicReference =
  | Readonly<{ kind: 'sprite'; name: string; index: number }>
  | Readonly<{ kind: 'missing' }>
  | Readonly<{ kind: 'unsupported' }>;

/** Text drawing fields from a definition, or an unsupported encoded form. */
export type InterfaceTextDrawing =
  | Readonly<{
      kind: 'known';
      font: number;
      centered: boolean;
      shadowed: boolean;
      activeText: string;
    }>
  | Readonly<{ kind: 'unsupported' }>;

/** The host-only structural fields of one interface component. */
export type InterfaceComponent = Readonly<{
  id: number;
  type: number;
  buttonType: number;
  clientCode: number;
  width: number;
  height: number;
  hidden: boolean;
  /** Definition-only hover target; null means the client encoded no over-layer. */
  overLayerId: number | null;
  /** Definition colors before server updates or local client-code mutations. */
  colors: Readonly<{ normal: number; active: number }>;
  /** Client hover colors; only rectangle and text definitions encode these fields. */
  hoverColors: Readonly<{ normal: number; active: number }> | null;
  scrollable: boolean;
  /** A layer's declared scroll height, or null for a non-layer. */
  scrollHeight: number | null;
  conditional: boolean;
  /** Internal client definition only; neither visibility nor server state is implied. */
  selector: Readonly<{ varp: number; value: number }> | null;
  text: string | null;
  /** Menu action text displayed by the ordinary client for this button. */
  buttonText?: string | null;
  /** Static media references, not evidence that either graphic is rendered or visible. */
  graphics?: Readonly<{ normal: InterfaceGraphicReference; active: InterfaceGraphicReference }>;
  /** Static drawing fields, not evidence of the text or style currently displayed. */
  textDrawing?: InterfaceTextDrawing;
  /** Client-defined item-grid layout and options, only for type-2 components. */
  inventory?: Readonly<{
    objectOptions: boolean;
    objectUse: boolean;
    marginX: number;
    marginY: number;
    offsets: boolean;
    slotOffsets: readonly Readonly<{ x: number; y: number }>[];
    options: readonly Readonly<{ number: number; label: string }>[];
  }>;
  children: readonly number[];
  childPositions: readonly Readonly<{ x: number; y: number }>[];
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
  const g4 = (): number => {
    const start = take(4);
    return (
      ((data[start] ?? 0) << 24) |
      ((data[start + 1] ?? 0) << 16) |
      ((data[start + 2] ?? 0) << 8) |
      (data[start + 3] ?? 0)
    );
  };
  const string = (): string => {
    const start = cursor;
    while (g1() !== 10) {
      // Scan to the terminator.
    }
    return String.fromCharCode(...data.subarray(start, cursor - 1));
  };
  const skipString = (): void => {
    string();
  };
  const boundedString = (limit: number): string | null => {
    const start = cursor;
    while (g1() !== 10) {
      // Consume unsupported strings so later fields remain aligned.
    }
    if (cursor - start - 1 > limit) return null;
    return String.fromCharCode(...data.subarray(start, cursor - 1));
  };
  const graphicReference = (): InterfaceGraphicReference => {
    const start = cursor;
    while (g1() !== 10) {
      // Scan even unsupported references to preserve subsequent component alignment.
    }
    const length = cursor - start - 1;
    if (length === 0) return { kind: 'missing' };
    if (length > 69) return { kind: 'unsupported' };
    const value = String.fromCharCode(...data.subarray(start, cursor - 1));
    const match = /^([A-Za-z0-9_]{1,64}),([0-9]{1,4})$/.exec(value);
    if (!match?.[1] || !match[2]) return { kind: 'unsupported' };
    const index = Number(match[2]);
    if (index > 4095) return { kind: 'unsupported' };
    return { kind: 'sprite', name: match[1], index };
  };
  const signed2 = (): number => {
    const value = g2();
    return value > 32767 ? value - 65536 : value;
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
    const clientCode = g2();
    const width = g2();
    const height = g2();
    take(1); // transparency
    const overLayerHigh = g1();
    const overLayerId = overLayerHigh === 0 ? null : ((overLayerHigh - 1) << 8) + g1();
    const comparators = g1();
    let comparator = -1;
    let operand = -1;
    for (let i = 0; i < comparators; i++) {
      const kind = g1();
      const value = g2();
      if (i === 0) {
        comparator = kind;
        operand = value;
      }
    }
    const scripts = g1();
    let varp = -1;
    let simpleScript = false;
    for (let i = 0; i < scripts; i++) {
      const length = g2();
      const start = take(length * 2);
      if (i === 0 && length === 3) {
        const word = (index: number): number =>
          ((data[start + index * 2] ?? 0) << 8) | (data[start + index * 2 + 1] ?? 0);
        simpleScript = word(0) === 5 && word(2) === 0;
        varp = word(1);
      }
    }
    const selector =
      buttonType === 5 && comparators === 1 && comparator === 1 && scripts === 1 && simpleScript
        ? { varp, value: operand }
        : null;
    const children: number[] = [];
    const childPositions: { x: number; y: number }[] = [];
    let hidden = false;
    let scrollable = false;
    let scrollHeight: number | null = null;
    let text: string | null = null;
    let normalColor = 0;
    let activeColor = 0;
    let hoverColors: InterfaceComponent['hoverColors'] = null;
    let inventory: InterfaceComponent['inventory'];
    let graphics: InterfaceComponent['graphics'];
    let textDrawing: InterfaceComponent['textDrawing'];
    if (type === 0) {
      scrollHeight = g2();
      scrollable = scrollHeight > height;
      hidden = g1() !== 0;
      for (let i = g2(); i > 0; i--) {
        children.push(g2());
        childPositions.push({ x: signed2(), y: signed2() });
      }
    }
    if (type === 1) take(3);
    if (type === 2) {
      g1(); // swap
      const objectOptions = g1() === 1;
      const objectUse = g1() === 1;
      g1(); // replace
      const marginX = g1();
      const marginY = g1();
      let offsets = false;
      const slotOffsets: { x: number; y: number }[] = [];
      for (let i = 0; i < 20; i++) {
        let x = 0;
        let y = 0;
        if (g1() === 1) {
          x = signed2();
          y = signed2();
          offsets ||= x !== 0 || y !== 0;
          skipString();
        }
        slotOffsets.push({ x, y });
      }
      const options: { number: number; label: string }[] = [];
      for (let i = 0; i < 5; i++) {
        const label = string();
        if (label) options.push({ number: i + 1, label });
      }
      inventory = { objectOptions, objectUse, marginX, marginY, offsets, slotOffsets, options };
    }
    if (type === 3) take(1);
    if (type === 4 || type === 1) {
      const centered = g1();
      const font = g1();
      const shadowed = g1();
      if (type === 4) {
        text = string();
        const activeText = boundedString(256);
        textDrawing =
          centered <= 1 && font <= 3 && shadowed <= 1 && activeText !== null
            ? {
                kind: 'known',
                font,
                centered: centered === 1,
                shadowed: shadowed === 1,
                activeText,
              }
            : { kind: 'unsupported' };
      }
    }
    if (type === 1 || type === 3 || type === 4) normalColor = g4();
    if (type === 3 || type === 4) {
      activeColor = g4();
      hoverColors = { normal: g4(), active: g4() };
    }
    if (type === 5) graphics = { normal: graphicReference(), active: graphicReference() };
    if (type === 6) {
      for (let i = 0; i < 4; i++) if (g1() !== 0) g1();
      take(6);
    }
    if (type === 7) {
      take(3);
      normalColor = g4();
      take(4 + 1);
      for (let i = 0; i < 5; i++) skipString();
    }
    if (buttonType === 2 || type === 2) {
      skipString();
      skipString();
      take(2);
    }
    let buttonText: string | null = null;
    if ([1, 4, 5, 6].includes(buttonType)) {
      buttonText = string();
      if (buttonText.length === 0)
        buttonText = buttonType === 1 ? 'Ok' : buttonType === 6 ? 'Continue' : 'Select';
    }
    components.set(id, {
      id,
      type,
      buttonType,
      clientCode,
      width,
      height,
      hidden,
      overLayerId,
      colors: { normal: normalColor, active: activeColor },
      hoverColors,
      scrollable,
      scrollHeight,
      conditional: comparators > 0 || scripts > 0,
      selector,
      text,
      buttonText,
      ...(inventory ? { inventory } : {}),
      ...(graphics ? { graphics } : {}),
      ...(textDrawing ? { textDrawing } : {}),
      children,
      childPositions,
    });
    highest = Math.max(highest, id);
  }
  if (components.size === 0 || count <= highest) throw new Error('INVALID_INTERFACE_DATA');
  return components;
}

declare const loadedInterfaceBrand: unique symbol;
/** An opaque handle issued only for a verified and decoded interface archive. */
export type LoadedInterfaceComponents = Readonly<{ [loadedInterfaceBrand]: true }>;
const loadedInterfaces = new WeakMap<
  LoadedInterfaceComponents,
  Readonly<{ components: InterfaceComponents; sha256: string; dataSha256: string }>
>();

/** Copies loader-owned definitions so callers cannot mutate the verified snapshot. */
export function loadedInterfaceSnapshot(
  loaded: LoadedInterfaceComponents,
): Readonly<{ components: InterfaceComponents; sha256: string; dataSha256: string }> | null {
  const snapshot = loadedInterfaces.get(loaded);
  return snapshot ? structuredClone(snapshot) : null;
}

/** Loads the interface archive, verified against the checksum the server advertised. */
export async function loadInterfaceComponents(
  source: ClientAssetSource,
  checksums: Uint8Array,
  signal: AbortSignal,
): Promise<LoadedInterfaceComponents> {
  if (checksums.length < 16) throw new Error('INVALID_CHECKSUMS');
  const view = new DataView(checksums.buffer, checksums.byteOffset, checksums.byteLength);
  const crc = view.getUint32(12);
  const bytes = Uint8Array.from(await source.archive('interface', crc | 0, signal));
  const archive = new ClientArchive(bytes, crc, source.bzip);
  const data = archive.get('data');
  const loaded = Object.freeze({}) as LoadedInterfaceComponents;
  loadedInterfaces.set(loaded, {
    components: decodeInterfaceComponents(data),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    dataSha256: createHash('sha256').update(data).digest('hex'),
  });
  return loaded;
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
