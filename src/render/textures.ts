// Procedural tileable PBR texture generator (<canvas>) with deterministic seeded noise.
// Generates albedo (sRGB), bumpMap, and roughnessMap sets for lush Swiss Alps surfaces.

import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
}

function hash(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileNoise(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const i0 = ((ix % freq) + freq) % freq;
  const i1 = (i0 + 1) % freq;
  const j0 = ((iy % freq) + freq) % freq;
  const j1 = (j0 + 1) % freq;

  const a = hash(i0, j0, seed);
  const b = hash(i1, j0, seed);
  const c = hash(i0, j1, seed);
  const d = hash(i1, j1, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function tileFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, freq, seed + i * 19.3) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Organic alpine meadow turf & clover multiplier (multiplies cleanly with vertexColors). */
export function createMeadowPBR(repeat = 26): PBRTextureSet {
  const size = 256;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);
  const [roughC, roughCtx] = makeCanvas(size);

  const aImg = albedoCtx.createImageData(size, size);
  const bImg = bumpCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = tileFbm(u, v, 4, 4, 1.3);
      const fine = tileFbm(u, v, 24, 2, 7.9);
      const blade = Math.sin(u * Math.PI * 32 + fine * 5) * 0.5 + 0.5;
      const shade = 0.84 + macro * 0.14 + (fine - 0.5) * 0.08 + blade * 0.03;

      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.min(255, Math.round(shade * 246));
      aImg.data[idx + 1] = Math.min(255, Math.round(shade * 255));
      aImg.data[idx + 2] = Math.min(255, Math.round(shade * 238));
      aImg.data[idx + 3] = 255;

      const h = Math.round(Math.max(0, Math.min(255, (macro * 0.4 + fine * 0.45 + blade * 0.15) * 255)));
      bImg.data[idx] = h;
      bImg.data[idx + 1] = h;
      bImg.data[idx + 2] = h;
      bImg.data[idx + 3] = 255;

      const r = Math.round((0.76 + (1 - fine) * 0.2) * 255);
      rImg.data[idx] = r;
      rImg.data[idx + 1] = r;
      rImg.data[idx + 2] = r;
      rImg.data[idx + 3] = 255;
    }
  }
  albedoCtx.putImageData(aImg, 0, 0);
  bumpCtx.putImageData(bImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  // Add subtle scattered grass blade flecks
  for (let i = 0; i < 650; i++) {
    const px = hash(i, 1, 9.1) * size;
    const py = hash(i, 2, 9.1) * size;
    const ang = (hash(i, 3, 9.1) - 0.5) * 0.9;
    const len = 3 + hash(i, 4, 9.1) * 5;
    albedoCtx.strokeStyle = i % 3 === 0 ? 'rgba(218, 232, 198, 0.35)' : 'rgba(195, 210, 180, 0.28)';
    albedoCtx.lineWidth = 1;
    albedoCtx.beginPath();
    albedoCtx.moveTo(px, py);
    albedoCtx.lineTo(px + Math.sin(ang) * len, py - Math.cos(ang) * len);
    albedoCtx.stroke();
  }

  return {
    map: finalizeTexture(albedoC, repeat, repeat, true),
    bumpMap: finalizeTexture(bumpC, repeat, repeat, false),
    roughnessMap: finalizeTexture(roughC, repeat, repeat, false),
  };
}

