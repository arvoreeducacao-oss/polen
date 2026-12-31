import type { CodeErrorCode } from "@polen/shared";

export class CodeError extends Error {
  readonly code: CodeErrorCode;
  readonly status: 400 | 403 | 404 | 409 | 413;

  constructor(code: CodeErrorCode, status: 400 | 403 | 404 | 409 | 413) {
    super(code);
    this.name = "CodeError";
    this.code = code;
    this.status = status;
  }
}
