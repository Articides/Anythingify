// Background solver: CIELAB color distance + Sobel edge weights + minimal-shift swaps

function rgbToLabArray(rgba, n) {
  const lab = new Float32Array(n * 3);
  const eps = 216 / 24389;
  const kappa = 24389 / 27;

  for (let i = 0; i < n; i++) {
    let r = rgba[i * 4] / 255;
    let g = rgba[i * 4 + 1] / 255;
    let b = rgba[i * 4 + 2] / 255;

    r = r > 0.04045 ? Math.pow((r + 0.055) / 1.055, 2.4) : r / 12.92;
    g = g > 0.04045 ? Math.pow((g + 0.055) / 1.055, 2.4) : g / 12.92;
    b = b > 0.04045 ? Math.pow((b + 0.055) / 1.055, 2.4) : b / 12.92;

    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
    const y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / 1.0;
    const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;

    const fx = x > eps ? Math.cbrt(x) : (kappa * x + 16) / 116;
    const fy = y > eps ? Math.cbrt(y) : (kappa * y + 16) / 116;
    const fz = z > eps ? Math.cbrt(z) : (kappa * z + 16) / 116;

    lab[i * 3] = 116 * fy - 16;
    lab[i * 3 + 1] = 500 * (fx - fy);
    lab[i * 3 + 2] = 200 * (fy - fz);
  }
  return lab;
}

function computeSobelWeights(rgba, size, edgeBoost) {
  const n = size * size;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  }

  const grad = new Float32Array(n);
  let maxG = 1e-6;

  for (let y = 0; y < size; y++) {
    const ym1 = Math.max(0, y - 1);
    const yp1 = Math.min(size - 1, y + 1);
    for (let x = 0; x < size; x++) {
      const xm1 = Math.max(0, x - 1);
      const xp1 = Math.min(size - 1, x + 1);

      const gx =
        -gray[ym1 * size + xm1] + gray[ym1 * size + xp1] -
        2 * gray[y * size + xm1] + 2 * gray[y * size + xp1] -
        gray[yp1 * size + xm1] + gray[yp1 * size + xp1];

      const gy =
        -gray[ym1 * size + xm1] - 2 * gray[ym1 * size + x] - gray[ym1 * size + xp1] +
        gray[yp1 * size + xm1] + 2 * gray[yp1 * size + x] + gray[yp1 * size + xp1];

      const g = Math.hypot(gx, gy);
      grad[y * size + x] = g;
      if (g > maxG) maxG = g;
    }
  }

  const weights = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    weights[i] = 0.25 + edgeBoost * Math.pow(grad[i] / maxG, 0.75);
  }
  return weights;
}

self.onmessage = function (e) {
  const { srcRGBA, dstRGBA, size, proximityWeight, edgeBoost, maxTravelRatio, minGain, iterations } = e.data;
  const n = size * size;

  const srcLab = rgbToLabArray(srcRGBA, n);
  const dstLab = rgbToLabArray(dstRGBA, n);
  const weights = computeSobelWeights(dstRGBA, size, edgeBoost);

  // Start with identity mapping (0 pixels moved initially)
  const slotToSrc = new Int32Array(n);
  for (let i = 0; i < n; i++) slotToSrc[i] = i;

  const scale = 100.0 / size;
  const scaleSq = scale * scale;
  const maxTravelPx = size * maxTravelRatio;
  const maxTravelSq = maxTravelPx * maxTravelPx;
  const startRadius = Math.max(3, Math.floor(maxTravelPx));

  function cost(srcIdx, slotIdx) {
    const s3 = srcIdx * 3;
    const d3 = slotIdx * 3;
    const dL = srcLab[s3] - dstLab[d3];
    const da = srcLab[s3 + 1] - dstLab[d3 + 1];
    const db = srcLab[s3 + 2] - dstLab[d3 + 2];
    const cErr = weights[slotIdx] * (dL * dL + da * da + db * db);

    const sx = srcIdx % size;
    const sy = (srcIdx / size) | 0;
    const tx = slotIdx % size;
    const ty = (slotIdx / size) | 0;
    const dx = sx - tx;
    const dy = sy - ty;
    const pErr = (dx * dx + dy * dy) * scaleSq;

    return cErr + proximityWeight * pErr;
  }

  const batchSize = 25000;
  const totalBatches = Math.floor(iterations / batchSize);

  for (let b = 0; b < totalBatches; b++) {
    const progress = b / Math.max(totalBatches - 1, 1);
    const radius = Math.max(1, Math.floor(startRadius * Math.pow(1 - progress, 1.3)));

    for (let k = 0; k < batchSize; k++) {
      const slotA = (Math.random() * n) | 0;
      const ax = slotA % size;
      const ay = (slotA / size) | 0;

      const dx = ((Math.random() * (2 * radius + 1)) | 0) - radius;
      const dy = ((Math.random() * (2 * radius + 1)) | 0) - radius;
      const bx = Math.max(0, Math.min(size - 1, ax + dx));
      const by = Math.max(0, Math.min(size - 1, ay + dy));
      const slotB = by * size + bx;

      if (slotA === slotB) continue;

      const srcA = slotToSrc[slotA];
      const srcB = slotToSrc[slotB];

      // Enforce leash so pixels stay within tight neighborhood
      const sax = srcA % size, say = (srcA / size) | 0;
      const sbx = srcB % size, sby = (srcB / size) | 0;
      if ((sax - bx) ** 2 + (say - by) ** 2 > maxTravelSq) continue;
      if ((sbx - ax) ** 2 + (sby - ay) ** 2 > maxTravelSq) continue;

      const current = cost(srcA, slotA) + cost(srcB, slotB);
      const swapped = cost(srcA, slotB) + cost(srcB, slotA);

      if (current - swapped > minGain) {
        slotToSrc[slotA] = srcB;
        slotToSrc[slotB] = srcA;
      }
    }

    if (b % 10 === 0) {
      self.postMessage({ type: "progress", pct: Math.round((b / totalBatches) * 100) });
    }
  }

  let movedCount = 0;
  let totalDist = 0;
  for (let slot = 0; slot < n; slot++) {
    const src = slotToSrc[slot];
    if (src !== slot) {
      movedCount++;
      totalDist += Math.hypot((src % size) - (slot % size), ((src / size) | 0) - ((slot / size) | 0));
    }
  }

  self.postMessage({
    type: "done",
    slotToSrc,
    pctMoved: ((movedCount / n) * 100).toFixed(1),
    avgDist: movedCount > 0 ? (totalDist / movedCount).toFixed(2) : "0.00",
  });
};