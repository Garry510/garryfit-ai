/**
 * GarryFit AI — Exercise Rep Counter State Machine
 * Tracks live pose landmarks, smooths joint angles/ratios, enforces
 * hysteresis thresholds so jitter never double-counts, and records
 * per-rep duration and form quality score (0-100).
 */

import { LM, AngleSmoother, calculateAngle, distance2D, pointVisible } from './pose.js';

export class RepCounter {
  constructor(exercise) {
    this.exercise = exercise;
    this.smoother = new AngleSmoother(0.38);
    this.reset();
  }

  setExercise(exercise) {
    this.exercise = exercise;
    this.smoother.reset();
    this.reset();
  }

  reset() {
    this.count = 0;
    this.phase = this.exercise.startPhase || 'UP';
    this.reachedPeak = false;
    this.lastRepTime = null;
    this.currentRepStart = null;
    this.repDurations = [];
    this.repScores = [];
    this.bestDepth = null; // min angle for down exercises, max metric for lift/jack
    this.lastMetric = null;
    this.metricLabel = this.exercise.primaryMetric;
    this.cue = 'Step into frame to begin';
    this.goodForm = true;
    this.activeJointPoint = null;
    this.lastCountedAt = 0;
  }

  /**
   * Manually add a rep (useful if camera is blocked or user wants to tap-count).
   */
  addManualRep(nowMs = performance.now()) {
    const duration = this.lastRepTime ? Math.max(0.6, Math.min(12, (nowMs - this.lastRepTime) / 1000)) : 2.2;
    this.lastRepTime = nowMs;
    this.count += 1;
    this.repDurations.push(Number(duration.toFixed(2)));
    this.repScores.push(90);
    this.cue = `Rep ${this.count} logged!`;
    this.goodForm = true;
    return { counted: true, count: this.count };
  }

  /**
   * Process one frame of MediaPipe pose landmarks.
   * Returns { counted, count, phase, metricText, cue, goodForm, anglePoint }
   */
  update(landmarks, nowMs = performance.now()) {
    if (!landmarks || landmarks.length < 29) {
      return {
        counted: false,
        count: this.count,
        phase: this.phase,
        metricText: '',
        cue: 'Move fully into camera view',
        goodForm: false,
        anglePoint: null
      };
    }

    let counted = false;
    const mode = this.exercise.trackingMode;

    if (mode === 'jumping_jack') {
      counted = this._processJumpingJack(landmarks, nowMs);
    } else if (mode === 'high_knee') {
      counted = this._processHighKnee(landmarks, nowMs);
    } else if (mode === 'shoulder_press') {
      counted = this._processShoulderPress(landmarks, nowMs);
    } else {
      counted = this._processAngleExercise(landmarks, nowMs);
    }

    const metricText =
      this.lastMetric === null
        ? ''
        : mode === 'jumping_jack'
          ? `${Math.round(this.lastMetric * 100)}% open`
          : mode === 'high_knee'
            ? `${Math.round(this.lastMetric * 100)}% lift`
            : `${Math.round(this.lastMetric)}°`;

    return {
      counted,
      count: this.count,
      phase: this.phase,
      metricText,
      cue: this.cue,
      goodForm: this.goodForm,
      anglePoint: this.activeJointPoint
    };
  }

  _pickBestSide(landmarks, aIdxL, bIdxL, cIdxL, aIdxR, bIdxR, cIdxR) {
    const lVis =
      (landmarks[aIdxL]?.visibility ?? 0) +
      (landmarks[bIdxL]?.visibility ?? 0) +
      (landmarks[cIdxL]?.visibility ?? 0);
    const rVis =
      (landmarks[aIdxR]?.visibility ?? 0) +
      (landmarks[bIdxR]?.visibility ?? 0) +
      (landmarks[cIdxR]?.visibility ?? 0);

    if (lVis >= rVis) {
      return { a: landmarks[aIdxL], b: landmarks[bIdxL], c: landmarks[cIdxL] };
    }
    return { a: landmarks[aIdxR], b: landmarks[bIdxR], c: landmarks[cIdxR] };
  }

  _recordRep(nowMs, qualityScore) {
    const minCooldown = this.exercise.id === 'high_knees' || this.exercise.id === 'jumping_jacks' ? 320 : 500;
    if (nowMs - this.lastCountedAt < minCooldown) return false;

    const repDur = this.currentRepStart
      ? Math.max(0.4, Math.min(15, (nowMs - this.currentRepStart) / 1000))
      : this.lastRepTime
        ? Math.max(0.4, Math.min(15, (nowMs - this.lastRepTime) / 1000))
        : 2.0;

    this.count += 1;
    this.lastCountedAt = nowMs;
    this.lastRepTime = nowMs;
    this.currentRepStart = nowMs;
    this.repDurations.push(Number(repDur.toFixed(2)));
    this.repScores.push(Math.round(Math.max(60, Math.min(100, qualityScore))));
    this.bestDepth = null;
    return true;
  }

