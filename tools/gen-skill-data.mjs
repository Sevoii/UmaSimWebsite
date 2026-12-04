// Generate skill-data.js: what the site needs to know about every buyable skill and every evolved
// skill.
//
//   node tools/gen-skill-data.mjs <copy of the Global master.mdb> [skill table, default skill-table.json]
//
// The skill table is the engine table the site races with (skill-table.json = GlobalSim's
// data/global-skill-data.json; see skill-table.js for refreshing it). Its ids are also written out
// as TABLE_SKILL_IDS, the skills the site can race.
//
// master.mdb (the Global client's SQLite master data) is read with the sqlite3 CLI (master-mdb.mjs).
// For each skill in the GlobalSim catalog that has an SP cost on Global, or is a Global evolved skill:
//   need     SP to buy it on its own (master.mdb single_mode_skill_need_point). Absent for evolved
//            skills: they can't be bought, a card's own skill evolves into them.
//   rarity   1 white / normal, 2 gold, ..., 6 evolved (master.mdb skill_data.rarity)
//   grade    skill_data.grade_value; negative for the "×" self-penalty skills
//   lower    the next tier down that this skill upgrades, or absent. Within a group (id / 10),
//            the non-negative skills are ordered by rarity, then ○ before ◎ (◎ has the lower id), as
//            umalator does (uma-tools components/SkillList.tsx skillGroups/costForId); each skill's
//            lower is the one before it, so e.g. Right-Handed Demon <- ◎ <- ○. Negative "×" skills
//            are never part of the chain. A build lists only its top tier, and buying it costs the
//            whole chain below it too.
//   debuff   1 when every effect targets only other runners (skill-targets.js isDebuff), e.g.
//            Subdued / Hesitant / Frenzied ..., Intimidate. Skills that also buff the uma (Speed Eater,
//            Stamina Siphon, ...) are not debuffs. Absent otherwise.
//   evolves  evolved skills only: the skill it evolves from and replaces in the runner's list
//            (master.mdb: the card's awakening skill at the evolved skill's rank; see
//            master-mdb.mjs evolvedSkills)
//   card     evolved skills only: the card (outfit) id whose skill it is
//            (master.mdb skill_upgrade_description.card_id)
//   options  when the skill can possibly activate, as static conditions: an array of options
//            (OR), each an array of [key, op, value] terms (AND). null = no static restriction.
//            From the skill table: alternatives x (condition '@' branches) x
//            (precondition '@' branches), keeping only terms decidable before the race (see
//            STATIC_KEYS). An option whose terms are all true for the uma + race means "possible".
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDebuff } from '../skill-targets.js';
import { evolvedSkills, queryMaster } from './master-mdb.mjs';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const [mdb, tablePath = join(site, 'skill-table.json')] = process.argv.slice(2);
if (!mdb) throw new Error('usage: node tools/gen-skill-data.mjs <copy of the Global master.mdb> [skill table json]');

// Keys decidable from the uma and the race conditions alone (the engine's encodings, see
// GlobalSim src/activation_conditions.rs and race_parameters.rs; documented in skill-data.js).
// base_* stat conditions are deliberately left out: the engine compares mood/rank-adjusted
// stats, not the raw input, so they are treated as possibly true.
const STATIC_KEYS = new Set([
  'running_style', 'distance_type', 'ground_type', 'track_id', 'course_distance', 'is_basis_distance',
  'rotation', 'season', 'weather', 'ground_condition', 'time', 'grade', 'motivation',
]);

// ---- master.mdb: costs, rarity, grade, evolutions ----
const need = new Map(queryMaster(mdb, 'SELECT id, need_skill_point FROM single_mode_skill_need_point')
  .map((r) => [r.id, r.need_skill_point]));
const meta = new Map(queryMaster(mdb, 'SELECT id, rarity, grade_value FROM skill_data')
  .map((r) => [r.id, { rarity: r.rarity, grade: r.grade_value }]));
const evolved = evolvedSkills(mdb); // evolved id -> { card, base }

// ---- skill conditions, from the engine table the site races with ----
const skillData = JSON.parse(readFileSync(tablePath, 'utf8'));
const TERM = /^([a-z_0-9]+)(==|!=|>=|<=|>|<)(-?\d+(?:\.\d+)?)$/;
const staticTerms = (conjunction) => conjunction.split('&').map((part) => part.match(TERM))
  .filter((m) => m && STATIC_KEYS.has(m[1])).map((m) => [m[1], m[2], Number(m[3])]);
