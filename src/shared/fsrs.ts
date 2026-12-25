export type FsrsCardStateName = "new" | "learning" | "review" | "relearning";
export type FsrsRatingName = "again" | "hard" | "good" | "easy";
export type FsrsRatingNumber = 1 | 2 | 3 | 4;

export interface PracticeFsrsState {
  readonly state: FsrsCardStateName;
  readonly step: number;
  readonly due: number;
  readonly stability: number;
  readonly difficulty: number;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly reps: number;
  readonly lapses: number;
  readonly lastReview: number | null;
  readonly firstReviewAt: number | null;
}

export interface FsrsAiGradeMapping {
  readonly fullMarks: FsrsRatingName;
  readonly partialMarks: FsrsRatingName;
  readonly zeroMarks: FsrsRatingName;
}

export interface FsrsPreferences {
  readonly desiredRetention: number;
  readonly dailyNewLimit: number;
  readonly learningStepsMinutes: readonly number[];
  readonly relearningStepsMinutes: readonly number[];
  readonly aiGradeMapping: FsrsAiGradeMapping;
}

export const FSRS_RATING_NAMES: readonly FsrsRatingName[] = ["again", "hard", "good", "easy"];
export const FSRS_CARD_STATES: readonly FsrsCardStateName[] = ["new", "learning", "review", "relearning"];

export const FSRS_RETENTION_MIN = 0.7;
export const FSRS_RETENTION_MAX = 0.97;
export const FSRS_DAILY_NEW_MIN = 0;
export const FSRS_DAILY_NEW_MAX = 500;
export const FSRS_STEP_MIN_MINUTES = 1;
export const FSRS_STEP_MAX_MINUTES = 1440;
export const FSRS_MAX_STEPS = 5;
export const FSRS_MAX_INTERVAL_DAYS = 36500;

export const DEFAULT_FSRS_PREFERENCES: FsrsPreferences = {
  desiredRetention: 0.9,
  dailyNewLimit: 20,
  learningStepsMinutes: [10],
  relearningStepsMinutes: [10],
  aiGradeMapping: {
    fullMarks: "good",
    partialMarks: "hard",
    zeroMarks: "again",
  },
};

// Standard FSRS-5 default 19 parameters (open-spaced-repetition).
const W = [
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698,
  0.2315, 2.9898,
  0.51655, 0.6621,
] as const;

const DECAY = -0.5;
const FACTOR = 19 / 81;
const MIN_STABILITY = 0.1;
const MAX_STABILITY = 1_000_000;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

export function isFsrsRatingName(value: unknown): value is FsrsRatingName {
  return typeof value === "string" && (FSRS_RATING_NAMES as readonly string[]).includes(value);
}

export function fsrsRatingToNumber(rating: FsrsRatingName): FsrsRatingNumber {
  switch (rating) {
    case "again": return 1;
    case "hard": return 2;
    case "good": return 3;
    case "easy": return 4;
  }
}

export function validFsrsSteps(value: unknown): value is number[] {
  return Array.isArray(value) &&
    value.length <= FSRS_MAX_STEPS &&
    value.every(step => typeof step === "number" && Number.isSafeInteger(step) && step >= FSRS_STEP_MIN_MINUTES && step <= FSRS_STEP_MAX_MINUTES);
}

export function parseFsrsStepsInput(text: string): number[] | null {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts = trimmed.split(/[\s,]+/).filter(Boolean);
  if (parts.length > FSRS_MAX_STEPS) return null;
  const steps: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isSafeInteger(value) || value < FSRS_STEP_MIN_MINUTES || value > FSRS_STEP_MAX_MINUTES) return null;
    steps.push(value);
  }
  return steps;
}

export function formatFsrsStepsInput(steps: readonly number[]): string {
  return steps.join(", ");
}

