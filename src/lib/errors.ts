/** Error de regla de dominio (validación de negocio, no de formato de transporte). */
export class DomainValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'DomainValidationError';
    this.field = field;
  }
}
