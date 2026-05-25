/**
 * Types shared between both `.wsw` parser dialects (node/link and canonical
 * column-fixed). Extracted so each parser module can import without a
 * circular dependency between them.
 */
import type { Project } from '../domain/project';

export type Severity = 'error' | 'warning';

export interface ParseError {
  severity: Severity;
  code: string;
  message: string;
  /** 1-based source line number, when the error is tied to a specific line. */
  line?: number;
}

export interface ParseResult {
  project: Project;
  errors: ParseError[];
}
