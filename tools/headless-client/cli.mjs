#!/usr/bin/env node
import { runFormalClient } from './run.mjs';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(
    'Usage: npm run bot -- [--monitor] [--walk | --tree]\nRuns one trusted script using the formal headless client: position observation, with --walk one short nearby walk first, or with --tree one chop attempt on a nearby tree.',
  );
} else if (
  args.some((arg) => arg !== '--monitor' && arg !== '--walk' && arg !== '--tree') ||
  new Set(args).size !== args.length ||
  (args.includes('--walk') && args.includes('--tree'))
) {
  console.error('Usage: npm run bot -- [--monitor] [--walk | --tree]');
  process.exitCode = 2;
} else {
  try {
    await runFormalClient({
      monitorEnabled: args.includes('--monitor'),
      walk: args.includes('--walk'),
      tree: args.includes('--tree'),
    });
  } catch {
    console.error('Bot session failed. Verify the server, account and configuration.');
    process.exitCode = 1;
  }
}
