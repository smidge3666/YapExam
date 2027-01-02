import {
  DEFAULT_FSRS_PREFERENCES,
  isFsrsCardDue,
  isFsrsCardLearning,
  isFsrsCardNew,
  localDayStart,
  type FsrsPreferences,
  type PracticeFsrsState,
} from "@shared/fsrs.js";
import type { PracticeCard } from "@shared/practice.js";

export type PracticeFilter = "all" | "wrong" | "unpractised";
export type PracticeSessionOutcome = "correct" | "known" | "again" | "skipped";
export type PracticeSessionMode = "fsrs" | "all";

/**
 * Ephemeral practice-session queue state with FSRS due-card selection and
 * in-session re-queuing of short intraday learning/relearning steps.
 */
export type PracticeSessionState = {
  label: string;
  subjectKey: string;
  mode: PracticeSessionMode;
  queue: string[];
  index: number;
  /** Latest outcome per card ID (deduplicated for post-session summary). */
  outcomes: Record<string, PracticeSessionOutcome>;
  /** Outcome recorded at each queue position so re-queued cards start fresh. */
  stepOutcomes: Record<number, PracticeSessionOutcome>;
  phase: "active" | "summary";
};

/** Anki-style 20-minute learn-ahead window for intraday learning/relearning steps. */
export const FSRS_LEARN_AHEAD_MS = 20 * 60_000;

export type PracticeDeckPartition = {
  dueLearning: PracticeCard[];
  learnAheadLearning: PracticeCard[];
  learningCards: PracticeCard[];
  dueReview: PracticeCard[];
  newCards: PracticeCard[];
  availableNewCards: PracticeCard[];
  dueCards: PracticeCard[];
  upcomingCount: number;
  nextDueAt: number | null;
  newStudiedToday: number;
  remainingNewLimit: number;
};

export function cardSnippet(card: Pick<PracticeCard, "unit">, maxLength = 120): string {
  return card.unit.questionText
    .replace(/<figure[^>]*\/>/g, "")
    .replace(/\*\*|\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function filterPracticeDeck(
  cards: readonly PracticeCard[],
  subjectKey: string,
  query: string,
  filter: PracticeFilter = "all",
): PracticeCard[] {
  const needle = query.trim().toLocaleLowerCase();
  return cards.filter(card =>
    (!subjectKey || card.practiceSubjectKey === subjectKey) &&
    (filter === "all" || (filter === "wrong" ? card.status === "needs-practice" : !card.latest)) &&
    (!needle || [
      card.subjectLabel,
      card.source.sessionLabel,
      card.unit.printedUnitId ?? card.unit.unitId,
      card.unit.questionText,
      ...card.stimuli.map(s => s.text),
    ].some(s => s.toLocaleLowerCase().includes(needle))),
  );
}

/**
 * Partition cards into FSRS queues:
 * 1) due learning/relearning cards (earliest due first),
 * 2) due review cards (earliest due first),
 * 3) new cards capped by daily new limit (counting cards introduced today).
 */
export function partitionPracticeDeck(
  cards: readonly PracticeCard[],
  now: number,
  preferences: FsrsPreferences = DEFAULT_FSRS_PREFERENCES,
  allCardsForDailyCap: readonly PracticeCard[] = cards,
): PracticeDeckPartition {
  const dayStart = localDayStart(now);
  let newStudiedToday = 0;
  for (const card of allCardsForDailyCap) {
    if (card.fsrs?.firstReviewAt != null && card.fsrs.firstReviewAt >= dayStart) {
      newStudiedToday++;
    }
  }
  const remainingNewLimit = Math.max(0, preferences.dailyNewLimit - newStudiedToday);

  const dueLearning: PracticeCard[] = [];
  const learnAheadLearning: PracticeCard[] = [];
  const learningCards: PracticeCard[] = [];
  const dueReview: PracticeCard[] = [];
  const newCards: PracticeCard[] = [];
  let upcomingCount = 0;
  let nextDueAt: number | null = null;

  for (const card of cards) {
    const fsrs = card.fsrs;
    if (isFsrsCardNew(fsrs)) {
      newCards.push(card);
    } else if (isFsrsCardDue(fsrs, now)) {
      if (isFsrsCardLearning(fsrs)) {
        dueLearning.push(card);
        learningCards.push(card);
      } else {
        dueReview.push(card);
      }
    } else if (fsrs) {
      if (isFsrsCardLearning(fsrs)) {
        learningCards.push(card);
        if (fsrs.due <= now + FSRS_LEARN_AHEAD_MS) {
          learnAheadLearning.push(card);
        } else {
          upcomingCount++;
          if (nextDueAt === null || fsrs.due < nextDueAt) nextDueAt = fsrs.due;
        }
      } else {
        upcomingCount++;
        if (nextDueAt === null || fsrs.due < nextDueAt) nextDueAt = fsrs.due;
      }
    }
  }

  dueLearning.sort((a, b) => (a.fsrs?.due ?? 0) - (b.fsrs?.due ?? 0));
  learnAheadLearning.sort((a, b) => (a.fsrs?.due ?? 0) - (b.fsrs?.due ?? 0));
  learningCards.sort((a, b) => (a.fsrs?.due ?? 0) - (b.fsrs?.due ?? 0));
  dueReview.sort((a, b) => (a.fsrs?.due ?? 0) - (b.fsrs?.due ?? 0));
  const availableNewCards = newCards.slice(0, remainingNewLimit);
  const dueCards = [...dueLearning, ...dueReview, ...availableNewCards, ...learnAheadLearning];

  return {
    dueLearning,
    learnAheadLearning,
    learningCards,
    dueReview,
    newCards,
    availableNewCards,
    dueCards,
    upcomingCount,
    nextDueAt,
    newStudiedToday,
    remainingNewLimit,
  };
}

export function createPracticeSession(
  cards: readonly PracticeCard[],
  options: { label: string; subjectKey: string; shuffle?: boolean; mode?: PracticeSessionMode },
): PracticeSessionState | null {
  if (!cards.length) return null;
  const queue = cards.map(card => card.id);
  if (options.shuffle && queue.length > 1) {
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j]!, queue[i]!];
    }
  }
  return {
    label: options.label,
    subjectKey: options.subjectKey,
    mode: options.mode ?? "fsrs",
    queue,
    index: 0,
    outcomes: {},
    stepOutcomes: {},
    phase: "active",
  };
}

