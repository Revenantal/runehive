import { setTimeout as delay } from 'node:timers/promises';

const RANGE = 12;
const MAX_PAGES = 30;

/** Waits, returning early (without throwing) when the script is stopped. */
const wait = (ms, signal) => delay(ms, undefined, { signal }).catch(() => {});

/** Finds Hans if he is in view, within range, and offers a Talk-to option. */
function findHans(player) {
  const me = player.position();
  const view = player.npcs();
  if (me.status !== 'known' || view.status !== 'known') return null;
  return (
    view.npcs.find(
      (npc) =>
        npc.name === 'Hans' &&
        npc.tile &&
        npc.tile.level === me.tile.level &&
        Math.max(Math.abs(npc.tile.x - me.tile.x), Math.abs(npc.tile.z - me.tile.z)) <= RANGE &&
        npc.options.some((option) => option.label.toLowerCase() === 'talk-to'),
    ) ?? null
  );
}

/** Reads each page and presses continue, or picks the first option of a menu, until it closes. */
async function finishConversation(player, signal) {
  for (let pages = 0; pages < MAX_PAGES && !signal.aborted; pages++) {
    const view = player.dialogue();
    if (view.status !== 'known' || !view.page) return;
    const patience = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
    const { choices, canContinue } = view.page;
    let outcome;
    if (Array.isArray(choices)) outcome = await player.chooseDialogue(1, patience);
    else if (canContinue) outcome = await player.continueDialogue(patience);
    else return;
    if (outcome.status !== 'completed') return;
  }
}

/**
 * Stands still until Hans is in range, talks to him, waits ten seconds, and repeats. The optional
 * `pauses` (milliseconds) exist so tests need not wait; the host passes only the player and signal.
 */
export async function run(player, signal, pauses = {}) {
  const { after = 10000, retry = 3000, look = 1000 } = pauses;
  while (!signal.aborted) {
    const hans = findHans(player);
    if (!hans) {
      await wait(look, signal);
      continue;
    }
    // The server walks the character to him; allow it up to a minute to arrive and answer.
    const outcome = await player.talkTo(
      hans,
      AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    );
    if (outcome.status === 'completed') await finishConversation(player, signal);
    await wait(outcome.status === 'completed' ? after : retry, signal);
  }
}