  _processAngleExercise(landmarks, nowMs) {
    const id = this.exercise.id;
    let side = null;
    let rawAngle = null;

    if (id === 'pushups' || id === 'bicep_curls') {
      side = this._pickBestSide(
        landmarks,
        LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST,
        LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST
      );
      if (!pointVisible(side.a, 0.35) || !pointVisible(side.b, 0.35) || !pointVisible(side.c, 0.35)) {
        this.cue = 'Keep shoulder, elbow & wrist visible';
        this.goodForm = false;
        return false;
      }
      rawAngle = calculateAngle(side.a, side.b, side.c);
    } else if (id === 'squats') {
      side = this._pickBestSide(
        landmarks,
        LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE,
        LM.RIGHT_HIP, LM.RIGHT_KNEE, LM.RIGHT_ANKLE
      );
      if (!pointVisible(side.a, 0.35) || !pointVisible(side.b, 0.35) || !pointVisible(side.c, 0.35)) {
        this.cue = 'Step back so hips, knees & ankles show';
        this.goodForm = false;
        return false;
      }
      rawAngle = calculateAngle(side.a, side.b, side.c);
    } else if (id === 'lunges') {
      const leftA = calculateAngle(landmarks[LM.LEFT_HIP], landmarks[LM.LEFT_KNEE], landmarks[LM.LEFT_ANKLE]);
      const rightA = calculateAngle(landmarks[LM.RIGHT_HIP], landmarks[LM.RIGHT_KNEE], landmarks[LM.RIGHT_ANKLE]);
      if (leftA !== null && rightA !== null) {
        if (leftA <= rightA) {
          rawAngle = leftA;
          side = { b: landmarks[LM.LEFT_KNEE] };
        } else {
          rawAngle = rightA;
          side = { b: landmarks[LM.RIGHT_KNEE] };
        }
      } else {
        this.cue = 'Keep both legs visible in frame';
        this.goodForm = false;
        return false;
      }
    }

    const angle = this.smoother.update(rawAngle);
    this.lastMetric = angle;
    this.activeJointPoint = side?.b || null;
    if (angle === null) return false;

    const { downAngle, upAngle, cues } = this.exercise;
    this.goodForm = true;

    if (this.phase === 'UP') {
      this.cue = cues.down;
      if (angle <= downAngle) {
        this.phase = 'DOWN';
        this.reachedPeak = true;
        this.bestDepth = angle;
        this.cue = cues.goodDepth;
        if (!this.currentRepStart) this.currentRepStart = nowMs - 800;
      } else if (angle < upAngle - 20 && angle > downAngle + 10) {
        this.goodForm = angle < downAngle + 30;
        this.cue = 'Go a little lower...';
      }
      return false;
    }

    // phase === 'DOWN'
    if (this.bestDepth === null || angle < this.bestDepth) this.bestDepth = angle;
    this.cue = cues.up;

    if (angle >= upAngle && this.reachedPeak) {
      this.phase = 'UP';
      this.reachedPeak = false;
      const depthBonus = Math.max(0, (downAngle - (this.bestDepth ?? downAngle)) * 0.9);
      const score = 82 + Math.min(18, depthBonus);
      const counted = this._recordRep(nowMs, score);
      if (counted) this.cue = `Great rep! #${this.count}`;
      return counted;
    }

    return false;
  }

  _processShoulderPress(landmarks, nowMs) {
    const side = this._pickBestSide(
      landmarks,
      LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST,
      LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST
    );
    if (!pointVisible(side.a, 0.35) || !pointVisible(side.b, 0.35) || !pointVisible(side.c, 0.35)) {
      this.cue = 'Keep arms and shoulders visible';
      this.goodForm = false;
      return false;
    }

    const rawAngle = calculateAngle(side.a, side.b, side.c);
    const angle = this.smoother.update(rawAngle);
    this.lastMetric = angle;
    this.activeJointPoint = side.b;
    this.goodForm = true;

    const wristAboveShoulder = side.c.y < side.a.y - 0.04;
    const { downAngle, upAngle, cues } = this.exercise;

    if (this.phase === 'DOWN') {
      this.cue = cues.up;
      if (angle >= upAngle && wristAboveShoulder) {
        this.phase = 'UP';
        this.reachedPeak = true;
        this.bestDepth = angle;
        this.cue = cues.goodDepth;
        if (!this.currentRepStart) this.currentRepStart = nowMs - 800;
      }
      return false;
    }

    // phase === 'UP'
    if (this.bestDepth === null || angle > this.bestDepth) this.bestDepth = angle;
    this.cue = cues.down;
    if (angle <= downAngle && this.reachedPeak) {
      this.phase = 'DOWN';
      this.reachedPeak = false;
      const extBonus = Math.max(0, ((this.bestDepth ?? upAngle) - upAngle) * 1.1);
      const score = 84 + Math.min(16, extBonus);
      const counted = this._recordRep(nowMs, score);
      if (counted) this.cue = `Solid press! #${this.count}`;
      return counted;
    }
    return false;
  }

