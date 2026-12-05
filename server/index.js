import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { log } from './util.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const db = openDb(config.dbPath);
const app = createApp({ config, db });
const server = createServer(app.handler);
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 10_000;

for (const w of config.warnings) log('warn', w);
if (config.mock) log('warn', 'MOCK_PI=1: fake Pi tokens are accepted. Development only.');

const runTick = () => app.tick().catch((err) => log('error', 'tick failed', { message: String(err?.message || err) }));
const timer = setInterval(runTick, 60_000);
timer.unref();

server.listen(config.port, config.host, () => {
  log('info', 'listening', { port: config.port, mock: config.mock, sandbox: config.sandbox, db: config.dbPath });
  runTick();
});

function shutdown(signal) {
  log('info', 'shutting down', { signal });
  clearInterval(timer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
