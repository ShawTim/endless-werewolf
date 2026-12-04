"""Validate the classic game's public-only replay contract before copying it to a viewer."""

def validate_report(r):
    def require(condition, message):
        if not condition:
            raise ValueError('Invalid classic public report: ' + message)
    require(isinstance(r, dict) and set(r) == {'players','days','winner'}, 'unexpected top-level fields')
    alive = r['players']; days = r['days']
    require(isinstance(alive,list) and len(alive)==8 and all(isinstance(s,str) and s for s in alive) and len(set(alive))==8,'roster')
    require(r['winner'] in ('wolves','village') and isinstance(days,list) and 1<=len(days)<=8,'result or duration')
    for i,d in enumerate(days,1):
        require(isinstance(d,dict) and set(d)=={'day','dawnVictim','survivors','speeches','votes','expelled'},'unexpected day fields')
        require(d['day']==i and d['dawnVictim'] in alive,'dawn victim or day order')
        alive = [n for n in alive if n!=d['dawnVictim']]; require(d['survivors']==alive,'survivor list')
        require(isinstance(d['speeches'],list),'speech list')
        for s in d['speeches']:
            require(isinstance(s,dict) and {'speaker','text'}<=set(s)<={'speaker','text','zh'} and s['speaker'] in alive,'speech metadata')
            require(all(isinstance(s[k],str) and s[k].strip() for k in ('text','zh') if k in s),'speech text')
        votes=d['votes']; require(isinstance(votes,dict),'ballots')
        if not votes:
            require(i==len(days) and not d['speeches'] and d['expelled'] is None,'missing ballot before end of game')
            continue
        require(set(votes)==set(alive) and all(target in alive and voter!=target for voter,target in votes.items()),'invalid ballot')
        counts={n:list(votes.values()).count(n) for n in alive}; top=[n for n in alive if counts[n]==max(counts.values())]; expelled=top[0] if len(top)==1 else None
        require(d['expelled']==expelled,'expulsion does not match ballots'); alive=[n for n in alive if n!=expelled]
