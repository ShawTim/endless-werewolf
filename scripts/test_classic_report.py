import copy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

try:
    from .classic_report import validate_report
    from .build_pages import build_index
except ImportError:
    from classic_report import validate_report
    from build_pages import build_index


class ClassicPublicReport(unittest.TestCase):
    def setUp(self):
        players = list('ABCDEFGH')
        self.report = {'players': players, 'days': [], 'winner': 'wolves'}
        alive = list(players)
        for day in range(1, 5):
            victim = alive.pop(0)
            # Rotate votes to force a tie each day, until night four reaches parity.
            votes = dict(zip(alive, alive[1:] + alive[:1])) if day < 4 else {}
            self.report['days'].append(dict(day=day, dawnVictim=victim, survivors=list(alive),
                                            speeches=[], votes=votes, expelled=None))

    def test_forbids_private_fields_and_dead_voters(self):
        validate_report(self.report)
        for mutation in ('private', 'dead', 'tally'):
            with self.subTest(mutation=mutation):
                r = copy.deepcopy(self.report)
                day = r['days'][0]
                if mutation == 'private':
                    day['speeches'].append(dict(speaker='B', text='Hello', thought='private'))
                elif mutation == 'dead':
                    day['votes']['A'] = 'B'
                else:
                    day['expelled'] = 'B'
                with self.assertRaises(ValueError):
                    validate_report(r)

    def test_export_copies_only_public_report(self):
        with TemporaryDirectory() as tmp:
            archive, site = Path(tmp)/'archive', Path(tmp)/'site'
            raw = archive/'game_000001'
            raw.mkdir(parents=True)
            for name, data in {'record.json': {'private': 'PRIVATE'}, 'events.jsonl': {'secret': 'SECRET'},
                               'public_report.json': self.report,
                               'manifest.json': {'status':'completed', 'harness':{'game':'classic-werewolf'}}}.items():
                (raw/name).write_text(json.dumps(data))
            self.assertEqual(json.loads(build_index(archive, site).read_text())['games'][0]['game'], 'classic-werewolf')
            public = site/'data/games/game_000001'
            self.assertEqual([p.name for p in public.iterdir()], ['public_report.json'])
            self.assertNotIn('app.min.js', (site/'index.html').read_text())
            self.assertTrue((site/'3d.html').is_file())
            (public/'unexpected-file').touch()
            with self.assertRaisesRegex(ValueError, 'unexpected existing files'):
                build_index(archive, site)

if __name__ == '__main__':
    unittest.main()
