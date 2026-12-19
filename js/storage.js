/**
 * GarryFit AI — Local Storage, Temp/Guest Profiles & Day-Wise History Manager
 * Each profile (including Temporary Guest profiles) keeps its own isolated
 * targets, body stats, daily progress, workout logs, and streak — 100% offline.
 */

import { EXERCISES, getExerciseById, estimateCalories } from './exercises.js';

const LEGACY_KEYS = {
  profile: 'fitcount_profile_v1',
  targets: 'fitcount_targets_v1',
  sessions: 'fitcount_sessions_v1'
};

const STORE_KEYS = {
  profiles: 'fitcount_profiles_v2',
  activeId: 'fitcount_active_profile_v2'
};

function defaultSettings(overrides = {}) {
  return {
    weightKg: 70,
    heightCm: 172,
    age: 26,
    dailyCalorieGoal: 120,
    voiceEnabled: true,
    soundEnabled: true,
    vibrateEnabled: true,
    liteMode: true,
    mirrorCamera: true,
    ...overrides
  };
}

function defaultTargets() {
  const out = {};
  for (const ex of EXERCISES) out[ex.id] = ex.defaultTarget;
  return out;
}

function profileDataKey(profileId, kind) {
  return `fitcount_u_${profileId}_${kind}_v2`;
}

export function toDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateLabel(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const today = toDateKey();
  const yest = toDateKey(new Date(Date.now() - 86400000));
  if (dateKey === today) return 'Today';
  if (dateKey === yest) return 'Yesterday';
  return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

/* ---------------- Multi-Profile / Temp Guest System ---------------- */
function ensureInitialized() {
  let list = [];
  try {
    const raw = localStorage.getItem(STORE_KEYS.profiles);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) list = parsed;
    }
  } catch { /* ignore */ }

  if (list.length === 0) {
    // Migrate legacy v1 data into default Guest (Temp) profile if present
    let legacyProf = {};
    let legacyTargets = null;
    let legacySessions = null;
    try {
      const lp = localStorage.getItem(LEGACY_KEYS.profile);
      if (lp) legacyProf = JSON.parse(lp) || {};
      const lt = localStorage.getItem(LEGACY_KEYS.targets);
      if (lt) legacyTargets = JSON.parse(lt);
      const ls = localStorage.getItem(LEGACY_KEYS.sessions);
      if (ls) legacySessions = JSON.parse(ls);
    } catch { /* ignore */ }

    const defaultId = 'guest_default';
    const migratedProfile = {
      id: defaultId,
      name: legacyProf.name || 'Guest',
      isTemp: true,
      createdAt: new Date().toISOString(),
      ...defaultSettings({
        weightKg: legacyProf.weightKg ?? 70,
        heightCm: legacyProf.heightCm ?? 172,
        age: legacyProf.age ?? 26,
        dailyCalorieGoal: legacyProf.dailyCalorieGoal ?? 120,
        voiceEnabled: legacyProf.voiceEnabled ?? true,
        soundEnabled: legacyProf.soundEnabled ?? true,
        vibrateEnabled: legacyProf.vibrateEnabled ?? true,
        liteMode: legacyProf.liteMode ?? true,
        mirrorCamera: legacyProf.mirrorCamera ?? true
      })
    };

    list = [migratedProfile];
    localStorage.setItem(STORE_KEYS.profiles, JSON.stringify(list));
    localStorage.setItem(STORE_KEYS.activeId, defaultId);

    if (legacyTargets) {
      localStorage.setItem(profileDataKey(defaultId, 'targets'), JSON.stringify({ ...defaultTargets(), ...legacyTargets }));
    }
    if (Array.isArray(legacySessions)) {
      localStorage.setItem(profileDataKey(defaultId, 'sessions'), JSON.stringify(legacySessions));
    }
  }

  let activeId = localStorage.getItem(STORE_KEYS.activeId);
  if (!activeId || !list.some((p) => p.id === activeId)) {
    activeId = list[0].id;
    localStorage.setItem(STORE_KEYS.activeId, activeId);
  }

  return { list, activeId };
}

export function listProfiles() {
  return ensureInitialized().list;
}

export function getActiveProfileId() {
  return ensureInitialized().activeId;
}

export function setActiveProfile(profileId) {
  const { list } = ensureInitialized();
  const target = list.find((p) => p.id === profileId);
  if (!target) return null;
  localStorage.setItem(STORE_KEYS.activeId, target.id);
  return target;
}

