import type { ConflictDetails, FieldError, StandardErrorCode } from '@orbitra/shared';
import { isHttpStatusRetryable, STANDARD_ERROR_CODES } from '@orbitra/shared';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: StandardErrorCode | string;
  public readonly retryable: boolean;
  public readonly fieldErrors: FieldError[] | undefined;
  public readonly conflictDetails: ConflictDetails | undefined;

  constructor(params: {
    statusCode: number;
    code: StandardErrorCode | string;
    message: string;
    retryable?: boolean;
    fieldErrors?: FieldError[];
    conflictDetails?: ConflictDetails;
  }) {
    super(params.message);
    this.name = 'AppError';
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.retryable = params.retryable ?? isHttpStatusRetryable(params.statusCode);
    this.fieldErrors = params.fieldErrors;
    this.conflictDetails = params.conflictDetails;
  }

  static badRequest(message: string, code: StandardErrorCode = STANDARD_ERROR_CODES.BAD_REQUEST): AppError {
    return new AppError({ statusCode: 400, code, message, retryable: false });
  }

  static unauthorized(
    message = 'Authentication credentials are missing or invalid.',
    code: StandardErrorCode = STANDARD_ERROR_CODES.UNAUTHORIZED
  ): AppError {
    return new AppError({ statusCode: 401, code, message, retryable: false });
  }

  static forbidden(
    message = 'Access denied by authorization policy.',
    code: StandardErrorCode | string = STANDARD_ERROR_CODES.FORBIDDEN
  ): AppError {
    return new AppError({ statusCode: 403, code, message, retryable: false });
  }

  static notFound(
    message = 'Requested resource was not found.',
    code: StandardErrorCode = STANDARD_ERROR_CODES.NOT_FOUND
  ): AppError {
    return new AppError({ statusCode: 404, code, message, retryable: false });
  }

  static conflict(
    message: string,
    code: StandardErrorCode | string = STANDARD_ERROR_CODES.CONFLICT
  ): AppError {
    return new AppError({ statusCode: 409, code, message, retryable: false });
  }

  static tooManyRequests(
    message = 'Too many requests; please retry later.',
    code: StandardErrorCode = STANDARD_ERROR_CODES.RATE_LIMITED
  ): AppError {
    return new AppError({ statusCode: 429, code, message, retryable: true });
  }

  static payloadTooLarge(): AppError {
    return new AppError({
      statusCode: 413,
      code: STANDARD_ERROR_CODES.PAYLOAD_TOO_LARGE,
      message: 'JSON request body exceeds the strict 64 KB (65536 bytes) maximum limit.',
      retryable: false
    });
  }

  static unprocessable(
    message: string,
    code: StandardErrorCode | string = STANDARD_ERROR_CODES.VALIDATION_ERROR,
    fieldErrors?: FieldError[]
  ): AppError {
    return new AppError({
      statusCode: 422,
      code,
      message,
      retryable: false,
      ...(fieldErrors ? { fieldErrors } : {})
    });
  }
}
