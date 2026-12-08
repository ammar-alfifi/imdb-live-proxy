// تحقّق صارم من المدخلات قبل أي نداء لـ IMDb.
export const ID_RE = /^tt\d{5,10}$/;

export const isId = (value) => typeof value === 'string' && ID_RE.test(value);

/** الموسم: عدد صحيح 0..99 (0 = حلقات خاصة). */
export function parseSeason(value) {
  if (typeof value !== 'string' || !/^\d{1,2}$/.test(value)) return null;
  const n = Number(value);
  return n >= 0 && n <= 99 ? n : null;
}

/** رقم الحلقة: 0..9999. */
export function parseEpisode(value) {
  if (typeof value !== 'string' || !/^\d{1,4}$/.test(value)) return null;
  const n = Number(value);
  return n >= 0 && n <= 9999 ? n : null;
}

/** قائمة معرّفات مفصولة بفواصل: إزالة التكرار + حدّ أقصى + رفض أي معرّف غير صالح. */
export function parseIdList(raw, { max = 100 } = {}) {
  if (typeof raw !== 'string') return { ok: false, error: 'missing_ids' };
  const ids = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) return { ok: false, error: 'missing_ids' };
  if (ids.length > max) return { ok: false, error: 'too_many_ids', max };
  const bad = ids.find((id) => !isId(id));
  if (bad) return { ok: false, error: 'invalid_id', id: bad };
  return { ok: true, ids };
}
