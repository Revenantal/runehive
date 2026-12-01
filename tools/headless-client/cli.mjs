#!/usr/bin/env node
import { runFormalClient } from './run.mjs';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(
    'Usage: npm run bot -- [--monitor] [--walk]\nRuns one trusted script using the formal headless client: position observation, or with --walk one short nearby walk first.',
  );
} else if (
  args.some((arg) => arg !== '--monitor' && arg !== '--walk') ||
  new Set(args).size !== args.length
) {
  console.error('Usage: npm run bot -- [--monitor] [--walk]');
  process.exitCode = 2;
} else {
  try {
    await runFormalClient({
      monitorEnabled: args.includes('--monitor'),
      walk: args.includes('--walk'),
    });
  } catch {
    console.error('Bot session failed. Verify the server, account and configuration.');
    process.exitCode = 1;
  }
}
