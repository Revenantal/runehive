/** Runs a bot with an optional observer, without making observation a prerequisite. */
export async function withOptionalMonitor({ enabled, start, run, onError }) {
  let monitor;
  if (enabled) {
    try {
      monitor = await start();
    } catch {
      onError('start');
    }
  }
  try {
    return await run(monitor);
  } finally {
    if (monitor) {
      try {
        await monitor.stop();
      } catch {
        onError('stop');
      }
    }
  }
}
