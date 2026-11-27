"""Offline contract test for the export → translation gate → replay index lifecycle."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.build_pages import build_index
from translate_zh_phase import _translate_batch, run_translate_zh_phase


class LocalizationLifecycle(unittest.TestCase):
    def test_malformed_batch_splits_without_changing_event_order(self):
        items = [('speech', 'First line'), ('speech', 'Second line')]
        def translator(prompt):
            if 'First line' in prompt and 'Second line' in prompt:
                return '["合併了兩句。"]'  # the real failure: wrong output count
            return json.dumps(['第一句。' if 'First line' in prompt else '第二句。'])
        with patch('translate_zh_phase._call_translator', side_effect=translator) as calls:
            self.assertEqual(_translate_batch(items), ['第一句。', '第二句。'])
            self.assertEqual(calls.call_count, 3)

    def test_failed_translation_is_recoverable_without_mutating_or_replaying_game(self):
        with tempfile.TemporaryDirectory() as tmp:
            root, site = Path(tmp)/'games', Path(tmp)/'site'
            g = root/'game_000001'
            g.mkdir(parents=True)
            def put(name, obj):
                (g/name).write_text(json.dumps(obj))
            def state():
                return json.loads((g/'manifest.json').read_text())
            def listed():
                return [x['game_id'] for x in json.loads(build_index(root, site).read_text())['games']]
            put('manifest.json', {'game_id': g.name, 'status':'completed', 'localization':{'zh-Hant':'pending'}})
            for phase, payload in {'night':{}, 'day':{'day_trace':[{'type':'speech','player_name':'甲','speech':'I pass.'}]},
                                   'vote':{'votes':{'A':'B'}},'resolve':{'outcome':'village_win'},'postgame':{}}.items():
                put(phase+'_result.json',payload)
            before = {p.name:p.read_bytes() for p in g.glob('*_result.json')}
            self.assertEqual(listed(), [])
            with patch('translate_zh_phase._translate_batch', side_effect=RuntimeError('translator offline')):
                with self.assertRaisesRegex(RuntimeError,'translator offline'):
                    run_translate_zh_phase(g)
            self.assertEqual(state()['status'],'completed')
            self.assertEqual(state()['localization']['zh-Hant'],'failed')
            self.assertEqual(list(g.glob('*_zh.*')),[])
            self.assertEqual(listed(),[])
            with patch('translate_zh_phase._translate_batch', return_value=['我選擇跳過。']):
                run_translate_zh_phase(g)
            self.assertEqual(state()['localization']['zh-Hant'],'ready')
            self.assertEqual(listed(),[g.name])
            self.assertEqual(len(list((site/'data/games'/g.name).glob('*_result_zh.json'))),5)
            self.assertEqual(before,{p.name:p.read_bytes() for p in g.glob('*_result.json')})

if __name__ == '__main__': unittest.main()
