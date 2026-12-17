const srcInput = document.getElementById("srcInput");
const dstInput = document.getElementById("dstInput");
const srcPreview = document.getElementById("srcPreview");
const dstPreview = document.getElementById("dstPreview");
const srcThumbWrap = document.getElementById("srcThumbWrap");
const dstThumbWrap = document.getElementById("dstThumbWrap");
const mainCanvas = document.getElementById("mainCanvas");
const mainCtx = mainCanvas.getContext("2d");
const stageSkeleton = document.getElementById("stageSkeleton");
const skeletonLabel = document.getElementById("skeletonLabel");

const proxSlider = document.getElementById("proxSlider");
const speedSlider = document.getElementById("speedSlider");
const sizeSelect = document.getElementById("sizeSelect");
const solveBtn = document.getElementById("solveBtn");
const playPauseBtn = document.getElementById("playPauseBtn");
const reverseBtn = document.getElementById("reverseBtn");
const saveGifBtn = document.getElementById("saveGifBtn");
const statusText = document.getElementById("statusText");
const statsText = document.getElementById("statsText");

let gridSize = parseInt(sizeSelect.value, 10);
let srcImageObj = null;
let dstImageObj = null;

// Physics simulation state
let animId = null;
let isPaused = false;
let isReversed = false;
let simTime = 0;
let particles = null;

// --- 1. Editorial / Film-Toned Default Presets ---
function createPresetCanvas(name, size = 160) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");

  if (name === "dusk") {
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, "#1c1f26");
    g.addColorStop(0.48, "#5c3a32");
    g.addColorStop(0.75, "#c47d4e");
    g.addColorStop(0.77, "#24221f");
    g.addColorStop(1, "#141312");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#e8d5b7";
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.62, size * 0.16, 0, Math.PI * 2);
    ctx.fill();
  } else if (name === "tide") {
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, "#182226");
    g.addColorStop(0.5, "#365359");
    g.addColorStop(1, "#8fa399");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "rgba(235, 232, 223, 0.22)";
    for (let y = 24; y < size; y += 28) {
      ctx.beginPath();
      ctx.arc(size * 0.5, y, size * 0.34, 0, Math.PI);
      ctx.fill();
    }
  } else if (name === "grid") {
    const tones = ["#232220", "#59554e", "#9e988d", "#d6d1c4", "#8c3b2b", "#3d4f49"];
    const step = size / 6;
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        ctx.fillStyle = tones[(x + y) % tones.length];
        ctx.fillRect(x * step, y * step, step + 1, step + 1);
      }
    }
  } else if (name === "cat") {
    ctx.fillStyle = "#1f1e1c";
    ctx.fillRect(0, 0, size, size);
    // Ears
    ctx.fillStyle = "#b87a4b";
    ctx.beginPath();
    ctx.moveTo(size * 0.24, size * 0.45);
    ctx.lineTo(size * 0.28, size * 0.15);
    ctx.lineTo(size * 0.46, size * 0.32);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(size * 0.76, size * 0.45);
    ctx.lineTo(size * 0.72, size * 0.15);
    ctx.lineTo(size * 0.54, size * 0.32);
    ctx.fill();
    // Head
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.55, size * 0.3, 0, Math.PI * 2);
    ctx.fill();
    // Eyes
    ctx.fillStyle = "#141312";
    ctx.beginPath();
    ctx.arc(size * 0.39, size * 0.5, size * 0.045, 0, Math.PI * 2);
    ctx.arc(size * 0.61, size * 0.5, size * 0.045, 0, Math.PI * 2);
    ctx.fill();
    // Nose & whiskers
    ctx.fillStyle = "#7a3b2e";
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.58, size * 0.03, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#e6e2d8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size * 0.15, size * 0.56); ctx.lineTo(size * 0.34, size * 0.58);
    ctx.moveTo(size * 0.85, size * 0.56); ctx.lineTo(size * 0.66, size * 0.58);
    ctx.stroke();
  } else if (name === "portrait") {
    ctx.fillStyle = "#1b1b1a";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#d9d2c5";
    ctx.beginPath();
    ctx.ellipse(size * 0.5, size * 0.48, size * 0.25, size * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1b1b1a";
    ctx.fillRect(size * 0.34, size * 0.41, size * 0.1, size * 0.045);
    ctx.fillRect(size * 0.56, size * 0.41, size * 0.1, size * 0.045);
    ctx.fillRect(size * 0.41, size * 0.62, size * 0.18, size * 0.04);
  } else if (name === "emblem") {
    ctx.fillStyle = "#1a1918";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "#d6cfc2";
    ctx.lineWidth = 10;
    ctx.strokeRect(size * 0.22, size * 0.22, size * 0.56, size * 0.56);
    ctx.fillStyle = "#c94a2c";
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.5, size * 0.14, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function getSquareImageData(source, size) {
  const off = document.createElement("canvas");
  off.width = off.height = size;
  const ctx = off.getContext("2d");
  const sw = source.width;
  const sh = source.height;
  const side = Math.min(sw, sh);
  const sx = Math.floor((sw - side) / 2);
  const sy = Math.floor((sh - side) / 2);
  ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size);
}

function updatePreviews() {
  if (srcImageObj) {
    srcPreview.width = srcPreview.height = gridSize;
    srcPreview.getContext("2d").putImageData(getSquareImageData(srcImageObj, gridSize), 0, 0);
    srcThumbWrap.classList.remove("skeleton");
  }
  if (dstImageObj) {
    dstPreview.width = dstPreview.height = gridSize;
    dstPreview.getContext("2d").putImageData(getSquareImageData(dstImageObj, gridSize), 0, 0);
    dstThumbWrap.classList.remove("skeleton");
  }
}

function loadUploadedFile(file, isSource) {
  const wrap = isSource ? srcThumbWrap : dstThumbWrap;
  wrap.classList.add("skeleton");

  const img = new Image();
  img.onload = () => {
    if (isSource) srcImageObj = img;
    else dstImageObj = img;
    updatePreviews();
    if (isSource && particles === null) {
      mainCtx.imageSmoothingEnabled = false;
      mainCtx.drawImage(srcPreview, 0, 0, mainCanvas.width, mainCanvas.height);
    }
  };
  img.src = URL.createObjectURL(file);
}

// Initialize defaults
srcImageObj = createPresetCanvas("dusk");
dstImageObj = createPresetCanvas("cat");
updatePreviews();
mainCtx.imageSmoothingEnabled = false;
mainCtx.drawImage(srcPreview, 0, 0, mainCanvas.width, mainCanvas.height);

// UI Listeners
srcInput.addEventListener("change", (e) => {
  if (e.target.files[0]) {
    document.querySelectorAll('[data-target="src"]').forEach((b) => b.classList.remove("active"));
    loadUploadedFile(e.target.files[0], true);
  }
});

dstInput.addEventListener("change", (e) => {
  if (e.target.files[0]) {
    document.querySelectorAll('[data-target="dst"]').forEach((b) => b.classList.remove("active"));
    loadUploadedFile(e.target.files[0], false);
  }
});

document.querySelectorAll("[data-preset]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.target;
    document.querySelectorAll(`[data-target="${target}"]`).forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    const presetCanvas = createPresetCanvas(btn.dataset.preset);
    if (target === "src") {
      srcImageObj = presetCanvas;
      if (particles === null) {
        updatePreviews();
        mainCtx.imageSmoothingEnabled = false;
        mainCtx.drawImage(srcPreview, 0, 0, mainCanvas.width, mainCanvas.height);
        return;
      }
    } else {
      dstImageObj = presetCanvas;
    }
    updatePreviews();
  });
});

