import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { expect, test } from "vitest";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { readApk } from "../src/lib/apk.ts";

const fixture = (name: string) => path.join(import.meta.dirname, "fixtures", `${name}.apk`);

test("reads the manifest and the key", async () => {
  const apk = await readApk(fixture("v1"));
  expect(apk).toMatchObject({
    packageName: "com.example.fixture",
    versionCode: 1,
    versionName: "1.1.0",
    minSdk: 26,
    debuggable: false,
    debugKey: true,
  });
  expect(apk.certificates).toHaveLength(1);
});

test("an APK with a changed key carries both", async () => {
  const [before, rotated, after] = await Promise.all(["v1", "v2-rotated", "v3-new-key"].map((n) => readApk(fixture(n))));
  expect(rotated!.certificates).toHaveLength(2);
  expect(rotated!.certificates).toContain(before!.certificates[0]);
  expect(rotated!.certificates).toContain(after!.certificates[0]);
  expect(rotated!.debugKey).toBe(false);
  expect(after!.debugKey).toBe(false);
});

test("refuses unsigned, damaged and other files", async () => {
  await expect(readApk(fixture("unsigned"))).rejects.toThrow(/signed/);
  const folder = await mkdtemp(path.join(tmpdir(), "homeport-"));
  const whole = await readFile(fixture("v1"));
  for (const [name, bytes] of Object.entries({
    empty: Buffer.alloc(0),
    text: Buffer.from("not an apk at all"),
    half: whole.subarray(0, whole.length / 2),
    noStart: whole.subarray(3000),
  })) {
    const file = path.join(folder, name);
    await writeFile(file, bytes);
    await expect(readApk(file), name).rejects.toThrow(/APK|damaged|complete/);
  }
});

/** The signature blocks of an APK, and what is before and after them. */
function takeApart(apk: Buffer) {
  const end = apk.length - 22;
  const directory = apk.readUInt32LE(end + 16);
  const start = directory - Number(apk.readBigUInt64LE(directory - 24)) - 8;
  const blocks = new Map<number, Buffer>();
  for (let at = start + 8; at < directory - 24; ) {
    const length = 8 + Number(apk.readBigUInt64LE(at));
    blocks.set(apk.readUInt32LE(at + 8), apk.subarray(at, at + length));
    at += length;
  }
  return { before: apk.subarray(0, start), blocks, after: apk.subarray(directory) };
}

async function save(bytes: Buffer): Promise<string> {
  const file = path.join(await mkdtemp(path.join(tmpdir(), "homeport-")), "app.apk");
  await writeFile(file, bytes);
  return file;
}

test("refuses an APK that borrows the certificate of another one", async () => {
  // Newer phones only look at the v3 signature, which is right: it is the attacker's own.
  const attacker = takeApart(await readFile(fixture("v3-other-key")));
  const victim = takeApart(await readFile(fixture("v1")));
  const [v2, v3] = [0x7109871a, 0xf05368c0];
  const blocks = Buffer.concat([attacker.blocks.get(v3)!, victim.blocks.get(v2)!]);
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(blocks.length + 24));
  const after = Buffer.from(attacker.after);
  after.writeUInt32LE(attacker.before.length + blocks.length + 32, after.length - 6);
  const forged = Buffer.concat([attacker.before, size, blocks, size, Buffer.from("APK Sig Block 42"), after]);
  await expect(readApk(await save(forged))).rejects.toThrow(/signature/);
});

test("refuses an APK that was changed after signing", async () => {
  const bytes = await readFile(fixture("v1"));
  bytes[10]! ^= 1; // the time of the first file in the zip, which nothing else reads
  await expect(readApk(await save(bytes))).rejects.toThrow(/signature/);
});

test("a crafted manifest can't keep the server busy", async () => {
  const words = (...numbers: number[]) => Buffer.from(new Uint32Array(numbers).buffer);
  const longText = Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff]), Buffer.alloc(32_767, 65)]);
  const count = 500_000;
  const manyStrings = Buffer.concat([
    words(0x001c0001, 28 + count * 4 + longText.length, count, 0, 0x100, 28 + count * 4, 0),
    Buffer.alloc(count * 4),
    longText,
  ]);
  // An element that says it has 65535 attributes, all in the same place.
  const element = words(0x00100102, 56, 0, 0, 0, 0, 20, 65_535 << 16 >>> 0, 0, 0, 0, 0, 0, 0);
  for (const chunks of [[manyStrings], Array<Buffer>(100_000).fill(element)]) {
    const manifest = Buffer.concat([words(0x00080003, 0), ...chunks]);
    const name = Buffer.from("AndroidManifest.xml");
    const data = deflateRawSync(manifest);
    const local = Buffer.alloc(30);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt32LE(entry.length + name.length, 12);
    end.writeUInt32LE(local.length + name.length + data.length, 16);
    const file = await save(Buffer.concat([local, name, data, entry, name, end]));
    const start = performance.now();
    await expect(readApk(file)).rejects.toThrow(/manifest|package name/);
    expect(performance.now() - start).toBeLessThan(1000);
  }
});
