import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrangeNameplates, ballotDistance, ballotRoutes, speakerShot } from '../docs/council-cues.js';
import { gesturePose, glanceWeight, GAVEL_CONTACT, addressedSeat, reactionSeat, revealCast, revealTimes } from '../docs/performance-cues.js';
import { readFile } from 'node:fs/promises';

test('six distinct prop gestures are bounded to a line and disabled by reduced motion', () => {
  const poses = new Set();
  for (let id=0; id<6; id++) {
    for (let t=0; t<4; t+=.05) {
      const pose = gesturePose(id,t);
      if (pose) assert.ok(pose.weight >= 0 && pose.weight <= 1);
      assert.equal(gesturePose(id,t,true),null);
    }
    poses.add(JSON.stringify(gesturePose(id,1)));
    assert.equal(gesturePose(id,-1),null);
    assert.equal(gesturePose(id,4),null);
  }
  assert.equal(poses.size,6);
  assert.ok(gesturePose(0,GAVEL_CONTACT).right[0] > gesturePose(0,.6).right[0]);
  assert.equal(gesturePose(-1,1),null);
});

test('reverse shots are restricted to recorded accusations and expire before the next line', () => {
  const cast = [{name:'A'}, {name:'B'}, {name:'C'}];
  assert.equal(addressedSeat(cast,0,'A','C'),2);
  assert.equal(addressedSeat(cast,0,'B','C'),1);
  assert.equal(addressedSeat(cast,0,'unknown',null),-1);
  const exchange = { start:100, target:0, stance:'accuse' };
  assert.equal(reactionSeat(exchange,1300),0);
  assert.equal(reactionSeat(exchange,110),-1);
  assert.equal(reactionSeat(exchange,2450),-1);
  assert.equal(reactionSeat({...exchange,stance:'question'},1300),-1);
  assert.equal(reactionSeat(null,1300),-1);
  assert.ok(glanceWeight(.6,0)>glanceWeight(.6,4));
  assert.equal(glanceWeight(3,1),0);
});

test('the reveal uses the recorded final cards and winners, including executed Tanners', async () => {
  const load = async file => JSON.parse(await readFile(new URL('../docs/data/'+file,import.meta.url),'utf8'));
  const index = await load('index.json');
  for (const {game_id:id} of index.games.filter(g=>g.game_id.startsWith('onenight_'))) {
    const result = await load(`games/${id}/resolve_result.json`);
    const cast = Object.keys(result.final_roles).reverse().map(name=>({name}));
    const cards = revealCast(cast,result);
    assert.deepEqual(cards.filter(p=>p.winner).map(p=>p.name).sort(), [...result.winners].sort());
    assert.ok(cards.every((p,i)=>p.name===cast[i].name && p.role===result.final_roles[p.name].current_role && p.tile>=0));
    assert.ok(cards.at(-1).delay+revealTimes.turn<revealTimes.verdict);
  }
  const [missing] = revealCast([{name:'not a player'}],{});
  assert.equal(missing.tile,-1);
  assert.equal(missing.winner,false);
});

test('replay nameplates clear the panels and stack only intersecting seats', () => {
  const rear = { x: 430, y: 176, halfWidth: 60, halfHeight: 15 };
  const front = { x: 510, y: 200, halfWidth: 55, halfHeight: 20 };
  const separate = { x: 1160, y: 176, halfWidth: 50, halfHeight: 20 };
  arrangeNameplates([rear, separate, front], 440, 1100, 60);
  assert.ok(rear.x - rear.halfWidth > 440);
  assert.ok(separate.x + separate.halfWidth < 1100);
  assert.ok(rear.y + rear.halfHeight < front.y - front.halfHeight);
  assert.equal(front.y, 200);
  assert.equal(separate.y, 176);
});

test('crowded portrait labels stay below the graph header and near their seats', () => {
  const tags = Array.from({ length: 3 }, () => ({ x: 100, y: 120, halfWidth: 60, halfHeight: 16 }));
  arrangeNameplates(tags, 0, 390, 94);
  assert.ok(tags.every(tag => tag.y - tag.halfHeight >= 94 && tag.y >= 120 - 32));
});

test('portrait and side panels reserve more camera distance than a full-width stage', () => {
  assert.ok(ballotDistance(390, 800, 0, 45) > ballotDistance(660, 721, 0, 45));
  assert.ok(ballotDistance(1024, 768, 380, 45) > ballotDistance(1024, 768, 0, 45));
});

test('all speaker lenses face the actor from inside the ring, with a restrained push-in', () => {
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3 - Math.PI / 2;
    const position = { x: 3.2 * Math.cos(angle), z: 3.2 * Math.sin(angle) };
    const { start, finish } = speakerShot(i, position, angle, false, false);
    for (const pose of [start, finish]) {
      assert.equal(pose.tx, position.x);
      assert.equal(pose.tz, position.z);
      const reach = pose.dist * Math.sin(pose.phi);
      const x = pose.tx + reach * Math.cos(pose.theta), z = pose.tz + reach * Math.sin(pose.theta);
      assert.ok(Math.hypot(x, z) < 1.5);
    }
    assert.ok(finish.dist < start.dist && finish.dist > start.dist * .9);
    const phone = speakerShot(i, position, angle, true, true);
    assert.ok(phone.start.dist > start.dist);
    assert.equal(phone.finish, null);
  }
});

const players = ['North', 'East', 'South', 'West'].map(name => ({name}));
test('ballot lanes are centered at the recipient and stable across archive key orders', () => {
  const votes = { West: 'East', South: 'East', North: 'East', East: 'North' };
  const actual = ballotRoutes(players, votes, ['East']);
  assert.deepEqual(actual, [
    {from:0,to:1,decisive:true,lane:-1}, {from:1,to:0,decisive:false,lane:0},
    {from:2,to:1,decisive:true,lane:0}, {from:3,to:1,decisive:true,lane:1},
  ]);
  assert.deepEqual(ballotRoutes(players, Object.fromEntries(Object.entries(votes).reverse()), ['East']), actual);
});
test('no fabricated vote edges for missing players, empty or malformed ballots', () => {
  assert.deepEqual(ballotRoutes(players, undefined), []);
  assert.deepEqual(ballotRoutes(players, {North:'North', East:'Missing', Visitor:'South', West:'East'}), [
    {from:3,to:1,decisive:false,lane:0},
  ]);
});