proxSlider.addEventListener("input", () => (document.getElementById("proxVal").textContent = proxSlider.value));
speedSlider.addEventListener("input", () => (document.getElementById("speedVal").textContent = speedSlider.value + "x"));
sizeSelect.addEventListener("change", () => {
  gridSize = parseInt(sizeSelect.value, 10);
  document.getElementById("sizeVal").textContent = `${gridSize}x${gridSize}`;
  updatePreviews();
});

// --- 2. Run Solver in Web Worker with Stage Skeleton Loader ---
const worker = new Worker("worker.js");

solveBtn.addEventListener("click", () => {
  if (animId) cancelAnimationFrame(animId);
  solveBtn.disabled = true;
  playPauseBtn.disabled = true;
  reverseBtn.disabled = true;
  saveGifBtn.disabled = true;

  stageSkeleton.hidden = false;
  skeletonLabel.textContent = "COMPUTING PERMUTATION... 0%";
  statusText.textContent = "SOLVING OPTIMAL PIXEL SHIFT...";
  statsText.textContent = "MOVED: --% | DIST: -- PX";

  const srcData = getSquareImageData(srcImageObj, gridSize);
  const dstData = getSquareImageData(dstImageObj, gridSize);

  worker.postMessage({
    srcRGBA: srcData.data,
    dstRGBA: dstData.data,
    size: gridSize,
    proximityWeight: parseFloat(proxSlider.value),
    edgeBoost: 8.0,
    maxTravelRatio: 0.25,
    minGain: 15.0,
    iterations: 2200000,
  });
});

worker.onmessage = function (e) {
  if (e.data.type === "progress") {
    skeletonLabel.textContent = `COMPUTING PERMUTATION... ${e.data.pct}%`;
  } else if (e.data.type === "done") {
    stageSkeleton.hidden = true;
    solveBtn.disabled = false;
    playPauseBtn.disabled = false;
    reverseBtn.disabled = false;
    saveGifBtn.disabled = false;

    statusText.textContent = "SIMULATION ACTIVE";
    statsText.textContent = `MOVED: ${e.data.pctMoved}% | DIST: ${e.data.avgDist} PX`;

    startPhysicsAnimation(getSquareImageData(srcImageObj, gridSize).data, e.data.slotToSrc, gridSize);
  }
};

// --- 3. Real-Time Particle Physics Engine ---
function startPhysicsAnimation(srcRGBA, slotToSrc, size) {
  const n = size * size;
  const srcToSlot = new Int32Array(n);
  for (let slot = 0; slot < n; slot++) srcToSlot[slotToSrc[slot]] = slot;

  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const tx = new Float32Array(n);
  const ty = new Float32Array(n);
  const moving = new Uint8Array(n);
  const colors = new Array(n);

  for (let i = 0; i < n; i++) {
    sx[i] = px[i] = i % size;
    sy[i] = py[i] = (i / size) | 0;
    tx[i] = srcToSlot[i] % size;
    ty[i] = (srcToSlot[i] / size) | 0;
    if (srcToSlot[i] !== i) {
      moving[i] = 1;
      vx[i] = (Math.random() - 0.5) * 0.2;
      vy[i] = (Math.random() - 0.5)
