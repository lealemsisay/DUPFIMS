export class InformationModuleError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "INFORMATION_MODULE_ERROR") {
    super(message);
    this.name = "InformationModuleError";
    this.status = status;
    this.code = code;
  }
}