// Pre-hook: aborta si el puerto 3000 ya está ocupado (típicamente un
// `next dev` activo). Construir / correr E2E con el dev server prendido
// corrompe `.next` y produce flakiness (lección documentada en CLAUDE.md).
// Cross-platform: usa un socket TCP, no comandos de SO.
//
// Uso: se engancha como `prebuild` y `pretest:e2e` en package.json.
// Salida: exit 0 si el puerto está libre; exit 1 con mensaje accionable si
// está ocupado.

const net = require('net');

const PORT = 3000;
const HOST = '127.0.0.1';

const socket = net.connect({ port: PORT, host: HOST });

let settled = false;
function done(code) {
  if (settled) return;
  settled = true;
  socket.destroy();
  process.exit(code);
}

socket.setTimeout(1500);

socket.on('connect', () => {
  console.error(
    `\n✖ El puerto ${PORT} está ocupado (¿un "npm run dev" activo?).\n` +
    `  Construir o correr la suite E2E con el dev server prendido corrompe\n` +
    `  .next y genera tests flaky. Detené el dev (Ctrl+C) y reintentá.\n` +
    `  Para correr E2E contra el dev a propósito: npm run test:e2e:dev\n`,
  );
  done(1);
});

// Puerto libre (connection refused) o timeout → seguir.
socket.on('error', () => done(0));
socket.on('timeout', () => done(0));
