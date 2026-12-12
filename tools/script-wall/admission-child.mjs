import { readScriptSource, validateScriptSource } from '../headless-client/script-validation.mjs';

try {
  const source = await readScriptSource(process.argv[2]);
  const validation = await validateScriptSource(source);
  if (!validation.ok) process.stdout.write(JSON.stringify({ ok: false }));
  else
    process.stdout.write(
      JSON.stringify({ ok: true, source: Buffer.from(source, 'utf8').toString('base64') }),
    );
} catch {
  process.stdout.write(JSON.stringify({ ok: false }));
}
