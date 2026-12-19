/**
 * GarryFit AI — High-Accuracy Exercise Rep Counter State Machine
 *
 * Accuracy features:
 * - Video aspect-ratio corrected joint angles (no 4:3 / 16:9 horizontal distortion)
 * - 3-frame median spike rejector + EMA smoother
 * - 2-consecutive-frame phase confirmation (debounce against noisy glitches)
 * - Visibility-weighted dual-limb angle blending when both sides are visible
 * - Posture guard for Push-Ups (ignores standing arm waves)
 * - Front-view hip-drop backup for Squats (works side, 45°, or front-facing)
 * - Distance-independent torso normalization for Jumping Jacks & High Knees
 */

import { LM, AngleSmoother, calculateAngle, distance2D, pointVisible } from './pose.js';

export class RepCounter {
  constructor(exercise) {
    this.exercise = exercise;
    this.smoother = new AngleSmoother(0.45);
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
    this.bestDepth = null;
    this.lastMetric = null;
    this.metricLabel = this.exercise.primaryMetric;
    this.cue = 'Step into frame to begin';
    this.goodForm = true;
    this.activeJointPoint = null;
    this.lastCountedAt = 0;

    // Multi-frame debounce counters & adaptive squat baseline
    this.holdFrames = 0;
    this.squatBaselineRatio = null;
    this.squatDropSmoother = new AngleSmoother(0.45);
    this.smoother.reset();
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
   * `aspect` should be `video.videoWidth / video.videoHeight` for true angle math.
   */
  update(landmarks, nowMs = performance.now(), aspect = 1) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0.3 && aspect < 3.5 ? aspect : 1;

    if (!landmarks || landmarks.length < 29) {
      this.holdFrames = 0;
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
      counted = this._processJumpingJack(landmarks, nowMs, safeAspect);
    } else if (mode === 'high_knee') {
      counted = this._processHighKnee(landmarks, nowMs, safeAspect);
    } else if (mode === 'shoulder_press') {
      counted = this._processShoulderPress(landmarks, nowMs, safeAspect);
    } else {
      counted = this._processAngleExercise(landmarks, nowMs, safeAspect);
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

  /**
   * Returns visibility-weighted average angle across left & right limbs when both are
   * clearly visible, or the single clearly visible side. Prevents noisy half-occluded bias.
   */
  _blendedLimbAngle(landmarks, lA, lB, lC, rA, rB, rC, aspect, minVis = 0.48) {
    const la = landmarks[lA], lb = landmarks[lB], lc = landmarks[lC];
    const ra = landmarks[rA], rb = landmarks[rB], rc = landmarks[rC];

    const lOk = pointVisible(la, minVis) && pointVisible(lb, minVis) && pointVisible(lc, minVis);
    const rOk = pointVisible(ra, minVis) && pointVisible(rb, minVis) && pointVisible(rc, minVis);

    if (!lOk && !rOk) return null;

    const lVis = lOk ? ((la.visibility ?? 0.8) + (lb.visibility ?? 0.8) + (lc.visibility ?? 0.8)) / 3 : 0;
    const rVis = rOk ? ((ra.visibility ?? 0.8) + (rb.visibility ?? 0.8) + (rc.visibility ?? 0.8)) / 3 : 0;

    if (lOk && rOk) {
      const angL = calculateAngle(la, lb, lc, aspect);
      const angR = calculateAngle(ra, rb, rc, aspect);
      const total = Math.max(0.01, lVis + rVis);
      return {
        angle: (angL * lVis + angR * rVis) / total,
        a: lVis >= rVis ? la : ra,
        b: lVis >= rVis ? lb : rb,
        c: lVis >= rVis ? lc : rc
      };
    }

    if (lOk) {
      return { angle: calculateAngle(la, lb, lc, aspect), a: la, b: lb, c: lc };
    }
    return { angle: calculateAngle(ra, rb, rc, aspect), a: ra, b: rb, c: rc };
  }

  /**
   * Confirm a threshold transition only after `needed` consecutive matching frames.
   */
  _confirm(condition, needed = 2) {
    if (condition) {
      this.holdFrames += 1;
      if (this.holdFrames >= needed) {
        this.holdFrames = 0;
        return true;
      }
      return false;
    }
    this.holdFrames = 0;
    return false;
  }

  _recordRep(nowMs, qualityScore) {
    const minCooldown = this.exercise.id === 'high_knees' || this.exercise.id === 'jumping_jacks' ? 320 : 520;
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

  /**
   * Checks whether the body is roughly horizontal (plank/push-up) vs standing tall.
   * Accepts both side-view planks AND angled/front push-ups (where shoulder & hip Y are close).
   */
  _isPushupPosture(landmarks, aspect) {
    const ls = landmarks[LM.LEFT_SHOULDER];
    const rs = landmarks[LM.RIGHT_SHOULDER];
    const lh = landmarks[LM.LEFT_HIP];
    const rh = landmarks[LM.RIGHT_HIP];
    if (!pointVisible(ls, 0.35) && !pointVisible(rs, 0.35)) return true;
    if (!pointVisible(lh, 0.35) && !pointVisible(rh, 0.35)) return true;

    const sOkL = pointVisible(ls, 0.35), sOkR = pointVisible(rs, 0.35);
    const hOkL = pointVisible(lh, 0.35), hOkR = pointVisible(rh, 0.35);
    const sX = sOkL && sOkR ? (ls.x + rs.x) / 2 : sOkL ? ls.x : rs.x;
    const sY = sOkL && sOkR ? (ls.y + rs.y) / 2 : sOkL ? ls.y : rs.y;
    const hX = hOkL && hOkR ? (lh.x + rh.x) / 2 : hOkL ? lh.x : rh.x;
    const hY = hOkL && hOkR ? (lh.y + rh.y) / 2 : hOkL ? lh.y : rh.y;

    const dx = Math.abs(sX - hX) * aspect;
    const dy = Math.abs(sY - hY);
    // Reject only clearly upright standing postures (vertical torso significantly taller than wide)
    return !(dy > dx * 1.45 && dy > 0.14);
  }

  _processAngleExercise(landmarks, nowMs, aspect) {
    const id = this.exercise.id;
    let limb = null;
    let rawAngle = null;
    let frontSquatDrop = false;

    if (id === 'pushups') {
      if (!this._isPushupPosture(landmarks, aspect)) {
        this.holdFrames = 0;
        this.goodForm = false;
        this.cue = 'Get into plank position to start';
        return false;
      }
      limb = this._blendedLimbAngle(
        landmarks,
        LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST,
        LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST,
        aspect,
        0.48
      );
      if (!limb) {
        this.holdFrames = 0;
        this.cue = 'Keep shoulder, elbow & wrist visible';
        this.goodForm = false;
        return false;
      }
      rawAngle = limb.angle;
    } else if (id === 'bicep_curls') {
      limb = this._blendedLimbAngle(
        landmarks,
        LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST,
        LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST,
        aspect,
        0.5
      );
      if (!limb) {
        this.holdFrames = 0;
        this.cue = 'Keep elbows & wrists clearly visible';
        this.goodForm = false;
        return false;
      }
      rawAngle = limb.angle;
    } else if (id === 'squats') {
      limb = this._blendedLimbAngle(
        landmarks,
        LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE,
        LM.RIGHT_HIP, LM.RIGHT_KNEE, LM.RIGHT_ANKLE,
        aspect,
        0.46
      );
      if (!limb) {
        this.holdFrames = 0;
        this.cue = 'Step back so hips, knees & ankles show';
        this.goodForm = false;
        return false;
      }
      rawAngle = limb.angle;

      // Front-view backup: measure hip-to-knee vertical compression normalized by torso length
      const lh = landmarks[LM.LEFT_HIP], rh = landmarks[LM.RIGHT_HIP];
      const lk = landmarks[LM.LEFT_KNEE], rk = landmarks[LM.RIGHT_KNEE];
      const ls = landmarks[LM.LEFT_SHOULDER], rs = landmarks[LM.RIGHT_SHOULDER];
      if (pointVisible(lh, 0.45) && pointVisible(rh, 0.45) && pointVisible(lk, 0.45) && pointVisible(rk, 0.45) && pointVisible(ls, 0.4) && pointVisible(rs, 0.4)) {
        const avgSY = (ls.y + rs.y) / 2;
        const avgHY = (lh.y + rh.y) / 2;
        const avgKY = (lk.y + rk.y) / 2;
        const torsoLen = Math.max(0.09, Math.abs(avgHY - avgSY));
        const ratio = this.squatDropSmoother.update(Math.max(0, avgKY - avgHY) / torsoLen);
        if (ratio !== null) {
          if (this.squatBaselineRatio === null || (this.phase === 'UP' && rawAngle > 152 && ratio > this.squatBaselineRatio)) {
            this.squatBaselineRatio = this.squatBaselineRatio === null ? ratio : this.squatBaselineRatio * 0.9 + ratio * 0.1;
          }
          if (this.squatBaselineRatio > 0.45 && ratio < this.squatBaselineRatio * 0.56) {
            frontSquatDrop = true;
          }
        }
      }
    } else if (id === 'lunges') {
      const lOk = pointVisible(landmarks[LM.LEFT_HIP], 0.44) && pointVisible(landmarks[LM.LEFT_KNEE], 0.44) && pointVisible(landmarks[LM.LEFT_ANKLE], 0.44);
      const rOk = pointVisible(landmarks[LM.RIGHT_HIP], 0.44) && pointVisible(landmarks[LM.RIGHT_KNEE], 0.44) && pointVisible(landmarks[LM.RIGHT_ANKLE], 0.44);
      const leftA = lOk ? calculateAngle(landmarks[LM.LEFT_HIP], landmarks[LM.LEFT_KNEE], landmarks[LM.LEFT_ANKLE], aspect) : null;
      const rightA = rOk ? calculateAngle(landmarks[LM.RIGHT_HIP], landmarks[LM.RIGHT_KNEE], landmarks[LM.RIGHT_ANKLE], aspect) : null;
      if (leftA !== null && rightA !== null) {
        if (leftA <= rightA) {
          rawAngle = leftA;
          limb = { b: landmarks[LM.LEFT_KNEE] };
        } else {
          rawAngle = rightA;
          limb = { b: landmarks[LM.RIGHT_KNEE] };
        }
      } else if (leftA !== null) {
        rawAngle = leftA;
        limb = { b: landmarks[LM.LEFT_KNEE] };
      } else if (rightA !== null) {
        rawAngle = rightA;
        limb = { b: landmarks[LM.RIGHT_KNEE] };
      } else {
        this.holdFrames = 0;
        this.cue = 'Keep legs visible in frame';
        this.goodForm = false;
        return false;
      }
    }

    const angle = this.smoother.update(rawAngle);
    this.lastMetric = angle;
    this.activeJointPoint = limb?.b || null;
    if (angle === null) return false;

    const { downAngle, upAngle, cues } = this.exercise;
    this.goodForm = true;

    if (this.phase === 'UP') {
      this.cue = cues.down;
      const hitBottom = angle <= downAngle || (id === 'squats' && frontSquatDrop && angle <= downAngle + 28);
      if (this._confirm(hitBottom, 2)) {
        this.phase = 'DOWN';
        this.reachedPeak = true;
        this.bestDepth = angle;
        this.cue = cues.goodDepth;
        if (!this.currentRepStart) this.currentRepStart = nowMs - 800;
      } else if (angle < upAngle - 20 && angle > downAngle + 10) {
        this.goodForm = angle < downAngle + 26;
        this.cue = 'Go a little lower...';
      }
      return false;
    }

    // phase === 'DOWN'
    if (this.bestDepth === null || angle < this.bestDepth) this.bestDepth = angle;
    this.cue = cues.up;

    if (this._confirm(angle >= upAngle && this.reachedPeak, 2)) {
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

  _processShoulderPress(landmarks, nowMs, aspect) {
    const limb = this._blendedLimbAngle(
      landmarks,
      LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST,
      LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST,
      aspect,
      0.5
    );
    if (!limb) {
      this.holdFrames = 0;
      this.cue = 'Keep arms and shoulders visible';
      this.goodForm = false;
      return false;
    }

    const angle = this.smoother.update(limb.angle);
    this.lastMetric = angle;
    this.activeJointPoint = limb.b;
    this.goodForm = true;

    const wristAboveShoulder = limb.c.y < limb.a.y - 0.04;
    const { downAngle, upAngle, cues } = this.exercise;

    if (this.phase === 'DOWN') {
      this.cue = cues.up;
      if (this._confirm(angle >= upAngle && wristAboveShoulder, 2)) {
        this.phase = 'UP';
        this.reachedPeak = true;
        this.bestDepth = angle;
        this.cue = cues.goodDepth;
        if (!this.currentRepStart) this.currentRepStart = nowMs - 800;
      }
      return false;
    }

    if (this.bestDepth === null || angle > this.bestDepth) this.bestDepth = angle;
    this.cue = cues.down;
    if (this._confirm(angle <= downAngle && this.reachedPeak, 2)) {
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

  _processJumpingJack(landmarks, nowMs, aspect) {
    const ls = landmarks[LM.LEFT_SHOULDER];
    const rs = landmarks[LM.RIGHT_SHOULDER];
    const lh = landmarks[LM.LEFT_HIP];
    const rh = landmarks[LM.RIGHT_HIP];
    const lw = landmarks[LM.LEFT_WRIST];
    const rw = landmarks[LM.RIGHT_WRIST];
    const la = landmarks[LM.LEFT_ANKLE];
    const ra = landmarks[LM.RIGHT_ANKLE];

    if (!pointVisible(ls, 0.48) || !pointVisible(rs, 0.48) || !pointVisible(lw, 0.48) || !pointVisible(rw, 0.48)) {
      this.holdFrames = 0;
      this.cue = 'Stand facing camera with full body visible';
      this.goodForm = false;
      return false;
    }

    const avgShoulderY = (ls.y + rs.y) / 2;
    const avgHipY = pointVisible(lh, 0.35) && pointVisible(rh, 0.35) ? (lh.y + rh.y) / 2 : avgShoulderY + 0.23;
    const torsoLen = Math.max(0.1, Math.abs(avgHipY - avgShoulderY));

    const shoulderWidth = Math.max(0.06, distance2D(ls, rs, aspect));
    const ankleSpreadRatio = pointVisible(la, 0.4) && pointVisible(ra, 0.4)
      ? distance2D(la, ra, aspect) / shoulderWidth
      : 1.4;

    const avgWristY = (lw.y + rw.y) / 2;
    // Distance-independent: normalized by torso length rather than hardcoded screen pixels
    const armOpen = Math.max(0, Math.min(1.2, ((avgShoulderY + torsoLen * 0.65) - avgWristY) / (torsoLen * 1.4)));
    const legOpen = Math.max(0, Math.min(1.2, (ankleSpreadRatio - 0.78) / 1.15));
    const openness = this.smoother.update(armOpen * 0.68 + legOpen * 0.32);

    this.lastMetric = openness;
    this.activeJointPoint = { x: (ls.x + rs.x) / 2, y: avgShoulderY };
    this.goodForm = true;

    if (this.phase === 'UP') {
      this.cue = this.exercise.cues.down;
      if (this._confirm(openness >= 0.72, 2)) {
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
    if (this._confirm(openness <= 0.34 && this.reachedPeak, 2)) {
      this.phase = 'UP';
      this.reachedPeak = false;
      const score = 80 + Math.min(20, (this.bestDepth ?? 0.75) * 20);
      const counted = this._recordRep(nowMs, score);
      if (counted) this.cue = `Jack #${this.count}!`;
      return counted;
    }
    return false;
  }

  _processHighKnee(landmarks, nowMs, aspect) {
    const lh = landmarks[LM.LEFT_HIP];
    const rh = landmarks[LM.RIGHT_HIP];
    const lk = landmarks[LM.LEFT_KNEE];
    const rk = landmarks[LM.RIGHT_KNEE];
    const ls = landmarks[LM.LEFT_SHOULDER];
    const rs = landmarks[LM.RIGHT_SHOULDER];

    if (!pointVisible(lh, 0.45) || !pointVisible(rh, 0.45) || !pointVisible(lk, 0.45) || !pointVisible(rk, 0.45)) {
      this.holdFrames = 0;
      this.cue = 'Keep hips and knees in camera view';
      this.goodForm = false;
      return false;
    }

    const torsoLen = Math.max(0.1, Math.abs(((lh.y + rh.y) / 2) - ((ls.y + rs.y) / 2)));
    const leftLift = 1 - Math.max(0, lk.y - lh.y) / (torsoLen * 0.9);
    const rightLift = 1 - Math.max(0, rk.y - rh.y) / (torsoLen * 0.9);
    const maxLift = Math.max(leftLift, rightLift);
    const lift = this.smoother.update(maxLift);

    this.lastMetric = lift;
    this.activeJointPoint = leftLift >= rightLift ? lk : rk;
    this.goodForm = true;
    void aspect;

    if (this.phase === 'UP' || this.phase === 'LOW') {
      this.cue = this.exercise.cues.down;
      if (this._confirm(lift >= 0.78, 2)) {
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
    if (this._confirm(lift <= 0.42 && this.reachedPeak, 2)) {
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
