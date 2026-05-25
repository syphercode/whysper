import type { Classification } from './store';

export const CLASSIFICATION_COLORS: Record<Classification, string> = {
  PUBLIC:       '#4a4a4a',
  INTERNAL:     '#6e6e6e',
  CONFIDENTIAL: '#b8860b',
  CUI:          '#c2410c',
  EAR:          '#a21caf',
  ITAR:         '#dc2626',
  SECRET:       '#7f1d1d'
};

// Mirrors backend CLASSIFICATION_ORDER (see backend/src/types/index.ts).
// Higher number = more restrictive. Used by the AI transparency chip to
// decide whether a channel is above the AI ceiling.
export const CLASSIFICATION_ORDER: Record<Classification, number> = {
  PUBLIC:       0,
  INTERNAL:     1,
  CONFIDENTIAL: 2,
  CUI:          3,
  EAR:          4,
  ITAR:         5,
  SECRET:       6
};

export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  PUBLIC:       'Public',
  INTERNAL:     'Internal',
  CONFIDENTIAL: 'Confidential',
  CUI:          'Controlled Unclassified Information (CUI)',
  EAR:          'Export-Controlled (EAR)',
  ITAR:         'Export-Controlled (ITAR)',
  SECRET:       'Secret'
};
