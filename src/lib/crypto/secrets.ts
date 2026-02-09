import crypto from "node:crypto";

export type EncryptedSecret = {
  ciphertext: Uint8Array;
  nonce: Uint8Array;
  authTag: Uint8Array;
};

function getMasterKey(): Buffer {
  const raw = process.env.CROSSTALK_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error("CROSSTALK_ENCRYPTION_KEY is required");
  }

  // Accept raw strings (recommended: long/random). We derive a fixed 32-byte key
  // using SHA-256 so callers don't have to manage binary encodings.
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function encryptSecret(plaintext: string): EncryptedSecret {
  const key = getMasterKey();
  const nonce = crypto.randomBytes(12); // GCM standard nonce size

  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: new Uint8Array(ciphertext),
    nonce: new Uint8Array(nonce),
    authTag: new Uint8Array(authTag),
  };
}

export function decryptSecret(encrypted: EncryptedSecret): string {
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(encrypted.nonce),
  );
  decipher.setAuthTag(Buffer.from(encrypted.authTag));

  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext)),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}


