// عمليات فهرس الحلقات: الدمج، الحالة الفارغة، وشرط كفاية الفهرس لطلب معيّن.
const epKey = (e) => `${e.season}:${e.episode}`;
const byEpisode = (a, b) => a.season - b.season || a.episode - b.episode;
export const cloneIndex = (value) => JSON.parse(JSON.stringify(value));

export function emptySeries(id, now = Date.now()) {
  return {
    id,
    rating: null,
    votes: null,
    episodes: [],
    specials: [],
    complete: false,
    truncated: false,
    earlyStop: false,
    resumeAfter: null,
    maxSeason: -1,
    updatedAt: now,
  };
}

/** دمج نسختين بلا فقدان حلقات (يحلّ سباق الإكمال الخلفي مع الطلبات). */
export function mergeSeries(current, next) {
  if (!current) return next;
  if (!next) return current;
  const episodes = new Map();
  for (const e of current.episodes || []) episodes.set(epKey(e), e);
  for (const e of next.episodes || []) episodes.set(epKey(e), e);
  const specials = new Map();
  for (const s of [...(current.specials || []), ...(next.specials || [])]) specials.set(s.resolvedId, s);
  const complete = Boolean(current.complete || next.complete);
  return {
    id: next.id ?? current.id,
    rating: next.rating ?? current.rating ?? null,
    votes: next.votes ?? current.votes ?? null,
    episodes: [...episodes.values()].sort(byEpisode),
    specials: [...specials.values()],
    complete,
    truncated: Boolean(current.truncated || next.truncated),
    earlyStop: complete ? false : Boolean(next.earlyStop),
    resumeAfter: complete ? null : next.resumeAfter ?? current.resumeAfter ?? null,
    maxSeason: [...episodes.values()].reduce((m, e) => Math.max(m, e.season), -1),
    updatedAt: next.updatedAt ?? Date.now(),
  };
}

/** هل يكفي الفهرس المخزّن لخدمة الطلب؟ (طلب كل المواسم يتطلب complete). */
export function satisfies(value, targetSeason) {
  if (value.complete) return true;
  if (targetSeason == null) return false;
  return value.earlyStop === true && value.maxSeason >= targetSeason;
}

export function summarizeSeasons(value) {
  const counts = new Map();
  for (const e of value.episodes) counts.set(e.season, (counts.get(e.season) || 0) + 1);
  return [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([season, episodes]) => ({ season, episodes }));
}
