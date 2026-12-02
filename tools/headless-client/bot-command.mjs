import { runFormalClient } from './run.mjs';
import { parseBotArguments } from './bot-arguments.mjs';

/** The text shown for `--help` and for invalid arguments. */
export const botUsage = (command) =>
  `Usage: ${command} [--monitor] [--dev] [--debug] [--dev-grants] [--script <name>]`;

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
      `${botUsage(command)}\nRuns the idle script by default. Use --script <name> to start a specific committed sample (e.g. --script walk-loop.mjs, --script solve-box.mjs). Add --dev (or --monitor) to open the Character Monitor on port 4310; anyone who can reach it can view and control the character and switch scripts from the picker. --debug enables opt-in line tracing and exposes bounded script variables to monitor viewers; it can slow scripts considerably and requires the monitor. --dev-grants separately enables debug-only item grants using separate host credentials.`,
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
