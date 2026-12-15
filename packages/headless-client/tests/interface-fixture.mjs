/** Builds a synthetic interface archive in the client's encoding, for tests only. */
const g2 = (value) => [value >> 8, value & 255];
const text = (value = '') => [...Buffer.from(`${value}\n`, 'latin1')];
const common = (id, type, buttonType, width = 10, height = 10, clientCode = 0) => [
  ...g2(id),
  type,
  buttonType,
  ...g2(clientCode), // client code
  ...g2(width),
  ...g2(height), // width and height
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
export const positionedLayer = (id, children, width = 10, height = 10, scrollHeight = 0) => [
  ...common(id, 0, 0, width, height),
  ...g2(scrollHeight),
  0,
  ...g2(children.length),
  ...children.flatMap(({ id: child, x, y }) => [...g2(child), ...g2(x & 65535), ...g2(y & 65535)]),
];
/** A client item grid with optional slot offset and numbered interface options. */
export const itemGrid = (
  id,
  {
    width = 2,
    height = 2,
    offset = 0,
    offsetY = 0,
    slot = 0,
    clientCode = 0,
    withdrawLabel = 'Withdraw-X',
  } = {},
) => [
  ...common(id, 2, 0, width, height, clientCode),
  0,
  1,
  1,
  0,
  4,
  3, // swap, item options, use, replace and margins
  ...Array.from({ length: 20 }, (_, index) =>
    index === slot && (offset || offsetY)
      ? [1, ...g2(offset & 65535), ...g2(offsetY & 65535), ...text()]
      : [0],
  ).flat(),
  ...text('Withdraw-1'),
  ...text(),
  ...text(withdrawLabel),
  ...text(),
  ...text(),
  ...text(),
  ...text(),
  ...g2(0), // target verb, target text, target mask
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
