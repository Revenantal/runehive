import { run as idle } from '../general/idle.mjs';

/** Says one friendly public message, then stays idle. */
export async function run(player, signal) {
  // `sent` only means the message was written; it is not proof anyone saw it.
  await player.say('Hello there!', signal);
  return idle(player, signal);
}
