import { decryptSecret, encryptSecret } from "./secrets";

describe("encryptSecret/decryptSecret", () => {
  beforeEach(() => {
    process.env.CROSSTALK_ENCRYPTION_KEY = "unit-test-master-key";
  });

  it("round-trips plaintext", () => {
    const plaintext = "example-api-key-value";
    const enc = encryptSecret(plaintext);

    expect(enc.nonce.byteLength).toBe(12);
    expect(enc.authTag.byteLength).toBeGreaterThan(0);
    expect(enc.ciphertext.byteLength).toBeGreaterThan(0);

    const dec = decryptSecret(enc);
    expect(dec).toBe(plaintext);
  });

  it("uses random nonces (ciphertext differs across runs)", () => {
    const plaintext = "same-plaintext";
    const a = encryptSecret(plaintext);
    const b = encryptSecret(plaintext);

    expect(Buffer.from(a.nonce)).not.toEqual(Buffer.from(b.nonce));
    expect(Buffer.from(a.ciphertext)).not.toEqual(Buffer.from(b.ciphertext));
  });
});