/** Stratified Swiss Alpine granite with quartz flecks & fractures. */
export function createGranitePBR(repeatX = 2, repeatY = 2): PBRTextureSet {
  const size = 256;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);
  const [roughC, roughCtx] = makeCanvas(size);

  const aImg = albedoCtx.createImageData(size, size);
  const bImg = bumpCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const strata = tileFbm(u * 0.7, v * 1.4, 4, 4, 11.2);
      const grain = tileFbm(u, v, 16, 3, 27.4);
      const crackRaw = Math.abs(tileFbm(u, v, 8, 3, 41.7) * 2 - 1);
      const crack = crackRaw < 0.065 ? crackRaw / 0.065 : 1.0;

      const base = (0.58 + strata * 0.28 + (grain - 0.5) * 0.22) * (0.55 + crack * 0.45);
      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.round(Math.min(255, base * 222));
      aImg.data[idx + 1] = Math.round(Math.min(255, base * 226));
      aImg.data[idx + 2] = Math.round(Math.min(255, base * 234));
      aImg.data[idx + 3] = 255;

      const h = Math.round(Math.max(0, Math.min(255, (strata * 0.45 + grain * 0.35) * crack * 255)));
      bImg.data[idx] = h;
      bImg.data[idx + 1] = h;
      bImg.data[idx + 2] = h;
      bImg.data[idx + 3] = 255;

      const rough = Math.round((0.68 + (1 - grain) * 0.28) * 255);
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }
  albedoCtx.putImageData(aImg, 0, 0);
  bumpCtx.putImageData(bImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeTexture(albedoC, repeatX, repeatY, true),
    bumpMap: finalizeTexture(bumpC, repeatX, repeatY, false),
    roughnessMap: finalizeTexture(roughC, repeatX, repeatY, false),
  };
}

/** Weathered Swiss larch horizontal timber planks/logs with grain & chinking. */
export function createTimberPBR(repeatX = 2, repeatY = 2): PBRTextureSet {
  const size = 256;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);
  const [roughC, roughCtx] = makeCanvas(size);

  const aImg = albedoCtx.createImageData(size, size);
  const bImg = bumpCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);

  const planks = 6;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const plankF = v * planks;
    const plankIdx = Math.floor(plankF);
    const localV = plankF - plankIdx;
    const seam = Math.min(localV, 1 - localV);
    const seamShade = seam < 0.06 ? 0.35 + (seam / 0.06) * 0.65 : 1.0;
    const plankVar = 0.86 + hash(plankIdx, 3, 55.2) * 0.26;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = tileFbm(u * 0.4 + plankIdx * 0.17, v * 3.2, 8, 3, 33.1);
      const streak = Math.sin((localV * 14 + grain * 4.5) * Math.PI) * 0.08;
      const val = Math.max(0, Math.min(1.1, (0.76 + grain * 0.22 + streak) * plankVar * seamShade));

      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.min(255, Math.round(val * 142));
      aImg.data[idx + 1] = Math.min(255, Math.round(val * 92));
      aImg.data[idx + 2] = Math.min(255, Math.round(val * 54));
      aImg.data[idx + 3] = 255;

      const h = Math.round(Math.max(0, Math.min(255, (0.35 + grain * 0.45 + streak) * seamShade * 255)));
      bImg.data[idx] = h;
      bImg.data[idx + 1] = h;
      bImg.data[idx + 2] = h;
      bImg.data[idx + 3] = 255;

      const r = Math.round((0.72 + (1 - grain) * 0.22) * 255);
      rImg.data[idx] = r;
      rImg.data[idx + 1] = r;
      rImg.data[idx + 2] = r;
      rImg.data[idx + 3] = 255;
    }
  }
  albedoCtx.putImageData(aImg, 0, 0);
  bumpCtx.putImageData(bImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeTexture(albedoC, repeatX, repeatY, true),
    bumpMap: finalizeTexture(bumpC, repeatX, repeatY, false),
    roughnessMap: finalizeTexture(roughC, repeatX, repeatY, false),
  };
}

