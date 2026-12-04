// What a skill id says about the skill, and cleaning runner JSON of ids that aren't real skills.
//
// Evolved skills are 9 digits: the 6-digit card (outfit) id they belong to + 3 digits, e.g.
// 106802111 for outfit 106802.
//
// Inherited uniques are the unique's id with its leading 1 turned into a 9, and every real one is
// exactly 6 digits (9xxxxx; checked against the Global master.mdb). The GlobalSim catalog was built
// from uma-tools' skill names, which also invent that "9 + rest" twin for ids of other lengths:
// 5-digit old uniques (90071 from 10071), 7-digit event skills (9000011 "Carnival Bonus
// (inherited)") and every 9-digit evolved skill (906802111 "Leap Ahead to the Future (inherited)").
// None of those exist in the game, the engine has no data for them and a race with one fails.
// (8-digit 9xxxxxxx ids such as 91101351 are real engine-table skills, not inventions.) Newer
// catalogs leave the invented ids out; these helpers work either way.
import { isSkill, skillLabel } from './globalsim/index.js';
import { SKILL_DATA, TABLE_SKILL_IDS } from './skill-data.js';

const digits = (id) => String(id ?? '');

/**
 * A fake "inherited" id: a 9 followed by 4, 6 or 8 digits (5, 7 or 9 in all), the three lengths
 * uma-tools invents. Never a real skill. 6-digit 9xxxxx ids are real inherited uniques (including
 * JP-only ones Global's master.mdb lacks), and 8-digit 9xxxxxxx ids are real engine skills.
 */
export const isFakeInheritedSkill = (id) => /^9(\d{4}|\d{6}|\d{8})$/.test(digits(id));

/**
 * Whether a skill can be raced: it is in the Global skill table the site sends with every race
 * (skill-table.js). The catalog also lists skills not on Global (JP-only uniques and evolved
 * skills, newer skills, ...); the engine has no data for those.
 */
export const isRaceable = (id) => TABLE_SKILL_IDS.has(Number(id));

/** An evolved skill id: 9 digits starting with 1 (the card id + 3 digits). */
export const isEvolvedId = (id) => /^1\d{8}$/.test(digits(id));

/**
 * A character's own unique, by its id: 1 O CCC 1 (6 digits; O = outfit number - 1, CCC = the
 * charaId's last 3 digits) or the older 1 CCC 1 (5 digits, e.g. 10071 Warning Shot!). The id
 * pattern is what counts: the 5-digit ones have no inherited version, so "has an inherited
 * version" is not a test for being a unique.
 */
export const isOwnUniqueId = (id) => /^1\d{4}1$|^1\d{3}1$/.test(digits(id));

/**
 * The outfit a unique belongs to (an outfit id is the charaId * 100 + the outfit number), or
 * null for other ids: 110681 -> 106802, 10071 -> 100701. Holds for the card of every Global
 * evolved skill (checked against master.mdb card_rarity_data / skill_set).
 */
export function outfitForUniqueId(id) {
  const s = digits(id);
  if (s.length === 6 && isOwnUniqueId(s)) return 100000 + Number(s.slice(2, 5)) * 100 + Number(s[1]) + 1;
  if (s.length === 5 && isOwnUniqueId(s)) return Math.floor(Number(s) / 10) * 100 + (Number(s) % 10);
  return null;
}

/**
 * A runner's outfit: its `outfitId`, else the one its own unique implies (the skill flagged
 * unique, else any skill with a unique's id), else null. Replay imports have no outfitId.
 */
export function ownOutfitOf({ outfitId = null, skills = [] } = {}) {
  if (outfitId !== null && outfitId !== undefined && outfitId !== '') return Number(outfitId);
  const list = Array.isArray(skills) ? skills.map((s) => (s && typeof s === 'object' ? s : { skillId: s })) : [];
  const unique = list.find((s) => s.isUnique && isOwnUniqueId(s.skillId)) ?? list.find((s) => isOwnUniqueId(s.skillId));
  return unique ? outfitForUniqueId(unique.skillId) : null;
}

/**
 * The card (outfit) an evolved skill belongs to: its first 6 digits (master.mdb
 * skill_upgrade_description.card_id agrees for every Global evolved skill). Null for other ids.
 */
export const evolvedCardOf = (id) => (isEvolvedId(id) ? Number(digits(id).slice(0, 6)) : null);

/** The skill an evolved skill evolves from (and replaces), from skill-data.js; null if unknown. */
export const evolvesFrom = (id) => SKILL_DATA[digits(id)]?.evolves ?? null;

/**
 * Whether evolved skill `id` is one this uma (runner JSON) can have: its own outfit's (see
 * ownOutfitOf), or, when neither an outfitId nor a unique says which outfit, any of its
 * character's (the card id starts with the charaId).
 */
export function evolvedBelongsTo(id, uma = {}) {
  const card = SKILL_DATA[digits(id)]?.card ?? evolvedCardOf(id);
  if (card === null) return false;
  const outfit = ownOutfitOf(uma);
  if (outfit !== null) return String(card) === String(outfit);
  return uma.charaId !== null && uma.charaId !== undefined && String(card).startsWith(String(uma.charaId));
}

/**
 * The ids in `held` that can't be held together with `id`: an evolved skill replaces the skill it
 * evolves from, so adding either one drops the other; and two evolved versions of the same skill
 * (different outfits) exclude each other too.
 */
export function evolutionConflicts(id, held) {
  const base = evolvesFrom(id);
  return held.filter((other) => digits(other) !== digits(id) && ((base !== null && digits(other) === String(base))
    || digits(evolvesFrom(other)) === digits(id)
    || (base !== null && digits(evolvesFrom(other)) === String(base))));
}

