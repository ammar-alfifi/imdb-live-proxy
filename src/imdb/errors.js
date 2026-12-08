// أخطاء IMDb المصنّفة + تحويلها إلى حالة HTTP.
export class ImdbError extends Error {
  constructor(classification, message, { status, retryAfter, cause } = {}) {
    super(message);
    this.name = 'ImdbError';
    this.classification = classification;
    this.status = status;
    this.retryAfter = retryAfter;
    if (cause) this.cause = cause;
  }
}

export const HTTP_STATUS = {
  invalid_id: 400,
  not_found: 404,
  rate_limited: 429,
  aborted: 499,
  upstream_error: 502,
  circuit_open: 503,
  timeout: 504,
};

export const statusForError = (err) => err?.status ?? HTTP_STATUS[err?.classification] ?? 500;
