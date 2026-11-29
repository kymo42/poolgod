/**
 * PoolGod Cloudflare Worker
 * - Serves the static dashboard/overlay assets
 * - Hosts the OBS relay as a Durable Object at /relay (replaces obs-server.js)
 *
 * Rooms: append ?room=yourname to the relay URL to get an isolated relay.
 * Dashboard and overlay must use the same room. Default room is "default".
 */

export class Relay {
  constructor(ctx) {
    this.ctx = ctx;
    // Zero-wake keepalive auto-response so idle sockets stay warm without JS wakeups
    if (typeof WebSocketRequestResponsePair !== 'undefined') {
      try {
        this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('hb', 'hb'));
      } catch (_) {}
    }
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const pair = new WebSocketPair();
    // Hibernation API: the DO can sleep between messages, costing nothing while idle
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws, message) {
    // Fast zero-parse fan-out to all other room sockets (Dashboard <-> OBS overlays)
    const clients = this.ctx.getWebSockets();
    for (let i = 0; i < clients.length; i++) {
      const client = clients[i];
      if (client !== ws) {
        try { client.send(message); } catch (_) {}
      }
    }
  }

  webSocketClose(ws) {
    try { ws.close(); } catch (_) {}
  }

  webSocketError(ws) {
    try { ws.close(); } catch (_) {}
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/relay') {
      const room = url.searchParams.get('room') || 'default';
      const id = env.RELAY.idFromName(room);
      return env.RELAY.get(id).fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
