export class StudentModuleError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "STUDENT_MODULE_ERROR") {
    super(message);
    this.name = "StudentModuleError";
    this.status = status;
    this.code = code;
  }
}
