import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreAnswer,baseReward,winner} from '../realtime-game-service/scoring.mjs';
test('PK giữ công thức combo, thời gian và hệ số HSK',()=>{
  assert.deepEqual(scoreAnswer(true,0,6000),{points:130,combo:1});
  assert.deepEqual(scoreAnswer(true,3,10000),{points:450,combo:3});
  assert.deepEqual(scoreAnswer(false,2,10000),{points:0,combo:0});
  assert.deepEqual([baseReward(1,true),baseReward(1,false),baseReward(1,null),baseReward(7,true)],[10,6,8,14]);
  assert.equal(winner(['a','b'],{a:10,b:10}),null);
});
