// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { GET } from "./route";

/*
 * Contract: src/app/icons/[size]/route.tsx exports GET(request, { params: Promise<{ size }> }).
 * size "192" or "512" -> 200 image/png of exactly that many pixels square, drawn with next/og:
 * an "S" and heart monogram in cocoa (--color-cocoa) and cream (--color-cream), full bleed (opaque
 * corners) so the 512 also works as a maskable icon. Any other size -> 404.
 */

function token(name: string): [number, number, number] {
  const css = readFileSync(resolve(__dirname, "../../globals.css"), "utf8");
  const hex = css.match(new RegExp(`--${name}:\\s*#([0-9a-fA-F]{6})\\s*;`))![1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** Minimal PNG decoder (8-bit RGB or RGBA, not interlaced). */
function decodePng(buf: Buffer) {
  expect(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
  let pos = 8;
  let width = 0, height = 0, colorType = 0, bitDepth = 0, interlace = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  expect(bitDepth).toBe(8);
  expect(interlace).toBe(0);
  expect([2, 6]).toContain(colorType);
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let out = v;
      if (filter === 1) out = v + a;
      else if (filter === 2) out = v + b;
      else if (filter === 3) out = v + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        out = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      px[y * stride + x] = out & 0xff;
    }
  }
  const at = (x: number, y: number) => {
    const i = y * stride + x * bpp;
    return [px[i], px[i + 1], px[i + 2], bpp === 4 ? px[i + 3] : 255];
  };
  return { width, height, at };
}

const near = (p: number[], c: [number, number, number], tol = 24) =>
  Math.abs(p[0] - c[0]) <= tol && Math.abs(p[1] - c[1]) <= tol && Math.abs(p[2] - c[2]) <= tol;

const call = (size: string) =>
  GET(new Request(`http://localhost:3000/icons/${encodeURIComponent(size)}`), {
    params: Promise.resolve({ size }),
  });

describe("/icons/[size]", () => {
  it("returns PNGs at 192 and 512 in brand colours", async () => {
    const cocoa = token("color-cocoa");
    const cream = token("color-cream");
    for (const size of [192, 512]) {
      const res = await call(String(size));
      expect(res.status, `${size}`).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/^image\/png/);
      const png = decodePng(Buffer.from(await res.arrayBuffer()));
      expect(png.width).toBe(size);
      expect(png.height).toBe(size);

      // Full bleed: every corner is opaque and in a brand colour (safe for a maskable icon).
      for (const [x, y] of [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]]) {
        const p = png.at(x, y);
        expect(p[3], `corner ${x},${y} opaque`).toBe(255);
        expect(near(p, cocoa) || near(p, cream), `corner ${x},${y} is cocoa or cream`).toBe(true);
      }
      // Both brand colours are clearly used (the monogram on the background).
      let nCocoa = 0, nCream = 0, total = 0;
      for (let y = 0; y < size; y += 4) {
        for (let x = 0; x < size; x += 4) {
          const p = png.at(x, y);
          total++;
          if (near(p, cocoa)) nCocoa++;
          else if (near(p, cream)) nCream++;
        }
      }
      expect(nCocoa / total, "cocoa share").toBeGreaterThan(0.03);
      expect(nCream / total, "cream share").toBeGreaterThan(0.03);
    }
  });

  it("other sizes are 404", async () => {
    for (const size of ["64", "180", "193", "1024", "0192", "192x192", "192.png", "-512", "abc", "", "../512", "512 "]) {
      const res = await call(size);
      expect(res.status, JSON.stringify(size)).toBe(404);
    }
  });
});
