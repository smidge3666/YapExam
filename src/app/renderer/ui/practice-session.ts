import type { PracticeCard } from "@shared/practice.js";

export type PracticeFilter = "all" | "wrong" | "unpractised";
export type PracticeSessionOutcome = "correct" | "known" | "again" | "skipped";

export type PracticeSessionGroup = {
  key: string;
  subjectKey: string;
  subjectLabel: string;
  sessionId: string;
  questionSha256: string;
  label: string;
  count: number;
  unpractised: number;
  needsPractice: number;
};

/**
 * Ephemeral practice-session queue state.
 * Keeping deck selection, ordering and outcomes isolated here makes it
 * straightforward to plug FSRS due-card selection and scheduling into
 * `createPracticeSession` and `recordSessionOutcome` later.
 */
export type PracticeSessionState = {
  label: string;
  subjectKey: string;
  sessionKey: string;
  filter: PracticeFilter;
  queue: string[];
  index: number;
  outcomes: Record<string, PracticeSessionOutcome>;
  phase: "active" | "summary";
};

export function practiceSessionKey(card: Pick<PracticeCard, "practiceSubjectKey" | "source">): string {
  return `${card.practiceSubjectKey}:${card.source.sessionId}:${card.source.questionSha256}`;
}

export function cardSnippet(card: Pick<PracticeCard, "unit">, maxLength = 120): string {
  return card.unit.questionText
    .replace(/<figure[^>]*\/>/g, "")
    .replace(/\*\*|\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function practiceSessionGroups(cards: readonly PracticeCard[], subjectKey: string): PracticeSessionGroup[] {
  const groups = new Map<string, PracticeSessionGroup>();
  for (const card of cards) {
    if (subjectKey && card.practiceSubjectKey !== subjectKey) continue;
    const key = practiceSessionKey(card);
    const existing = groups.get(key);
    if (existing) {
      existing.count++;
      if (!card.latest) existing.unpractised++;
      if (card.status === "needs-practice") existing.needsPractice++;
    } else {
      groups.set(key, {
        key,
        subjectKey: card.practiceSubjectKey,
        subjectLabel: card.subjectLabel,
        sessionId: card.source.sessionId,
        questionSha256: card.source.questionSha256,
        label: card.source.sessionLabel,
        count: 1,
        unpractised: card.latest ? 0 : 1,
        needsPractice: card.status === "needs-practice" ? 1 : 0,
      });
    }
  }
  return [...groups.values()];
}

export function filterPracticeDeck(
  cards: readonly PracticeCard[],
  subjectKey: string,
  sessionKey: string,
  query: string,
  filter: PracticeFilter,
): PracticeCard[] {
  const needle = query.trim().toLocaleLowerCase();
  return cards.filter(card =>
    (!subjectKey || card.practiceSubjectKey === subjectKey) &&
    (!sessionKey || practiceSessionKey(card) === sessionKey) &&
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

export function createPracticeSession(
  cards: readonly PracticeCard[],
  options: { label: string; subjectKey: string; sessionKey: string; filter: PracticeFilter; shuffle?: boolean },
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
    sessionKey: options.sessionKey,
    filter: options.filter,
    queue,
    index: 0,
    outcomes: {},
    phase: "active",
  };
}

export function recordSessionOutcome(
  session: PracticeSessionState,
  cardId: string,
  outcome: PracticeSessionOutcome,
): PracticeSessionState {
  return { ...session, outcomes: { ...session.outcomes, [cardId]: outcome } };
}

export function skipCurrentCard(session: PracticeSessionState): PracticeSessionState {
  if (session.phase !== "active") return session;
  const currentId = session.queue[session.index];
  if (!currentId) return { ...session, phase: "summary" };
  const nextOutcomes = session.outcomes[currentId]
    ? session.outcomes
    : { ...session.outcomes, [currentId]: "skipped" as const };
  const atEnd = session.index >= session.queue.length - 1;
  return {
    ...session,
    outcomes: nextOutcomes,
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
  if (session.phase !== "active" || session.queue.length <= 1) return session;
  const currentId = session.queue[session.index];
  const remaining = session.queue.slice(session.index);
  if (remaining.length > 1) {
    const shuffled = [...remaining];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    if (shuffled[0] === currentId) {
      const swap = 1 + Math.floor(Math.random() * (shuffled.length - 1));
      [shuffled[0], shuffled[swap]] = [shuffled[swap]!, shuffled[0]!];
    }
    return { ...session, queue: [...session.queue.slice(0, session.index), ...shuffled] };
  }
  const otherIndices = session.queue.map((_, i) => i).filter(i => i !== session.index);
  const nextIndex = otherIndices[Math.floor(Math.random() * otherIndices.length)] ?? session.index;
  return { ...session, index: nextIndex };
}

export function removeCardFromSession(session: PracticeSessionState, cardId: string): PracticeSessionState | null {
  const removedIndex = session.queue.indexOf(cardId);
  if (removedIndex < 0) return session;
  const queue = session.queue.filter(id => id !== cardId);
  const outcomes = { ...session.outcomes };
  delete outcomes[cardId];
  if (session.phase === "summary") {
    return { ...session, queue, outcomes, index: 0 };
  }
  if (!queue.length) {
    return Object.keys(outcomes).length ? { ...session, queue, outcomes, index: 0, phase: "summary" } : null;
  }
  const nextIndex = removedIndex < session.index
    ? session.index - 1
    : Math.min(session.index, queue.length - 1);
  return { ...session, queue, outcomes, index: nextIndex };
}

export function sessionSummaryStats(session: PracticeSessionState) {
  let known = 0;
  let needsPractice = 0;
  let skipped = 0;
  for (const id of session.queue) {
    const outcome = session.outcomes[id];
    if (outcome === "correct" || outcome === "known") known++;
    else if (outcome === "again") needsPractice++;
    else if (outcome === "skipped") skipped++;
  }
  const reviewed = known + needsPractice;
  return { total: session.queue.length, reviewed, known, needsPractice, skipped };
}
