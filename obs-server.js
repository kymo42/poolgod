import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT) || 8182;

// perMessageDeflate: false eliminates zlib compression CPU latency on tiny
// < 1 KB shot/ping packets, keeping local relay hops sub-millisecond.
const wss = new WebSocketServer({
  port: PORT,
  perMessageDeflate: false,
  clientTracking: true,
});

console.log(`📡 PoolGod OBS Relay v1.9 running on ws://localhost:${PORT} (TCP_NODELAY, no-deflate)`);
console.log('Waiting for Dashboard or OBS connections...\n');

wss.on('connection', function connection(ws, req) {
  // Disable Nagle's algorithm so shot telemetry flushes immediately with zero
  // 40-200 ms TCP delayed-ACK stall.
  try { req?.socket?.setNoDelay(true); } catch (_) {}
  try { ws._socket?.setNoDelay(true); } catch (_) {}

  console.log(`🔌 Client connected (${wss.clients.size} active)`);

  ws.on('message', function incoming(message, isBinary) {
    // Convert once outside the loop (or forward Buffer directly if binary)
    const payload = isBinary ? message : message.toString();
    for (const client of wss.clients) {
      if (client !== ws && client.readyState === WebSocket.OPEN) {
        client.send(payload, { binary: isBinary, compress: false });
      }
    }
  });

  ws.on('close', () => console.log(`❌ Client disconnected (${wss.clients.size} active)`));
});
