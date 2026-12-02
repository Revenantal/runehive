/** Builds a synthetic interface archive in the client's encoding, for tests only. */
const g2 = (value) => [value >> 8, value & 255];
const text = (value = '') => [...Buffer.from(`${value}\n`, 'latin1')];
const common = (id, type, buttonType) => [
  ...g2(id),
  type,
  buttonType,
  ...g2(0), // client code
  ...g2(10),
  ...g2(10), // width and height
  0, // transparency
  0, // no over-layer
  0, // no comparators
  0, // no scripts
];

/** A layer holding child component ids. */
export const layer = (id, children) => [
  ...common(id, 0, 0),
  ...g2(0), // scroll height
  0, // hidden
  ...g2(children.length),
  ...children.flatMap((child) => [...g2(child), 0, 0, 0, 0]),
];
/** A layer with explicitly positioned synthetic children. */
export const positionedLayer = (id, children) => [
  ...common(id, 0, 0),
  ...g2(0),
  0,
  ...g2(children.length),
  ...children.flatMap(({ id: child, x, y }) => [...g2(child), ...g2(x & 65535), ...g2(y & 65535)]),
];
/** A clickable graphic, separate from any text label. */
export const graphicButton = (id) => [...common(id, 5, 1), ...text(), ...text(), ...text('')];
/** A text component; `buttonType` 1 is an option and 6 is a continue button. */
export const label = (id, buttonType = 0) => [
  ...common(id, 4, buttonType),
  0,
  0,
  0, // three bytes read for text components
  ...text(),
  ...text(),
  0,
  0,
  0,
  0, // four bytes
  ...new Array(12).fill(0),
  ...([1, 4, 5, 6].includes(buttonType) ? text('button') : []),
];
/** Concatenates components under the archive's leading count. */
export const archive = (...components) => Uint8Array.from([...g2(301), ...components.flat()]);
