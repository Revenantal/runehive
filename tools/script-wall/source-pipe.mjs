/** Sends the validated source to bwrap and fails closed if the pipe cannot deliver it. */
export function sendSource(pipe, source, fail) {
  let finished = false;
  let failed = false;
  const failOnce = () => {
    if (failed) return;
    failed = true;
    fail();
  };
  pipe.once('finish', () => {
    finished = true;
  });
  pipe.once('error', failOnce);
  pipe.once('close', () => {
    if (!finished) failOnce();
  });
  try {
    pipe.end(source);
  } catch {
    pipe.destroy();
    failOnce();
  }
}
