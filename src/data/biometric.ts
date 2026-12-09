// Unlocking with the phone's own fingerprint or face (version 2.5), through the browser's passkeys (WebAuthn): the phone asks for its
// fingerprint or face (or its own screen lock: anyone who can unlock the phone, with any fingerprint enrolled on it, passes) and answers
// whether the person was verified. It is the same kind of lock as the PIN: a screen over the app, not
// encryption. Nothing is sent anywhere: the passkey stays on the phone, and there is no server to check its signature, so the answer the
// browser gives (the user-verified flag) is what is trusted. The phone keeps the passkey; the app keeps only its id, in the lock settings.

const b64 = (b: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));
const USER = new TextEncoder().encode('hisaab-app-lock'); // one passkey per phone for the app lock
const UV = 0x04; // the authenticator data's flag: the person was verified (fingerprint, face, or the phone's own screen lock)

/** Whether this phone can unlock with its fingerprint or face: a platform passkey that verifies the person. */
export async function biometricAvailable(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== 'undefined' && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false; // not offered by this browser
  }
}

/** Make the passkey: the phone asks for the fingerprint or face once. Its id, or null when the person cancelled or it failed. */
export async function enrolBiometric(): Promise<string | null> {
  try {
    const c = await navigator.credentials.create({ publicKey: {
      challenge: random(32),
      rp: { name: 'Hisaab', id: location.hostname },
      user: { id: USER, name: 'Hisaab app lock', displayName: 'Hisaab app lock' }, // the same each time: a new one replaces the old on the phone
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      attestation: 'none',
      timeout: 60_000,
    } });
    return c instanceof PublicKeyCredential ? b64(c.rawId) : null;
  } catch {
    return null; // cancelled, or the phone said no
  }
}

/** Ask for the fingerprint or face with that passkey: true only when the phone verified the person. */
export async function verifyBiometric(id: string): Promise<boolean> {
  try {
    const c = await navigator.credentials.get({ publicKey: {
      challenge: random(32),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: unb64(id), transports: ['internal'] }],
      userVerification: 'required',
      timeout: 60_000,
    } });
    if (!(c instanceof PublicKeyCredential)) return false;
    const data = new Uint8Array((c.response as AuthenticatorAssertionResponse).authenticatorData);
    return data.length > 32 && (data[32]! & UV) === UV;
  } catch {
    return false; // cancelled, or not the owner
  }
}