/** An all-digit id in canonical form ("0200541" -> "200541"), as the engine looks it up. */
export const canonicalSkillId = (id) => (/^\d+$/.test(digits(id)) ? String(Number(id)) : digits(id));

/**
 * Runner JSON as the game would have it:
 * - skill ids in canonical form (UmaBuilder accepts "0200541" but the skill table is keyed "200541");
 * - fake skill ids removed (`removed`);
 * - skills the Global skill table doesn't have removed (`unavailable`; see isRaceable);
 * - evolved skills of another outfit removed when the runner's outfit is known (`otherOutfit`;
 *   its outfitId, or the one its unique implies, see ownOutfitOf);
 * - a skill dropped when the runner also holds an evolved version of it, which replaces it in the
 *   game (`replaced`: [evolved id, base id] pairs);
 * - `isUnique` cleared on evolved skills (the unique is the 5/6-digit own unique; older imports
 *   mis-flagged evolved skills, which also hid them in the editor).
 * Returns { runner, removed, unavailable, otherOutfit, replaced }; `runner` is the same object
 * when nothing changed, else a shallow copy with a new skills array.
 */
export function cleanRunner(runner) {
  const none = { removed: [], replaced: [], unavailable: [], otherOutfit: [] };
  if (!runner || typeof runner !== 'object' || !Array.isArray(runner.skills)) return { runner, ...none };
  let changed = false;
  // Canonical ids first: everything below (outfit, membership) compares canonical ids.
  const canonical = runner.skills.map((entry) => {
    const isObject = entry && typeof entry === 'object';
    const raw = isObject ? entry.skillId : entry;
    const id = canonicalSkillId(raw);
    if (!isObject || typeof raw !== 'string' || raw === id) return entry;
    changed = true;
    return { ...entry, skillId: id };
  });
  const idOf = (entry) => digits(entry && typeof entry === 'object' ? entry.skillId : entry);
  const outfit = ownOutfitOf({ ...runner, skills: canonical });
  const removed = [];
  const unavailable = [];
  const otherOutfit = [];
  const kept = [];
  for (const entry of canonical) {
    const id = idOf(entry);
    if (isFakeInheritedSkill(id)) removed.push(id);
    else if (!isRaceable(id)) unavailable.push(id);
    else if (outfit !== null && isEvolvedId(id) && !evolvedBelongsTo(id, { ...runner, skills: canonical })) otherOutfit.push(id);
    else { kept.push(entry); continue; }
    changed = true;
  }
  // Any evolved skill still held replaces its base (its outfit is the runner's, or unknown).
  const evolvedFrom = new Map(); // base id -> the evolved skill replacing it
  for (const entry of kept) {
    const id = idOf(entry);
    if (isEvolvedId(id) && evolvesFrom(id) !== null) evolvedFrom.set(String(evolvesFrom(id)), id);
  }
  const replaced = [];
  const skills = [];
  for (const entry of kept) {
    const id = idOf(entry);
    if (evolvedFrom.has(id)) {
      replaced.push([evolvedFrom.get(id), id]);
      changed = true;
    } else if (entry && typeof entry === 'object' && entry.isUnique && isEvolvedId(id)) {
      skills.push({ ...entry, isUnique: false });
      changed = true;
    } else {
      skills.push(entry);
    }
  }
  return { runner: changed ? { ...runner, skills } : runner, removed, replaced, unavailable, otherOutfit };
}

/** A skill's name if the catalog knows it (for a fake id, the skill it pretends to inherit), else its id. */
const nameOf = (id) => {
  const original = Number(`1${digits(id).slice(1)}`);
  if (isSkill(Number(id))) return skillLabel(Number(id));
  return isFakeInheritedSkill(id) && isSkill(original) ? `${skillLabel(original)} (inherited)` : `#${id}`;
};

/**
 * The notice shown when cleanRunner changed skills, or null if it removed nothing. `changes` is a
 * cleanRunner result ({ removed, replaced, unavailable, otherOutfit }) or a list of them (several runners);
 * `whose` names what they came from.
 */
export function skillsNotice(changes, whose = '') {
  const list = (Array.isArray(changes) ? changes : [changes]).filter(Boolean);
  const from = whose ? ` from ${whose}` : '';
  const unique = (ids) => [...new Set(ids.map(String))];
  const removed = unique(list.flatMap((c) => c.removed ?? []));
  const unavailable = unique(list.flatMap((c) => c.unavailable ?? []));
  const pairs = list.flatMap((c) => c.replaced ?? []);
  const otherOutfit = unique(list.flatMap((c) => c.otherOutfit ?? []));
  const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
  const lines = [];
  if (removed.length) {
    lines.push(`Removed ${count(removed.length, 'a skill that doesn\'t', 'skills that don\'t')} exist in the game`
      + `${from} (made-up inherited versions): ${removed.map(nameOf).join(', ')}.`);
  }
  if (unavailable.length) {
    lines.push(`Removed ${count(unavailable.length, 'a skill', 'skills')}${from} not available on Global, so not simulated: `
      + `${unavailable.map(nameOf).join(', ')}.`);
  }
  if (otherOutfit.length) {
    lines.push(`Removed ${count(otherOutfit.length, 'an evolved skill', 'evolved skills')}${from} that belong${otherOutfit.length === 1 ? 's' : ''} to another outfit: `
      + `${otherOutfit.map(nameOf).join(', ')}.`);
  }
  if (pairs.length) {
    lines.push(`Removed ${count(pairs.length, 'a skill', 'skills')}${from} replaced by an evolved skill: `
      + `${pairs.map(([evolved, base]) => `${nameOf(base)} (by ${nameOf(evolved)})`).join(', ')}.`);
  }
  return lines.length ? lines.join('\n') : null;
}
