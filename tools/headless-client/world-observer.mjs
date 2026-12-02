/**
 * Records what a random event or any sudden change would show, as monitor events: an NPC
 * appearing close to the character, each dialogue page, interfaces opening, and sudden position
 * jumps. It only reads the player's observation views, sends nothing, and never attributes a
 * cause. The first look at each view seeds its baseline without events.
 */
const NEAR = 5;
const JUMP = 15;
const clip = (text) => String(text).slice(0, 480);

/** Chebyshev distance between two tiles on the same level, or null. */
function distance(a, b) {
  return a && b && a.level === b.level ? Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) : null;
}

/** Creates an observer whose `observe()` is called on the host's poll. */
export function createWorldObserver(player, notify) {
  const event = (name, details, level = 'info') =>
    notify('event', { type: 'world', name, details, level });
  const seenNpcs = new Set();
  const reported = new Map();
  let seeded = false;
  let lastPosition = null;
  let lastDialogue = null;
  let lastInterfaces = null;

  /** Reports NPCs that newly appeared near the character, and those reported that have left. */
  function npcs(me) {
    const view = player.npcs();
    if (view.status !== 'known' || !me) {
      seeded = false;
      seenNpcs.clear();
      reported.clear();
      return;
    }
    const current = new Set(view.npcs.map((npc) => npc.index));
    if (!seeded) {
      for (const index of current) seenNpcs.add(index);
      seeded = true;
      return;
    }
    for (const npc of view.npcs) {
      if (seenNpcs.has(npc.index)) continue;
      seenNpcs.add(npc.index);
      const near = distance(me, npc.tile);
      if (near === null || near > NEAR) continue;
      reported.set(npc.index, npc.name ?? `type ${npc.type}`);
      event('npc-appeared', {
        name: npc.name ?? '',
        npcType: npc.type,
        index: npc.index,
        x: npc.tile.x,
        z: npc.tile.z,
        distance: near,
        options: clip(npc.options.map((option) => option.label).join(', ')),
      });
    }
    for (const index of [...seenNpcs]) {
      if (current.has(index)) continue;
      seenNpcs.delete(index);
      if (reported.has(index)) {
        event('npc-left', { name: reported.get(index), index });
        reported.delete(index);
      }
    }
  }

  /** Reports each dialogue page, and when the chat closes. */
  function dialogue() {
    const view = player.dialogue();
    if (view.status !== 'known') {
      lastDialogue = null;
      return;
    }
    const page = view.page;
    const signature = page
      ? JSON.stringify([page.page, page.speaker, page.lines, page.choices, page.canContinue])
      : '';
    if (lastDialogue === null) {
      lastDialogue = signature;
      if (!page) return;
    } else if (signature === lastDialogue) return;
    const hadPage = lastDialogue !== '';
    lastDialogue = signature;
    if (!page) {
      if (hadPage) event('dialogue-closed', {});
      return;
    }
    const speaker =
      page.speaker.kind === 'npc'
        ? `npc ${page.speaker.name ?? `type ${page.speaker.npcType}`}`
        : page.speaker.kind;
    event('dialogue-page', {
      page: page.page,
      speaker: clip(speaker),
      lines: clip(page.lines.join(' | ')),
      choices: Array.isArray(page.choices)
        ? clip(page.choices.map((choice) => `${choice.number}. ${choice.text}`).join(' | '))
        : (page.choices ?? ''),
      canContinue: page.canContinue,
    });
  }

  /** Reports when the set of open interfaces changes. */
  function interfaces() {
    const view = player.interfaces();
    if (view.status !== 'known') {
      lastInterfaces = null;
      return;
    }
    const open = view.open;
    const key = JSON.stringify(open);
    if (lastInterfaces === null) {
      lastInterfaces = key;
      return;
    }
    if (key === lastInterfaces) return;
    lastInterfaces = key;
    event('interfaces', {
      main: open.main ?? -1,
      side: open.side ?? -1,
      chat: open.chat ?? -1,
      overlay: open.overlay ?? -1,
    });
  }

  /** Reports a jump of many tiles, or a change of level, between two observations. */
  function position(me) {
    if (!me) {
      lastPosition = null;
      return;
    }
    if (lastPosition) {
      const moved = distance(lastPosition, me);
      if (moved === null || moved > JUMP)
        event(
          'position-jump',
          {
            fromX: lastPosition.x,
            fromZ: lastPosition.z,
            fromLevel: lastPosition.level,
            toX: me.x,
            toZ: me.z,
            toLevel: me.level,
          },
          'warning',
        );
    }
    lastPosition = { ...me };
  }

  return {
    /** Looks at every view once; a failure in one never stops the others. */
    observe() {
      let me = null;
      try {
        const at = player.position();
        me = at.status === 'known' ? at.tile : null;
      } catch {
        // The other views may still be available.
      }
      for (const look of [() => npcs(me), dialogue, interfaces, () => position(me)]) {
        try {
          look();
        } catch {
          // One failed look must not stop the others or the bot.
        }
      }
    },
  };
}
