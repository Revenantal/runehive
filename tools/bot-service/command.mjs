import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promptPassword } from './password-prompt.mjs';
import { sendControlRequest } from './control-client.mjs';
import { listAccounts, removeAccount, saveAccount, storedPassword } from './accounts.mjs';

const servicePath = fileURLToPath(new URL('./service-process.mjs', import.meta.url));
const usage = `Usage: runehive bot-service start [--monitor | --dev] [--debug] [--dev-grants] | stop | status
       runehive bot-service bot start <name> | stop <name> | restart <name> | list
       runehive bot-service bot recover <name> | evidence <name> | acknowledge <name> --confirm-uncertain
       runehive bot-service account add <name> | remove <name> | list`;

/** Starts the background service and waits for its private endpoint. */
async function spawnService(
  stateDirectory,
  { monitor, debug, devGrants, devAccount, devPassword, root },
) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/password|secret|credential|token|key/i.test(key),
    ),
  );
  const child = fork(servicePath, [], {
    env,
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => finish(false), 10000);
    /** Releases the launcher only after readiness or a bounded failure. */
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!ok) {
        child.kill('SIGTERM');
        reject(new Error('SERVICE_START_FAILED'));
      } else {
        child.unref();
        resolve();
      }
    }
    child.once('error', () => finish(false));
    child.once('exit', () => finish(false));
    child.once('message', (message) => finish(message?.ok === true));
    child.send(
      { stateDirectory, monitor, debug, devGrants, devAccount, devPassword, root },
      (error) => {
        if (error) finish(false);
      },
    );
  });
}

