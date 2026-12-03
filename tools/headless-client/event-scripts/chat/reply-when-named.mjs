/** Declared data the host reads; the script never evaluates its own trigger. */
export const eventScript = {
  label: 'Reply when named',
  description:
    "When another player says this character's name in public chat, answer with a generic greeting.",
  priority: 'normal',
  trigger: { kind: 'public-chat-message' },
  maxRunMs: 15000,
  maxActions: 2,
};

/** Answers with a generic greeting that names no one, so two bots naming each other cannot loop. */
export async function run(player, signal, event) {
  const escaped = event.selfName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (
    event.selfName.length < 2 ||
    !new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(event.text)
  )
    return;
  await player.say('Hi there, did you call?', signal);
}
