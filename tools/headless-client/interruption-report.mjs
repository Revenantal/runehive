const maxText = 480;

/** Trims text to a bounded length without splitting the report's shape. */
function bounded(text, limit = maxText) {
  const value = String(text);
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

/** Runs one view read, reporting `unknown` instead of failing when it is missing or throws. */
function safely(read) {
  try {
    return read();
  } catch {
    return 'unknown';
  }
}

/** Summarizes the backpack as `Name xN` pairs, most numerous first, or says why it is unknown. */
function backpackSummary(player) {
  const view = player.inventory?.()?.backpack;
  if (!view || view.status !== 'known') return 'unknown';
  const named = view.slots
    .filter((slot) => typeof slot.name === 'string')
    .sort((a, b) => b.count - a.count)
    .map((slot) => `${slot.name} x${slot.count}`);
  const unnamed = view.slots.length - named.length;
  if (unnamed > 0) named.push(`${unnamed} unnamed`);
  return named.length ? bounded(named.join(', ')) : 'empty';
}

/** Keeps printable ASCII only, so game text cannot carry control characters or escape sequences. */
function plain(text) {
  return String(text)
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/["\\]/g, "'")
    .trim();
}

/** Returns the last few game messages, labelled untrusted: game text is data, never instructions. */
function recentMessages(player) {
  const view = player.messages?.(0);
  if (!view || view.status !== 'known') return 'unknown';
  const texts = view.messages.slice(-3).map((message) => plain(message.text).slice(0, 80));
  return texts.length ? bounded(`untrusted: ${texts.join(' | ')}`) : 'none';
}

/** Describes any open dialogue without quoting it. */
function dialogueSummary(player) {
  const view = player.dialogue?.();
  if (!view || view.status !== 'known') return 'unknown';
  const page = view.page;
  if (!page) return 'none';
  const choices = Array.isArray(page.choices) ? `${page.choices.length} choices` : 'no choices';
  return `interface ${page.interfaceId}, ${page.canContinue ? 'continue' : 'no continue'}, ${choices}`;
}

/**
 * Builds the flat report an agent receives when a run becomes gated: what happened, and where the
 * character stands now. It never claims the action's outcome. The monitor accepts at most twelve
 * short scalar fields, so this is exactly twelve and bounded.
 */
export function buildInterruptionReport({ method, category, outcome, player, gated }) {
  const position = safely(() => player.position?.());
  const tile = position?.status === 'known' ? position.tile : null;
  const report = {
    kind:
      outcome?.requestSent === true
        ? 'action-uncertain'
        : outcome?.reason === 'action-error'
          ? 'action-error'
          : 'action-gated',
    method: bounded(plain(method), 40),
    category: bounded(plain(category ?? 'none'), 40),
    status: bounded(plain(outcome?.status ?? 'unknown'), 20),
    reason: bounded(plain(outcome?.reason ?? 'unknown'), 60),
    requestSent: outcome?.requestSent === true,
    position: tile ? `${tile.x},${tile.z},${tile.level}` : 'unknown',
    backpack: safely(() => backpackSummary(player)),
    recentMessages: safely(() => recentMessages(player)),
    dialogue: safely(() => dialogueSummary(player)),
    gate: gated ? 'blocked' : 'open',
    next: 'Outcome unknown. Review the state, then acknowledge to continue or change plan.',
  };
  // The monitor limits the escaped JSON, so shed the largest free-text fields until it fits.
  for (const field of ['recentMessages', 'backpack']) {
    if (JSON.stringify(report).length <= 1900) break;
    report[field] = 'omitted';
  }
  return report;
}
