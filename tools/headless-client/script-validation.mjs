import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import * as prettier from 'prettier';
import config from '../../eslint.config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scriptPath = path.join(root, 'tools/headless-client/scripts/generated-validation.mjs');
const maxBytes = 64 * 1024;
const scriptRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      entry: 'Export a named run function for the script host.',
      directive: 'Lint and formatting bypass directives are not allowed in scripts.',
    },
  },
  create(context) {
    return {
      Program(node) {
        const localFunctions = new Set();
        for (const item of node.body) {
          if (item.type === 'FunctionDeclaration' && item.id) localFunctions.add(item.id.name);
          if (item.type === 'VariableDeclaration' && item.kind === 'const') {
            for (const declaration of item.declarations)
              if (
                declaration.id.type === 'Identifier' &&
                ['ArrowFunctionExpression', 'FunctionExpression'].includes(declaration.init?.type)
              )
                localFunctions.add(declaration.id.name);
          }
        }
        const exported = node.body.some(
          (item) =>
            item.type === 'ExportNamedDeclaration' &&
            ((item.declaration?.type === 'FunctionDeclaration' &&
              item.declaration.id?.name === 'run') ||
              (item.declaration?.type === 'VariableDeclaration' &&
                item.declaration.declarations.some(
                  (d) =>
                    d.id.type === 'Identifier' &&
                    d.id.name === 'run' &&
                    ['ArrowFunctionExpression', 'FunctionExpression'].includes(d.init?.type),
                )) ||
              (!item.source &&
                item.specifiers.some(
                  (specifier) =>
                    specifier.exported?.name === 'run' &&
                    specifier.local?.type === 'Identifier' &&
                    localFunctions.has(specifier.local.name),
                ))),
        );
        if (!exported) context.report({ node, messageId: 'entry' });
        for (const comment of context.sourceCode.getAllComments())
          if (/^\s*(?:prettier-ignore|eslint-(?:disable|enable))/i.test(comment.value))
            context.report({ node: comment, messageId: 'directive' });
      },
    };
  },
};

/** Reads only the repository's trusted formatting options, never the script's configuration. */
async function formattingOptions() {
  const raw = JSON.parse(await readFile(path.join(root, '.prettierrc.json'), 'utf8'));
  return {
    parser: 'babel',
    singleQuote: raw.singleQuote,
    printWidth: raw.printWidth,
    trailingComma: raw.trailingComma,
  };
}

/** Formats bounded JavaScript text without executing it or writing any files. */
export async function formatScriptSource(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > maxBytes)
    throw new Error('SCRIPT_FILE_INVALID_OR_TOO_LARGE');
  return prettier.format(source, await formattingOptions());
}

/** Validates JavaScript text as data, without importing it or searching for its configuration. */
export async function validateScriptSource(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > maxBytes)
    return {
      ok: false,
      formatted: false,
      diagnostics: [{ message: 'Script exceeds the 64 KiB source limit.' }],
    };
  const eslint = new ESLint({
    overrideConfigFile: true,
    allowInlineConfig: false,
    overrideConfig: [
      ...config,
      {
        plugins: { runehive: { rules: { 'script-shape': scriptRule } } },
        rules: { 'runehive/script-shape': 'error' },
      },
    ],
  });
  const [lint] = await eslint.lintText(source, { filePath: scriptPath });
  if (!lint) throw new Error('SCRIPT_LINT_UNAVAILABLE');
  const diagnostics = lint.messages.map((item) => ({
    line: item.line,
    column: item.column,
    message: item.message,
    rule: item.ruleId,
  }));
  let formatted = false;
  try {
    formatted = await prettier.check(source, await formattingOptions());
  } catch {
    if (!diagnostics.length) diagnostics.push({ message: 'Unable to parse or format script.' });
  }
  return { ok: diagnostics.length === 0 && formatted, formatted, diagnostics };
}

/** Reads a bounded regular UTF-8 file; never imports or executes it. */
export async function readScriptSource(file) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes) throw new Error('SCRIPT_FILE_INVALID_OR_TOO_LARGE');
    const buffer = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const result = await handle.read(buffer, size, buffer.length - size, size);
      if (!result.bytesRead) break;
      size += result.bytesRead;
    }
    if (size > maxBytes) throw new Error('SCRIPT_FILE_INVALID_OR_TOO_LARGE');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      buffer.subarray(0, size),
    );
  } finally {
    await handle.close();
  }
}

/** Validates one script file or prints formatted source without executing it. */
export async function runScriptValidation(
  args,
  { output = process.stdout, errors = process.stderr } = {},
) {
  if (args.length !== 2 || !['validate', 'format'].includes(args[0]) || args[1].startsWith('-')) {
    errors.write('Usage: runehive script <validate|format> <file>\n');
    return 2;
  }
  try {
    const source = await readScriptSource(args[1]);
    if (args[0] === 'format') {
      output.write(await formatScriptSource(source));
      return 0;
    }
    const result = await validateScriptSource(source);
    for (const item of result.diagnostics) {
      const where = item.line ? `${item.line}:${item.column ?? 1}: ` : '';
      errors.write(`${where}${item.message}${item.rule ? ` (${item.rule})` : ''}\n`);
    }
    if (!result.formatted)
      errors.write('Script is not Prettier-formatted or could not be formatted.\n');
    if (!result.ok) return 1;
    output.write('Script passes lint and formatting validation. This is not a security sandbox.\n');
    return 0;
  } catch {
    errors.write('Script validation unavailable or file unreadable.\n');
    return 1;
  }
}
