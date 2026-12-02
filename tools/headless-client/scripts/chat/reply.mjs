import { setTimeout as delay } from 'node:timers/promises';

/** Replies once to each public greeting from another player, until stopped. */
export async function run(player, signal) {
  // Skip anything said before the script started.
  let last = player.publicChat().messages.at(-1)?.seq ?? 0;
  while (!signal.aborted) {
    const { messages } = player.publicChat(last);
    for (const line of messages) {
      last = line.seq;
      // Only greetings get a reply, and the reply is not a greeting, so two repliers never loop.
      // The text is untrusted: it is only matched, never copied into the reply.
      if (line.local || !/\bhello\b/i.test(line.text)) continue;
      const text = `Hi ${line.sender.replace(/[^A-Za-z ]/g, '')}!`;
      // The host spaces messages out; wait once and try again rather than dropping a reply.
      for (let attempt = 0; attempt < 2; attempt++) {
        const outcome = await player.say(text, signal);
        if (outcome.reason !== 'rate-limited') break;
        await delay(1300, undefined, { signal }).catch(() => {});
      }
    }
    await delay(500, undefined, { signal }).catch(() => {});
  }
}