/** Staggered terracotta alpine roof shingles. */
export function createRoofShinglesPBR(repeatX = 4, repeatY = 2): PBRTextureSet {
  const size = 256;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);

  albedoCtx.fillStyle = '#5e2318';
  albedoCtx.fillRect(0, 0, size, size);
  bumpCtx.fillStyle = '#242424';
  bumpCtx.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 8;
  const rw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (rw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * rw + offset;
      const y = r * rh;
      const n = hash(c + 10, r, 72.1);
      const red = Math.round(138 + n * 44);
      const green = Math.round(52 + n * 24);
      const blue = Math.round(36 + n * 16);

      albedoCtx.fillStyle = `rgb(${red},${green},${blue})`;
      albedoCtx.fillRect(x + 1.5, y + 1, rw - 3, rh - 2.5);
      albedoCtx.fillStyle = `rgba(255, 220, 180, ${0.08 + n * 0.08})`;
      albedoCtx.fillRect(x + 2, y + 1.5, rw - 4, rh * 0.25);

      const g = bumpCtx.createLinearGradient(0, y, 0, y + rh);
      g.addColorStop(0, '#444444');
      g.addColorStop(0.8, '#dcdcdc');
      g.addColorStop(1, '#202020');
      bumpCtx.fillStyle = g;
      bumpCtx.fillRect(x + 1.5, y + 1, rw - 3, rh - 2);
    }
  }

  return {
    map: finalizeTexture(albedoC, repeatX, repeatY, true),
    bumpMap: finalizeTexture(bumpC, repeatX, repeatY, false),
  };
}

/** Rustic alpine masonry stone foundation & pale plaster mortar. */
export function createStoneWallPBR(repeatX = 2, repeatY = 1): PBRTextureSet {
  const size = 256;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);

  albedoCtx.fillStyle = '#c2bcb0';
  albedoCtx.fillRect(0, 0, size, size);
  bumpCtx.fillStyle = '#383838';
  bumpCtx.fillRect(0, 0, size, size);

  const rows = 6;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    let x = (r % 2) * -22;
    let c = 0;
    while (x < size + 24) {
      const w = 34 + Math.round(hash(c, r, 14.3) * 26);
      const n = hash(c, r + 9, 88.2);
      const shade = Math.round(135 + n * 58);
      const warm = Math.round(n * 12);
      albedoCtx.fillStyle = `rgb(${shade + warm},${shade + warm * 0.5},${shade - 6})`;
      albedoCtx.beginPath();
      albedoCtx.roundRect(x + 2, r * rh + 2, w - 4, rh - 4, 5);
      albedoCtx.fill();

      const bh = Math.round(160 + n * 85);
      bumpCtx.fillStyle = `rgb(${bh},${bh},${bh})`;
      bumpCtx.beginPath();
      bumpCtx.roundRect(x + 2, r * rh + 2, w - 4, rh - 4, 5);
      bumpCtx.fill();

      x += w;
      c++;
    }
  }

  return {
    map: finalizeTexture(albedoC, repeatX, repeatY, true),
    bumpMap: finalizeTexture(bumpC, repeatX, repeatY, false),
  };
}

/** Deeply furrowed spruce tree bark. */
export function createBarkPBR(): PBRTextureSet {
  const size = 128;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);

  const aImg = albedoCtx.createImageData(size, size);
  const bImg = bumpCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const furrow = tileFbm(u * 3.0, v * 0.45, 6, 3, 62.5);
      const fine = tileFbm(u, v, 16, 2, 13.7);
      const val = 0.52 + furrow * 0.42 + fine * 0.14;
      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.min(255, Math.round(val * 108));
      aImg.data[idx + 1] = Math.min(255, Math.round(val * 74));
      aImg.data[idx + 2] = Math.min(255, Math.round(val * 48));
      aImg.data[idx + 3] = 255;

      const h = Math.round(Math.min(255, val * 220));
      bImg.data[idx] = h;
      bImg.data[idx + 1] = h;
      bImg.data[idx + 2] = h;
      bImg.data[idx + 3] = 255;
    }
  }
  albedoCtx.putImageData(aImg, 0, 0);
  bumpCtx.putImageData(bImg, 0, 0);

  return {
    map: finalizeTexture(albedoC, 2, 3, true),
    bumpMap: finalizeTexture(bumpC, 2, 3, false),
  };
}

