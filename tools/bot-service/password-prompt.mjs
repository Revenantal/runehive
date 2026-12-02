/** Reads a game password from a terminal without echoing its contents. */
export function promptPassword({ input = process.stdin, output = process.stderr } = {}) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function')
    throw new Error('PASSWORD_TERMINAL_REQUIRED');
  return new Promise((resolve, reject) => {
    const previousRaw = input.isRaw === true;
    const bytes = [];
    let done = false;
    /** Restores terminal state and clears the temporary password bytes. */
    function finish(error) {
      if (done) return;
      done = true;
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('error', onEnd);
      try {
        input.setRawMode(previousRaw);
      } catch {
        error = 'PASSWORD_PROMPT_UNAVAILABLE';
      }
      input.pause();
      output.write('\n');
      const password = error ? null : Buffer.from(bytes).toString('ascii');
      bytes.fill(0);
      if (error) reject(new Error(error));
      else resolve(password);
    }
    /** Treats interruption and terminal closure as cancellation. */
    function onEnd() {
      finish('PASSWORD_PROMPT_CANCELLED');
    }
    /** Handles terminal input without echoing characters. */
    function onData(chunk) {
      for (const byte of Buffer.from(chunk)) {
        if (byte === 3 || byte === 4 || byte === 26) return onEnd();
        if (byte === 13 || byte === 10) {
          if (bytes.length === 0) return finish('INVALID_PASSWORD');
          return finish();
        }
        if (byte === 8 || byte === 127) bytes.pop();
        else if (byte >= 32 && byte <= 126 && bytes.length < 20) bytes.push(byte);
        else return finish('INVALID_PASSWORD');
      }
    }
    output.write('Password: ');
    try {
      input.setRawMode(true);
      input.on('data', onData);
      input.once('end', onEnd);
      input.once('error', onEnd);
      input.resume();
    } catch {
      finish('PASSWORD_PROMPT_UNAVAILABLE');
    }
  });
}
