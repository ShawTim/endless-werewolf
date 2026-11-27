import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ballotDistance, ballotRoutes } from '../docs/council-cues.js';

test('portrait and side panels reserve more camera distance than a full-width stage', () => {
  assert.ok(ballotDistance(390, 800, 0, 45) > ballotDistance(660, 721, 0, 45));
  assert.ok(ballotDistance(1024, 768, 380, 45) > ballotDistance(1024, 768, 0, 45));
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