export function isValidFsrsPreferences(value: unknown): value is FsrsPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Partial<FsrsPreferences>;
  if (typeof v.desiredRetention !== "number" || !Number.isFinite(v.desiredRetention) ||
      v.desiredRetention < FSRS_RETENTION_MIN || v.desiredRetention > FSRS_RETENTION_MAX) return false;
  if (typeof v.dailyNewLimit !== "number" || !Number.isSafeInteger(v.dailyNewLimit) ||
      v.dailyNewLimit < FSRS_DAILY_NEW_MIN || v.dailyNewLimit > FSRS_DAILY_NEW_MAX) return false;
  if (!validFsrsSteps(v.learningStepsMinutes) || !validFsrsSteps(v.relearningStepsMinutes)) return false;
  if (!v.aiGradeMapping || typeof v.aiGradeMapping !== "object" || Array.isArray(v.aiGradeMapping)) return false;
  const map = v.aiGradeMapping as Partial<FsrsAiGradeMapping>;
  return isFsrsRatingName(map.fullMarks) && isFsrsRatingName(map.partialMarks) && isFsrsRatingName(map.zeroMarks);
}

export function resolveFsrsPreferences(raw: unknown): FsrsPreferences {
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return DEFAULT_FSRS_PREFERENCES; }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_FSRS_PREFERENCES;
  const v = raw as Partial<FsrsPreferences>;
  const desiredRetention = typeof v.desiredRetention === "number" && Number.isFinite(v.desiredRetention)
    ? Math.round(clamp(v.desiredRetention, FSRS_RETENTION_MIN, FSRS_RETENTION_MAX) * 100) / 100
    : DEFAULT_FSRS_PREFERENCES.desiredRetention;
  const dailyNewLimit = typeof v.dailyNewLimit === "number" && Number.isSafeInteger(v.dailyNewLimit)
    ? clamp(v.dailyNewLimit, FSRS_DAILY_NEW_MIN, FSRS_DAILY_NEW_MAX)
    : DEFAULT_FSRS_PREFERENCES.dailyNewLimit;
  const learningStepsMinutes = validFsrsSteps(v.learningStepsMinutes)
    ? [...v.learningStepsMinutes]
    : [...DEFAULT_FSRS_PREFERENCES.learningStepsMinutes];
  const relearningStepsMinutes = validFsrsSteps(v.relearningStepsMinutes)
    ? [...v.relearningStepsMinutes]
    : [...DEFAULT_FSRS_PREFERENCES.relearningStepsMinutes];
  const rawMap = v.aiGradeMapping && typeof v.aiGradeMapping === "object" && !Array.isArray(v.aiGradeMapping)
    ? v.aiGradeMapping as Partial<FsrsAiGradeMapping>
    : {};
  return {
    desiredRetention,
    dailyNewLimit,
    learningStepsMinutes,
    relearningStepsMinutes,
    aiGradeMapping: {
      fullMarks: isFsrsRatingName(rawMap.fullMarks) ? rawMap.fullMarks : DEFAULT_FSRS_PREFERENCES.aiGradeMapping.fullMarks,
      partialMarks: isFsrsRatingName(rawMap.partialMarks) ? rawMap.partialMarks : DEFAULT_FSRS_PREFERENCES.aiGradeMapping.partialMarks,
      zeroMarks: isFsrsRatingName(rawMap.zeroMarks) ? rawMap.zeroMarks : DEFAULT_FSRS_PREFERENCES.aiGradeMapping.zeroMarks,
    },
  };
}

