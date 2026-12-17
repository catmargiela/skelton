/**
 * Error meant to be shown as-is to the user (message in French).
 * Any other error is a bug and is printed with its stack.
 */
export class SkeltonError extends Error {
  override name = "SkeltonError";
}
