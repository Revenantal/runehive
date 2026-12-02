import { runFormalClient } from './run.mjs';
import { parseBotArguments } from './bot-arguments.mjs';

/** The text shown for `--help` and for invalid arguments. */
export const botUsage = (command) =>
  `Usage: ${command} [--monitor] [--dev] [--debug] [--dev-grants] [--idle | --walk | --walk-loop | --tree | --harass-hans]`;

/** Loads an optional local env file without overriding exported environment variables. */
export function loadBotEnvironment() {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

/** Runs the trusted bot from command-line arguments and returns an exit code. */
export async function runBotCommand(args, command, { run = runFormalClient } = {}) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(
      `${botUsage(command)}\nRuns a two-tile walk-and-back loop (north, or south near a zone edge) by default, with a two-second pause after each arrival. Use --idle for observation only, --walk for one nearby walk, --tree for one tree interaction, or --harass-hans to stand still and talk to Hans whenever he is in range, every ten seconds. Add --dev (or --monitor) to open the Character Monitor on port 4310; anyone who can reach it can view and control the character. --debug enables opt-in line tracing and exposes bounded script variables to monitor viewers; it can slow scripts considerably and requires the monitor. --dev-grants separately enables debug-only item grants using separate host credentials.`,
    );
    return 0;
  }
  let options;
  try {
    options = parseBotArguments(args);
  } catch {
    console.error(botUsage(command));
    return 2;
  }
  try {
    if (run === runFormalClient) loadBotEnvironment();
    await run(options);
    return 0;
  } catch {
    console.error('Bot session failed. Verify the server, account and configuration.');
    return 1;
  }
}
