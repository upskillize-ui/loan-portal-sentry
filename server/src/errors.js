// Every business failure is a named error type so Sentry groups it under a
// readable title instead of a generic "Error".
export class AppError extends Error {
  constructor(message, { status = 500, code, tags, context, fingerprint, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code || this.constructor.name;
    this.tags = tags;
    this.context = context;
    this.fingerprint = fingerprint;
  }
}
export class ValidationError extends AppError {
  constructor(message, opts = {}) { super(message, { status: 400, ...opts }); }
}
export class SessionExpiredError extends AppError {
  constructor() { super("Your application session has expired.", { status: 401, code: "SESSION_EXPIRED" }); }
}
export class NotFoundError extends AppError {
  constructor(what) { super(`${what} not found`, { status: 404 }); }
}
export class DuplicateDebitError extends AppError {}
export class BankTransferError extends AppError {}
export class InvalidPaymentTransitionError extends AppError {}
export class RateMismatchError extends AppError {}
export class DbPoolTimeoutError extends AppError {}
export class StorageTimeoutError extends AppError {}
export class DayEndError extends AppError {}