export function recordSessionOutcome(
  session: PracticeSessionState,
  cardId: string,
  outcome: PracticeSessionOutcome,
  updatedFsrs?: PracticeFsrsState | null,
): PracticeSessionState {
  const outcomes = { ...session.outcomes, [cardId]: outcome };
  let stepOutcomes = session.queue[session.index] === cardId
    ? { ...session.stepOutcomes, [session.index]: outcome }
    : { ...session.stepOutcomes };

  // In FSRS mode, re-queue cards that remain in short intraday learning/relearning
  // steps, and prune stale unanswered re-queues if the card graduated instead.
  let queue = session.queue;
  if (session.mode === "fsrs" && updatedFsrs) {
    if (isFsrsCardLearning(updatedFsrs)) {
      const alreadyUpcoming = queue.slice(session.index + 1).includes(cardId);
      if (!alreadyUpcoming) {
        queue = [...queue, cardId];
      }
    } else {
      const prunedQueue: string[] = [];
      const prunedStepOutcomes: Record<number, PracticeSessionOutcome> = {};
      for (let i = 0; i < queue.length; i++) {
        const id = queue[i]!;
        if (i > session.index && id === cardId && !stepOutcomes[i]) continue;
        const nextIdx = prunedQueue.length;
        prunedQueue.push(id);
        if (stepOutcomes[i]) prunedStepOutcomes[nextIdx] = stepOutcomes[i]!;
      }
      queue = prunedQueue;
      stepOutcomes = prunedStepOutcomes;
    }
  }
  return { ...session, queue, outcomes, stepOutcomes };
}

export function skipCurrentCard(session: PracticeSessionState): PracticeSessionState {
  if (session.phase !== "active") return session;
  const currentId = session.queue[session.index];
  if (!currentId) return { ...session, phase: "summary" };
  const nextStepOutcomes = session.stepOutcomes[session.index]
    ? session.stepOutcomes
    : { ...session.stepOutcomes, [session.index]: "skipped" as const };
  const nextOutcomes = session.outcomes[currentId]
    ? session.outcomes
    : { ...session.outcomes, [currentId]: "skipped" as const };
  const atEnd = session.index >= session.queue.length - 1;
  return {
    ...session,
    outcomes: nextOutcomes,
    stepOutcomes: nextStepOutcomes,
    index: atEnd ? session.index : session.index + 1,
    phase: atEnd ? "summary" : "active",
  };
}

