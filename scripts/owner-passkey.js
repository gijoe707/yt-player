// Prints a new owner passkey and the hash to put in OWNER_TOKEN_HASH.
import { readConfig } from '../server/config.js';
import { hmac, newPasskey, normalisePasskey } from '../server/crypto.js';

const { pepper } = readConfig();
if (!pepper) {
  console.error('Set SERVER_PEPPER first (see .env.example).');
  process.exit(1);
}
const passkey = newPasskey();
console.log(`Owner passkey, save it now, it is not stored anywhere:\n\n  ${passkey}\n`);
console.log(`Put this in .env and restart the server:\n\n  OWNER_TOKEN_HASH=${hmac(pepper, normalisePasskey(passkey))}\n`);
