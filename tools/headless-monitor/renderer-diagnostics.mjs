const explanations = Object.freeze({
  CHROMIUM_NOT_FOUND: 'Chromium executable not found on PATH',
  CHROMIUM_NOT_EXECUTABLE: 'Chromium executable is not permitted to run',
  CHROMIUM_START_FAILED: 'Chromium could not be started',
  CHROMIUM_SANDBOX_BLOCKED: 'Chromium sandbox could not start in this environment',
  CHROMIUM_SNAP_UNAVAILABLE: 'Chromium snap could not start or reach its service',
  CHROMIUM_MISSING_LIBRARY: 'Chromium is missing a required system library',
  CHROMIUM_PROFILE_UNAVAILABLE: 'Chromium could not access its temporary profile',
  CHROMIUM_EXITED: 'Chromium exited during renderer startup or operation',
  CHROMIUM_START_TIMEOUT: 'Chromium did not expose a local DevTools endpoint within 15 seconds',
  CHROMIUM_PAGE_UNAVAILABLE: 'Chromium did not expose a renderer page',
  CHROMIUM_DEBUGGER_UNAVAILABLE: 'Chromium debugger connection failed',
  CHROMIUM_DEBUGGER_CLOSED: 'Chromium debugger connection closed',
  CHROMIUM_DEBUGGER_INVALID_RESPONSE: 'Chromium debugger sent an invalid response',
  CHROMIUM_COMMAND_FAILED: 'Chromium setup command failed',
  CHROMIUM_COMMAND_TIMEOUT: 'Chromium setup command timed out',
  CHROMIUM_CAPTURE_FAILED: 'Chromium could not capture the game view',
  INVALID_DEBUGGER_URL: 'Chromium supplied an invalid local debugger address',
  RENDERER_CLIENT_FAILED: 'Graphical client initialization or packet replay failed',
  RENDERER_CLIENT_TIMEOUT: 'Graphical client did not finish loading',
  RENDERER_CLIENT_REVISION_MISMATCH: 'Server graphical client does not match the pinned revision',
  RENDERER_CLIENT_PATCH_MISMATCH: 'Pinned graphical client bootstrap could not be adapted',
  RENDERER_WORKER_REVISION_MISMATCH: 'Server asset worker does not match the pinned revision',
  RENDERER_ASSET_UNAVAILABLE: 'Graphical client asset could not be downloaded',
  RENDERER_ASSET_TOO_LARGE: 'Graphical client asset exceeded the size limit',
  RENDERER_LISTENER_UNAVAILABLE: 'Local renderer listener could not be opened',
});

/** Returns only known fixed strings, never arbitrary external error text. */
export function rendererFailureText(reason) {
  return typeof reason === 'string' && Object.hasOwn(explanations, reason)
    ? explanations[reason]
    : 'Renderer failed for an unknown reason';
}
