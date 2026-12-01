/** Observes bounded Chromium startup output and exposes only safe categories and a loopback port. */
export function createChromiumOutputObserver() {
  let tail = '';
  return Object.freeze({
    /** Examines stderr incrementally, including lines split across chunks. */
    push(chunk) {
      tail = (tail + String(chunk)).slice(-32768);
    },
    /** Returns the DevTools port only when Chromium announces a loopback browser endpoint. */
    port() {
      const match = tail.match(
        /DevTools listening on ws:\/\/127\.0\.0\.1:(\d{1,5})\/devtools\/browser\/[A-Za-z0-9-]+/,
      );
      if (!match) return null;
      const port = Number(match[1]);
      return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
    },
    /** Classifies common startup errors without returning paths or raw process output. */
    failure() {
      if (
        /no usable sandbox|failed to move to new namespace|setuid sandbox|user namespaces.*(?:disabled|not permitted)|sandbox.*operation not permitted/i.test(
          tail,
        )
      )
        return 'CHROMIUM_SANDBOX_BLOCKED';
      if (
        /snap-confine|snap-update-ns|cannot communicate with (?:the )?snap daemon|snapd.*(?:unavailable|not running)/i.test(
          tail,
        )
      )
        return 'CHROMIUM_SNAP_UNAVAILABLE';
      if (/error while loading shared libraries/i.test(tail)) return 'CHROMIUM_MISSING_LIBRARY';
      if (
        /(?:failed|unable|cannot|could not) to (?:create|open|access).{0,80}(?:user data|profile|directory)/i.test(
          tail,
        )
      )
        return 'CHROMIUM_PROFILE_UNAVAILABLE';
      return null;
    },
  });
}