export function isValidPracticeFsrsState(value: unknown): value is PracticeFsrsState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Partial<PracticeFsrsState>;
  return typeof v.state === "string" && (FSRS_CARD_STATES as readonly string[]).includes(v.state) &&
    typeof v.step === "number" && Number.isSafeInteger(v.step) && v.step >= 0 && v.step <= FSRS_MAX_STEPS &&
    typeof v.due === "number" && Number.isFinite(v.due) && v.due >= 0 &&
    typeof v.stability === "number" && Number.isFinite(v.stability) && v.stability >= 0 &&
    typeof v.difficulty === "number" && Number.isFinite(v.difficulty) && v.difficulty >= 0 && v.difficulty <= 10 &&
    typeof v.elapsedDays === "number" && Number.isFinite(v.elapsedDays) && v.elapsedDays >= 0 &&
    typeof v.scheduledDays === "number" && Number.isFinite(v.scheduledDays) && v.scheduledDays >= 0 &&
    typeof v.reps === "number" && Number.isSafeInteger(v.reps) && v.reps >= 0 &&
    typeof v.lapses === "number" && Number.isSafeInteger(v.lapses) && v.lapses >= 0 &&
    (v.lastReview === null || (typeof v.lastReview === "number" && Number.isFinite(v.lastReview) && v.lastReview >= 0)) &&
    (v.firstReviewAt === null || (typeof v.firstReviewAt === "number" && Number.isFinite(v.firstReviewAt) && v.firstReviewAt >= 0));
}

function initStability(g: FsrsRatingNumber): number {
  return Math.max(MIN_STABILITY, W[g - 1]!);
}

function initDifficulty(g: FsrsRatingNumber): number {
  return clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10);
}

export function fsrsRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stability, DECAY);
}

function nextIntervalDays(stability: number, desiredRetention: number): number {
  const raw = (stability / FACTOR) * (Math.pow(desiredRetention, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, FSRS_MAX_INTERVAL_DAYS);
}

function nextDifficulty(d: number, g: FsrsRatingNumber): number {
  const deltaD = -W[6] * (g - 3);
  const damped = d + (deltaD * (10 - d)) / 9;
  const meanReverted = W[7] * initDifficulty(4) + (1 - W[7]) * damped;
  return clamp(meanReverted, 1, 10);
}

function shortTermStability(s: number, g: FsrsRatingNumber): number {
  return clamp(s * Math.exp(W[17] * (g - 3 + W[18])), MIN_STABILITY, MAX_STABILITY);
}

function nextRecallStability(d: number, s: number, r: number, g: FsrsRatingNumber): number {
  const hardPenalty = g === 2 ? W[15] : 1;
  const easyBonus = g === 4 ? W[16] : 1;
  const factor = Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * hardPenalty * easyBonus + 1;
  return clamp(s * factor, MIN_STABILITY, MAX_STABILITY);
}

function nextForgetStability(d: number, s: number, r: number): number {
  const next = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r));
  return clamp(Math.min(s, next), MIN_STABILITY, MAX_STABILITY);
}

export function fsrsRatingForAiMarks(awarded: number, maximum: number, mapping: FsrsAiGradeMapping = DEFAULT_FSRS_PREFERENCES.aiGradeMapping): FsrsRatingName {
  if (!Number.isFinite(maximum) || maximum <= 0 || awarded <= 0) return mapping.zeroMarks;
  if (awarded >= maximum) return mapping.fullMarks;
  return mapping.partialMarks;
}

