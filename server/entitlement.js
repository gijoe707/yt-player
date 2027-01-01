// The premium status the Android app trusts, signed so that the device cannot edit it.
import { createPrivateKey, sign } from 'node:crypto';

/** key: the base64 PKCS#8 text made by `npm run entitlement-key`. */
export function createSigner(key) {
  const privateKey = createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' });
  if (privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('ENTITLEMENT_PRIVATE_KEY must be a P-256 key');
  return (claims) => {
    const payload = Buffer.from(JSON.stringify(claims));
    return { payload: payload.toString('base64'), signature: sign('sha256', payload, privateKey).toString('base64') };
  };
}
