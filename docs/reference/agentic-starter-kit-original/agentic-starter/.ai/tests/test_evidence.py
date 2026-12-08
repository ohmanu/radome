import json
import sys
import unittest
from pathlib import Path
BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE / 'scripts'))
from check_evidence import validate
class TestEvidence(unittest.TestCase):
    def load(self, name): return json.loads((BASE / 'examples' / name).read_text())
    def test_pass(self): self.assertEqual(validate(self.load('evidence.pass.json'), 'example-sha', ['AC1','AC2']), [])
    def test_blocked(self): self.assertTrue(validate(self.load('evidence.blocked.json'), 'example-sha', ['AC1','AC2']))
    def test_stale_sha(self): self.assertTrue(validate(self.load('evidence.pass.json'), 'new-sha', ['AC1','AC2']))
    def test_missing_criterion(self): self.assertTrue(validate(self.load('evidence.pass.json'), 'example-sha', ['AC3']))
    def test_duplicate(self):
        x = self.load('evidence.pass.json'); x['criteria'].append(x['criteria'][0]); self.assertTrue(validate(x, 'example-sha', ['AC1','AC2']))
    def test_missing_artifact(self):
        x = self.load('evidence.pass.json'); x['criteria'][0].pop('artifact'); self.assertTrue(validate(x, 'example-sha', ['AC1']))