  _processJumpingJack(landmarks, nowMs) {
    const ls = landmarks[LM.LEFT_SHOULDER];
    const rs = landmarks[LM.RIGHT_SHOULDER];
    const lw = landmarks[LM.LEFT_WRIST];
    const rw = landmarks[LM.RIGHT_WRIST];
    const la = landmarks[LM.LEFT_ANKLE];
    const ra = landmarks[LM.RIGHT_ANKLE];

    if (!pointVisible(ls, 0.35) || !pointVisible(rs, 0.35) || !pointVisible(lw, 0.35) || !pointVisible(rw, 0.35)) {
      this.cue = 'Stand facing camera with full body visible';
      this.goodForm = false;
      return false;
    }

    const shoulderWidth = Math.max(0.08, distance2D(ls, rs));
    const ankleSpreadRatio = pointVisible(la, 0.3) && pointVisible(ra, 0.3)
      ? distance2D(la, ra) / shoulderWidth
      : 1.5;

    const avgShoulderY = (ls.y + rs.y) / 2;
    const avgWristY = (lw.y + rw.y) / 2;
    // Normalized openness: 0 when arms down & feet together, ~1 when wide & arms high
    const armOpen = Math.max(0, Math.min(1.2, (avgShoulderY + 0.16 - avgWristY) / 0.32));
    const legOpen = Math.max(0, Math.min(1.2, (ankleSpreadRatio - 0.75) / 1.15));
    const openness = this.smoother.update(armOpen * 0.65 + legOpen * 0.35);

    this.lastMetric = openness;
    this.activeJointPoint = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
    this.goodForm = true;

    if (this.phase === 'UP') {
      this.cue = this.exercise.cues.down;
      if (openness >= 0.72) {
        this.phase = 'OPEN';
        this.reachedPeak = true;
        this.bestDepth = openness;
        this.cue = this.exercise.cues.goodDepth;
        if (!this.currentRepStart) this.currentRepStart = nowMs - 400;
      }
      return false;
    }

    if (this.bestDepth === null || openness > this.bestDepth) this.bestDepth = openness;
    this.cue = this.exercise.cues.up;
    if (openness <= 0.32 && this.reachedPeak) {
      this.phase = 'UP';
      this.reachedPeak = false;
      const score = 80 + Math.min(20, (this.bestDepth ?? 0.75) * 20);
      const counted = this._recordRep(nowMs, score);
      if (counted) this.cue = `Jack #${this.count}!`;
      return counted;
    }
    return false;
  }

  _processHighKnee(landmarks, nowMs) {
    const lh = landmarks[LM.LEFT_HIP];
    const rh = landmarks[LM.RIGHT_HIP];
    const lk = landmarks[LM.LEFT_KNEE];
    const rk = landmarks[LM.RIGHT_KNEE];
    const ls = landmarks[LM.LEFT_SHOULDER];
    const rs = landmarks[LM.RIGHT_SHOULDER];

    if (!pointVisible(lh, 0.35) || !pointVisible(rh, 0.35) || !pointVisible(lk, 0.35) || !pointVisible(rk, 0.35)) {
      this.cue = 'Keep hips and knees in camera view';
      this.goodForm = false;
      return false;
    }

    const torsoLen = Math.max(0.12, Math.abs(((lh.y + rh.y) / 2) - ((ls.y + rs.y) / 2)));
    // Lift ratio: 0 when knee is way below hip, 1 when knee reaches hip level
    const leftLift = 1 - Math.max(0, (lk.y - lh.y)) / (torsoLen * 0.9);
    const rightLift = 1 - Math.max(0, (rk.y - rh.y)) / (torsoLen * 0.9);
    const maxLift = Math.max(leftLift, rightLift);
    const lift = this.smoother.update(maxLift);

    this.lastMetric = lift;
    this.activeJointPoint = leftLift >= rightLift ? lk : rk;
    this.goodForm = true;

    if (this.phase === 'UP' || this.phase === 'LOW') {
      this.cue = this.exercise.cues.down;
      if (lift >= 0.78) {
        this.phase = 'HIGH';
        this.reachedPeak = true;
        this.bestDepth = lift;
        this.cue = this.exercise.cues.goodDepth;
        if (!this.currentRepStart) this.currentRepStart = nowMs - 300;
      }
      return false;
    }

    if (this.bestDepth === null || lift > this.bestDepth) this.bestDepth = lift;
    this.cue = this.exercise.cues.up;
    if (lift <= 0.42 && this.reachedPeak) {
      this.phase = 'LOW';
      this.reachedPeak = false;
      const score = 80 + Math.min(20, (this.bestDepth ?? 0.8) * 20);
      const counted = this._recordRep(nowMs, score);
      if (counted) this.cue = `High knee #${this.count}!`;
      return counted;
    }
    return false;
  }
}
