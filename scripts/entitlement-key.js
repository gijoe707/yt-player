// Prints a new signing key pair for the Android app.
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
console.log('Put this in the server .env (keep it secret):');
console.log(`ENTITLEMENT_PRIVATE_KEY=${privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')}`);
console.log('\nPut this in the Android app\'s local.properties:');
console.log(`entitlementPublicKey=${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}`);
