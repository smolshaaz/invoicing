export class DomainError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 422 | 503 = 400,
    readonly code = "DOMAIN_ERROR",
  ) {
    super(message);
    this.name = "DomainError";
  }
}
