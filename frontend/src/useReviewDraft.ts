import { useState } from "react";
import type { ReviewState } from "./reviewState";

export type Draft = Partial<Record<"reflection" | "statement" | "answer", { base: string; text: string }>>;

function readDraft(key: string): Draft {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    const draft: Draft = {};
    for (const field of ["reflection", "statement", "answer"] as const) {
      const value = stored?.[field];
      if (typeof value?.text === "string" && typeof value.base === "string") draft[field] = value;
    }
    return draft;
  } catch {
    return {};
  }
}

// Two attempts may ask the same question. Keep unversioned and older answers
// visible for reference, but never attach them to a new attempt automatically.
export function draftValues(draft: Draft, review: ReviewState, pending: boolean) {
  const reflection = draft.reflection?.text ?? review.reflection;
  const statement = draft.statement?.text ?? review.statement;
  const question = review.state === "question" && !review.stale ? review.result?.question : undefined;
  const questionKey = question && JSON.stringify([review.attempt, question]);
  const matchesQuestion = Boolean(questionKey && draft.answer?.base === questionKey);
  const answer = matchesQuestion ? draft.answer?.text ?? "" : "";
  const changedNote = draft.reflection && draft.reflection.base !== review.reflection && reflection !== review.reflection;
  const changedStatement = draft.statement && draft.statement.base !== review.statement && statement !== review.statement;
  const changedQuestion = Boolean(draft.answer && !pending && !matchesQuestion);
  const conflict = Boolean(changedNote || changedStatement);
  return { reflection, statement, question, questionKey, answer, changedNote, changedStatement, changedQuestion, conflict };
}

export function useReviewDraft(draftKey: string) {
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [storageError, setStorageError] = useState(false);

  function updateDraft(next: Draft) {
    setDraft(next);
    try {
      if (Object.keys(next).length) sessionStorage.setItem(draftKey, JSON.stringify(next));
      else sessionStorage.removeItem(draftKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  return { draft, updateDraft, storageError };
}
