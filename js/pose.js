/**
 * GarryFit AI — Pose Detection & Skeleton Overlay
 * Uses MediaPipe Pose Landmarker (via jsDelivr CDN) for real-time,
 * 100% browser-local body landmark detection. No video leaves your device.
 */

export const LM = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28
};

export const POSE_CONNECTIONS = [
  [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER],
  [LM.LEFT_SHOULDER, LM.LEFT_ELBOW],
  [LM.LEFT_ELBOW, LM.LEFT_WRIST],
  [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW],
  [LM.RIGHT_ELBOW, LM.RIGHT_WRIST],
  [LM.LEFT_SHOULDER, LM.LEFT_HIP],
  [LM.RIGHT_SHOULDER, LM.RIGHT_HIP],
  [LM.LEFT_HIP, LM.RIGHT_HIP],
  [LM.LEFT_HIP, LM.LEFT_KNEE],
  [LM.LEFT_KNEE, LM.LEFT_ANKLE],
  [LM.RIGHT_HIP, LM.RIGHT_KNEE],
  [LM.RIGHT_KNEE, LM.RIGHT_ANKLE]
];

let poseLandmarker = null;
let loadingPromise = null;

export const MEDIAPIPE_MODEL_CACHE = 'fitcount-ai-model-v1';
export const MEDIAPIPE_ASSETS = {
  bundle: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs',
  wasmBase: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
  model: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'
};

/**
 * Check if the MediaPipe pose model is already saved in browser Cache Storage.
 */
export async function isPoseModelCached() {
  if (!('caches' in window)) return false;
  try {
    const cache = await caches.open(MEDIAPIPE_MODEL_CACHE);
    const hit = await cache.match(MEDIAPIPE_ASSETS.model);
    return Boolean(hit);
  } catch {
    return false;
  }
}

/**
 * Preload & cache MediaPipe vision runtime + pose model so live AI tracking
 * works even without internet (e.g., Airplane Mode / offline PWA).
 */
export async function preloadPoseModelForOffline(onStatus) {
  if (!('caches' in window)) {
    throw new Error('Offline caching is not supported in this browser.');
  }
  const cache = await caches.open(MEDIAPIPE_MODEL_CACHE);
  const urls = [
    MEDIAPIPE_ASSETS.bundle,
    `${MEDIAPIPE_ASSETS.wasmBase}/vision_wasm_internal.js`,
    `${MEDIAPIPE_ASSETS.wasmBase}/vision_wasm_internal.wasm`,
    MEDIAPIPE_ASSETS.model
  ];

  for (let i = 0; i < urls.length; i++) {
    onStatus?.(`Caching offline AI (${i + 1}/${urls.length})...`);
    const existing = await cache.match(urls[i]);
    if (existing) continue;
    const res = await fetch(urls[i], { mode: 'cors' });
    if (!res.ok) throw new Error(`Failed to download asset ${i + 1}`);
    await cache.put(urls[i], res.clone());
  }
  onStatus?.('Offline AI Ready!');
  return true;
}

/**
 * Dynamically load MediaPipe PoseLandmarker from CDN (or Service Worker cache when offline).
 */
export async function loadPoseLandmarker(onStatus) {
  if (poseLandmarker) return poseLandmarker;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      onStatus?.('Loading AI vision library...');
      const vision = await import(MEDIAPIPE_ASSETS.bundle);
      const { FilesetResolver, PoseLandmarker } = vision;

      onStatus?.('Initializing WebAssembly runtime...');
      const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_ASSETS.wasmBase);

      onStatus?.('Loading pose model...');
      try {
        poseLandmarker = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: MEDIAPIPE_ASSETS.model,
            delegate: 'GPU'
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5
        });
      } catch {
        // Fallback to CPU delegate if WebGL/GPU unavailable
        poseLandmarker = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: MEDIAPIPE_ASSETS.model,
            delegate: 'CPU'
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5
        });
      }

      onStatus?.('AI Pose Model Ready');
      return poseLandmarker;
    } catch (err) {
      loadingPromise = null;
      throw err;
    }
  })();

  return loadingPromise;
}

/**
 * Calculate 2D joint angle (degrees) at vertex b formed by points a-b-c.
 */
export function calculateAngle(a, b, c) {
  if (!a || !b || !c) return null;
  const rad = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let deg = Math.abs((rad * 180) / Math.PI);
  if (deg > 180) deg = 360 - deg;
  return deg;
}

export function pointVisible(p, minVis = 0.45) {
  return Boolean(p && (p.visibility === undefined || p.visibility >= minVis));
}

