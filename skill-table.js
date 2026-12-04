// The engine skill table every race on the site uses: skill-table.json, GlobalSim's
// data/global-skill-data.json (generated from the Global master.mdb), sent with each race instead
// of the engine's legacy bundled table. Only skills in it can be raced (TABLE_SKILL_IDS in
// skill-data.js lists them for synchronous checks; see skill-ids.js isRaceable).
//
// Refresh: copy <GlobalSim>/data/global-skill-data.json over skill-table.json, then rerun
// tools/gen-skill-data.mjs (it reads the table for skill conditions and the id list).
//
// Loaded once per page / worker: fetched next to this module in the browser, read from disk in
// Node (tests, scripts). A failed load is an error, never a silent fallback to the bundled table.
const URL_OF_TABLE = new URL('./skill-table.json', import.meta.url);

let table = null;
let loading = null;

async function read() {
  if (URL_OF_TABLE.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(URL_OF_TABLE, 'utf8'));
  }
  const response = await fetch(URL_OF_TABLE);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Load the table (once; concurrent callers share the load). Rejects with a readable error. */
export function loadSkillTable() {
  if (table) return Promise.resolve(table);
  loading ??= read().then((loaded) => {
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) throw new Error('not a skill table');
    table = loaded;
    return table;
  }).catch((error) => {
    loading = null; // let a later call try again
    throw new Error(`Could not load the Global skill table (skill-table.json): ${error.message}`);
  });
  return loading;
}

/** The loaded table. Throws if loadSkillTable() hasn't finished. */
export function skillTable() {
  if (!table) throw new Error('The Global skill table (skill-table.json) is not loaded yet');
  return table;
}
