// 2.5: unlocking with the phone's fingerprint or face (passkeys). The browser is stood in for: what matters here is that only an answer in
// which the phone says it verified the person unlocks, and that a cancel or an error never does.
import { test } from 'node:test';
import assert from 'node:assert/strict';

class FakeCredential { rawId = new Uint8Array([1, 2, 3, 4]).buffer; response: { authenticatorData: ArrayBuffer }; constructor(flags: number) { const d = new Uint8Array(37); d[32] = flags; this.response = { authenticatorData: d.buffer }; } }
let answer: () => Promise<unknown> = async () => null;
let available = true;
let asked: { publicKey?: { userVerification?: string; allowCredentials?: { id: Uint8Array }[]; authenticatorSelection?: { authenticatorAttachment?: string; userVerification?: string } } } | null = null;
Object.assign(globalThis, {
  PublicKeyCredential: Object.assign(FakeCredential, { isUserVerifyingPlatformAuthenticatorAvailable: async () => available }),
  location: { hostname: 'example.github.io' },
});
Object.defineProperty(globalThis.navigator, 'credentials', { configurable: true, value: { get: async (o: typeof asked) => { asked = o; return answer(); }, create: async (o: typeof asked) => { asked = o; return answer(); } } });
const bio = await import('../../src/data/biometric.ts');

test('only an answer with the user-verified flag unlocks; a cancel or an error does not', async () => {
  answer = async () => new FakeCredential(0x05); // present and verified
  assert.equal(await bio.verifyBiometric('AQIDBA=='), true);
  assert.equal(asked?.publicKey?.userVerification, 'required');
  assert.deepEqual([...(asked?.publicKey?.allowCredentials?.[0]?.id ?? [])], [1, 2, 3, 4], 'asks with the passkey made on this phone');
  answer = async () => new FakeCredential(0x01); // present, not verified
  assert.equal(await bio.verifyBiometric('AQIDBA=='), false);
  answer = async () => { throw new Error('NotAllowedError'); };
  assert.equal(await bio.verifyBiometric('AQIDBA=='), false);
  answer = async () => null;
  assert.equal(await bio.verifyBiometric('AQIDBA=='), false);
});

test('setting it up makes a passkey on the phone itself, verified, and keeps only its id', async () => {
  answer = async () => new FakeCredential(0x05);
  assert.equal(await bio.enrolBiometric(), 'AQIDBA==');
  assert.equal(asked?.publicKey?.authenticatorSelection?.authenticatorAttachment, 'platform');
  assert.equal(asked?.publicKey?.authenticatorSelection?.userVerification, 'required');
  answer = async () => { throw new Error('cancelled'); };
  assert.equal(await bio.enrolBiometric(), null);
  available = false;
  assert.equal(await bio.biometricAvailable(), false);
  available = true;
  assert.equal(await bio.biometricAvailable(), true);
});
