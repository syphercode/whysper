import { Classification, CLASSIFICATION_ORDER } from '../types/index.js';

export function isValidClassification(c: string): c is Classification {
  return c in CLASSIFICATION_ORDER;
}

export function compareClassification(a: Classification, b: Classification): number {
  return CLASSIFICATION_ORDER[a] - CLASSIFICATION_ORDER[b];
}

/** True if `actual` is at or above `required`. */
export function meetsClassification(actual: Classification, required: Classification): boolean {
  return CLASSIFICATION_ORDER[actual] >= CLASSIFICATION_ORDER[required];
}

/** Pick the higher of two classifications. */
export function maxClassification(a: Classification, b: Classification): Classification {
  return CLASSIFICATION_ORDER[a] >= CLASSIFICATION_ORDER[b] ? a : b;
}

/** Visual banner color per classification — used by the UI. */
export const CLASSIFICATION_COLORS: Record<Classification, string> = {
  PUBLIC:       '#4a4a4a',
  INTERNAL:     '#6e6e6e',
  CONFIDENTIAL: '#b8860b',
  CUI:          '#c2410c',
  EAR:          '#a21caf',
  ITAR:         '#dc2626',
  SECRET:       '#7f1d1d'
};
