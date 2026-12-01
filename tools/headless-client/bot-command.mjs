import { runFormalClient } from './run.mjs';
import { parseBotArguments } from './bot-arguments.mjs';

/** The text shown for `--help` and for invalid arguments. */
export const botUsage = (command) =>
  `Usage: ${command} [--monitor] [--dev-grants] [--idle | --walk | --walk-loop | --tree]`;

/** Runs the trusted bot from command-line arguments and returns an exit code. */
export async function runBotCommand(args, command, { run = runFormalClient } = {}) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(
      `${botUsage(command)}\nRuns a two-tile north-and-back walking loop by default, with a two-second pause after each arrival. Use --idle for observation only, --walk for one nearby walk, or --tree for one tree interaction. Add --monitor to open the Character Monitor on port 4310; anyone who can reach it can view and control the character. --dev-grants enables debug-only item grants using separate host credentials.`,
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
    await run(options);
    return 0;
  } catch {
    console.error('Bot session failed. Verify the server, account and configuration.');
    return 1;
  }
}
