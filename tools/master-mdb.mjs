// Read the Global client's master.mdb (SQLite) for the generators, through the sqlite3 CLI so the
// site needs no npm dependency. The file is opened read-only; still, point the tools at a copy
// rather than the game's own file (%APPDATA%\..\LocalLow\Cygames\umamusume\master\master.mdb).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/** Rows of `sql` as objects. Needs `sqlite3` (3.33+, for -json) on PATH. */
export function queryMaster(mdbPath, sql) {
  if (!existsSync(mdbPath)) throw new Error(`no master.mdb at ${mdbPath}`);
  const out = execFileSync('sqlite3', ['-readonly', '-json', mdbPath, sql], { encoding: 'utf8', maxBuffer: 256 << 20 });
  return out.trim() ? JSON.parse(out) : [];
}

/**
 * Evolved skills (9 digits: the 6-digit card id + 3) and the skill each one replaces, keyed by
 * evolved id: { card, base }.
 *
 * skill_upgrade_description names each evolved skill's card (outfit) and the awakening rank it
 * unlocks at; the skill it evolves from is that card's own awakening skill at the same rank
 * (card_data.available_skill_set_id -> available_skill_set.need_rank). The join idea is from
 * Yet-Another-Umalator-Fork's build script. It agrees with GameTora's pre_evo.old for all 236
 * Global evolved skills. A skill with no base, or more than one, is an error rather than a guess.
 */
export function evolvedSkills(mdbPath) {
  const rows = queryMaster(mdbPath, `
    SELECT d.skill_id AS id, d.card_id AS card, a.skill_id AS base
    FROM skill_upgrade_description d
    JOIN card_data cd ON cd.id = d.card_id
    LEFT JOIN available_skill_set a ON a.available_skill_set_id = cd.available_skill_set_id AND a.need_rank = d.rank`);
  const result = new Map();
  for (const { id, card, base } of rows) {
    if (base === null || base === undefined) throw new Error(`evolved skill ${id}: no pre-evolution found`);
    const seen = result.get(id);
    if (seen && seen.base !== base) throw new Error(`evolved skill ${id}: more than one pre-evolution (${seen.base}, ${base})`);
    if (String(id).slice(0, 6) !== String(card)) throw new Error(`evolved skill ${id}: card ${card} doesn't match its id`);
    result.set(id, { card, base });
  }
  return result;
}
