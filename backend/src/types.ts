// types.ts
// Shared type declarations used across the project's modules.

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/** A student record, already validated and normalized by csvReader. */
export interface Student {
  name: string;
  course: string;
  hours: string;
  completionDate: string;
  /** Optional — kept from the CSV for future e-mail delivery; not printed. */
  email?: string;
}

export interface CsvRowError {
  line: number;
  reason: string;
}

export interface ReadStudentsResult {
  students: Student[];
  errors: CsvRowError[];
}

/** One entry produced by certificateReader.readCertificates. */
export interface CertificateEntry {
  index: number;
  name: string | null;
  course: string | null;
  extractionFailed: boolean;
}

/** A CertificateEntry with its resolved output file name attached. */
export interface ResolvedCertificateEntry extends CertificateEntry {
  outputPath: string | null;
}
