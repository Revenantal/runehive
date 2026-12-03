import { run as idle } from '../general/idle.mjs';

/** Says one public line naming the sample character "adrian", to try its event script, then idles. */
export async function run(player, signal) {
  // `sent` only means the message was written; it is not proof anyone saw it.
  await player.say('Hey adrian, are you there?', signal);
  return idle(player, signal);
}
