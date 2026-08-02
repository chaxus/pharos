// 生成 tether PWA 图标(纯 node,零依赖 PNG 编码)
// 图形:深底圆角方 + 两个节点被一条线相连(tether = 拴绳)
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, draw) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = draw(x / size, y / size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BG = [23, 23, 23]; // --ran-gray-1000 (Geist)
const ACCENT = [0, 107, 255]; // --ran-blue-700
const OK = [40, 169, 72]; // --ran-green-700

const A = { x: 0.33, y: 0.34, r: 0.1 };
const B = { x: 0.67, y: 0.66, r: 0.1 };

function distSeg(px, py) {
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const t = Math.max(0, Math.min(1, ((px - A.x) * dx + (py - A.y) * dy) / (dx * dx + dy * dy)));
  const cx = A.x + t * dx;
  const cy = A.y + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function draw(u, v) {
  // 圆角方形遮罩(maskable 安全区内)
  const rr = 0.18;
  const cx = Math.max(rr, Math.min(1 - rr, u));
  const cy = Math.max(rr, Math.min(1 - rr, v));
  if (Math.hypot(u - cx, v - cy) > rr) return [0, 0, 0, 0];
  // 连线
  if (distSeg(u, v) < 0.045) {
    const inA = Math.hypot(u - A.x, v - A.y) < A.r;
    const inB = Math.hypot(u - B.x, v - B.y) < B.r;
    if (!inA && !inB) return [...ACCENT, 255];
  }
  // 两个节点:上左 = 手机(accent),下右 = 设备(ok 绿,呼应在线点)
  if (Math.hypot(u - A.x, v - A.y) < A.r) return [...ACCENT, 255];
  if (Math.hypot(u - B.x, v - B.y) < B.r) return [...OK, 255];
  return [...BG, 255];
}

const out = process.argv[2];
for (const size of [192, 512, 180]) {
  const name = size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`;
  writeFileSync(`${out}/${name}`, png(size, draw));
  console.log(name, 'ok');
}
