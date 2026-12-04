import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { RaceBuilder, Skill, UmaBuilder } from '../globalsim/index.js';
import { SKILL_DATA } from '../skill-data.js';
import { SKILL_ICONS } from '../skill-icons.js';
import {
  cleanRunner, evolutionConflicts, evolvedBelongsTo, evolvedCardOf, evolvesFrom, isEvolvedId, skillsNotice,
  isFakeInheritedSkill,
} from '../skill-ids.js';
import { teamFromFile } from '../team-import.js';
import { memberToRunner } from '../hakuraku-import.js';
import { umasFromFile } from '../uma-picker.js';
import { eligibleSkills } from '../optimizer-core.js';
import { excludeTested } from '../compare.js';
import { readFileSync } from 'node:fs';
import { isOwnUniqueId, outfitForUniqueId, ownOutfitOf } from '../skill-ids.js';
import { Roster } from '../roster.js';

const FAKES = ['906802111', '906802211'];
const skill = (skillId, isUnique = false) => ({ skillId, level: isUnique ? 4 : 1, isUnique });
/** A Kitasan Black (outfit 106802) shaped like the broken exports: evolved skills flagged unique, plus fakes. */
const kitasan = (speed = 1350) => ({
  speed, stamina: 800, power: 1200, guts: 550, wisdom: 1150, strategy: 'Nige',
  distanceAptitude: 'S', surfaceAptitude: 'A', strategyAptitude: 'A', charaId: 1068, outfitId: 106802,
  skills: [skill('110681', true), skill('106802111', true), skill('106802211', true), skill('200154'),
    skill(FAKES[1]), skill(FAKES[0])],
});
const runner = (charaId, extra = {}) => ({
  speed: 1200, stamina: 900, power: 1000, guts: 500, wisdom: 1000, strategy: 'Senkou',
  distanceAptitude: 'A', surfaceAptitude: 'A', strategyAptitude: 'A', charaId, skills: [], ...extra,
});
const ids = (r) => r.skills.map((s) => String(s.skillId));

function memoryStorage() {
  const items = new Map();
  return { getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => { items.set(k, String(v)); } };
}

// ---- the fake-id rule ----

test('fake inherited ids: 9-prefixed ids that are not 6 digits', () => {
  for (const id of ['906802111', 906802211, '90071', '9000011']) assert.equal(isFakeInheritedSkill(id), true, id);
  // Real inherited uniques are 6 digits; real evolved skills start with 1.
  for (const id of ['900431', 910271, '106802111', '200541', '10071', '', null]) assert.equal(isFakeInheritedSkill(id), false, String(id));
  assert.equal(isEvolvedId('106802111'), true);
  assert.equal(isEvolvedId('906802111'), false);
  assert.equal(evolvedCardOf(106802211), 106802);
  assert.equal(evolvedCardOf(200541), null);
});

test('cleanRunner strips fake ids and the unique flag on evolved skills', () => {
  const { runner: clean, removed } = cleanRunner(kitasan());
  assert.deepEqual(removed, [FAKES[1], FAKES[0]]);
  assert.deepEqual(ids(clean), ['110681', '106802111', '106802211', '200154']);
  assert.deepEqual(clean.skills.filter((s) => s.isUnique).map((s) => s.skillId), ['110681']);
  // Nothing to do: the very same object comes back.
  const fine = runner(1001, { skills: [skill('200154')] });
  assert.equal(cleanRunner(fine).runner, fine);
  assert.match(skillsNotice({ removed }, 'x.json'), /Removed 2 skills .* from x\.json/);
  assert.equal(skillsNotice([{ removed: [] }, { removed: [], replaced: [], unavailable: [] }]), null);
});

// ---- imports ----

test('team files are cleaned before validation, with a notice', () => {
  const notices = [];
  const team = teamFromFile([kitasan(), runner(1001), runner(1002)], 'team', notices);
  assert.deepEqual(ids(team.members[0]), ['110681', '106802111', '106802211', '200154']);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /from team/);
  // A clean file gives no notice.
  const quiet = [];
  teamFromFile({ id: 't', members: [runner(1001), runner(1002), runner(1003)] }, 't', quiet);
  assert.deepEqual(quiet, []);
});

