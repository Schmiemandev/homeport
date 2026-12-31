import { constants, createHash, type Hash, verify, X509Certificate } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { ApkError } from "./apk-error.ts";

// Checks the APK Signature Schemes v2, v3 and v3.1:
// https://source.android.com/docs/security/features/apksigning/v2

export type Signer = { fingerprint: string; subject: string };

/** Where the parts of the file are: the zip's directory, and the record after it. */
type Layout = { directory: number; end: number; size: number };

const schemes = new Map([
  [0x7109871a, "v2"],
  [0xf05368c0, "v3"],
  [0x1b93ad61, "v3.1"],
]);

type HashName = "sha256" | "sha512";
const pss = (saltLength: number) => ({ padding: constants.RSA_PKCS1_PSS_PADDING, saltLength });
const algorithms = new Map<number, { hash: HashName; key: "rsa" | "ec" | "dsa"; options?: object }>([
  [0x0101, { hash: "sha256", key: "rsa", options: pss(32) }],
  [0x0102, { hash: "sha512", key: "rsa", options: pss(64) }],
  [0x0103, { hash: "sha256", key: "rsa" }],
  [0x0104, { hash: "sha512", key: "rsa" }],
  [0x0201, { hash: "sha256", key: "ec" }],
  [0x0202, { hash: "sha512", key: "ec" }],
  [0x0301, { hash: "sha256", key: "dsa" }],
]);

const maxBlock = 16 * 1024 * 1024;
// Android allows 10 signers too; the other lists are never near this long.
const maxItems = 10;
const chunkSize = 1024 * 1024;

const unsigned = () => new ApkError("This APK isn't signed (signature scheme v2 or newer is needed).");
const wrong = () => new ApkError("The signature of this APK is not right. Build and sign it again.");

/**
 * Everyone who signed the APK, for any Android version. Each of them must have
 * signed exactly this file: a certificate alone proves nothing, because anyone
 * can copy it from another APK.
 */
export async function readSigners(handle: FileHandle, layout: Layout): Promise<Signer[]> {
  const { start, blocks } = await readBlocks(handle, layout.directory);
  const signers = new Map<string, Signer>();
  const digests = new Map<HashName, Buffer[]>();
  for (const [scheme, block] of blocks) {
    for (const signer of list(sized(block))) {
      const { certificate, signed } = checkSigner(signer, scheme);
      for (const [hash, digest] of signed) digests.set(hash, [...(digests.get(hash) ?? []), digest]);
      const fingerprint = createHash("sha256").update(certificate.raw).digest("hex");
      signers.set(fingerprint, { fingerprint, subject: certificate.subject });
    }
  }
  if (signers.size === 0) throw unsigned();

  const actual = await digestFile(handle, start, layout, [...digests.keys()]);
  for (const [hash, expected] of digests) {
    if (!expected.every((digest) => digest.equals(actual.get(hash)!))) throw wrong();
  }
  return [...signers.values()];
}

async function readBlocks(handle: FileHandle, directory: number): Promise<{ start: number; blocks: Map<string, Buffer> }> {
  if (directory < 32) throw unsigned();
  const footer = await read(handle, directory - 24, 24);
  if (footer.toString("latin1", 8) !== "APK Sig Block 42") throw unsigned();
  const size = Number(footer.readBigUInt64LE(0));
  const start = directory - size - 8;
  if (size < 24 || size > maxBlock || start < 0) throw wrong();
  const bytes = await read(handle, start, size - 16);
  if (Number(bytes.readBigUInt64LE(0)) !== size) throw wrong();

  const blocks = new Map<string, Buffer>();
  for (let at = 8; at < bytes.length; ) {
    const length = Number(bytes.readBigUInt64LE(at));
    if (length < 4 || at + 8 + length > bytes.length) throw wrong();
    const scheme = schemes.get(bytes.readUInt32LE(at + 8));
    if (scheme) {
      if (blocks.has(scheme)) throw wrong();
      blocks.set(scheme, bytes.subarray(at + 12, at + 8 + length));
    }
    at += 8 + length;
  }
  return { start, blocks };
}

