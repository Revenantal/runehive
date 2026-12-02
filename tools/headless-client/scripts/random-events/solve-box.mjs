import { setTimeout as delay } from 'node:timers/promises';
import { readPuzzle, solveButton } from '../../puzzle-cube.mjs';

const wait = (ms, signal) => delay(ms, undefined, { signal }).catch(() => {});

const TIMEOUT_OPEN = 15_000;
const TIMEOUT_ANSWER = 10_000;
const POLL_MS = 500;
const MAX_BOXES_PER_RUN = 100;

/** Waits for the selected box slot to decrease; other slots may change independently. */
async function waitForSlotDecrease(player, selected, signal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_ANSWER)]);
  while (!deadline.aborted) {
    const backpack = player.inventory().backpack;
    if (backpack.status === 'known') {
      const current = backpack.slots.find((item) => item.slot === selected.slot);
      if (!current || current.item !== selected.item || current.count < selected.count) return true;
    }
    await wait(POLL_MS, deadline);
  }
  return false;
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
 * The revision-specific model lookup decodes the currently observed item IDs; it does not preload
 * an answer to an unseen puzzle.
 */
export async function run(player, signal) {
  for (let solved = 0; solved < MAX_BOXES_PER_RUN && !signal.aborted; solved++) {
    const inventory = player.inventory();
    if (inventory.backpack.status !== 'known')
      return { status: 'warning', message: 'Backpack contents are not currently known.' };
    if (inventory.names !== 'ready')
      return { status: 'warning', message: 'Item names are not available yet; try again shortly.' };
    const slot = inventory.backpack.slots.find((item) => item.name === 'Strange box');
    if (!slot) return { message: 'No Strange box was observed in the backpack.' };

    const openOption = slot.options?.find((o) => o.label.toLowerCase() === 'open');
    if (!openOption)
      return { status: 'warning', message: 'The observed box has no available Open option.' };

    const currentView = player.mainInterface();
    if (!(currentView.status === 'known' && currentView.main?.id === 6554)) {
      console.log(`Opening Strange box in slot ${slot.slot}…`);
      const openOutcome = await player.interactInventory(
        { slot: slot.slot, item: slot.item, option: openOption.number },
        AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_OPEN)]),
      );

      if (openOutcome.status !== 'completed') {
        return {
          status: 'warning',
          message: `Opening the box was not confirmed (${openOutcome.reason ?? openOutcome.status}).`,
        };
      }
    }

    // Wait for the puzzle interface to appear.
    const interfaceView = await waitForPuzzle(player, signal);
    if (!interfaceView) {
      if (signal.aborted) return;
      return {
        status: 'warning',
        message: 'A complete puzzle interface was not observed in time.',
      };
    }

    // Solve.
    const puzzle = readPuzzle(interfaceView);
    if (!puzzle) {
      return { status: 'warning', message: 'Could not read the observed puzzle interface.' };
    }

    const buttonId = solveButton(puzzle);
    if (buttonId === null || buttonId === undefined) {
      return {
        status: 'warning',
        message: 'Could not determine an answer from the observed puzzle.',
      };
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
      return {
        status: 'warning',
        message: `The answer was not confirmed (${pressOutcome.status}).`,
      };
    }

    if (!(await waitForSlotDecrease(player, slot, signal))) {
      if (signal.aborted) return;
      return {
        status: 'warning',
        message: 'No decrease in the selected box slot was observed after the answer.',
      };
    }
  }
  if (!signal.aborted)
    return {
      status: 'warning',
      message: 'Stopped after the per-run box limit; start again if needed.',
    };
}
