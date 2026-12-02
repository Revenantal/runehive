import { setTimeout as delay } from 'node:timers/promises';
import { readPuzzle, solveButton } from '../puzzle-cube.mjs';

const wait = (ms, signal) => delay(ms, undefined, { signal }).catch(() => {});

const TIMEOUT_OPEN = 15_000;
const TIMEOUT_ANSWER = 10_000;
const POLL_MS = 500;

/** Finds a Strange box slot in the known backpack, or null. */
function findBoxSlot(player) {
  const inv = player.inventory();
  if (inv.backpack?.slots === undefined || inv.backpack.slots === null) return null;
  return (
    inv.backpack.slots.find((slot) => slot.item !== null && slot.name === 'Mysterious box') ?? null
  );
}

/** Waits until mainInterface() reports a known, complete view of interface 6554. */
async function waitForPuzzle(player, signal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_OPEN)]);
  while (!deadline.aborted) {
    const view = player.mainInterface();
    if (view.status === 'known' && view.main?.id === 6554 && view.main.complete) return view;
    await wait(POLL_MS, deadline);
  }
  return null;
}

/**
 * Opens a Strange box, determines the correct answer from observed model component IDs, and
 * presses the right button. Repeats while boxes remain in inventory.
 *
 * The solver derives shape and colour from the item ID on each model component (IF_SETOBJECT).
 * Item IDs 3063–3091 (odd-only) are the fifteen Cube part variants. The question text names the
 * target shape or colour; the answer is matched to the button whose label text equals the response.
 * No game knowledge is preloaded; everything comes from what the client currently perceives.
 */
export async function run(player, signal) {
  while (!signal.aborted) {
    // Find a box in inventory.
    const slot = findBoxSlot(player);
    if (!slot) {
      console.log('No Strange box in inventory.');
      return;
    }

    // Find the Open option.
    const openOption = slot.options?.find((o) => o.label.toLowerCase() === 'open');
    if (!openOption) {
      console.log('Strange box has no Open option (definitions not ready?)');
      await wait(2000, signal);
      continue;
    }

    console.log(`Opening Strange box in slot ${slot.slot}…`);
    const openOutcome = await player.interactInventory(
      { slot: slot.slot, item: slot.item, option: openOption.number },
      AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_OPEN)]),
    );

    if (openOutcome.status !== 'completed' && openOutcome.status !== 'main-changed') {
      console.log('Unexpected open outcome:', openOutcome.status);
      return;
    }

    // Wait for the puzzle interface to appear.
    const interfaceView = await waitForPuzzle(player, signal);
    if (!interfaceView) {
      console.log('Puzzle interface did not open in time.');
      return;
    }

    // Solve.
    const puzzle = readPuzzle(interfaceView);
    if (!puzzle) {
      console.log('Could not read puzzle from interface (incomplete view?).');
      return;
    }

    const buttonId = solveButton(puzzle);
    if (buttonId === null || buttonId === undefined) {
      console.log('Could not determine correct button for question:', puzzle.question);
      return;
    }

    console.log('Question:', puzzle.question);
    console.log('Models:', puzzle.shapes.map((s) => `${s.shape}(${s.colour})`).join(', '));
    console.log('Pressing button:', buttonId);

    const pressOutcome = await player.pressMainButton(
      {
        interfaceId: interfaceView.main.id,
        revision: interfaceView.main.revision,
        component: buttonId,
      },
      AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_ANSWER)]),
    );

    console.log('Button outcome:', pressOutcome.status);

    if (pressOutcome.status !== 'completed' && pressOutcome.status !== 'main-changed') {
      console.log('Unexpected button outcome — stopping.');
      return;
    }

    // Brief pause before looking for the next box.
    await wait(1500, signal);
  }
}
