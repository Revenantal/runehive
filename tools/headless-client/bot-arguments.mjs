/** Parses the trusted bot script selection without starting a game session. */
export function parseBotArguments(args) {
  const scripts = ['--idle', '--walk', '--walk-loop', '--tree'];
  if (
    args.some((arg) => arg !== '--monitor' && arg !== '--dev-grants' && !scripts.includes(arg)) ||
    new Set(args).size !== args.length ||
    scripts.filter((arg) => args.includes(arg)).length > 1
  )
    throw new Error('INVALID_BOT_ARGUMENTS');
  return {
    monitorEnabled: args.includes('--monitor'),
    devGrants: args.includes('--dev-grants'),
    walk: args.includes('--walk'),
    walkLoop: args.includes('--walk-loop') || !scripts.some((arg) => args.includes(arg)),
    tree: args.includes('--tree'),
  };
}
