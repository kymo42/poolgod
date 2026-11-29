/**
 * trigger.js — fire a test shot at the OBS relay for overlay development.
 * Usage: node trigger.js [relayUrl]
 *   node trigger.js                                  → local obs-server.js relay
 *   node trigger.js wss://poolgod.fyi/relay             → cloud relay
 */
import WebSocket from 'ws';

const ws = new WebSocket(process.argv[2] || 'ws://localhost:8182');

ws.on('open', () => {
  // First send a shotStart so the card flashes
  ws.send(JSON.stringify({ type: 'shotStart', playerId: 1 }));

  setTimeout(() => {
    ws.send(JSON.stringify({
      type:       'shot',
      playerId:   1,
      playerName: 'Test Player',
      data: {
        grade:        'A',
        overall:      91,
        speedKmh:     8.3,
        speedMs:      2.31,
        straightness: 94,
        spinScore:    88,
        followScore:  85,
        levelScore:   90,
        impactRoll:    1.2,
        backstrokeCm:  18.5,
        followThruCm:  22.0,
        pauseTimeMs:   420,
        stayDownMs:    920,
        stayDownScore: 61,
      },
      config: {
        grade: true, speed: true, straightness: true,
        smoothness: true, pause: true, backstroke: true,
        follow: true, twist: true, staydown: true,
      },
    }));
    console.log('✅ Test shot fired!');
    setTimeout(() => process.exit(0), 200);
  }, 300);
});

ws.on('error', (e) => {
  console.error('❌ Cannot connect to relay (is obs-server.js running?):', e.message);
  process.exit(1);
});