export function scheduleFsrs(
  previous: PracticeFsrsState | undefined | null,
  rating: FsrsRatingName,
  now: number,
  preferences: FsrsPreferences = DEFAULT_FSRS_PREFERENCES,
): PracticeFsrsState {
  const g = fsrsRatingToNumber(rating);
  const retention = clamp(preferences.desiredRetention, FSRS_RETENTION_MIN, FSRS_RETENTION_MAX);
  const learnSteps = preferences.learningStepsMinutes;
  const relearnSteps = preferences.relearningStepsMinutes;

  const isNew = !previous || previous.state === "new" || previous.stability <= 0 || previous.difficulty <= 0;
  const firstReviewAt = previous?.firstReviewAt ?? now;

  if (isNew) {
    const s = initStability(g);
    const d = initDifficulty(g);
    const reps = (previous?.reps ?? 0) + 1;
    const lapses = previous?.lapses ?? 0;

    if (rating === "again") {
      if (learnSteps.length > 0) {
        return {
          state: "learning", step: 0, due: now + learnSteps[0]! * MINUTE_MS,
          stability: round4(s), difficulty: round4(d), elapsedDays: 0, scheduledDays: 0,
          reps, lapses, lastReview: now, firstReviewAt,
        };
      }
      const days = nextIntervalDays(s, retention);
      return {
        state: "review", step: 0, due: now + days * DAY_MS,
        stability: round4(s), difficulty: round4(d), elapsedDays: 0, scheduledDays: days,
        reps, lapses, lastReview: now, firstReviewAt,
      };
    }

    if (rating === "hard") {
      if (learnSteps.length > 0) {
        const minutes = learnSteps.length === 1
          ? Math.max(1, Math.round(learnSteps[0]! * 1.5))
          : Math.max(1, Math.round((learnSteps[0]! + learnSteps[1]!) / 2));
        return {
          state: "learning", step: 0, due: now + minutes * MINUTE_MS,
          stability: round4(s), difficulty: round4(d), elapsedDays: 0, scheduledDays: 0,
          reps, lapses, lastReview: now, firstReviewAt,
        };
      }
      const days = nextIntervalDays(s, retention);
      return {
        state: "review", step: 0, due: now + days * DAY_MS,
        stability: round4(s), difficulty: round4(d), elapsedDays: 0, scheduledDays: days,
        reps, lapses, lastReview: now, firstReviewAt,
      };
    }

    if (rating === "good" && learnSteps.length > 1) {
      return {
        state: "learning", step: 1, due: now + learnSteps[1]! * MINUTE_MS,
        stability: round4(s), difficulty: round4(d), elapsedDays: 0, scheduledDays: 0,
        reps, lapses, lastReview: now, firstReviewAt,
      };
    }

    const days = nextIntervalDays(s, retention);
    return {
      state: "review", step: 0, due: now + days * DAY_MS,
      stability: round4(s), difficulty: round4(d), elapsedDays: 0, scheduledDays: days,
      reps, lapses, lastReview: now, firstReviewAt,
    };
  }

  const elapsedDays = previous.lastReview !== null ? Math.max(0, (now - previous.lastReview) / DAY_MS) : 0;
  const d = nextDifficulty(previous.difficulty, g);
  const r = fsrsRetrievability(elapsedDays, previous.stability);
  const reps = previous.reps + 1;

  if (previous.state === "learning" || previous.state === "relearning") {
    const s = elapsedDays < 1
      ? shortTermStability(previous.stability, g)
      : g === 1
        ? nextForgetStability(previous.difficulty, previous.stability, r)
        : nextRecallStability(previous.difficulty, previous.stability, r, g);
    const steps = previous.state === "learning" ? learnSteps : relearnSteps;

    if (rating === "again" && steps.length > 0) {
      return {
        state: previous.state, step: 0, due: now + steps[0]! * MINUTE_MS,
        stability: round4(s), difficulty: round4(d), elapsedDays: round4(elapsedDays), scheduledDays: 0,
        reps, lapses: previous.lapses, lastReview: now, firstReviewAt,
      };
    }

    if (rating === "hard" && steps.length > 0) {
      const idx = Math.min(previous.step, steps.length - 1);
      return {
        state: previous.state, step: idx, due: now + steps[idx]! * MINUTE_MS,
        stability: round4(s), difficulty: round4(d), elapsedDays: round4(elapsedDays), scheduledDays: 0,
        reps, lapses: previous.lapses, lastReview: now, firstReviewAt,
      };
    }

    if (rating === "good") {
      const nextStep = previous.step + 1;
      if (nextStep < steps.length) {
        return {
          state: previous.state, step: nextStep, due: now + steps[nextStep]! * MINUTE_MS,
          stability: round4(s), difficulty: round4(d), elapsedDays: round4(elapsedDays), scheduledDays: 0,
          reps, lapses: previous.lapses, lastReview: now, firstReviewAt,
        };
      }
    }

    const days = nextIntervalDays(s, retention);
    return {
      state: "review", step: 0, due: now + days * DAY_MS,
      stability: round4(s), difficulty: round4(d), elapsedDays: round4(elapsedDays), scheduledDays: days,
      reps, lapses: previous.lapses, lastReview: now, firstReviewAt,
    };
  }

  // Review state
  if (rating === "again") {
    const s = elapsedDays < 1
      ? shortTermStability(previous.stability, 1)
      : nextForgetStability(previous.difficulty, previous.stability, r);
    const lapses = previous.lapses + 1;
    if (relearnSteps.length > 0) {
      return {
        state: "relearning", step: 0, due: now + relearnSteps[0]! * MINUTE_MS,
        stability: round4(s), difficulty: round4(d), elapsedDays: round4(elapsedDays), scheduledDays: 0,
        reps, lapses, lastReview: now, firstReviewAt,
      };
    }
    const days = nextIntervalDays(s, retention);
    return {
      state: "review", step: 0, due: now + days * DAY_MS,
      stability: round4(s), difficulty: round4(d), elapsedDays: round4(elapsedDays), scheduledDays: days,
      reps, lapses, lastReview: now, firstReviewAt,
    };
  }

  const sHard = elapsedDays < 1 ? shortTermStability(previous.stability, 2) : nextRecallStability(previous.difficulty, previous.stability, r, 2);
  const sGood = elapsedDays < 1 ? shortTermStability(previous.stability, 3) : nextRecallStability(previous.difficulty, previous.stability, r, 3);
  const sEasy = elapsedDays < 1 ? shortTermStability(previous.stability, 4) : nextRecallStability(previous.difficulty, previous.stability, r, 4);

  const rawHard = nextIntervalDays(sHard, retention);
  const rawGood = nextIntervalDays(sGood, retention);
  const rawEasy = nextIntervalDays(sEasy, retention);

  const hardIvl = Math.min(rawHard, rawGood);
  const goodIvl = Math.min(FSRS_MAX_INTERVAL_DAYS, Math.max(rawGood, hardIvl + 1));
  const easyIvl = Math.min(FSRS_MAX_INTERVAL_DAYS, Math.max(rawEasy, goodIvl + 1));

  const s = rating === "hard" ? sHard : rating === "good" ? sGood : sEasy;
  const days = rating === "hard" ? hardIvl : rating === "good" ? goodIvl : easyIvl;

  return {
    state: "review", step: 0, due: now + days * DAY_MS,
    stability: round4(s), difficulty: round4(d), elapsedDays: round4(elapsedDays), scheduledDays: days,
    reps, lapses: previous.lapses, lastReview: now, firstReviewAt,
  };
}