/** Checks that the owner of the certificate signed the digests in [signer], and gives both. */
function checkSigner(signer: Buffer, scheme: string): { certificate: X509Certificate; signed: Map<HashName, Buffer> } {
  const signedData = sized(signer);
  // v3 has the Android versions this signer is for in between, twice.
  const versions = scheme === "v2" ? 0 : 8;
  const digestList = sized(signedData);
  const certificateList = sized(signedData.subarray(4 + digestList.length));
  const certificate = new X509Certificate(sized(certificateList));
  if (versions) {
    const inside = signedData.subarray(8 + digestList.length + certificateList.length).subarray(0, versions);
    if (!inside.equals(signer.subarray(4 + signedData.length).subarray(0, versions))) throw wrong();
  }

  const digests = new Map(list(digestList).map((item) => [item.readUInt32LE(0), sized(item.subarray(4))]));
  const signed = new Map<HashName, Buffer>();
  for (const item of list(sized(signer.subarray(4 + signedData.length + versions)))) {
    const id = item.readUInt32LE(0);
    const algorithm = algorithms.get(id);
    // Such as the ones for fs-verity, which come next to one of these.
    if (!algorithm) continue;
    const key = certificate.publicKey;
    const digest = digests.get(id);
    if (!digest || key.asymmetricKeyType !== algorithm.key) throw wrong();
    if (!verify(algorithm.hash, signedData, { key, ...algorithm.options }, sized(item.subarray(4)))) throw wrong();
    const other = signed.get(algorithm.hash);
    if (other && !other.equals(digest)) throw wrong();
    signed.set(algorithm.hash, digest);
  }
  if (signed.size === 0) throw new ApkError("This APK is signed in a way homeport can't check.");
  return { certificate, signed };
}

/** The digest of the whole file except the signatures: of its 1 MB chunks, and then of those digests. */
async function digestFile(
  handle: FileHandle,
  signatures: number,
  { directory, end, size }: Layout,
  hashes: HashName[],
): Promise<Map<HashName, Buffer>> {
  const chunks = [
    [0, signatures],
    [directory, end],
    [end, size],
  ].flatMap(([from, to]) =>
    Array.from({ length: Math.ceil((to! - from!) / chunkSize) }, (_, i) => {
      const at = from! + i * chunkSize;
      return { at, length: Math.min(chunkSize, to! - at) };
    }),
  );
  const totals = new Map<HashName, Hash>(hashes.map((hash) => [hash, createHash(hash).update(prefix(0x5a, chunks.length))]));
  for (const { at, length } of chunks) {
    const bytes = await read(handle, at, length);
    // Signing moved the directory; the signature is about where it was before.
    if (at === end) bytes.writeUInt32LE(signatures, 16);
    for (const [hash, total] of totals) {
      total.update(createHash(hash).update(prefix(0xa5, length)).update(bytes).digest());
    }
  }
  return new Map([...totals].map(([hash, total]) => [hash, total.digest()]));
}

function prefix(kind: number, count: number): Buffer {
  const bytes = Buffer.from([kind, 0, 0, 0, 0]);
  bytes.writeUInt32LE(count, 1);
  return bytes;
}

async function read(handle: FileHandle, offset: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, offset);
  if (bytesRead !== length) throw new ApkError("This file is not complete.");
  return buffer;
}

/** The part of [bytes] that its first four bytes give the length of. */
function sized(bytes: Buffer): Buffer {
  const length = bytes.readUInt32LE(0);
  if (4 + length > bytes.length) throw wrong();
  return bytes.subarray(4, 4 + length);
}

function list(bytes: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  for (let at = 0; at < bytes.length; ) {
    if (parts.length === maxItems) throw wrong();
    const part = sized(bytes.subarray(at));
    parts.push(part);
    at += 4 + part.length;
  }
  return parts;
}
