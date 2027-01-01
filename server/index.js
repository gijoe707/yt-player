import { createApp } from './app.js';
import { readConfig } from './config.js';
import { openDb } from './db.js';

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';

const config = readConfig();
const db = config.pepper ? openDb(config.dbFile) : null;

const server = createApp({ ...config, db }).listen(PORT, HOST, (error) => {
  if (error) throw error;
  console.log(`Learning Room server on http://localhost:${PORT}`);
  console.log(`Cloud sync ${db ? 'on' : 'off (no SERVER_PEPPER)'}, payments ${config.billing ? 'on' : 'off'}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      db?.close();
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
