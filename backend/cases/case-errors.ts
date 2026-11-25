export class CaseModuleError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "CASE_MODULE_ERROR") {
    super(message);
    this.name = "CaseModuleError";
    this.status = status;
    this.code = code;
  }
}