export function distance2D(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Exponential Moving Average smoother to prevent jittery angles.
 */
export class AngleSmoother {
  constructor(alpha = 0.35) {
    this.alpha = alpha;
    this.value = null;
  }
  reset() {
    this.value = null;
  }
  update(next) {
    if (next === null || Number.isNaN(next)) return this.value;
    if (this.value === null) this.value = next;
    else this.value = this.alpha * next + (1 - this.alpha) * this.value;
    return this.value;
  }
}

/**
 * Compute exact rendered rectangle of a video inside a canvas for
 * object-fit: 'contain' (full uncropped wide view) or 'cover' (filled view).
 */
export function getVideoDrawRect(canvasW, canvasH, videoW, videoH, fit = 'contain') {
  if (!videoW || !videoH || !canvasW || !canvasH) {
    return { x: 0, y: 0, w: canvasW, h: canvasH };
  }
  const scale =
    fit === 'cover'
      ? Math.max(canvasW / videoW, canvasH / videoH)
      : Math.min(canvasW / videoW, canvasH / videoH);
  const w = videoW * scale;
  const h = videoH * scale;
  return {
    x: (canvasW - w) / 2,
    y: (canvasH - h) / 2,
    w,
    h
  };
}

/**
 * Draw pose skeleton and optional highlighted joint angle badge on canvas.
 */
export function drawPoseOverlay(ctx, width, height, landmarks, options = {}) {
  const {
    accentColor = '#22c55e',
    goodForm = true,
    angleText = '',
    anglePoint = null,
    mirror = true,
    darkBg = false,
    videoRect = null
  } = options;

  ctx.clearRect(0, 0, width, height);

  if (darkBg) {
    const grad = ctx.createRadialGradient(width * 0.5, height * 0.4, 20, width * 0.5, height * 0.5, width * 0.7);
    grad.addColorStop(0, '#132238');
    grad.addColorStop(1, '#070d19');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle floor grid line
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(width * 0.1, height * 0.86);
    ctx.lineTo(width * 0.9, height * 0.86);
    ctx.stroke();
  }

  if (!landmarks || landmarks.length < 29) return;

  const rect = videoRect || { x: 0, y: 0, w: width, h: height };
  const px = (pt) => ({
    x: rect.x + (mirror ? 1 - pt.x : pt.x) * rect.w,
    y: rect.y + pt.y * rect.h
  });

  const lineColor = goodForm ? accentColor : '#f59e0b';

  // Connections
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = darkBg ? 6 : 4;
  ctx.strokeStyle = lineColor;
  ctx.shadowColor = lineColor;
  ctx.shadowBlur = darkBg ? 14 : 8;

  for (const [i, j] of POSE_CONNECTIONS) {
    const a = landmarks[i];
    const b = landmarks[j];
    if (!pointVisible(a, 0.35) || !pointVisible(b, 0.35)) continue;
    const pa = px(a);
    const pb = px(b);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.restore();

  // Head circle
  const nose = landmarks[LM.NOSE];
  if (pointVisible(nose, 0.35)) {
    const p = px(nose);
    const r = Math.max(12, Math.min(28, width * 0.032));
    ctx.save();
    ctx.fillStyle = darkBg ? 'rgba(248, 250, 252, 0.12)' : 'rgba(15, 23, 42, 0.35)';
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Key joints
  const keyJoints = [
    LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER,
    LM.LEFT_ELBOW, LM.RIGHT_ELBOW,
    LM.LEFT_WRIST, LM.RIGHT_WRIST,
    LM.LEFT_HIP, LM.RIGHT_HIP,
    LM.LEFT_KNEE, LM.RIGHT_KNEE,
    LM.LEFT_ANKLE, LM.RIGHT_ANKLE
  ];

  for (const idx of keyJoints) {
    const pt = landmarks[idx];
    if (!pointVisible(pt, 0.35)) continue;
    const p = px(pt);
    ctx.beginPath();
    ctx.arc(p.x, p.y, darkBg ? 7 : 5, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();
  }

  // Angle badge near active joint
  if (angleText && anglePoint) {
    const p = px(anglePoint);
    ctx.save();
    ctx.font = 'bold 14px Inter, system-ui, sans-serif';
    const textW = ctx.measureText(angleText).width;
    const bx = Math.max(8, Math.min(width - textW - 22, p.x + 12));
    const by = Math.max(24, Math.min(height - 14, p.y - 12));
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1.5;
    roundRect(ctx, bx, by - 20, textW + 16, 26, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(angleText, bx + 8, by - 2);
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Generates realistic animated MediaPipe-format landmarks for Demo Mode
 * so users can experience live angle tracking & rep counting without a webcam.
 */
export function generateDemoPose(exerciseId, phaseT) {
  // phaseT goes 0..1 repeatedly; wave goes 0 (start) -> 1 (peak) -> 0 (start)
  const wave = 0.5 - 0.5 * Math.cos(phaseT * Math.PI * 2);
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99 }));

  const set = (idx, x, y) => {
    lm[idx] = { x, y, z: 0, visibility: 0.99 };
  };

  if (exerciseId === 'pushups') {
    // Side view push-up facing right (straight ~178° at top, ~78° at bottom)
    const drop = wave * 0.17;
    const ankleY = 0.83;
    const hipY = 0.61 + drop * 0.66;
    const shoulderY = 0.48 + drop;
    set(LM.LEFT_ANKLE, 0.24, ankleY);
    set(LM.RIGHT_ANKLE, 0.24, ankleY);
    set(LM.LEFT_KNEE, 0.37, 0.72 + drop * 0.33);
    set(LM.RIGHT_KNEE, 0.37, 0.72 + drop * 0.33);
    set(LM.LEFT_HIP, 0.50, hipY);
    set(LM.RIGHT_HIP, 0.50, hipY);
    set(LM.LEFT_SHOULDER, 0.67, shoulderY);
    set(LM.RIGHT_SHOULDER, 0.67, shoulderY);
    set(LM.NOSE, 0.74, shoulderY - 0.06);
    set(LM.LEFT_WRIST, 0.68, 0.83);
    set(LM.RIGHT_WRIST, 0.68, 0.83);
    set(LM.LEFT_ELBOW, 0.675 - wave * 0.13, 0.655 + drop * 0.38);
    set(LM.RIGHT_ELBOW, 0.675 - wave * 0.13, 0.655 + drop * 0.38);
  } else if (exerciseId === 'squats') {
    // Side-angled squat (~174° standing tall, ~80° at bottom)
    const drop = wave * 0.19;
    const hipY = 0.49 + drop;
    const kneeX = 0.50 + wave * 0.09;
    const kneeY = 0.67 + drop * 0.18;
    set(LM.LEFT_ANKLE, 0.49, 0.85);
    set(LM.RIGHT_ANKLE, 0.51, 0.85);
    set(LM.LEFT_KNEE, kneeX, kneeY);
    set(LM.RIGHT_KNEE, kneeX - 0.015, kneeY);
    set(LM.LEFT_HIP, 0.49 - wave * 0.11, hipY);
    set(LM.RIGHT_HIP, 0.505 - wave * 0.11, hipY);
    set(LM.LEFT_SHOULDER, 0.495 - wave * 0.03, 0.27 + drop * 0.90);
    set(LM.RIGHT_SHOULDER, 0.51 - wave * 0.03, 0.27 + drop * 0.90);
    set(LM.NOSE, 0.515, 0.20 + drop * 0.90);
    set(LM.LEFT_ELBOW, 0.55 + wave * 0.06, 0.37 + drop * 0.85);
    set(LM.RIGHT_ELBOW, 0.57 + wave * 0.06, 0.37 + drop * 0.85);
    set(LM.LEFT_WRIST, 0.60 + wave * 0.11, 0.42 + drop * 0.72);
    set(LM.RIGHT_WRIST, 0.62 + wave * 0.11, 0.42 + drop * 0.72);
  } else if (exerciseId === 'jumping_jacks') {
    const jump = wave * 0.04;
    const spread = wave * 0.13;
    const armY = 0.54 - wave * 0.40;
    const wristX = 0.14 - wave * 0.04;
    set(LM.NOSE, 0.5, 0.20 - jump);
    set(LM.LEFT_SHOULDER, 0.43, 0.28 - jump);
    set(LM.RIGHT_SHOULDER, 0.57, 0.28 - jump);
    set(LM.LEFT_ELBOW, 0.36 - wave * 0.09, 0.41 - wave * 0.20 - jump);
    set(LM.RIGHT_ELBOW, 0.64 + wave * 0.09, 0.41 - wave * 0.20 - jump);
    set(LM.LEFT_WRIST, 0.5 - wristX - (1 - wave) * 0.02, armY - jump);
    set(LM.RIGHT_WRIST, 0.5 + wristX + (1 - wave) * 0.02, armY - jump);
    set(LM.LEFT_HIP, 0.45, 0.51 - jump);
    set(LM.RIGHT_HIP, 0.55, 0.51 - jump);
    set(LM.LEFT_KNEE, 0.45 - spread * 0.65, 0.68 - jump);
    set(LM.RIGHT_KNEE, 0.55 + spread * 0.65, 0.68 - jump);
    set(LM.LEFT_ANKLE, 0.46 - spread, 0.85 - jump);
    set(LM.RIGHT_ANKLE, 0.54 + spread, 0.85 - jump);
  } else if (exerciseId === 'lunges') {
    const drop = wave * 0.19;
    set(LM.NOSE, 0.51, 0.20 + drop);
    set(LM.LEFT_SHOULDER, 0.49, 0.28 + drop);
    set(LM.RIGHT_SHOULDER, 0.53, 0.28 + drop);
    set(LM.LEFT_HIP, 0.49, 0.50 + drop);
    set(LM.RIGHT_HIP, 0.53, 0.50 + drop);
    set(LM.LEFT_KNEE, 0.57 + wave * 0.07, 0.68 + drop * 0.12);
    set(LM.LEFT_ANKLE, 0.62, 0.85);
    set(LM.RIGHT_KNEE, 0.42 - wave * 0.03, 0.68 + drop * 0.75);
    set(LM.RIGHT_ANKLE, 0.32, 0.84);
    set(LM.LEFT_ELBOW, 0.46, 0.41 + drop);
    set(LM.RIGHT_ELBOW, 0.56, 0.41 + drop);
    set(LM.LEFT_WRIST, 0.50, 0.50 + drop);
    set(LM.RIGHT_WRIST, 0.54, 0.50 + drop);
  } else if (exerciseId === 'bicep_curls') {
    set(LM.NOSE, 0.5, 0.22);
    set(LM.LEFT_SHOULDER, 0.41, 0.32);
    set(LM.RIGHT_SHOULDER, 0.59, 0.32);
    set(LM.LEFT_HIP, 0.43, 0.58);
    set(LM.RIGHT_HIP, 0.57, 0.58);
    set(LM.LEFT_KNEE, 0.43, 0.76);
    set(LM.RIGHT_KNEE, 0.57, 0.76);
    set(LM.LEFT_ANKLE, 0.43, 0.86);
    set(LM.RIGHT_ANKLE, 0.57, 0.86);
    set(LM.LEFT_ELBOW, 0.38, 0.49);
    set(LM.RIGHT_ELBOW, 0.62, 0.49);
    // Curl forearm smoothly upward
    const curlAngle = (1 - wave) * (Math.PI * 0.55) - wave * (Math.PI * 0.38);
    set(LM.LEFT_WRIST, 0.38 - Math.cos(curlAngle) * 0.06, 0.49 + Math.sin(curlAngle) * 0.16);
    set(LM.RIGHT_WRIST, 0.62 + Math.cos(curlAngle) * 0.06, 0.49 + Math.sin(curlAngle) * 0.16);
  } else if (exerciseId === 'high_knees') {
    const leftUp = wave;
    set(LM.NOSE, 0.5, 0.20);
    set(LM.LEFT_SHOULDER, 0.43, 0.28);
    set(LM.RIGHT_SHOULDER, 0.57, 0.28);
    set(LM.LEFT_HIP, 0.45, 0.50);
    set(LM.RIGHT_HIP, 0.55, 0.50);
    set(LM.LEFT_KNEE, 0.44, 0.68 - leftUp * 0.25);
    set(LM.LEFT_ANKLE, 0.44, 0.85 - leftUp * 0.23);
    set(LM.RIGHT_KNEE, 0.56, 0.68);
    set(LM.RIGHT_ANKLE, 0.56, 0.85);
    set(LM.LEFT_ELBOW, 0.39, 0.40);
    set(LM.RIGHT_ELBOW, 0.61, 0.40);
    set(LM.LEFT_WRIST, 0.40, 0.48 - (1 - leftUp) * 0.12);
    set(LM.RIGHT_WRIST, 0.60, 0.48 - leftUp * 0.12);
  } else {
    // shoulder_press
    const press = wave;
    set(LM.NOSE, 0.5, 0.23);
    set(LM.LEFT_SHOULDER, 0.41, 0.33);
    set(LM.RIGHT_SHOULDER, 0.59, 0.33);
    set(LM.LEFT_HIP, 0.43, 0.59);
    set(LM.RIGHT_HIP, 0.57, 0.59);
    set(LM.LEFT_KNEE, 0.43, 0.77);
    set(LM.RIGHT_KNEE, 0.57, 0.77);
    set(LM.LEFT_ANKLE, 0.43, 0.86);
    set(LM.RIGHT_ANKLE, 0.57, 0.86);
    set(LM.LEFT_ELBOW, 0.31 + press * 0.08, 0.36 - press * 0.14);
    set(LM.RIGHT_ELBOW, 0.69 - press * 0.08, 0.36 - press * 0.14);
    set(LM.LEFT_WRIST, 0.31 + press * 0.09, 0.21 - press * 0.14);
    set(LM.RIGHT_WRIST, 0.69 - press * 0.09, 0.21 - press * 0.14);
  }

  return lm;
}