export function createTempProfile({
  name,
  weightKg = 70,
  heightCm = 172,
  age = 26,
  dailyCalorieGoal = 120,
  isTemp = true
} = {}) {
  const { list } = ensureInitialized();
  const id = `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanName = (name || `Guest ${list.length + 1}`).trim().slice(0, 28);
  const newProf = {
    id,
    name: cleanName || `Guest ${list.length + 1}`,
    isTemp: Boolean(isTemp),
    createdAt: new Date().toISOString(),
    ...defaultSettings({
      weightKg: Math.max(30, Math.min(220, Number(weightKg) || 70)),
      heightCm: Math.max(100, Math.min(240, Number(heightCm) || 172)),
      age: Math.max(10, Math.min(100, Number(age) || 26)),
      dailyCalorieGoal: Math.max(20, Math.min(3000, Number(dailyCalorieGoal) || 120))
    })
  };
  list.push(newProf);
  localStorage.setItem(STORE_KEYS.profiles, JSON.stringify(list));
  localStorage.setItem(STORE_KEYS.activeId, newProf.id);
  return newProf;
}

export function deleteProfile(profileId) {
  const { list, activeId } = ensureInitialized();
  if (list.length <= 1) {
    // Never leave zero profiles: wipe the only profile's sessions and reset it as fresh Guest
    const only = list[0];
    localStorage.removeItem(profileDataKey(only.id, 'sessions'));
    localStorage.removeItem(profileDataKey(only.id, 'targets'));
    only.name = 'Guest';
    only.isTemp = true;
    localStorage.setItem(STORE_KEYS.profiles, JSON.stringify([only]));
    return only;
  }

  const nextList = list.filter((p) => p.id !== profileId);
  localStorage.removeItem(profileDataKey(profileId, 'sessions'));
  localStorage.removeItem(profileDataKey(profileId, 'targets'));
  localStorage.setItem(STORE_KEYS.profiles, JSON.stringify(nextList));

  const nextActiveId = activeId === profileId ? nextList[0].id : activeId;
  localStorage.setItem(STORE_KEYS.activeId, nextActiveId);
  return nextList.find((p) => p.id === nextActiveId);
}

export function loadProfile() {
  const { list, activeId } = ensureInitialized();
  return list.find((p) => p.id === activeId) || list[0];
}

export function saveProfile(profileUpdates) {
  const { list, activeId } = ensureInitialized();
  const idx = list.findIndex((p) => p.id === activeId);
  if (idx === -1) return null;
  list[idx] = {
    ...list[idx],
    ...profileUpdates,
    id: list[idx].id
  };
  localStorage.setItem(STORE_KEYS.profiles, JSON.stringify(list));
  return list[idx];
}

/* ---------------- Active Profile Targets ---------------- */
export function loadTargets() {
  const id = getActiveProfileId();
  const defaults = defaultTargets();
  try {
    const raw = localStorage.getItem(profileDataKey(id, 'targets'));
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return defaults;
}

export function saveTargets(targets) {
  const id = getActiveProfileId();
  localStorage.setItem(profileDataKey(id, 'targets'), JSON.stringify(targets));
}

/* ---------------- Active Profile Sessions ---------------- */
export function loadSessions() {
  const id = getActiveProfileId();
  try {
    const raw = localStorage.getItem(profileDataKey(id, 'sessions'));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* ignore */ }
  return [];
}

export function saveSessions(sessions) {
  const id = getActiveProfileId();
  localStorage.setItem(profileDataKey(id, 'sessions'), JSON.stringify(sessions));
}

export function addSession(session) {
  const sessions = loadSessions();
  const entry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    dateKey: toDateKey(),
    timestamp: new Date().toISOString(),
    ...session
  };
  sessions.unshift(entry);
  saveSessions(sessions);
  return entry;
}

export function deleteSession(sessionId) {
  const sessions = loadSessions().filter((s) => s.id !== sessionId);
  saveSessions(sessions);
  return sessions;
}

export function clearTodaySessions() {
  const today = toDateKey();
  const remaining = loadSessions().filter((s) => s.dateKey !== today);
  saveSessions(remaining);
  return remaining;
}

export function clearAllSessions() {
  saveSessions([]);
}

/**
 * Aggregate day-wise totals for a specific YYYY-MM-DD key.
 */
export function getDaySummary(dateKey, sessions = loadSessions()) {
  const daySessions = sessions.filter((s) => s.dateKey === dateKey);
  const totalReps = daySessions.reduce((sum, s) => sum + (s.completedReps || 0), 0);
  const totalCalories = Number(
    daySessions.reduce((sum, s) => sum + (s.calories || 0), 0).toFixed(1)
  );
  const totalDurationSec = Math.round(
    daySessions.reduce((sum, s) => sum + (s.durationSec || 0), 0)
  );
  const avgFormScore = daySessions.length
    ? Math.round(daySessions.reduce((sum, s) => sum + (s.formScore || 0), 0) / daySessions.length)
    : 0;
  const byExercise = {};
  for (const s of daySessions) {
    byExercise[s.exerciseId] = (byExercise[s.exerciseId] || 0) + (s.completedReps || 0);
  }
  return {
    dateKey,
    sessions: daySessions,
    sessionCount: daySessions.length,
    totalReps,
    totalCalories,
    totalDurationSec,
    avgFormScore,
    byExercise
  };
}

/**
 * Returns summaries for the past `days` days (oldest -> newest).
 */
export function getRecentDays(days = 7, sessions = loadSessions()) {
  const out = [];
  const base = new Date();
  base.setHours(12, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(base.getTime() - i * 86400000);
    const key = toDateKey(dt);
    const summary = getDaySummary(key, sessions);
    out.push({
      ...summary,
      weekday: dt.toLocaleDateString(undefined, { weekday: 'short' }),
      dayNum: dt.getDate()
    });
  }
  return out;
}

/**
 * Compute consecutive-day workout streak ending today (or yesterday).
 */
export function getCurrentStreak(sessions = loadSessions()) {
  const activeDates = new Set(sessions.map((s) => s.dateKey));
  if (activeDates.size === 0) return 0;

  let streak = 0;
  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);

  if (!activeDates.has(toDateKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }

  while (activeDates.has(toDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/**
 * Optional helper so users can preview the Day-wise calendar and charts immediately.
 */
export function loadSampleWeekData(weightKg = 70) {
  const existing = loadSessions();
  const samplePlan = [
    { daysAgo: 5, items: [['pushups', 10, 28], ['squats', 15, 36], ['jumping_jacks', 20, 26]] },
    { daysAgo: 4, items: [['squats', 15, 34], ['lunges', 12, 32], ['high_knees', 20, 24]] },
    { daysAgo: 3, items: [['pushups', 12, 33], ['bicep_curls', 12, 28], ['shoulder_press', 10, 25]] },
    { daysAgo: 2, items: [['pushups', 15, 39], ['squats', 20, 44], ['jumping_jacks', 25, 32]] },
    { daysAgo: 1, items: [['lunges', 12, 30], ['high_knees', 24, 28], ['bicep_curls', 15, 33]] }
  ];

  const generated = [];
  const base = new Date();
  base.setHours(18, 15, 0, 0);

  for (const day of samplePlan) {
    const dt = new Date(base.getTime() - day.daysAgo * 86400000);
    const key = toDateKey(dt);
    for (const [exId, reps, dur] of day.items) {
      const ex = getExerciseById(exId);
      const calories = estimateCalories(ex, reps, dur, weightKg);
      const avgPace = Number((dur / reps).toFixed(2));
      generated.push({
        id: `sample_${key}_${exId}_${Math.random().toString(36).slice(2, 6)}`,
        dateKey: key,
        timestamp: dt.toISOString(),
        exerciseId: ex.id,
        exerciseName: ex.name,
        targetReps: reps,
        completedReps: reps,
        durationSec: dur,
        calories,
        avgPaceSec: avgPace,
        fastestRepSec: Number((avgPace * 0.78).toFixed(2)),
        slowestRepSec: Number((avgPace * 1.24).toFixed(2)),
        formScore: 86 + Math.floor(Math.random() * 11),
        mode: 'sample',
        repDurations: Array.from({ length: reps }, () => Number((avgPace * (0.85 + Math.random() * 0.3)).toFixed(2)))
      });
    }
  }

  const nonSample = existing.filter((s) => s.mode !== 'sample');
  saveSessions([...nonSample, ...generated].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)));
}

export function exportSessionsToCSV(sessions = loadSessions(), profileName = 'guest') {
  const headers = [
    'Profile',
    'Date',
    'Time',
    'Exercise',
    'Target Reps',
    'Completed Reps',
    'Duration (sec)',
    'Calories (kcal)',
    'Avg Pace (sec/rep)',
    'Form Score (%)',
    'Mode'
  ];

  const safeName = String(profileName || 'guest').replace(/"/g, '""');
  const rows = sessions.map((s) => {
    const dt = new Date(s.timestamp);
    return [
      `"${safeName}"`,
      s.dateKey,
      dt.toLocaleTimeString(),
      `"${s.exerciseName}"`,
      s.targetReps,
      s.completedReps,
      s.durationSec,
      s.calories,
      s.avgPaceSec,
      s.formScore,
      s.mode || 'camera'
    ].join(',');
  });

  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const fileSlug = safeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'guest';
  a.download = `garryfit-${fileSlug}-${toDateKey()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
