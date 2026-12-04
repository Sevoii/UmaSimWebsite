// Regressions from the second review: stale roster writes, other outfits' evolved skills,
// non-canonical skill ids, backup-import merges, and null fans / career wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../globalsim/node.js';
import { CAREER_WINS, FANS, cmFromNumber, raceFromMeeting, trialRequest } from '../compare.js';
import { Roster } from '../roster.js';
import { cleanRunner, evolutionConflicts, skillsNotice } from '../skill-ids.js';

const pool = JSON.parse(readFileSync(new URL('../pools/cm23_teams.json', import.meta.url), 'utf8'));
const race = raceFromMeeting(cmFromNumber(23));
const GATES = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const skill = (skillId, isUnique = false) => ({ skillId, level: isUnique ? 4 : 1, isUnique });
const runner = (charaId, skills = [], extra = {}) => ({
  speed: 1200, stamina: 900, power: 1000, guts: 500, wisdom: 1000, strategy: 'Senkou',
  distanceAptitude: 'A', surfaceAptitude: 'A', strategyAptitude: 'A', charaId, skills, ...extra,
});
const ids = (r) => r.skills.map((s) => String(s.skillId));

function sharedStorage() {
  const items = new Map();
  return { getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => { items.set(k, String(v)); } };
}

test('cleanSkills never writes back a stale roster over another tab\'s save', async () => {
  const storage = sharedStorage();
  const seed = Roster.load({ storage });
  await seed.addUma(runner(1068, [skill('110681', true), skill('906802111')], { outfitId: 106802 }), { name: 'Kita' });
  const page = Roster.load({ storage }); // the compare page, loaded before the optimizer saved
  const optimizer = Roster.load({ storage });
  await optimizer.addUma(runner(1001), { name: 'Saved earlier' });
  // ...and one saved while the cleaning is running.
  const [report] = await Promise.all([page.cleanSkills(), optimizer.addUma(runner(1002), { name: 'Saved meanwhile' })]);
  assert.equal(report.length, 1);
  const names = Roster.load({ storage }).umas().map((u) => u.name).sort();
  assert.deepEqual(names, ['Kita', 'Saved earlier', 'Saved meanwhile']);
  assert.ok(!Roster.load({ storage }).umas().some((u) => ids(u.data).includes('906802111')));
});

test('updateUma works from the stored roster, not a stale copy', async () => {
  const storage = sharedStorage();
  const a = Roster.load({ storage });
  const id = await a.addUma(runner(1001), { name: 'A' });
  const b = Roster.load({ storage });
  await b.addUma(runner(1002), { name: 'B' }); // a's in-memory copy doesn't have this
  await a.updateUma(id, runner(1001, [], { speed: 1300 }));
  assert.deepEqual(Roster.load({ storage }).umas().map((u) => u.name).sort(), ['A', 'B']);
});

test('another outfit\'s evolved skill is stripped when the runner\'s outfit is known', () => {
  // Kitasan outfit 106801 holding outfit 106802's evolved skill and its base.
  const wrong = runner(1068, [skill('106802111'), skill('200541')], { outfitId: 106801 });
  const cleaned = cleanRunner(wrong);
  assert.deepEqual(ids(cleaned.runner), ['200541']);
  assert.deepEqual(cleaned.otherOutfit, ['106802111']);
  assert.match(skillsNotice(cleaned, 'x.json'), /belongs to another outfit: Leap Ahead to the Future/);
  // The outfit implied by the unique counts too (110671 = outfit 106801).
  const byUnique = runner(1068, [skill('110671', true), skill('106802111')]);
  assert.deepEqual(cleanRunner(byUnique).otherOutfit, ['106802111']);
});

test('with no known outfit, any held evolved skill still replaces its base', () => {
  const unknown = runner(1068, [skill('106802111'), skill('200541')]);
  const cleaned = cleanRunner(unknown);
  assert.deepEqual(ids(cleaned.runner), ['106802111']);
  assert.deepEqual(cleaned.replaced, [['106802111', '200541']]);
  // Two outfits' evolved versions of one skill exclude each other in the picker.
  assert.deepEqual(evolutionConflicts('100602111', ['100601111', '201351', '200154']), ['100601111', '201351']);
});

test('non-canonical skill ids are normalised and still race', async () => {
  const odd = runner(1001, [skill('0200541'), skill(200154)]);
  assert.deepEqual(cleanRunner(odd).runner.skills.map((s) => s.skillId), ['200541', 200154]);
  const { request } = await trialRequest(race, { members: [odd, runner(1002), runner(1003)] }, [pool[0], pool[1]], 3, GATES);
  assert.ok(request.skillData['200541']);
  assert.deepEqual(request.horses[0].skills.map((s) => s.skillId), ['200541', '200154']);
});

test('backup import merges like cleanSkills: name and favorite kept, merge reported', async () => {
  const clean = runner(1007, [skill('10071', true)]);
  const fake = runner(1007, [skill('10071', true), skill('90071')]);
  const others = [runner(1001), runner(1002)];
  const backup = {
    version: 2,
    umas: {
      clean: { id: 'clean', name: null, data: clean },
      fake: { id: 'fake', name: null, data: fake },
      o1: { id: 'o1', name: null, data: others[0] },
      o2: { id: 'o2', name: null, data: others[1] },
    },
    teams: {
      t1: { id: 't1', name: null, favorite: false, members: ['clean', 'o1', 'o2'] },
      t2: { id: 't2', name: 'Named', favorite: true, members: ['fake', 'o1', 'o2'] },
    },
  };
  const roster = Roster.load({ storage: sharedStorage() });
  const report = await roster.import(backup);
  assert.deepEqual(roster.teams().map((t) => [t.name, t.favorite]), [['Named', true]]);
  assert.deepEqual(report.removed, [['90071']]);
  assert.equal(report.mergedTeams.length, 1);
  assert.equal(report.mergedTeams[0].kept, 'Named');
});

test('null fans / career wins get the defaults; an explicit 0 stays 0', async () => {
  const members = [runner(1001, [], { fans: null, careerWins: null }), runner(1002, [], { fans: 0, careerWins: 0 }),
    runner(1003, [], { fans: -5, careerWins: Number.NaN })];
  const { request } = await trialRequest(race, { members }, [pool[0], pool[1]], 3, GATES);
  assert.deepEqual(request.horses.slice(0, 3).map((h) => [h.fans, h.careerWins]), [[FANS, CAREER_WINS], [0, 0], [FANS, CAREER_WINS]]);
});
