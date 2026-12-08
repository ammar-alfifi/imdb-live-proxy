/** تحويل قيم IMDb إلى شكل الوسيط الموحّد. */
export function normVotes(value) {
  const n = parseInt(String(value ?? '').replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) ? n : null;
}

export function summaryOf(node) {
  const summary = node?.ratingsSummary;
  return {
    rating: typeof summary?.aggregateRating === 'number' ? summary.aggregateRating : null,
    votes: normVotes(summary?.voteCount),
  };
}
