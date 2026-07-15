// build/icon.ico を依存パッケージなしで生成する。
// UI ヘッダーの「L」ロゴ(角丸四角 #3160a8 + 白い L)を 16/32/48/256px で描画し、
// 16〜48px は 32bit DIB、256px は PNG として ICO に格納する。
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const ROOT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT_PATH = path.join(ROOT_DIR, "build", "icon.ico");

const ACCENT = [0x31, 0x60, 0xa8, 0xff];
const WHITE = [0xff, 0xff, 0xff, 0xff];

function drawIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;

  const insideRoundedRect = (x, y) => {
    const cx = Math.min(Math.max(x, radius), size - radius);
    const cy = Math.min(Math.max(y, radius), size - radius);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= radius * radius;
  };

  // "L" は縦棒と横棒の2つの矩形で描ける
  const vBar = { x0: 0.34, x1: 0.48, y0: 0.24, y1: 0.76 };
  const hBar = { x0: 0.34, x1: 0.7, y0: 0.62, y1: 0.76 };
  const insideBar = (bar, fx, fy) => fx >= bar.x0 && fx < bar.x1 && fy >= bar.y0 && fy < bar.y1;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      if (!insideRoundedRect(px, py)) {
        continue;
      }
      const fx = px / size;
      const fy = py / size;
      const color = insideBar(vBar, fx, fy) || insideBar(hBar, fx, fy) ? WHITE : ACCENT;
      pixels.set(color, (y * size + x) * 4);
    }
  }

  return pixels;
}

/* ---- PNG encoding ---- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(pixels, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA

  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---- ICO の 32bit DIB エントリ ---- */

function encodeDib(pixels, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR + AND マスク分の高さ
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);

  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = ((size - 1 - y) * size + x) * 4; // bottom-up
      const dst = (y * size + x) * 4;
      xor[dst] = pixels[src + 2]; // B
      xor[dst + 1] = pixels[src + 1]; // G
      xor[dst + 2] = pixels[src]; // R
      xor[dst + 3] = pixels[src + 3]; // A
    }
  }

  const maskStride = Math.ceil(size / 32) * 4;
  const andMask = Buffer.alloc(maskStride * size); // 全ピクセル不透明(アルファで制御)

  return Buffer.concat([header, xor, andMask]);
}

/* ---- ICO container ---- */

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(entries.length, 4);

  const directory = [];
  const blobs = [];
  let offset = 6 + entries.length * 16;

  for (const { size, data } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    directory.push(entry);
    blobs.push(data);
    offset += data.length;
  }

  return Buffer.concat([header, ...directory, ...blobs]);
}

const entries = [
  ...[16, 32, 48].map((size) => ({ size, data: encodeDib(drawIcon(size), size) })),
  { size: 256, data: encodePng(drawIcon(256), 256) },
];

mkdirSync(path.dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, buildIco(entries));
console.log(`icon written: ${OUT_PATH}`);
