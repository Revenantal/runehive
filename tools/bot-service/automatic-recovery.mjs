/** Coordinates short-lived, memory-only credentials for bounded read-only reconnects. */
export function createAutomaticRecovery({
  start,
  schedule = setTimeout,
  unschedule = clearTimeout,
}) {
  const jobs = new Map();
  let closed = false;
  /** Applies the same account normalization as the bot manager. */
  function key(name) {
    return name.toLowerCase().replaceAll('_', ' ');
  }
  /** Cancels one account's timer and drops its credential. */
  function cancel(name) {
    const job = jobs.get(key(name));
    if (!job) return;
    if (job.timer) unschedule(job.timer);
    jobs.delete(key(name));
  }
  /** Schedules another observation-only attempt, if this job is still current. */
  function queue(job, delay) {
    if (closed || jobs.get(job.key) !== job || job.attempts >= 3) {
      cancel(job.name);
      return;
    }
    job.timer = schedule(async () => {
      job.timer = null;
      if (closed || jobs.get(job.key) !== job) return;
      job.attempts++;
      try {
        const bot = await start(
          { version: 1, command: 'bot-recover', name: job.name, password: job.password },
          () => !closed && jobs.get(job.key) === job,
          (bot) => {
            if (!closed && jobs.get(job.key) === job) job.run = bot.run;
          },
        );
        if (!closed && jobs.get(job.key) === job) job.run = bot.run;
      } catch {
        if (!closed && jobs.get(job.key) === job) queue(job, 15000);
      }
    }, delay);
    job.timer?.unref?.();
  }
  return Object.freeze({
    /** Tracks only an active ordinary run; credentials never enter status or storage. */
    track(name, password, run) {
      cancel(name);
      if (!closed)
        jobs.set(key(name), { key: key(name), name, password, run, attempts: 0, timer: null });
    },
    /** Reacts only to the generation belonging to the current account job. */
    onExit(bot, { connected, stopping, recovery }) {
      const job = jobs.get(key(bot.name));
      if (!job || job.run !== bot.run) return;
      if (
        closed ||
        stopping ||
        (!recovery && (!connected || bot.logout === 'closed')) ||
        (recovery && connected)
      ) {
        cancel(bot.name);
        return;
      }
      queue(job, recovery ? 15000 : 11000);
    },
    cancel,
    /** Cancels every scheduled attempt before service shutdown. */
    close() {
      closed = true;
      for (const job of [...jobs.values()]) cancel(job.name);
    },
  });
}