export function localDayStart(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function isFsrsCardNew(fsrs: PracticeFsrsState | undefined | null): boolean {
  return !fsrs || fsrs.state === "new";
}

export function isFsrsCardLearning(fsrs: PracticeFsrsState | undefined | null): boolean {
  return !!fsrs && (fsrs.state === "learning" || fsrs.state === "relearning");
}

export function isFsrsCardDue(fsrs: PracticeFsrsState | undefined | null, now: number): boolean {
  return !!fsrs && fsrs.state !== "new" && fsrs.due <= now;
}

export function formatFsrsInterval(deltaMs: number, language: "en" | "ms" = "en"): string {
  const minutes = Math.max(1, Math.round(deltaMs / MINUTE_MS));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return language === "ms" ? `${hours}j` : `${hours}h`;
  const days = Math.round(deltaMs / DAY_MS);
  if (days < 30) return language === "ms" ? `${days}h` : `${days}d`;
  if (days < 365) {
    const months = Math.round((days / 30) * 10) / 10;
    const label = Number.isInteger(months) ? String(months) : months.toFixed(1);
    return language === "ms" ? `${label}bln` : `${label}mo`;
  }
  const years = Math.round((days / 365) * 10) / 10;
  const label = Number.isInteger(years) ? String(years) : years.toFixed(1);
  return language === "ms" ? `${label}thn` : `${label}y`;
}
