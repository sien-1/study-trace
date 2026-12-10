const REVIEW_INTERVALS = [1, 3, 7, 14, 30, 60, 120];

function addDateDays(dateKey, days) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12, 0, 0);
  date.setDate(date.getDate() + days);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

export function createNextGrammarReview(
  previous = null,
  outcome = "review",
  reviewedDate,
  updatedAt = new Date().toISOString()
) {
  const productive = outcome === "productive";
  const successStreak = productive
    ? Number(previous?.successStreak || 0) + 1
    : 0;
  const intervalDays = productive
    ? REVIEW_INTERVALS[Math.min(successStreak, REVIEW_INTERVALS.length - 1)]
    : 1;
  return {
    dueDate: addDateDays(reviewedDate, intervalDays),
    intervalDays,
    successStreak,
    lapses: Number(previous?.lapses || 0) + (productive ? 0 : 1),
    lastOutcome: outcome,
    lastReviewedDate: reviewedDate,
    updatedAt
  };
}

export function createReviewFromCompletion(completion) {
  if (!completion?.grammarId || !completion?.date) return null;
  return {
    grammarId: completion.grammarId,
    ...createNextGrammarReview(
      null,
      completion.outcome || "review",
      completion.date,
      completion.createdAt || new Date().toISOString()
    )
  };
}

export function grammarReviewIsDue(review, dateKey) {
  return Boolean(review?.dueDate && review.dueDate <= dateKey);
}

export function skipGrammarReview(review, today) {
  const dueDate = addDateDays(today, 1);
  return {
    ...review,
    dueDate,
    skippedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}
