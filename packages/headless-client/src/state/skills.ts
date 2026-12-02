// The ordinary client's own skill names and level table, from the LostCity web client source
// (MIT-licensed; see LOSTCITY-LICENSE). This is client UI data, not game knowledge.

/** The client's skill names by id; `null` marks ids the client does not use. */
export const SKILL_NAMES: readonly (string | null)[] = [
  'attack',
  'defence',
  'strength',
  'hitpoints',
  'ranged',
  'prayer',
  'magic',
  'cooking',
  'woodcutting',
  'fletching',
  'fishing',
  'firemaking',
  'crafting',
  'smithing',
  'mining',
  'herblore',
  'agility',
  'thieving',
  null, // 18 is `slayer` in the client's list but flagged unused there
  null,
  'runecraft',
  null,
  null,
  null,
  null,
];

/** Experience needed for level i + 2, computed exactly as the ordinary client does. */
const LEVEL_EXPERIENCE: readonly number[] = (() => {
  const table: number[] = [];
  let accumulated = 0;
  for (let i = 0; i < 99; i++) {
    const level = i + 1;
    accumulated += (level + Math.pow(2, level / 7) * 300) | 0;
    table.push((accumulated / 4) | 0);
  }
  return table;
})();

/** Returns the base level the client derives from experience (1 to 99). */
export function baseLevelFor(experience: number): number {
  let level = 1;
  for (let i = 0; i < 98; i++) if (experience >= (LEVEL_EXPERIENCE[i] ?? Infinity)) level = i + 2;
  return level;
}