test('replays mark only the 5/6-digit own unique as unique, never evolved skills', () => {
  const horse = (member, skills) => ({
    runningStyleEx: 'None',
    responseHorseData: {
      team_id: 7, team_member_id: member, chara_id: [1068, 1001, 1002][member - 1], running_style: 1,
      speed: 1200, stamina: 900, pow: 1000, guts: 500, wiz: 1000,
      proper_distance_middle: 7, proper_ground_turf: 7, proper_running_style_nige: 7, skill_array: skills,
    },
  });
  const replay = {
    courseDistanceType: 'Middle', raceCourseSet: { ground: 1 },
    playerTeamMemberArray: [{ responseHorseData: { team_id: 7 } }],
    raceHorse: [
      horse(1, [{ skill_id: 110681, level: 4 }, { skill_id: 106802111, level: 1 }]),
      horse(2, []), horse(3, []),
    ],
  };
  const team = teamFromFile(replay, 'replay');
  assert.deepEqual(team.members[0].skills.map((s) => [s.skillId, s.isUnique]), [['110681', true], ['106802111', false]]);
});

test('hakuraku members drop fake ids (listed as removed) and never flag evolved skills unique', () => {
  const { runner: r, removed } = memberToRunner({
    racingStyle: 1, chara: 1068, card: 106802, stats: [1200, 900, 1000, 500, 1000], aptitudes: ['S', 'A', 'A'],
    skills: [[110681, 4], [106802111, 1], [906802111, 1]],
  });
  assert.deepEqual(removed, ['906802111']);
  assert.deepEqual(r.skills.map((s) => [s.skillId, s.isUnique]), [['110681', true], ['106802111', false]]);
});

test('uma files are cleaned before validation, with a notice', () => {
  const notices = [];
  const [r] = umasFromFile(kitasan(), notices, 'sevoi.json');
  assert.ok(!ids(r).some(isFakeInheritedSkill));
  assert.match(notices[0], /from sevoi\.json/);
});

// ---- the roster ----

test('cleanSkills strips fake ids from saved umas and repoints their teams', async () => {
  const roster = Roster.load({ storage: memoryStorage() });
  const broken = await roster.addUma(kitasan(), { name: 'Kita' });
  const b = await roster.addUma(runner(1001));
  const c = await roster.addUma(runner(1002));
  await roster.addTeam([broken, b, c], { name: 'Main' });
  const report = await roster.cleanSkills();
  assert.equal(report.length, 1);
  assert.equal(report[0].name, 'Kita');
  assert.deepEqual(report[0].removed, [FAKES[1], FAKES[0]]);
  assert.equal(roster.uma(broken), null); // new data, new id
  const [team] = roster.teams();
  assert.equal(team.name, 'Main');
  const member = roster.resolveTeam(team.id).members[0];
  assert.ok(!ids(member).some(isFakeInheritedSkill));
  assert.deepEqual(await roster.cleanSkills(), []); // nothing left to do
});

test('importing a roster backup strips fake ids', async () => {
  const source = Roster.load({ storage: memoryStorage() });
  await source.addUma(kitasan());
  const target = Roster.load({ storage: memoryStorage() });
  const { removed } = await target.import(source.export());
  assert.deepEqual(removed, [[FAKES[1], FAKES[0]]]);
  assert.ok(!ids(target.umas()[0].data).some(isFakeInheritedSkill));
});

test('a cleaned runner builds a race the engine accepts', () => {
  const { runner: r } = cleanRunner(kitasan());
  const race = RaceBuilder.fromCourse(10811).seed(1).runner(UmaBuilder.fromJson(r));
  assert.deepEqual(race.unknownSkills(), []);
});

// ---- evolved skills ----

test('an evolved skill and the skill it evolves from exclude each other', () => {
  assert.equal(evolvesFrom(106802111), 200541);
  assert.equal(evolvesFrom(106802211), 200531);
  // Adding the evolved skill drops its base, adding the base drops the evolved one; others stay.
  assert.deepEqual(evolutionConflicts('106802111', ['200541', '200531', '200154']), ['200541']);
  assert.deepEqual(evolutionConflicts('200541', ['106802111', '106802211']), ['106802111']);
  assert.deepEqual(evolutionConflicts('200154', ['106802111']), []);
});

test('evolved skills belong to their outfit (or, without one, their character)', () => {
  assert.equal(evolvedBelongsTo('106802111', { charaId: 1068, outfitId: 106802 }), true);
  assert.equal(evolvedBelongsTo('106802111', { charaId: 1068, outfitId: 106801 }), false);
  assert.equal(evolvedBelongsTo('106802111', { charaId: 1068 }), true);
  assert.equal(evolvedBelongsTo('106802111', { charaId: 1001 }), false);
  assert.equal(evolvedBelongsTo('200541', { charaId: 1068 }), false);
});

