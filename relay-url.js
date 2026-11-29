/**
 * relay-url.js — OBS relay endpoint shared by dashboard + overlay.
 *
 * Resolution order:
 *   1. `?relay=<url>` on the page URL — explicit override, always wins.
 *      Use this to point at a LAN address, e.g.
 *        ?relay=ws://192.168.1.50:8182
 *   2. `?relay=local` — force the same-machine relay even when the page was
 *      loaded over HTTPS from poolgod.fyi.
 *   3. Localhost / LAN dev servers — the local relay on :8182. When the
 *      dashboard and OBS sit on the same machine, skipping the cloud hop
 *      saves a full internet round trip per shot.
 *   4. Otherwise (served from a real HTTPS host) — the Worker's Durable
 *      Object at wss://<host>/relay.
 *
 * Append ?room=<name> to the page URL to use an isolated relay channel
 * (must match on dashboard and overlay).
 */
const LOCAL_RELAY = 'ws://localhost:8182';

/** Hostnames where a same-machine relay is the right default. */
function isLocalHost(host) {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    // RFC 1918 private ranges — a LAN dev box serving the dashboard
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

export function defaultRelayUrl() {
  if (typeof location === 'undefined') return LOCAL_RELAY;

  const params = new URLSearchParams(location.search);
  const override = params.get('relay');

  if (override && override !== 'local') return override;
  if (override === 'local') return LOCAL_RELAY;

  // Dev / same-machine serving → skip the cloud relay entirely.
  if (isLocalHost(location.hostname)) return LOCAL_RELAY;

  if (location.protocol === 'https:') {
    const room = params.get('room') || 'default';
    return `wss://${location.host}/relay?room=${encodeURIComponent(room)}`;
  }

  return LOCAL_RELAY;
}
