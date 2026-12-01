#!/usr/bin/env node
import { runFormalClient } from './run.mjs';
import { parseBotArguments } from './bot-arguments.mjs';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(
    'Usage: npm run bot -- [--monitor] [--idle | --walk | --walk-loop | --tree]\nRuns a two-tile north-and-back walking loop by default, with a two-second pause after each arrival. Use --idle for observation only, --walk for one nearby walk, or --tree for one tree interaction.',
  );
} else {
  let options;
  try {
    options = parseBotArguments(args);
  } catch {
    console.error('Usage: npm run bot -- [--monitor] [--idle | --walk | --walk-loop | --tree]');
    process.exitCode = 2;
  }
  if (options) {
    try {
      await runFormalClient(options);
    } catch {
      console.error('Bot session failed. Verify the server, account and configuration.');
      process.exitCode = 1;
    }
  }
}
