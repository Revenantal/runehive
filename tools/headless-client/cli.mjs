#!/usr/bin/env node
import { runFormalClient } from './run.mjs';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(
    'Usage: npm run bot -- [--monitor]\nRuns one trusted position-observation script using the formal headless client.',
  );
} else if (
  args.some((arg) => arg !== '--monitor') ||
  args.filter((arg) => arg === '--monitor').length > 1
) {
  console.error('Usage: npm run bot -- [--monitor]');
  process.exitCode = 2;
} else {
  try {
    await runFormalClient({ monitorEnabled: args.includes('--monitor') });
  } catch {
    console.error('Bot session failed. Verify the server, account and configuration.');
    process.exitCode = 1;
  }
}
