/** Parses the trusted bot script selection without starting a game session. */
export function parseBotArguments(args) {
  const scripts = ['--idle', '--walk', '--walk-loop', '--tree', '--harass-hans'];
  if (
    args.some(
      (arg) =>
        !['--monitor', '--dev', '--debug', '--dev-grants'].includes(arg) && !scripts.includes(arg),
    ) ||
    new Set(args).size !== args.length ||
    (args.includes('--dev') && args.includes('--monitor')) ||
    (args.includes('--debug') && !args.includes('--dev') && !args.includes('--monitor')) ||
    scripts.filter((arg) => args.includes(arg)).length > 1
  )
    throw new Error('INVALID_BOT_ARGUMENTS');
  return {
    monitorEnabled: args.includes('--monitor') || args.includes('--dev'),
    debugEnabled: args.includes('--debug'),
    devGrants: args.includes('--dev-grants'),
    walk: args.includes('--walk'),
    walkLoop: args.includes('--walk-loop') || !scripts.some((arg) => args.includes(arg)),
    tree: args.includes('--tree'),
    harassHans: args.includes('--harass-hans'),
  };
}
