/**
 * Derives the shape and colour of a Strange box puzzle model component from its item ID.
 *
 * The five shapes and three colours are fixed by the client's compiled ObjType definitions.
 * Item IDs 3063–3091 (odd-only) are the 15 Cube part variants, confirmed from the server-side
 * obj.dat index and the antimacro.obj source config in the LostCity checkout.
 *
 * Shape 0 Triangle: items 3063 (Red), 3065 (Blue), 3067 (Yellow)
 * Shape 1 Square:   items 3069 (Red), 3071 (Blue), 3073 (Yellow)
 * Shape 2 Circle:   items 3075 (Red), 3077 (Blue), 3079 (Yellow)
 * Shape 3 Star:     items 3081 (Red), 3083 (Blue), 3085 (Yellow)
 * Shape 4 Halfmoon: items 3087 (Red), 3089 (Blue), 3091 (Yellow)
 *
 * Item IDs are revision-specific observations, not general game knowledge.
 */

/** All 15 Cube part item IDs, keyed by id, with their confirmed shape and colour. */
const CUBE_PARTS = new Map([
  [3063, { shape: 'Triangle', colour: 'Red' }],
  [3065, { shape: 'Triangle', colour: 'Blue' }],
  [3067, { shape: 'Triangle', colour: 'Yellow' }],
  [3069, { shape: 'Square', colour: 'Red' }],
  [3071, { shape: 'Square', colour: 'Blue' }],
  [3073, { shape: 'Square', colour: 'Yellow' }],
  [3075, { shape: 'Circle', colour: 'Red' }],
  [3077, { shape: 'Circle', colour: 'Blue' }],
  [3079, { shape: 'Circle', colour: 'Yellow' }],
  [3081, { shape: 'Star', colour: 'Red' }],
  [3083, { shape: 'Star', colour: 'Blue' }],
  [3085, { shape: 'Star', colour: 'Yellow' }],
  [3087, { shape: 'Halfmoon', colour: 'Red' }],
  [3089, { shape: 'Halfmoon', colour: 'Blue' }],
  [3091, { shape: 'Halfmoon', colour: 'Yellow' }],
]);

/**
 * Returns the shape and colour for a Cube part item ID, or null if the id is not a puzzle piece.
 * This is client asset data derived from observed item definitions; it is not injected game knowledge.
 */
export function cubePartInfo(itemId) {
  return CUBE_PARTS.get(itemId) ?? null;
}

/**
 * Reads the puzzle state from an open Strange box interface.
 *
 * Returns null when the interface is not known or complete, or when the question and all three
 * model components cannot be read. Otherwise returns:
 *   - question: the raw question text
 *   - shapes: array of { componentId, shape, colour } for each model component, in component-id order
 *   - buttons: array of component IDs for the three answer buttons, sorted left-to-right by x
 *   - labels: array of { text, x } for the three answer label texts, sorted left-to-right by x
 */
export function readPuzzle(mainView) {
  if (mainView.status !== 'known' || !mainView.main || !mainView.main.complete) return null;
  const { components } = mainView.main;

  const modelComponents = components
    .filter((c) => c.type === 6 && c.object !== null)
    .map((c) => {
      const info = cubePartInfo(c.object);
      if (!info) return null;
      return { componentId: c.id, x: c.x, shape: info.shape, colour: info.colour };
    })
    .filter(Boolean);

  if (modelComponents.length !== 3) return null;

  const questionComp = components.find(
    (c) =>
      c.text && (c.text.startsWith('What colour is the ') || c.text.startsWith('Which shape is ')),
  );
  if (!questionComp) return null;

  const answerButtons = components
    .filter((c) => c.type === 5 && c.buttonType === 1)
    .sort((a, b) => a.x - b.x);

  const answerLabels = components
    .filter(
      (c) => c.type === 4 && c.text && c.text !== questionComp.text && c.text !== 'Close Window',
    )
    .filter((c) => {
      const known = ['Red', 'Blue', 'Yellow', 'Triangle', 'Square', 'Circle', 'Star', 'Halfmoon'];
      return known.includes(c.text);
    })
    .sort((a, b) => a.x - b.x);

  if (answerButtons.length !== 3 || answerLabels.length !== 3) return null;

  return {
    question: questionComp.text,
    shapes: modelComponents.sort((a, b) => a.componentId - b.componentId),
    buttons: answerButtons.map((c) => c.id),
    labels: answerLabels.map((c) => ({ text: c.text, x: c.x })),
  };
}

/**
 * Determines which button to press for the current puzzle state.
 *
 * Returns the component ID of the correct answer button, or null when the puzzle cannot be solved
 * from the available evidence (unknown models, unrecognised question pattern, or incomplete view).
 */
export function solveButton(puzzle) {
  if (!puzzle) return null;

  const colourMatch = puzzle.question.match(/^What colour is the (\w+)\?$/);
  const shapeMatch = puzzle.question.match(/^Which shape is (\w+)\?$/);

  let answerText;
  if (colourMatch) {
    const targetShape = colourMatch[1];
    const matches = puzzle.shapes.filter((s) => s.shape === targetShape);
    if (matches.length !== 1) return null;
    answerText = matches[0].colour;
  } else if (shapeMatch) {
    const targetColour = shapeMatch[1];
    const matches = puzzle.shapes.filter((s) => s.colour === targetColour);
    if (matches.length !== 1) return null;
    answerText = matches[0].shape;
  } else {
    return null;
  }

  // Labels and buttons are both ordered left to right; duplicate answers are ambiguous.
  const labelIndex = puzzle.labels.findIndex((l) => l.text === answerText);
  if (labelIndex === -1 || puzzle.labels.filter((label) => label.text === answerText).length !== 1)
    return null;

  return puzzle.buttons[labelIndex] ?? null;
}
