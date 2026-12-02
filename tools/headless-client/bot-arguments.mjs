import { scriptNames } from './script-catalogue.mjs';

/** Flags that do not take a value. */
const BOOL_FLAGS = new Set(['--monitor', '--dev', '--debug', '--dev-grants']);

/** Parses the trusted bot script selection without starting a game session. */
export function parseBotArguments(args) {
  const scriptIdx = args.indexOf('--script');
  const scriptName = scriptIdx !== -1 ? (args[scriptIdx + 1] ?? '') : 'general/idle.mjs';

  // Every arg must be a known boolean flag or be the value slot after --script.
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--script') {
      i++; // consumed as the value slot; validated below
    } else if (!BOOL_FLAGS.has(arg)) {
      throw new Error('INVALID_BOT_ARGUMENTS');
    }
  }

  // No duplicate flags (boolean or --script).
  const flags = args.filter((a) => a.startsWith('--'));
  if (new Set(flags).size !== flags.length) throw new Error('INVALID_BOT_ARGUMENTS');

  if (!scriptNames.includes(scriptName)) throw new Error('INVALID_BOT_ARGUMENTS');

  const monitorEnabled = args.includes('--monitor') || args.includes('--dev');
  const debugEnabled = args.includes('--debug');
  if (debugEnabled && !monitorEnabled) throw new Error('INVALID_BOT_ARGUMENTS');
  if (args.includes('--dev') && args.includes('--monitor'))
    throw new Error('INVALID_BOT_ARGUMENTS');

  return {
    monitorEnabled,
    debugEnabled,
    devGrants: args.includes('--dev-grants'),
    script: scriptName,
  };
}
