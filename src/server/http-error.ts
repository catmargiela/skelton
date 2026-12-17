/** An error with the HTTP status to answer; its message is shown to the user (French). */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
