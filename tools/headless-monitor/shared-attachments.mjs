import { createRunRegistry } from './run-registry.mjs';
import { createRemoteReplay } from './remote-replay.mjs';

const allowedUpdates = new Set([
  'setSession',
  'setPosition',
  'setStep',
  'setScript',
  'setDebug',
  'setEventScripts',
  'markDevGrant',
  'event',
]);

/** Owns independent monitor publishers and rekeyed replay for multiple worker runs. */
export function createSharedAttachments(monitor) {
  const registry = createRunRegistry();
  const attachments = new Set();
  let closed = false;
  return {
    /** Attaches one generation without allowing delayed messages to reach another. */
    async attach({
      id,
      run,
      label,
      script,
      scriptChoices = [],
      debugEnabled = false,
      devGrantsEnabled = false,
    }) {
      if (closed) throw new Error('MONITOR_CLOSED');
      const replay = createRemoteReplay();
      const resource = { publisher: null, replay, coreRun: null };
      const guard = registry.attach(id, run, resource);
      let finish;
      const lifetime = new Promise((resolve) => {
        finish = resolve;
      });
      let resolveReady;
      let rejectReady;
      const ready = new Promise((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      const task = monitor.runCharacter(
        { id, label, routeKey: run, script, scriptChoices, debugEnabled, devGrantsEnabled },
        async (publisher) => {
          resource.publisher = publisher;
          resource.coreRun =
            monitor.snapshot().characters.find((character) => character.id === id)?.run ?? null;
          resolveReady();
          await lifetime;
        },
      );
      task.catch(rejectReady);
      try {
        await ready;
      } catch (error) {
        guard.detach();
        throw error;
      }
      if (closed || !guard.current()) {
        guard.detach();
        finish();
        await task;
        throw new Error('MONITOR_CLOSED');
      }
      const attachment = {
        id,
        run,
        coreRun: resource.coreRun,
        /** Publishes only permitted state for this exact still-active run. */
        update(method, value) {
          if (!guard.current() || !allowedUpdates.has(method)) return false;
          try {
            resource.publisher[method](value);
            return true;
          } catch {
            return false;
          }
        },
        /** Invalidates the renderer after worker replay or monitor IPC is lost. */
        unavailable() {
          if (!guard.current()) return;
          replay.invalidate();
          try {
            resource.publisher.setRendererUnavailable();
          } catch {
            /* The run may already be closing. */
          }
        },
        /** Marks the live session active only when its complete replay is available. */
        connected() {
          if (!guard.current()) return false;
          try {
            resource.publisher.setSession('active');
            if (replay.status() === 'recording') resource.publisher.setViewerAvailable();
            else resource.publisher.setRendererUnavailable();
            return true;
          } catch {
            return false;
          }
        },
        /** Accepts an ordered rekeyed frame for this run only. */
        receiveReplay(message) {
          if (!guard.current()) return false;
          const accepted = replay.receive(message);
          if (!accepted) {
            try {
              resource.publisher.setRendererUnavailable();
            } catch {
              return false;
            }
          }
          return accepted;
        },
        /** Detaches this generation and keeps its stopped record in the monitor. */
        async detach() {
          if (!guard.detach()) return;
          attachments.delete(attachment);
          replay.invalidate();
          finish();
          await task;
        },
      };
      attachments.add(attachment);
      return Object.freeze(attachment);
    },
    /** Returns replay only when both bot ID and generation still match. */
    replay(id, run) {
      return registry.resolve(id, run)?.replay ?? null;
    },
    /** Detaches all runs before the service closes the shared monitor. */
    async close() {
      if (closed) return;
      closed = true;
      await Promise.all([...attachments].map((attachment) => attachment.detach()));
      registry.close();
    },
  };
}
