import { type FileHandle, open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { ApkError } from "./apk-error.ts";
import { readSigners } from "./apk-signature.ts";

export { ApkError };

export type ApkInfo = {
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdk: number;
  debuggable: boolean;
  /** SHA-256 fingerprints of the signing certificates (more than one after a key change). */
  certificates: string[];
  /** Only signed with Android's debug key, so not on its way to another one. */
  debugKey: boolean;
};

const maxManifest = 8 * 1024 * 1024;
const maxDirectory = 64 * 1024 * 1024;

/**
 * Reads the manifest of an APK and checks its signatures.
 *
 * The phone checks them again for an update. For a first install the phone has
 * nothing to compare with, so there it matters that homeport did.
 */
export async function readApk(file: string): Promise<ApkInfo> {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const directory = await findDirectory(handle, size);
    const manifest = readManifest(await readEntry(handle, directory, "AndroidManifest.xml"));
    const signers = await readSigners(handle, { directory: directory.offset, end: directory.end, size });
    return {
      ...manifest,
      certificates: signers.map((signer) => signer.fingerprint),
      debugKey: signers.every((signer) => signer.subject.includes("CN=Android Debug")),
    };
  } catch (error) {
    if (error instanceof ApkError) throw error;
    // Anything else means the bytes don't have the shape of an APK.
    throw new ApkError("This file is damaged or is not an APK.");
  } finally {
    await handle.close();
  }
}

async function read(handle: FileHandle, offset: number, length: number): Promise<Buffer> {
  if (offset < 0 || length < 0) throw new ApkError("This file is damaged.");
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, offset);
  if (bytesRead !== length) throw new ApkError("This file is not complete.");
  return buffer;
}

type Directory = { offset: number; end: number; bytes: Buffer };

async function findDirectory(handle: FileHandle, size: number): Promise<Directory> {
  const tail = await read(handle, Math.max(0, size - 65_557), Math.min(size, 65_557));
  // The end record can have a comment. Found the way Android does it, so that
  // nobody can make homeport look at another part of the file than the phone.
  let at = tail.length - 22;
  while (at >= 0 && !(tail.readUInt32LE(at) === 0x06054b50 && tail.readUInt16LE(at + 20) === tail.length - at - 22)) at--;
  if (at < 0) throw new ApkError("This file is not an APK.");
  const length = tail.readUInt32LE(at + 12);
  const offset = tail.readUInt32LE(at + 16);
  const end = size - tail.length + at;
  if (length > maxDirectory || offset + length !== end) throw new ApkError("This file is not an APK.");
  return { offset, end, bytes: await read(handle, offset, length) };
}

async function readEntry(handle: FileHandle, { bytes }: Directory, name: string): Promise<Buffer> {
  for (let at = 0; at + 46 <= bytes.length; ) {
    const nameLength = bytes.readUInt16LE(at + 28);
    if (bytes.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const method = bytes.readUInt16LE(at + 10);
      const packed = bytes.readUInt32LE(at + 20);
      const local = bytes.readUInt32LE(at + 42);
      if (packed > maxManifest) throw new ApkError("The APK's manifest is too big.");
      const header = await read(handle, local, 30);
      const start = local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      const data = await read(handle, start, packed);
      return method === 0 ? data : inflateRawSync(data, { maxOutputLength: maxManifest });
    }
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  throw new ApkError("This file has no AndroidManifest.xml, so it is not an APK.");
}

const attributeIds = { versionCode: 0x0101021b, versionName: 0x0101021c, minSdk: 0x0101020c, debuggable: 0x0101000f };

/** Reads the few values homeport needs from Android's binary XML. */
function readManifest(xml: Buffer): Omit<ApkInfo, "certificates" | "debugKey"> {
  let string = (_index: number): string | undefined => undefined;
  let resourceIds: number[] = [];
  const found: { packageName?: string; versionCode?: number; versionName?: string; minSdk?: number; debuggable?: boolean } = {};

  for (let at = xml.readUInt16LE(2); at + 8 <= xml.length; ) {
    const type = xml.readUInt16LE(at);
    const headerSize = xml.readUInt16LE(at + 2);
    const size = xml.readUInt32LE(at + 4);
    if (size < 8 || at + size > xml.length) throw damaged();
    if (type === 0x0001) string = stringReader(xml.subarray(at, at + size));
    if (type === 0x0180) {
      resourceIds = Array.from({ length: (size - headerSize) / 4 }, (_, i) => xml.readUInt32LE(at + headerSize + i * 4));
    }
    if (type === 0x0102) {
      const body = at + headerSize;
      const element = string(xml.readUInt32LE(body + 4));
      const start = body + xml.readUInt16LE(body + 8);
      const step = xml.readUInt16LE(body + 10);
      const count = xml.readUInt16LE(body + 12);
      // Without this a small file could keep the server busy for minutes.
      if (count > 0 && (step < 20 || start + count * step > at + size)) throw damaged();
      if (element !== "manifest" && element !== "uses-sdk" && element !== "application") {
        at += size;
        continue;
      }
      for (let i = 0; i < count; i++) {
        const attribute = start + i * step;
        const nameIndex = xml.readUInt32LE(attribute + 4);
        const id = resourceIds[nameIndex];
        const valueType = xml.readUInt8(attribute + 15);
        const value = xml.readUInt32LE(attribute + 16);
        const text = () => (valueType === 3 ? string(value) : undefined);
        if (element === "manifest") {
          if (id === undefined && string(nameIndex) === "package") found.packageName = text();
          if (id === attributeIds.versionCode) found.versionCode = value;
          if (id === attributeIds.versionName) found.versionName = text();
        }
        if (element === "uses-sdk" && id === attributeIds.minSdk) found.minSdk = value;
        if (element === "application" && id === attributeIds.debuggable) found.debuggable = value !== 0;
      }
    }
    at += size;
  }

  if (!found.packageName || !found.versionCode) throw new ApkError("The APK has no package name or version code.");
  return {
    packageName: found.packageName,
    versionCode: found.versionCode,
    versionName: found.versionName ?? String(found.versionCode),
    minSdk: found.minSdk ?? 1,
    debuggable: found.debuggable ?? false,
  };
}

function damaged(): ApkError {
  return new ApkError("The APK's manifest is damaged.");
}

/** Reads one string at a time, because a crafted list can be far bigger than the file. */
function stringReader(pool: Buffer): (index: number) => string | undefined {
  const count = pool.readUInt32LE(8);
  const utf8 = (pool.readUInt32LE(16) & 0x100) !== 0;
  const start = pool.readUInt32LE(20);
  const longest = 1024;
  return (index) => {
    if (index >= count) return undefined;
    let at = start + pool.readUInt32LE(28 + index * 4);
    if (utf8) {
      at += pool.readUInt8(at) & 0x80 ? 2 : 1; // the length in letters, not needed
      let length = pool.readUInt8(at++);
      if (length & 0x80) length = ((length & 0x7f) << 8) | pool.readUInt8(at++);
      return pool.toString("utf8", at, at + Math.min(length, longest));
    }
    let length = pool.readUInt16LE(at);
    at += 2;
    if (length & 0x8000) {
      length = ((length & 0x7fff) << 16) | pool.readUInt16LE(at);
      at += 2;
    }
    return pool.toString("utf16le", at, at + Math.min(length, longest) * 2);
  };
}
