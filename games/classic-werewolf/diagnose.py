"""Private, read-only pacing report. Usage: python3 games/classic-werewolf/diagnose.py GAME_DIR [...].

Reads existing events; never calls a model. Do not include this report in the public reader:
choosing to listen, queued drafts, and the missed-speech count were not table talk.
"""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path


def summarize(directory):
    load = lambda f: json.loads((directory / f).read_text())
    record = load('record.json')
    if record['game'] != 'classic-werewolf':
        raise ValueError(f'Not a Classic Werewolf record: {directory}')
    report = load('public_report.json')
    events = [json.loads(s) for s in (directory / 'events.jsonl').read_text().splitlines() if s]
    names = {s['id']: s['name'] for s in record['seats']}
    whisper_calls = defaultdict(list)
    for e in events:
        d = e.get('data', {})
        if e['kind'] == 'tool_call' and d.get('tool') == 'whisper':
            whisper_calls[e['phase'], e['actor']].append(d['ok'])
    days = []
    for day in report['days']:
        es = [e for e in events if e['phase'] == f"day-{day['day']}"]
        aired = [e for e in es if e['kind']=='info' and e.get('data', {}).get('fromPlayer')]
        if [names[e['actor']] for e in aired] != [s['speaker'] for s in day['speeches']]:
            raise ValueError('Public report does not match aired events')
        # A rejected listen or a fallback to listening isn't a voluntary choice.
        listens = Counter(names[e['actor']] for e in es if e['kind']=='act_end' and e.get('data',{}).get('tool')=='listen')
        cut = Counter(names[e['data']['seat']] for e in es if e.get('data',{}).get('type')=='cut_off')
        silent = set(day['survivors']) - {names[e['actor']] for e in aired}
        days.append(dict(day=day['day'], survivors=len(day['survivors']), discussion=any(e.get('data',{}).get('type')=='live_end' for e in es),
                         aired=len(aired), speakers=len(day['survivors'])-len(silent),
                         voluntary_listens=sum(listens.values()), cut_off=sum(cut.values()),
                         stale_aired=sum(e['data']['stale']>0 for e in aired),
                         silent_with_cut_off=sorted(silent & cut.keys()),
                         silent_who_listened_without_cut_off=sorted((silent & listens.keys())-cut.keys()),
                         draft_decisions=dict(Counter(e['data']['decision'] for e in es if e.get('data',{}).get('type')=='draft_decision' and not e['data'].get('fallback')))))
    return dict(seed=record['seed'],winner=report['winner'],calls=sum(s['stats']['calls'] for s in record['seats']),days=days,
                whisper_rejections=sum(vals.count(False) for vals in whisper_calls.values()),
                whisper_recovered=sum(False in vals and vals[-1] for vals in whisper_calls.values()),
                whisper_fallbacks=sum(e['kind']=='fallback' and e.get('data',{}).get('act','').startswith('pack-talk-') for e in events),
                provider_errors=sum(e['kind']=='provider_error' for e in events),fallbacks=sum(e['kind']=='fallback' for e in events))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('directories',type=Path,nargs='+')
    print(json.dumps([summarize(d) for d in p.parse_args().directories],ensure_ascii=False,indent=2))
