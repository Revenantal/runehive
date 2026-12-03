import { createServer } from 'node:http';
import net from 'node:net';
import { createHeadlessMonitor } from '../../packages/headless-monitor/src/index.ts';
import { createSharedAttachments } from './shared-attachments.mjs';
import { createViewerResources } from './viewer-resources.mjs';
import { attachAssetWebSocket } from './asset-websocket.mjs';
import { attachViewerControl } from './viewer-control.mjs';

/** Rejects a cross-origin browser request without trusting forwarded headers. */
function crossOrigin(request) {
  const origin = request.headers.origin;
  return (
    origin !== undefined &&
    origin !== `http://${request.headers.host}` &&
    origin !== `https://${request.headers.host}`
  );
}

/** Starts one shared monitor listener whose viewer channels are bound to a specific run. */
export async function startSharedMonitor({
  gameHost,
  bind = '127.0.0.1',
  port = 4310,
  debugEnabled = false,
  onFailure = () => {},
}) {
  if (
    !/^[A-Za-z0-9.:-]{1,253}$/.test(gameHost) ||
    !/^[A-Za-z0-9.:-]{1,253}$/.test(bind) ||
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65535
  )
    throw new Error('INVALID_MONITOR_ADDRESS');
  const monitor = createHeadlessMonitor({ now: Date.now });
  const attachments = createSharedAttachments(monitor);
  const routes = new Map();
  let packetViewers = 0;
  let closed = false;
  /** Grants a shared replay-viewer slot and returns its one-shot release. */
  function acquireViewer() {
    if (closed || packetViewers >= 16) return null;
    packetViewers++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        packetViewers--;
      }
    };
  }
  /** Handles a bounded script command and rechecks its generation after reading the body. */
  async function handleScript(request, response, prefix, entry) {
    response.setHeader('Cache-Control', 'no-store');
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST') return reply(405, { error: 'POST only' });
    if (
      crossOrigin(request) ||
      !String(request.headers['content-type']).startsWith('application/json')
    )
      return reply(403, { error: 'refused' });
    let total = 0;
    const chunks = [];
    try {
      for await (const chunk of request) {
        total += chunk.length;
        if (total > 512) return reply(413, { error: 'too large' });
        chunks.push(chunk);
      }
      const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (routes.get(prefix) !== entry || !entry.scriptControl)
        return reply(503, { error: 'no session to control' });
      if (
        !message ||
        typeof message !== 'object' ||
        !(
          (message.action === 'start' && entry.scriptChoices.includes(message.script)) ||
          message.action === 'stop'
        )
      )
        return reply(400, { error: 'unknown action or script' });
      await entry.scriptControl(message.action, message.script);
      return reply(200, { ok: true });
    } catch {
      return reply(500, { error: 'the script did not change' });
    }
  }
  /** Handles a bounded dev-only item grant for exactly this run; the target is never supplied. */
  async function handleGrant(request, response, prefix, entry) {
    response.setHeader('Cache-Control', 'no-store');
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST') return reply(405, { error: 'POST only' });
    if (
      crossOrigin(request) ||
      !String(request.headers['content-type']).startsWith('application/json')
    )
      return reply(403, { error: 'refused' });
    if (!entry.devGrantsEnabled || !entry.grantControl || routes.get(prefix) !== entry)
      return reply(503, { error: 'dev grants unavailable' });
    let message;
    try {
      let total = 0;
      const chunks = [];
      for await (const chunk of request) {
        total += chunk.length;
        if (total > 512) return reply(413, { error: 'too large' });
        chunks.push(chunk);
      }
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return reply(400, { error: 'invalid request' });
    }
    if (
      !message ||
      typeof message !== 'object' ||
      typeof message.item !== 'string' ||
      !/^[a-z0-9_]{1,80}$/.test(message.item) ||
      !Number.isSafeInteger(message.count) ||
      message.count < 1 ||
      message.count > 2147483647
    )
      return reply(400, { error: 'invalid item or count' });
    try {
      const result = await entry.grantControl(message.item, message.count);
      return reply(200, { status: result?.status ?? 'unknown' });
    } catch {
      return reply(503, { error: 'grant unavailable' });
    }
  }
  /** Returns the read-only source of one catalogued event script, for the viewer's code pane. */
  function handleEventScriptSource(request, response, url, entry) {
    response.setHeader('Cache-Control', 'no-store');
    const name = new URL(url, 'http://monitor.invalid').searchParams.get('name');
    const source =
      request.method === 'GET' &&
      typeof name === 'string' &&
      entry.eventScriptChoices.includes(name)
        ? entry.eventScriptSources[name]
        : undefined;
    response.writeHead(typeof source === 'string' ? 200 : 404, {
      'Content-Type': 'application/json',
    });
    response.end(JSON.stringify(typeof source === 'string' ? { source } : { error: 'unknown' }));
  }
  /** Equips or unequips one catalogued event script for exactly this run. */
  async function handleEventScripts(request, response, prefix, entry) {
    response.setHeader('Cache-Control', 'no-store');
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST') return reply(405, { error: 'POST only' });
    if (
      crossOrigin(request) ||
      !String(request.headers['content-type']).startsWith('application/json')
    )
      return reply(403, { error: 'refused' });
    let total = 0;
    const chunks = [];
    try {
      for await (const chunk of request) {
        total += chunk.length;
        if (total > 512) return reply(413, { error: 'too large' });
        chunks.push(chunk);
      }
      const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (routes.get(prefix) !== entry || !entry.eventScriptControl)
        return reply(503, { error: 'no session to control' });
      if (
        !message ||
        typeof message !== 'object' ||
        !(
          (message.action === 'equip' || message.action === 'unequip') &&
          entry.eventScriptChoices.includes(message.name)
        )
      )
        return reply(400, { error: 'unknown action or event script' });
      await entry.eventScriptControl(message.action, message.name);
      return reply(200, { ok: true });
    } catch {
      return reply(500, { error: 'the event scripts did not change' });
    }
  }
  const server = createServer((request, response) => {
    const url = request.url ?? '';
    const path = url.split('?')[0];
    const match = path.match(/^(\/runs\/[A-Za-z0-9_-]{1,64}\/[a-f0-9-]{36})(\/.*)$/);
    if (match) {
      const entry = routes.get(match[1]);
      if (!entry) {
        response.writeHead(404);
        response.end();
        return;
      }
      if (match[2] === '/dev-grant') {
        void handleGrant(request, response, match[1], entry).catch(() => response.destroy());
      } else if (match[2] === '/event-script-source') {
        handleEventScriptSource(request, response, url, entry);
      } else if (match[2] === '/event-scripts') {
        void handleEventScripts(request, response, match[1], entry).catch(() => response.destroy());
      } else if (match[2] === '/script') {
        void handleScript(request, response, match[1], entry).catch(() => response.destroy());
      } else if (entry.resources.accepts(url)) {
        void entry.resources.handle(request, response).catch(() => response.destroy());
      } else {
        response.writeHead(404);
        response.end();
      }
      return;
    }
    const resource = [...routes.values()].find((entry) => entry.resources.accepts(url));
    if (resource) void resource.resources.handle(request, response).catch(() => response.destroy());
    else monitor.handle(request, response);
  });
  const assetProxy = attachAssetWebSocket(server, { gameHost });
  server.on('upgrade', (request, socket) => {
    if (request.url === '/on-demand') return;
    if ([...routes.keys()].some((prefix) => request.url === `${prefix}/control`)) return;
    socket.destroy();
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, bind, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  } catch (error) {
    assetProxy.close();
    monitor.close();
    throw error;
  }
  server.on('error', () => {
    if (closed) return;
    try {
      onFailure();
    } catch {
      /* Monitor failure never propagates to the service. */
    }
  });
  const shownBind = net.isIP(bind) === 6 ? `[${bind}]` : bind;
  const url = `http://${shownBind}:${server.address().port}/`;
  console.log(
    `Character Monitor listening on ${url}. Anyone who can reach it can view and control characters; it has no authentication.`,
  );
  return {
    url,
    snapshot: () => monitor.snapshot(),
    /** Attaches one bot run; its control and replay never fall back to another. */
    async attach(options) {
      if (closed) throw new Error('MONITOR_CLOSED');
      const attachment = await attachments.attach({ ...options, debugEnabled });
      if (closed) {
        await attachment.detach();
        throw new Error('MONITOR_CLOSED');
      }
      const prefix = `/runs/${options.id}/${options.run}`;
      const resources = createViewerResources({
        mirror: attachments.replay(options.id, options.run),
        gameHost,
        routePrefix: prefix,
        acquireViewer,
      });
      const control = attachViewerControl(server, {
        path: `${prefix}/control`,
        canAccept: () =>
          [...routes.values()].reduce((count, entry) => count + entry.control.connections(), 0) <
          16,
        onEvent: (event) => attachment.update('event', { ...event, source: 'viewer' }),
      });
      const entry = {
        attachment,
        resources,
        control,
        scriptChoices: options.scriptChoices ?? [],
        scriptControl: null,
        eventScriptChoices: options.eventScriptChoices ?? [],
        eventScriptSources: options.eventScriptSources ?? {},
        eventScriptControl: null,
        grantControl: null,
        devGrantsEnabled: options.devGrantsEnabled === true,
      };
      routes.set(prefix, entry);
      return {
        update: attachment.update,
        unavailable() {
          control.setForward(null);
          entry.scriptControl = null;
          entry.eventScriptControl = null;
          entry.grantControl = null;
          attachment.unavailable();
        },
        connected: attachment.connected,
        receiveReplay: attachment.receiveReplay,
        setControl: (writer) => control.setForward(writer),
        setGrantControl(handler) {
          entry.grantControl = typeof handler === 'function' ? handler : null;
        },
        setEventScriptControl(handler) {
          entry.eventScriptControl = typeof handler === 'function' ? handler : null;
        },
        setScriptControl(handler) {
          entry.scriptControl = typeof handler === 'function' ? handler : null;
        },
        /** Removes this run's sockets and publisher without stopping the monitor. */
        async detach() {
          if (routes.get(prefix) !== entry) return;
          routes.delete(prefix);
          control.close();
          await attachment.detach();
        },
      };
    },
    /** Closes every attachment and the shared HTTP listener. */
    async close() {
      if (closed) return;
      closed = true;
      for (const entry of routes.values()) entry.control.close();
      routes.clear();
      await attachments.close();
      assetProxy.close();
      monitor.close();
      server.closeAllConnections();
      if (server.listening) await new Promise((resolve) => server.close(resolve));
    },
  };
}
