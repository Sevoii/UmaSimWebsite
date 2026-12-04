import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../globalsim/node.js';
import { init } from '../globalsim/index.js';
import {
  CAREER_WINS, FANS, cmFromNumber, raceFromMeeting, runTrial, skillTableFor, trialRequest,
} from '../compare.js';
import { TABLE_SKILL_IDS } from '../skill-data.js';
import { cleanRunner, isRaceable, skillsNotice } from '../skill-ids.js';
import { loadSkillTable } from '../skill-table.js';
import { pickableSkill, pickableUnique } from '../uma-editor.js';

const TABLE = JSON.parse(readFileSync(new URL('../skill-table.json', import.meta.url), 'utf8'));
const pool = JSON.parse(readFileSync(new URL('../pools/cm23_teams.json', import.meta.url), 'utf8'));
const race = raceFromMeeting(cmFromNumber(23));
const GATES = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const skill = (skillId, isUnique = false) => ({ skillId, level: isUnique ? 4 : 1, isUnique });
const runner = (charaId, skills = [], extra = {}) => ({
  speed: 1200, stamina: 900, power: 1000, guts: 500, wisdom: 1000, strategy: 'Senkou',
  distanceAptitude: 'A', surfaceAptitude: 'A', strategyAptitude: 'A', charaId, skills, ...extra,
});
// 300011 Unquenched Thirst: only in the Global table, not the engine's bundled one.
// 202541 Vying for the Throne: in the catalog and the bundled table, but not on Global.
const team = (extra = {}) => ({
  members: [runner(1001, [skill('300011'), skill('202541')], extra), runner(1002), runner(1003)],
});

test('the generated id list is exactly the skill table', async () => {
  assert.deepEqual([...TABLE_SKILL_IDS].sort((a, b) => a - b), Object.keys(TABLE).map(Number).sort((a, b) => a - b));
  assert.equal(await loadSkillTable(), await loadSkillTable()); // loaded once
  assert.equal(isRaceable('300011'), true);
  assert.equal(isRaceable(202541), false);
});

test('races use the Global table: table-only skills race, non-table skills are stripped', async () => {
  await init();
  const { request } = await trialRequest(race, team(), [pool[0], pool[1]], 7, GATES);
  assert.ok(request.skillData, 'a skill table is sent, not the bundled one');
  assert.deepEqual(request.skillData['300011'], TABLE['300011']);
  assert.deepEqual(request.horses[0].skills.map((s) => s.skillId), ['300011']);
  // Every skill any runner holds is sent, straight from the table.
  for (const horse of request.horses) for (const s of horse.skills) assert.deepEqual(request.skillData[s.skillId], TABLE[s.skillId]);
  const result = await runTrial(race, team(), [pool[0], pool[1]], 7, GATES);
  assert.equal(result.orders.length, 3);
});

test('fans and career wins reach every runner, unless the runner has its own', async () => {
  const { request } = await trialRequest(race, team({ fans: 50000 }), [pool[0], pool[1]], 7, GATES);
  assert.equal(request.horses.length, 9);
  assert.equal(request.horses[0].fans, 50000);
  assert.equal(request.horses[0].careerWins, CAREER_WINS);
  for (const horse of request.horses.slice(1)) {
    assert.equal(horse.fans, FANS);
    assert.equal(horse.careerWins, CAREER_WINS);
  }
});

test('the subset sent per race is just the held skills', () => {
  assert.deepEqual(Object.keys(skillTableFor(TABLE, new Set(['300011', '202541']))), ['300011']);
});

test('the skill picker offers only skills in the table', () => {
  const kita = runner(1068, [skill('110681', true)], { outfitId: 106802 });
  assert.equal(pickableSkill(kita, '202541'), false); // not on Global
  assert.equal(pickableSkill(kita, '300011'), true);
  assert.equal(pickableSkill(kita, '200541'), true);
  assert.equal(pickableSkill(runner(1002, [], { outfitId: 100202 }), '100202111'), false); // JP-only evolved
  assert.equal(pickableUnique(1002, '110021'), false); // JP-only unique
  assert.equal(pickableUnique(1068, '110681'), true);
});

test('cleaning strips non-table skills with the Global notice', () => {
  const { runner: r, unavailable } = cleanRunner(runner(1001, [skill('202541'), skill('300011')]));
  assert.deepEqual(unavailable, ['202541']);
  assert.deepEqual(r.skills.map((s) => s.skillId), ['300011']);
  assert.match(skillsNotice({ unavailable }, 'x.json'), /not available on Global, so not simulated: Vying for the Throne/);
});
