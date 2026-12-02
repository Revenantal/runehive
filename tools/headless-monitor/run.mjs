#!/usr/bin/env node
import { runFormalClient } from '../headless-client/run.mjs';
import { loadBotEnvironment } from '../headless-client/bot-command.mjs';

try {
  loadBotEnvironment();
  await runFormalClient({ monitorEnabled: true, walkLoop: true });
} catch {
  console.error('Bot session failed. Verify the server, account and configuration.');
  process.exitCode = 1;
}
