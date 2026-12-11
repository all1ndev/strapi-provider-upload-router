import { strapiUtils } from './strapi.ts';

const { errors } = strapiUtils;

/**
 * An error Strapi shows in the admin with its message (status 400). Plain `Error`s become a
 * generic "Internal Server Error".
 */
export function routerError(message: string): Error {
  return new errors.ApplicationError(`Upload router: ${message}`);
}

/** The error Strapi's default size check throws (status 413). */
export function payloadTooLargeError(message: string, details: Record<string, unknown>): Error {
  return new errors.PayloadTooLargeError(message, details);
}

/** A short, safe description of a thrown value for an error message. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
