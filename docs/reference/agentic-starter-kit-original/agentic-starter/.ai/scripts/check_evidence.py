import argparse
import json
from pathlib import Path

def validate(data, sha, required):
    errors = []
    if not isinstance(data, dict): return ['report must be an object']
    if not data.get('task_id'): errors.append('missing task_id')
    if data.get('commit') != sha: errors.append('SHA mismatch')
    if data.get('environment') != 'isolated-test': errors.append('invalid environment')
    if data.get('overall') != 'PASS': errors.append('overall must be PASS')
    rows = data.get('criteria')
    if not isinstance(rows, list) or not rows: return errors + ['missing criteria']
    ids = set()
    for row in rows:
        if not isinstance(row, dict): errors.append('invalid criterion'); continue
        cid = row.get('id')
        if not isinstance(cid, str) or not cid or cid in ids:
            errors.append('missing or duplicate criterion id'); continue
        ids.add(cid)
        if row.get('status') != 'PASS': errors.append(f'{cid}: not PASS')
        if not isinstance(row.get('artifact'), str) or not row['artifact'].strip():
            errors.append(f'{cid}: missing artifact reference')
    for cid in set(required) - ids: errors.append(f'missing criterion {cid}')
    return errors

def main():
    p = argparse.ArgumentParser()
    p.add_argument('report', type=Path)
    p.add_argument('--sha', required=True)
    p.add_argument('--require', action='append', required=True)
    a = p.parse_args()
    try: errors = validate(json.loads(a.report.read_text()), a.sha, a.require)
    except (OSError, ValueError) as e: errors = [str(e)]
    if errors:
        print('BLOCKED: ' + '; '.join(errors)); return 1
    print('PASS: structure, SHA and criterion status only'); return 0

if __name__ == '__main__': raise SystemExit(main())
