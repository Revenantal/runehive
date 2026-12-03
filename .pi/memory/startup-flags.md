# Bot service start-up flags

The owner wants the bot service started with the monitor, debug mode and the dev tools (item grants) every time: `bot-service start --dev --debug --dev-grants` (use `RUNEHIVE_EXPERIMENT_HOST=devserver.local`). "Dev tools" means `--dev-grants`, which needs `RUNEHIVE_DEV_ACCOUNT` and `RUNEHIVE_DEV_PASSWORD` in `.env`. Runs started with grants are marked as not clean evidence, so say so when reporting results.