export function stepSession(session: PracticeSessionState, delta: -1 | 1): PracticeSessionState {
  if (session.phase !== "active") return session;
  if (delta < 0) {
    return { ...session, index: Math.max(0, session.index - 1) };
  }
  if (session.index >= session.queue.length - 1) {
    return { ...session, phase: "summary" };
  }
  return { ...session, index: session.index + 1 };
}

export function shuffleSessionOrder(session: PracticeSessionState): PracticeSessionState {
  if (session.phase !== "active" || uniqueSessionCardIds(session).length <= 1) return session;
  const currentId = session.queue[session.index];
  const currentAnswered = session.stepOutcomes[session.index] !== undefined;
  const start = currentAnswered ? session.index + 1 : session.index;
  const remaining = session.queue.slice(start);
  if (remaining.length > 0 && (currentAnswered || remaining.length > 1)) {
    if (remaining.length === 1) {
      if (currentAnswered) return { ...session, index: start };
    } else if (new Set(remaining).size > 1) {
      const shuffled = [...remaining];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }
      if (shuffled[0] === currentId) {
        const swap = shuffled.findIndex((id, idx) => idx > 0 && id !== currentId);
        if (swap > 0) [shuffled[0], shuffled[swap]] = [shuffled[swap]!, shuffled[0]!];
      }
      const nextStepOutcomes: Record<number, PracticeSessionOutcome> = {};
      for (const [key, value] of Object.entries(session.stepOutcomes)) {
        const idx = Number(key);
        if (idx < start) nextStepOutcomes[idx] = value;
      }
      return {
        ...session,
        queue: [...session.queue.slice(0, start), ...shuffled],
        index: start,
        stepOutcomes: nextStepOutcomes,
      };
    } else if (currentAnswered) {
      return { ...session, index: start };
    }
  }
  const differentIndices = session.queue.map((id, i) => ({ id, i })).filter(({ id, i }) => i !== session.index && id !== currentId).map(({ i }) => i);
  const otherIndices = differentIndices.length ? differentIndices : session.queue.map((_, i) => i).filter(i => i !== session.index);
  const nextIndex = otherIndices[Math.floor(Math.random() * otherIndices.length)] ?? session.index;
  return { ...session, index: nextIndex };
}

export function removeCardFromSession(session: PracticeSessionState, cardId: string): PracticeSessionState | null {
  if (!session.queue.includes(cardId)) return session;
  const queue: string[] = [];
  const stepOutcomes: Record<number, PracticeSessionOutcome> = {};
  let removedBeforeIndex = 0;
  for (let i = 0; i < session.queue.length; i++) {
    const id = session.queue[i]!;
    if (id === cardId) {
      if (i < session.index) removedBeforeIndex++;
      continue;
    }
    const nextIdx = queue.length;
    queue.push(id);
    if (session.stepOutcomes[i]) stepOutcomes[nextIdx] = session.stepOutcomes[i]!;
  }
  const outcomes = { ...session.outcomes };
  delete outcomes[cardId];
  if (session.phase === "summary") {
    return { ...session, queue, outcomes, stepOutcomes, index: 0 };
  }
  if (!queue.length) {
    return null;
  }
  const nextIndex = Math.min(Math.max(0, session.index - removedBeforeIndex), queue.length - 1);
  return { ...session, queue, outcomes, stepOutcomes, index: nextIndex };
}

export function uniqueSessionCardIds(session: Pick<PracticeSessionState, "queue">): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of session.queue) {
    if (!seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  return unique;
}

export function sessionSummaryStats(session: PracticeSessionState) {
  const uniqueIds = uniqueSessionCardIds(session);
  let known = 0;
  let needsPractice = 0;
  let skipped = 0;
  for (const id of uniqueIds) {
    const outcome = session.outcomes[id];
    if (outcome === "correct" || outcome === "known") known++;
    else if (outcome === "again") needsPractice++;
    else if (outcome === "skipped") skipped++;
  }
  const reviewed = known + needsPractice;
  return { total: uniqueIds.length, reviewed, known, needsPractice, skipped };
}