// ---- generated data ----

test('generated data covers evolved skills and has no fake ids', () => {
  assert.deepEqual(SKILL_DATA[106802111] && {
    rarity: SKILL_DATA[106802111].rarity, evolves: SKILL_DATA[106802111].evolves, card: SKILL_DATA[106802111].card,
    need: SKILL_DATA[106802111].need,
  }, { rarity: 6, evolves: 200541, card: 106802, need: undefined });
  assert.equal(SKILL_ICONS[106802111], 20016);
  assert.equal(SKILL_ICONS[106802211], 20046);
  assert.ok(!Object.keys(SKILL_DATA).some(isFakeInheritedSkill));
  assert.ok(!Object.keys(SKILL_ICONS).some(isFakeInheritedSkill));
  const evolved = Object.keys(SKILL_DATA).filter(isEvolvedId);
  assert.ok(evolved.length >= 236);
  for (const id of evolved) {
    const e = SKILL_DATA[id];
    assert.equal(e.rarity, 6, id);
    assert.equal(e.need, undefined, id);
    assert.equal(String(e.card), id.slice(0, 6), id);
    assert.ok(SKILL_ICONS[id] > 0, `${id} has a real icon`);
    assert.ok(e.evolves && !isEvolvedId(e.evolves), `${id} evolves from a normal skill`);
  }
  // Every icon the site refers to is there.
  for (const icon of new Set(Object.values(SKILL_ICONS).filter(Boolean))) {
    assert.ok(existsSync(new URL(`../assets/skill_icons/utx_ico_skill_${icon}.webp`, import.meta.url)), String(icon));
  }
});

test('the optimizer never offers evolved skills', () => {
  const uma = runner(1068, { strategy: 'Nige', outfitId: 106802 });
  const race = { courseId: 10811, ground: 'Firm', weather: 'Sunny', season: 'Spring', time: 'Midday' };
  const eligible = eligibleSkills({ uma, race, includeDebuffs: true });
  assert.ok(eligible.length > 0);
  assert.ok(!eligible.some((id) => isEvolvedId(id) || SKILL_DATA[id].need === undefined));
  assert.ok(Object.values(Skill).length > 0);
});

// ---- regressions from review ----

test('review 1: a team imported from the pool is still left out of its own opponents', () => {
  const pool = JSON.parse(readFileSync(new URL('../pools/cm23_teams.json', import.meta.url), 'utf8'));
  const raw = pool.find((team) => String(team.id).startsWith('2101f0a8'));
  assert.ok(raw.members[2].skills.some((s) => s.skillId === '106802111' && s.isUnique)); // the pool's old flag
  // As the site holds it after import: cleaned members (flag cleared) under a roster id.
  const tested = { id: 'roster-hash', members: raw.members.map((m) => cleanRunner(m).runner) };
  assert.notDeepEqual(tested.members, raw.members);
  const left = excludeTested(pool, [tested]);
  assert.equal(left.length, pool.length - 1);
  assert.ok(!left.includes(raw));
  // Still exact otherwise: a different stat is a different team.
  const changed = { id: 'x', members: tested.members.map((m, i) => (i ? m : { ...m, speed: m.speed + 1 })) };
  assert.equal(excludeTested(pool, [changed]).length, pool.length);
});

test('review 2: teams that become identical when cleaned are merged without losing a name', async () => {
  const roster = Roster.load({ storage: memoryStorage() });
  const broken = await roster.addUma(kitasan());
  const clean = await roster.addUma(cleanRunner(kitasan()).runner);
  const b = await roster.addUma(runner(1001));
  const c = await roster.addUma(runner(1002));
  await roster.addTeam([broken, b, c], { name: 'Original' });
  const cleanTeam = await roster.addTeam([clean, b, c], { name: 'Clean copy' });
  const [entry] = await roster.cleanSkills();
  assert.equal(entry.mergedUma, true);
  assert.deepEqual(entry.mergedTeams, [{ kept: 'Clean copy', dropped: 'Original' }]);
  assert.deepEqual(roster.teams().map((t) => [t.id, t.name]), [[cleanTeam, 'Clean copy']]);

  // An unnamed surviving team takes the merged team's name rather than dropping it.
  const other = Roster.load({ storage: memoryStorage() });
  const x = await other.addUma(kitasan());
  const y = await other.addUma(cleanRunner(kitasan()).runner);
  const p = await other.addUma(runner(1001));
  const q = await other.addUma(runner(1002));
  await other.addTeam([x, p, q], { name: 'Original' });
  await other.addTeam([y, p, q]);
  await other.cleanSkills();
  assert.deepEqual(other.teams().map((t) => t.name), ['Original']);
});