/** Textured spruce needle boughs. */
export function createNeedlesPBR(): PBRTextureSet {
  const size = 256;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);
  const [roughC, roughCtx] = makeCanvas(size);

  albedoCtx.fillStyle = '#24452b';
  albedoCtx.fillRect(0, 0, size, size);
  bumpCtx.fillStyle = '#505050';
  bumpCtx.fillRect(0, 0, size, size);
  roughCtx.fillStyle = '#d8d8d8';
  roughCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1600; i++) {
    const px = hash(i, 1, 22.7) * size;
    const py = hash(i, 2, 22.7) * size;
    const ang = hash(i, 3, 22.7) * Math.PI * 2;
    const len = 7 + hash(i, 4, 22.7) * 9;
    const bright = hash(i, 5, 22.7);
    const r = Math.round(30 + bright * 34);
    const g = Math.round(64 + bright * 68);
    const b = Math.round(36 + bright * 30);

    albedoCtx.strokeStyle = `rgb(${r},${g},${b})`;
    albedoCtx.lineWidth = 2.0;
    albedoCtx.beginPath();
    albedoCtx.moveTo(px, py);
    albedoCtx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
    albedoCtx.stroke();

    const bh = Math.round(90 + bright * 160);
    bumpCtx.strokeStyle = `rgb(${bh},${bh},${bh})`;
    bumpCtx.lineWidth = 2;
    bumpCtx.beginPath();
    bumpCtx.moveTo(px, py);
    bumpCtx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
    bumpCtx.stroke();
  }

  return {
    map: finalizeTexture(albedoC, 2, 2, true),
    bumpMap: finalizeTexture(bumpC, 2, 2, false),
    roughnessMap: finalizeTexture(roughC, 2, 2, false),
  };
}

/** Soft scalloped chicken plumage & downy feather bump/roughness relief. */
export function createFeatherPBR(): PBRTextureSet {
  const size = 256;
  const [albedoC, albedoCtx] = makeCanvas(size);
  const [bumpC, bumpCtx] = makeCanvas(size);
  const [roughC, roughCtx] = makeCanvas(size);

  albedoCtx.fillStyle = '#efefef';
  albedoCtx.fillRect(0, 0, size, size);
  bumpCtx.fillStyle = '#6e6e6e';
  bumpCtx.fillRect(0, 0, size, size);
  roughCtx.fillStyle = '#c4c4c4';
  roughCtx.fillRect(0, 0, size, size);

  const rows = 14;
  const cols = 10;
  const fw = size / cols;
  const fh = size / rows;

  for (let r = -1; r <= rows; r++) {
    const off = (r % 2) * (fw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const cx = c * fw + off + fw * 0.5;
      const cy = r * fh + fh * 0.5;
      const n = hash(c + 4, r + 4, 91.3);
      const val = Math.round(220 + n * 35);

      albedoCtx.fillStyle = `rgb(${val},${val},${Math.max(200, val - 8)})`;
      albedoCtx.beginPath();
      albedoCtx.ellipse(cx, cy, fw * 0.58, fh * 0.72, 0, 0, Math.PI * 2);
      albedoCtx.fill();
      albedoCtx.strokeStyle = 'rgba(180, 165, 145, 0.25)';
      albedoCtx.lineWidth = 1;
      albedoCtx.stroke();

      const bg = bumpCtx.createRadialGradient(cx, cy - 3, 2, cx, cy, fh * 0.78);
      bg.addColorStop(0, '#f2f2f2');
      bg.addColorStop(0.7, '#a8a8a8');
      bg.addColorStop(1, '#3a3a3a');
      bumpCtx.fillStyle = bg;
      bumpCtx.beginPath();
      bumpCtx.ellipse(cx, cy, fw * 0.56, fh * 0.72, 0, 0, Math.PI * 2);
      bumpCtx.fill();

      const rVal = Math.round(148 + n * 70);
      roughCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      roughCtx.beginPath();
      roughCtx.ellipse(cx, cy, fw * 0.55, fh * 0.7, 0, 0, Math.PI * 2);
      roughCtx.fill();
    }
  }

  return {
    map: finalizeTexture(albedoC, 2, 2, true),
    bumpMap: finalizeTexture(bumpC, 2, 2, false),
    roughnessMap: finalizeTexture(roughC, 2, 2, false),
  };
}

/** Soft radial contact shadow decal beneath birds' feet. */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size);
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(10, 16, 10, 0.52)');
  grad.addColorStop(0.5, 'rgba(12, 18, 12, 0.26)');
  grad.addColorStop(1, 'rgba(12, 18, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
