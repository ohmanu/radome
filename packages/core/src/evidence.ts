/**
 * Evidence gate: port of kit/scripts/check_evidence.py. Checks structure, SHA binding,
 * environment and criterion status only; it does not certify artifact contents.
 * Messages match the Python reference so both validators can be compared in CI.
 */
export interface EvidenceCheck {
  sha: string;
  required: readonly string[];
  environment?: string;
}

export interface EvidenceVerdict {
  status: 'PASS' | 'BLOCKED';
  errors: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function validateEvidence(data: unknown, check: EvidenceCheck): string[] {
  const environment = check.environment ?? 'isolated-test';
  if (!isRecord(data)) return ['report must be an object'];
  const errors: string[] = [];
  if (!data['task_id']) errors.push('missing task_id');
  if (data['commit'] !== check.sha) errors.push('SHA mismatch');
  if (data['environment'] !== environment) errors.push('invalid environment');
  if (data['overall'] !== 'PASS') errors.push('overall must be PASS');
  const rows = data['criteria'];
  if (!Array.isArray(rows) || rows.length === 0) return [...errors, 'missing criteria'];
  const ids = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row)) {
      errors.push('invalid criterion');
      continue;
    }
    const cid = row['id'];
    if (!nonEmpty(cid) || ids.has(cid)) {
      errors.push('missing or duplicate criterion id');
      continue;
    }
    ids.add(cid);
    if (row['status'] !== 'PASS') errors.push(`${cid}: not PASS`);
    if (!nonEmpty(row['artifact'])) errors.push(`${cid}: missing artifact reference`);
  }
  for (const cid of new Set(check.required)) if (!ids.has(cid)) errors.push(`missing criterion ${cid}`);
  return errors;
}

export function evidenceVerdict(data: unknown, check: EvidenceCheck): EvidenceVerdict {
  const errors = validateEvidence(data, check);
  return { status: errors.length ? 'BLOCKED' : 'PASS', errors };
}