test('review 3: cleanRunner drops a base skill its own evolved skill replaces, and says so', () => {
  const both = runner(1068, { outfitId: 106802, skills: [skill('110681', true), skill('106802111'), skill('200541'), skill('200531')] });
  const { runner: r, replaced } = cleanRunner(both);
  assert.deepEqual(ids(r), ['110681', '106802111', '200531']); // 200531's evolved version isn't held
  assert.deepEqual(replaced, [['106802111', '200541']]);
  assert.match(skillsNotice({ replaced }, 'x.json'), /replaced by an evolved skill: .*\(by /);
  // Another outfit's evolved skill doesn't replace anything (and isn't the runner's to have).
  const foreign = runner(1068, { outfitId: 106801, skills: [skill('106802111'), skill('200541')] });
  assert.deepEqual(cleanRunner(foreign).replaced, []);
  // Every import path reports it.
  const notices = [];
  teamFromFile([both, runner(1001), runner(1002)], 'team', notices);
  assert.match(notices[0], /replaced by an evolved skill/);
  const hk = memberToRunner({
    racingStyle: 1, chara: 1068, card: 106802, stats: [1200, 900, 1000, 500, 1000], aptitudes: ['S', 'A', 'A'],
    skills: [[110681, 4], [106802111, 1], [200541, 1]],
  });
  assert.deepEqual(hk.replaced, [['106802111', '200541']]);
  assert.ok(!ids(hk.runner).includes('200541'));
});

test('review 4: 5-digit own uniques (no inherited version) stay flagged unique on import', () => {
  assert.equal(isOwnUniqueId('10071'), true);
  assert.equal(isOwnUniqueId('110681'), true);
  assert.equal(isOwnUniqueId('106802111'), false);
  assert.equal(isOwnUniqueId('910071'), false);
  const { runner: r } = memberToRunner({
    racingStyle: 1, chara: 1007, stats: [1200, 900, 1000, 500, 1000], aptitudes: ['A', 'A', 'A'], skills: [[10071, 3], [200154, 1]],
  });
  assert.deepEqual(r.skills.map((s) => [s.skillId, s.isUnique]), [['10071', true], ['200154', false]]);
  const team = teamFromFile({
    courseDistanceType: 'Middle', raceCourseSet: { ground: 1 }, playerTeamMemberArray: [{ responseHorseData: { team_id: 1 } }],
    raceHorse: [1007, 1001, 1002].map((chara, i) => ({
      runningStyleEx: 'None',
      responseHorseData: {
        team_id: 1, team_member_id: i + 1, chara_id: chara, running_style: 1, speed: 1200, stamina: 900, pow: 1000,
        guts: 500, wiz: 1000, proper_distance_middle: 7, proper_ground_turf: 7, proper_running_style_nige: 7,
        skill_array: i ? [] : [{ skill_id: 10071, level: 3 }],
      },
    })),
  }, 'replay');
  assert.deepEqual(team.members[0].skills, [{ skillId: '10071', level: 3, isUnique: true }]);
});

test('review 5: without an outfitId, the outfit comes from the unique', () => {
  assert.equal(outfitForUniqueId('110681'), 106802);
  assert.equal(outfitForUniqueId('10071'), 100701);
  const kita = { charaId: 1068, skills: [skill('110681', true)] }; // replay-style: no outfitId
  assert.equal(ownOutfitOf(kita), 106802);
  assert.equal(evolvedBelongsTo('106802111', kita), true);
  assert.equal(evolvedBelongsTo('106801111', kita), false);
  // Every Global evolved skill's card is the outfit its card's unique implies (see the formula).
  for (const [id, entry] of Object.entries(SKILL_DATA).filter(([key]) => isEvolvedId(key))) {
    const unique = `1${(entry.card % 100) - 1}${String(Math.floor(entry.card / 100)).slice(1)}1`;
    assert.equal(outfitForUniqueId(unique), entry.card, id);
  }
});

test('review 6: 8-digit 9xxxxxxx skills are real, not fakes', () => {
  assert.equal(isFakeInheritedSkill('91101351'), false);
  assert.equal(isFakeInheritedSkill(92111091), false);
  const { removed } = cleanRunner(runner(1001, { skills: [skill('91101351'), skill('906802111')] }));
  assert.deepEqual(removed, ['906802111']);
});
