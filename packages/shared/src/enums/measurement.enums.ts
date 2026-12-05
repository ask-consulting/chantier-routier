/**
 * Where a measurement statement (attachement) stands. A draft is the
 * company's to change; submitted, it waits for the client's side; signed, it
 * never moves again (docs/02 §1).
 */
export enum MeasurementStatus {
  DRAFT = 'draft',
  SUBMITTED = 'submitted',
  SIGNED = 'signed',
}

/**
 * How a statement was signed: by the engineer's own account in Chantia, or
 * recorded by an administrator from a signature given outside — on paper.
 * Never shown as one another.
 */
export enum SignatureMode {
  EXTERNAL = 'external',
  OFFLINE = 'offline',
}
