/**
 * DLP rule engine. Built-in defaults below + workspace-specific rules pulled
 * from dlp_rules. Cached per workspace for short-window perf.
 */

import { Classification } from '../types/index.js';
import { query } from '../db/index.js';

export interface DlpFinding {
  rule: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  matches: number;
  excerpt?: string;
}

export interface DlpResult {
  status: 'clean' | 'flagged' | 'quarantined';
  findings: DlpFinding[];
  suggested_classification?: Classification;
}

interface DlpRule {
  id: string;
  pattern: RegExp;
  severity: DlpFinding['severity'];
  classification?: Classification;
}

// Built-in defaults — apply across all workspaces.
const DEFAULT_RULES: DlpRule[] = [
  { id: 'us-ssn',           pattern: /\b\d{3}-\d{2}-\d{4}\b/g,                                                  severity: 'high',     classification: 'CONFIDENTIAL' },
  { id: 'credit-card',      pattern: /\b(?:\d[ -]*?){13,16}\b/g,                                                severity: 'high',     classification: 'CONFIDENTIAL' },
  { id: 'aws-access-key',   pattern: /\bAKIA[0-9A-Z]{16}\b/g,                                                   severity: 'critical', classification: 'CONFIDENTIAL' },
  { id: 'private-key-block',pattern: /-----BEGIN (RSA |EC |OPENSSH |DSA |)?PRIVATE KEY-----/g,                  severity: 'critical', classification: 'CONFIDENTIAL' },
  { id: 'itar-keywords',    pattern: /\b(ITAR[- ]controlled|USML|Defense Article|Technical Data Package|TDP)\b/gi, severity: 'medium', classification: 'ITAR' },
  { id: 'ear-keywords',     pattern: /\b(EAR99|ECCN|Export Administration Regulations|Commerce Control List)\b/gi, severity: 'medium', classification: 'EAR' },
  { id: 'cui-keywords',     pattern: /\b(Controlled Unclassified Information|CUI\/\/|CUI:\/\/|FOUO)\b/g,        severity: 'medium', classification: 'CUI' }
];

// Per-workspace cache. Cleared on rule mutations via bustWorkspaceRulesCache.
const wsCache = new Map<string, { rules: DlpRule[]; at: number }>();
const CACHE_TTL_MS = 30_000;

export function bustWorkspaceRulesCache(workspaceId: string) {
  wsCache.delete(workspaceId);
}

async function loadWorkspaceRules(workspaceId: string): Promise<DlpRule[]> {
  const cached = wsCache.get(workspaceId);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.rules;
  const r = await query<{ id: string; name: string; pattern: string; flags: string; severity: string; classification: string | null }>(
    `SELECT id, name, pattern, flags, severity, classification
       FROM dlp_rules WHERE workspace_id = $1 AND active = TRUE`,
    [workspaceId]
  );
  const rules: DlpRule[] = [];
  for (const row of r.rows) {
    try {
      rules.push({
        id: `ws:${row.name || row.id.slice(0, 8)}`,
        pattern: new RegExp(row.pattern, row.flags || 'g'),
        severity: row.severity as DlpFinding['severity'],
        classification: (row.classification as Classification) || undefined
      });
    } catch {
      // Malformed regex — skip; admin can fix.
    }
  }
  wsCache.set(workspaceId, { rules, at: Date.now() });
  return rules;
}

export async function scanText(text: string, workspaceId?: string): Promise<DlpResult> {
  const all: DlpRule[] = workspaceId
    ? DEFAULT_RULES.concat(await loadWorkspaceRules(workspaceId))
    : DEFAULT_RULES.slice();
  return runRules(text, all);
}

/** Synchronous version: defaults only. Kept for callers that don't have a workspace ctx. */
export function scanTextDefaultsOnly(text: string): DlpResult {
  return runRules(text, DEFAULT_RULES);
}

function runRules(text: string, rules: DlpRule[]): DlpResult {
  const findings: DlpFinding[] = [];
  let highestClassification: Classification | undefined;
  let worstSeverity: DlpFinding['severity'] = 'low';
  const severityOrder = { low: 0, medium: 1, high: 2, critical: 3 } as const;

  for (const rule of rules) {
    const matches = text.match(rule.pattern);
    if (matches && matches.length > 0) {
      findings.push({
        rule: rule.id,
        severity: rule.severity,
        matches: matches.length,
        excerpt: matches[0].slice(0, 40)
      });
      if (rule.classification && (!highestClassification ||
          severityOrder[rule.severity] > severityOrder[worstSeverity])) {
        highestClassification = rule.classification;
      }
      if (severityOrder[rule.severity] > severityOrder[worstSeverity]) {
        worstSeverity = rule.severity;
      }
    }
  }

  let status: DlpResult['status'] = 'clean';
  if (findings.length > 0) {
    status = worstSeverity === 'critical' ? 'quarantined' : 'flagged';
  }

  return { status, findings, suggested_classification: highestClassification };
}