/** Runs one bot-service command without exposing credentials in arguments or logs. */
export async function runBotServiceCommand(
  args,
  { root, input = process.stdin, output = process.stdout, errors = process.stderr } = {},
) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    output.write(`${usage}\n`);
    return 0;
  }
  // Unix sockets are unsupported on some mounted workspace filesystems (e.g. virtiofs),
  // so the private endpoint lives in a per-user, per-checkout directory under the runtime/temp dir.
  const stateDirectory = path.join(
    process.env.XDG_RUNTIME_DIR || os.tmpdir(),
    `runehive-${process.getuid?.() ?? 'user'}-${createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 8)}`,
  );
  const socketPath = path.join(stateDirectory, 'bot-service', 'control.sock');
  try {
    if (args[0] === 'start') {
      const flags = args.slice(1);
      if (
        flags.some((flag) => !['--monitor', '--dev', '--debug', '--dev-grants'].includes(flag)) ||
        new Set(flags).size !== flags.length ||
        (flags.includes('--monitor') && flags.includes('--dev')) ||
        ((flags.includes('--debug') || flags.includes('--dev-grants')) &&
          !flags.includes('--monitor') &&
          !flags.includes('--dev'))
      ) {
        errors.write(`${usage}\n`);
        return 2;
      }
      try {
        process.loadEnvFile(path.join(root, '.env'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
      const monitor = flags.includes('--monitor') || flags.includes('--dev');
      const devGrants = flags.includes('--dev-grants');
      const devAccount = process.env.RUNEHIVE_DEV_ACCOUNT;
      const devPassword = process.env.RUNEHIVE_DEV_PASSWORD;
      if (devGrants && (!devAccount || !devPassword)) {
        errors.write(
          '--dev-grants needs RUNEHIVE_DEV_ACCOUNT and RUNEHIVE_DEV_PASSWORD in .env.\n',
        );
        return 1;
      }
      // The dev credentials reach the service only over its private start message, never its environment.
      await spawnService(stateDirectory, {
        monitor,
        root: path.resolve(root),
        debug: flags.includes('--debug'),
        devGrants,
        devAccount: devGrants ? devAccount : undefined,
        devPassword: devGrants ? devPassword : undefined,
      });
      const state = await sendControlRequest(socketPath, { version: 1, command: 'status' });
      output.write('Bot service started.\n');
      if (monitor && state.monitor === 'running')
        output.write(
          `Character Monitor: ${state.monitorUrl}. Anyone who can reach it can view and control characters; it has no authentication or encryption.\n`,
        );
      else if (monitor)
        errors.write('Character Monitor unavailable; bot service remains running.\n');
      return 0;
    }
    if (args[0] === 'account') {
      if (args.length === 2 && args[1] === 'list') {
        const names = listAccounts(root);
        output.write(names.length ? `${names.join('\n')}\n` : 'No stored accounts.\n');
        return 0;
      }
      if (args.length === 3 && args[1] === 'add') {
        saveAccount(root, args[2], await promptPassword({ input, output: errors }));
        output.write(`Stored account ${args[2]}.\n`);
        return 0;
      }
      if (args.length === 3 && args[1] === 'remove') {
        output.write(removeAccount(root, args[2]) ? `Removed ${args[2]}.\n` : 'No such account.\n');
        return 0;
      }
      errors.write(`${usage}\n`);
      return 2;
    }
    if (args.length === 3 && args[0] === 'bot' && args[1] === 'recover') {
      const password = storedPassword(root, args[2]);
      if (password === undefined) {
        errors.write('Recovery needs a stored account; add one with account add.\n');
        return 1;
      }
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await sleep(15000);
        const started = await sendControlRequest(socketPath, {
          version: 1,
          command: 'bot-recover',
          name: args[2],
          password,
        });
        if (!started?.ok) {
          errors.write(
            `Recovery refused: ${typeof started?.error === 'string' && /^[A-Z_]+$/.test(started.error) ? started.error : 'UNKNOWN'}.\n`,
          );
          return 1;
        }
        for (let poll = 0; poll < 35; poll++) {
          await sleep(1000);
          const list = await sendControlRequest(socketPath, { version: 1, command: 'list' });
          const bot = list?.bots?.find((item) => item.run === started.bot.run);
          if (bot?.state === 'running') {
            output.write(
              'Read-only recovery connected for up to 60 seconds. Inspect the monitor; prior action outcomes remain unknown.\n',
            );
            return 0;
          }
          if (
            bot?.state === 'failed' ||
            bot?.state === 'recovery-required' ||
            bot?.state === 'stopped'
          )
            break;
          if (poll === 34) {
            errors.write(
              'Recovery is still starting; no additional attempt was made. Check bot list.\n',
            );
            return 1;
          }
        }
      }
      errors.write('Recovery attempts exhausted. The original uncertainty remains.\n');
      return 1;
    }
    if (args.length === 3 && args[0] === 'bot' && args[1] === 'restart') {
      const password = storedPassword(root, args[2]);
      if (password === undefined) {
        errors.write('Restart needs a stored account; add one with account add.\n');
        return 1;
      }
      const stopped = await sendControlRequest(socketPath, {
        version: 1,
        command: 'bot-stop',
        name: args[2],
      });
      if (!stopped?.ok) throw new Error('INVALID_CONTROL_REQUEST');
      output.write(`${stopped.bot.name}: ${stopped.bot.state} (logout: ${stopped.bot.logout})\n`);
      if (stopped.bot.logout !== 'closed') {
        errors.write(
          'Logout was not confirmed, so the bot was not restarted. Check the character first.\n',
        );
        return 1;
      }
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      // The server can keep a just-logged-out character online briefly, which refuses an immediate login.
      for (let attempt = 0; attempt < 3; attempt++) {
        await sleep(attempt === 0 ? 8000 : 15000);
        let started = await sendControlRequest(socketPath, {
          version: 1,
          command: 'bot-start',
          name: args[2],
          password,
        });
        for (
          let wait = 0;
          !started?.ok && started?.error === 'LOGIN_RATE_LIMITED' && wait < 5;
          wait++
        ) {
          await sleep(2100);
          started = await sendControlRequest(socketPath, {
            version: 1,
            command: 'bot-start',
            name: args[2],
            password,
          });
        }
        if (!started?.ok) break;
        for (let poll = 0; poll < 30; poll++) {
          await sleep(1000);
          const list = await sendControlRequest(socketPath, { version: 1, command: 'list' });
          const bot = list?.bots?.find((item) => item.name.toLowerCase() === args[2].toLowerCase());
          if (bot?.state === 'running' || bot?.state === 'failed') {
            if (bot.state === 'running') {
              output.write(`${bot.name}: running (logout: ${bot.logout})\n`);
              return 0;
            }
            break;
          }
        }
      }
      errors.write('Bot service request failed: the bot could not be restarted.\n');
      return 1;
    }
    let request;
    if (args.length === 1 && args[0] === 'status') request = { version: 1, command: 'status' };
    else if (args.length === 1 && args[0] === 'stop')
      request = { version: 1, command: 'service-stop' };
    else if (args.length === 2 && args[0] === 'bot' && args[1] === 'list')
      request = { version: 1, command: 'list' };
    else if (args.length === 3 && args[0] === 'bot' && args[1] === 'stop')
      request = { version: 1, command: 'bot-stop', name: args[2] };
    else if (args.length === 3 && args[0] === 'bot' && args[1] === 'evidence')
      request = { version: 1, command: 'bot-evidence', name: args[2] };
    else if (
      args.length === 4 &&
      args[0] === 'bot' &&
      args[1] === 'acknowledge' &&
      args[3] === '--confirm-uncertain'
    )
      request = { version: 1, command: 'bot-acknowledge', name: args[2] };
    else if (args.length === 3 && args[0] === 'bot' && args[1] === 'start') {
      const status = await sendControlRequest(socketPath, { version: 1, command: 'status' });
      if (!status?.ok || status.state !== 'running') throw new Error('SERVICE_UNAVAILABLE');
      const password =
        storedPassword(root, args[2]) ?? (await promptPassword({ input, output: errors }));
      request = { version: 1, command: 'bot-start', name: args[2], password };
    } else {
      errors.write(`${usage}\n`);
      return 2;
    }
    const result = await sendControlRequest(socketPath, request);
    if (!result?.ok) {
      errors.write(
        `Bot service request failed: ${typeof result?.error === 'string' && /^[A-Z_]+$/.test(result.error) ? result.error : 'UNKNOWN'}.\n`,
      );
      return 1;
    }
    if (request.command === 'bot-evidence') {
      output.write(`${JSON.stringify(result.evidence, null, 2)}\n`);
      return 0;
    }
    if (request.command === 'bot-acknowledge') {
      output.write(
        `${result.bot.name}: uncertainty acknowledged and archived; the previous action and logout outcomes remain unknown.\n`,
      );
      return 0;
    }
    if (result.bots)
      for (const bot of result.bots)
        output.write(`${bot.name}: ${bot.state} (logout: ${bot.logout})\n`);
    else if (result.bot)
      output.write(`${result.bot.name}: ${result.bot.state} (logout: ${result.bot.logout})\n`);
    else
      output.write(
        `Bot service: ${result.state ?? 'stopped'}${result.monitor ? `; monitor: ${result.monitor}${result.monitorUrl ? ` (${result.monitorUrl})` : ''}` : ''}.\n`,
      );
    return 0;
  } catch (error) {
    const known = [
      'PASSWORD_TERMINAL_REQUIRED',
      'PASSWORD_PROMPT_CANCELLED',
      'PASSWORD_PROMPT_UNAVAILABLE',
      'INVALID_PASSWORD',
      'UNSUPPORTED_ACCOUNT_NAME',
      'UNSAFE_ACCOUNT_FILE',
      'INVALID_ACCOUNT_FILE',
      'INVALID_CONTROL_REQUEST',
    ];
    errors.write(
      `Bot service unavailable or request failed${known.includes(error.message) ? `: ${error.message}` : ''}.\n`,
    );
    return 1;
  }
}
