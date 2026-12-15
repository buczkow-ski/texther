// spec: ARCHITECTURE §3.1, §3.4, §4.3
export type HostErrorCode =
  | 'NO_PROJECT'
  | 'NO_SEQUENCE'
  | 'NOT_FOUND'
  | 'BAD_PARAMS'
  | 'UNSUPPORTED'
  | 'QE_UNAVAILABLE'
  | 'DOM_ERROR'
  | 'JSX_EVAL'
  | 'TIMEOUT'
  | 'CANCELLED';

export interface HostErrorPayload {
  code: HostErrorCode;
  message: string;
  detail?: string;
}

export class HostError extends Error {
  readonly code: HostErrorCode;
  readonly detail: string | undefined;

  constructor(code: HostErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'HostError';
    this.code = code;
    this.detail = detail;
  }
}

export type HelperErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'MODEL_MISSING'
  | 'DECODE_FAILED'
  | 'UNSUPPORTED'
  | 'BUSY'
  | 'CANCELLED'
  | 'PERMISSION_REQUIRED'
  | 'INTERNAL'
  | 'CONFLICT'
  | 'UNREACHABLE';

export class HelperError extends Error {
  readonly code: HelperErrorCode;
  readonly status: number | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: HelperErrorCode,
    message: string,
    status?: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HelperError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
