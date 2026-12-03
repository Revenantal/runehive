/** Declared data the host reads; the script never evaluates its own trigger. */
export const passive = {
  label: 'Reply when named',
  description: "When another player says this character's name in public chat, greet them back.",
  priority: 'normal',
  trigger: { kind: 'public-chat-mention' },
  // At most one reply per speaker per minute, so two bots that name each other cannot loop.
  cooldownMs: 3000,
  keyCooldownMs: 60000,
  maxRunMs: 15000,
  maxActions: 2,
};

/** Replies once to the player who said the name. `event.sender` is the speaker's screen name. */
export async function run(player, signal, event) {
  // The speaker's text is untrusted and is never copied; only their screen name is used.
  const name = String(event.sender).replace(/[^A-Za-z ]/g, '');
  if (name) await player.say(`Hi ${name}, you called?`, signal);
}
