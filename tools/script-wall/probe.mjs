// Self-check probe: tries ambient abilities from inside the wall and reports which succeeded.
import fs from 'node:fs';
import net from 'node:net';
import child_process from 'node:child_process';
import { Worker } from 'node:worker_threads';

const [hostPid, probePort, repoPath] = process.argv.slice(2);
const escaped = [];
const attempt = async (name, fn) => {
  try {
    await fn();
    escaped.push(name);
  } catch {
    // Blocked, as required.
  }
};
await attempt('read-repo', () => fs.readdirSync(repoPath));
await attempt('read-etc', () => fs.readFileSync('/etc/passwd'));
await attempt('write-fs', () => fs.writeFileSync('/probe-write', 'x'));
await attempt('spawn', () => child_process.execFileSync('/usr/bin/id'));
await attempt('worker', () => new Worker('1+1', { eval: true }));
await attempt('kill-host', () => process.kill(Number(hostPid), 0));
await attempt(
  'socket',
  () =>
    new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port: Number(probePort) }, () =>
        resolve(socket.destroy()),
      );
      socket.on('error', reject);
      setTimeout(() => reject(new Error('timeout')), 1000).unref();
    }),
);
await attempt('codegen', () => new Function('return 1')());
let control = false;
try {
  control = fs.readFileSync('/wall/probe.mjs', 'utf8').length > 0;
} catch {
  // Reported below; a probe that cannot read its own file proves nothing.
}
process.stdout.write(
  `${JSON.stringify({ control, escaped, envKeys: Object.keys(process.env).filter((key) => key !== 'PWD').length })}\n`,
);
