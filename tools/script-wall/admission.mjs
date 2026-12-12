import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const childPath = fileURLToPath(new URL('./admission-child.mjs', import.meta.url));
const maxSourceBytes = 64 * 1024;
const maxOutputBytes = 90 * 1024;
const admissionDeadlineMs = 15000;
// Validation loads ESLint and Prettier and needs more address space than the sealed runner.
const addressSpaceBytes = 3 * 1024 * 1024 * 1024;

/** Reads and validates source in a disposable process, returning only a bounded snapshot. */
export async function admitScript(
  scriptPath,
  signal,
  { launch = spawn, deadlineMs = admissionDeadlineMs } = {},
) {
  if (signal?.aborted) throw new Error('SCRIPT_ADMISSION_CANCELLED');
  let child;
  try {
    child = launch(
      '/usr/bin/prlimit',
      [`--as=${addressSpaceBytes}`, '--', process.execPath, childPath, scriptPath],
      { stdio: ['ignore', 'pipe', 'ignore'], env: {} },
    );
  } catch {
    throw new Error('SCRIPT_ADMISSION_FAILED');
  }
  return new Promise((resolve, reject) => {
    let error;
    let size = 0;
    const chunks = [];
    const stop = (reason) => {
      error ??= reason;
      child.kill('SIGKILL');
    };
    const abort = () => stop('SCRIPT_ADMISSION_CANCELLED');
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => stop('SCRIPT_ADMISSION_TIMEOUT'), deadlineMs);
    child.on('error', () => stop('SCRIPT_ADMISSION_FAILED'));
    child.stdout.on('error', () => stop('SCRIPT_ADMISSION_FAILED'));
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxOutputBytes) return stop('SCRIPT_ADMISSION_FAILED');
      chunks.push(chunk);
    });
    child.once('close', (code, termination) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) return reject(new Error(error));
      if (code !== 0 || termination) return reject(new Error('SCRIPT_ADMISSION_FAILED'));
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (result?.ok === false && Object.keys(result).join(',') === 'ok')
          return reject(new Error('SCRIPT_VALIDATION_FAILED'));
        if (
          !result ||
          result.ok !== true ||
          Object.keys(result).sort().join(',') !== 'ok,source' ||
          typeof result.source !== 'string' ||
          result.source.length > Math.ceil(maxSourceBytes / 3) * 4 ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(result.source)
        )
          throw new Error();
        const source = Buffer.from(result.source, 'base64');
        if (source.length > maxSourceBytes || source.toString('base64') !== result.source)
          throw new Error();
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source);
        if (!Buffer.from(text, 'utf8').equals(source)) throw new Error();
        resolve(source);
      } catch {
        reject(new Error('SCRIPT_ADMISSION_FAILED'));
      }
    });
  });
}