const branches = (text) => (text ? text.split('@') : ['']);

function options(id) {
  const entry = skillData[String(id)];
  if (!entry?.alternatives?.length) return null;
  const result = [];
  for (const alt of entry.alternatives) {
    for (const pre of branches(alt.precondition)) {
      for (const cond of branches(alt.condition)) {
        const terms = [...staticTerms(pre), ...staticTerms(cond)];
        if (!terms.length) return null; // some way to activate with no static restriction
        const key = JSON.stringify(terms);
        if (!result.some((o) => JSON.stringify(o) === key)) result.push(terms);
      }
    }
  }
  return result;
}

const { Skill } = await import(new URL('../globalsim/index.js', import.meta.url));
const catalog = new Set(Object.values(Skill));

// Upgrade chains: per group, the buyable non-negative skills sorted by rarity, then higher id
// first (○ before ◎); each skill's lower tier is the previous one.
const lowerTier = new Map();
const groups = new Map();
for (const id of catalog) {
  if (!need.has(id) || (meta.get(id)?.grade ?? 0) < 0) continue;
  const g = Math.floor(id / 10);
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g).push(id);
}
for (const ids of groups.values()) {
  ids.sort((a, b) => (meta.get(a)?.rarity ?? 1) - (meta.get(b)?.rarity ?? 1) || b - a);
  for (let i = 1; i < ids.length; i++) lowerTier.set(ids[i], ids[i - 1]);
}
const out = {};
for (const id of catalog) {
  const evolution = evolved.get(id);
  if (!need.has(id) && !evolution) continue; // no SP cost and not evolved: a unique, or not on Global yet
  const { grade = 0, rarity = 1 } = meta.get(id) ?? {};
  const entry = evolution ? { rarity, grade, evolves: evolution.base, card: evolution.card } : { need: need.get(id), rarity, grade };
  if (isDebuff(skillData[String(id)]?.alternatives)) entry.debuff = 1;
  const lower = lowerTier.get(id);
  if (lower) entry.lower = lower;
  const opts = options(id);
  if (opts) entry.options = opts;
  out[id] = entry;
}

writeFileSync(join(site, 'skill-data.js'),
  '// Generated by tools/gen-skill-data.mjs from the Global master.mdb and the engine skill table skill-table.json. Do not edit.\n'
  + '// skill id -> { need, rarity, grade, lower?, debuff?, options? } for buyable skills, and\n'
  + '// { rarity: 6, grade, evolves, card, debuff?, options? } for evolved skills (no need: they can\'t be bought).\n'
  + '// evolves = the skill it evolves from and replaces; card = the outfit it belongs to. See the tool for details.\n'
  + '// options: static activation conditions, [[[key, op, value], ...], ...] = OR of ANDs; absent = always possible.\n'
  + '// Value encodings (GlobalSim engine): running_style 1 Front (Runaway also matches 1), 2 Pace, 3 Late, 4 End;\n'
  + '// distance_type 1 Sprint..4 Long; ground_type 1 Turf 2 Dirt; rotation = course turn (1 right, 2 left, 4 straight);\n'
  + '// season 1 Spring 2 Summer 3 Autumn 4 Winter 5 Sakura; weather 1 Sunny 2 Cloudy 3 Rainy 4 Snowy;\n'
  + '// ground_condition 1 Firm 2 Good 3 Soft 4 Heavy (Global names); time 1 Morning 2 Midday 3 Evening 4 Night;\n'
  + '// grade 100 = G1; motivation = mood + 3 (Champions Meeting: 5); is_basis_distance 1 when distance % 400 == 0;\n'
  + '// base_speed etc. = the uma\'s stats; track_id / course_distance from the course.\n'
  + `export const SKILL_DATA = ${JSON.stringify(out)};\n`
  + '// The skills in skill-table.json: the only ones a race can use.\n'
  + `export const TABLE_SKILL_IDS = new Set(${JSON.stringify(Object.keys(skillData).map(Number).sort((a, b) => a - b))});\n`);
const counts = Object.values(out);
console.log(`${counts.filter((s) => s.need !== undefined).length} buyable skills, ${counts.filter((s) => s.evolves).length} evolved; ${counts.filter((s) => s.options).length} with static conditions; `
  + `${counts.filter((s) => s.lower).length} upgrades; ${counts.filter((s) => s.grade < 0).length} negative; ${counts.filter((s) => s.debuff).length} debuffs`);
