/** Declared data the host reads; the script never evaluates its own trigger. */
export const passive = {
  label: 'Reply when named',
  description:
    "When another player says this character's name in public chat, answer with a generic greeting.",
  priority: 'normal',
  trigger: { kind: 'public-chat-mention' },
  // Only a short gap between replies. The reply names no one, so it does not set off another bot.
  cooldownMs: 3000,
  keyCooldownMs: 0,
  maxRunMs: 15000,
  maxActions: 2,
};

/** Answers with a generic greeting that names no one, so two bots naming each other cannot loop. */
export async function run(player, signal) {
  await player.say('Hi there, did you call?', signal);
}
