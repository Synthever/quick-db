export class HttpError extends Error {
  constructor(status, code, message, detail) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}
