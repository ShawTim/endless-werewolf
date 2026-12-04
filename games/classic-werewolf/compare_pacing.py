"""Offline comparison of completed private Classic Werewolf archives, paired by seed.

Example: python3 games/classic-werewolf/compare_pacing.py OLD/archive NEW/archive
No model calls. A seat cut off on multiple days counts once *per day*. Stale describes
new speech since drafting; it is not a judgement that a statement was incorrect.
"""
from collections import Counter
from pathlib import Path
from statistics import median
import argparse
import json
from diagnose import summarize


def runs(root):
    result = {}
    for path in sorted(root.glob('game_*/record.json')):
        record = json.loads(path.read_text())
        if record['game'] != 'classic-werewolf':
            continue
        seed = record['seed']
        if seed in result:
            raise ValueError(f'Ambiguous seed {seed} in {root}')
        result[seed] = path.parent
    return result


def metrics(path):
    diag = summarize(path)
    report = json.loads((path/'public_report.json').read_text())
    record = json.loads((path/'record.json').read_text())
    words = [len(s['text'].split()) for day in report['days'] for s in day['speeches']]
    live = [day for day in diag['days'] if day['discussion']]
    fallbacks = Counter(e['phase'].split('-')[0] for e in record['events'] if e['kind']=='fallback')
    sig = ([(s['id'], s['name'], s['model']) for s in record['seats']],
           [(e['visibility'],e['text']) for e in record['events'] if e['kind']=='info' and (e.get('text') or '').startswith('You are ')])
    return sig, words, dict(seed=diag['seed'], discussion_days=len(live), speeches=len(words),
        day1_speakers=diag['days'][0]['speakers'], day1_silent_cut=len(diag['days'][0]['silent_with_cut_off']),
        silent_cut=sum(len(d['silent_with_cut_off']) for d in live), alive_seat_days=sum(d['survivors'] for d in live),
        cut=sum(d['cut_off'] for d in live), stale=sum(d['stale_aired'] for d in live), listens=sum(d['voluntary_listens'] for d in live),
        calls=diag['calls'], fallback_by_phase=dict(fallbacks), provider_errors=diag['provider_errors'],
        median_words=median(words) if words else None)


def compare(a,b):
    arms=[runs(a),runs(b)]
    if not arms[0] or arms[0].keys()!=arms[1].keys(): raise ValueError('Need the same nonempty set of completed seeds in each archive')
    per=[[],[]]; lengths=[[],[]]
    for seed in sorted(arms[0]):
        left,right=[metrics(arm[seed]) for arm in arms]
        if left[0]!=right[0]: raise ValueError(f'Different deal/model assignments for seed {seed}')
        for i,(_,ws,m) in enumerate((left,right)):
            per[i].append(m);lengths[i].extend(ws)
    result={}
    for i,key in enumerate(('baseline','trial')):
        rows=per[i]; totals={k:sum(r[k] for r in rows) for k in ('speeches','silent_cut','day1_silent_cut','alive_seat_days','stale','cut','listens','calls','provider_errors')}
        totals['median_words']=median(lengths[i]) if lengths[i] else None
        result[key]={'seeds':rows,'totals':totals}
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('baseline',type=Path);parser.add_argument('trial',type=Path)
    args=parser.parse_args();print(json.dumps(compare(args.baseline,args.trial),ensure_ascii=False,indent=2))
