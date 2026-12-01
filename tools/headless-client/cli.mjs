#!/usr/bin/env node
import { runBotCommand } from './bot-command.mjs';

process.exitCode = await runBotCommand(process.argv.slice(2), 'npm run bot --');
