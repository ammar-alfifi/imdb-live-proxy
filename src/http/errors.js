// أخطاء HTTP متوقعة تُترجم إلى ردود JSON بلا تسريب تفاصيل داخلية.
export class HttpError extends Error {
  constructor(status, error, { message, headers, details } = {}) {
    super(message ?? error);
    this.name = 'HttpError';
    this.status = status;
    this.error = error;
    this.headers = headers;
    this.details = details;
  }
}
