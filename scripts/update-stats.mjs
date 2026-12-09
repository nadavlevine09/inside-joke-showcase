// Daily stats update, run by .github/workflows/update-stats.yml.
// Reads public_stats() from Supabase, rewrites the README stats line and
// stats.json when any number changed, and leaves the email payload in
// $RUNNER_TEMP/email.json for the workflow to send after the push.
// Any odd response or a number lower than stats.json: exit 1, write nothing.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const { SUPABASE_URL, SUPABASE_ANON_KEY, NOTIFY_EMAIL, GITHUB_OUTPUT } = process.env;
const RUNNER_TEMP = process.env.RUNNER_TEMP || '.';
const START = '<!-- stats:start -->';
const END = '<!-- stats:end -->';
const KEYS = ['players', 'rounds', 'groups'];

const fail = (msg) => { console.error(`update-stats: ${msg}`); process.exit(1); };
const output = (k, v) => { if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `${k}=${v}\n`); console.log(`${k}=${v}`); };

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !NOTIFY_EMAIL) fail('SUPABASE_URL, SUPABASE_ANON_KEY and NOTIFY_EMAIL are required');

let res;
try {
  res = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/public_stats`, {
    method: 'POST',
    // apikey only: works for a legacy anon JWT and a new sb_publishable_ key.
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(20_000),
  });
} catch (e) { fail(`stats call failed: ${e.message}`); }
if (!res.ok) fail(`stats call returned HTTP ${res.status}`);

let rows;
try { rows = await res.json(); } catch { fail('stats response is not JSON'); }
if (!Array.isArray(rows) || rows.length !== 1) fail('expected exactly one stats row');
const now = {};
for (const k of KEYS) {
  const v = rows[0][k];
  if (!Number.isSafeInteger(v) || v < 0) fail(`bad value for ${k}`);
  now[k] = v;
}

const old = JSON.parse(readFileSync('stats.json', 'utf8'));
for (const k of KEYS) {
  if (!Number.isSafeInteger(old[k])) fail(`stats.json has no valid ${k}`);
  if (now[k] < old[k]) fail(`${k} went down (${old[k]} -> ${now[k]}); fix stats.json by hand if that's real`);
}

if (KEYS.every((k) => now[k] === old[k])) {
  output('changed', 'false');
  process.exit(0);
}

const readme = readFileSync('README.md', 'utf8');
const parts = readme.split(START);
if (parts.length !== 2 || parts[1].split(END).length !== 2) fail('README needs exactly one stats:start/stats:end pair');
const rounded = Math.floor(now.rounds / 10) * 10;
const line = `About ${now.players} players have played ${rounded}+ rounds so far.`;
const after = parts[1].slice(parts[1].indexOf(END));
const newReadme = `${parts[0]}${START}\n${line}\n${after}`;

const sign = (n) => (n >= 0 ? `+${n}` : `${n}`);
const plural = (n, word) => `${sign(n)} ${word}${Math.abs(n) === 1 ? '' : 's'}`;
const delta = [plural(now.players - old.players, 'player'), plural(now.rounds - old.rounds, 'round'), plural(now.groups - old.groups, 'group')].join(', ');
const summary = `${now.players} players, ${rounded}+ rounds`;
const linkedin = `Inside Joke update: ${now.players} players have now played ${rounded}+ rounds of my party game. Play it: https://insidejoke.vercel.app`;
const text = [
  'New Inside Joke numbers:',
  `  Players: ${now.players}`,
  `  Rounds: ${now.rounds} (README shows ${rounded}+)`,
  `  Groups that have played: ${now.groups}`,
  '',
  `Since last update (${old.updated_at}): ${delta}`,
  '',
  'LinkedIn line:',
  linkedin,
].join('\n');

writeFileSync('README.md', newReadme);
writeFileSync('stats.json', `${JSON.stringify({ ...now, updated_at: new Date().toISOString() }, null, 2)}\n`);
writeFileSync(join(RUNNER_TEMP, 'email.json'), JSON.stringify({
  from: 'Inside Joke <no-reply@mail.playinsidejoke.com>',
  to: [NOTIFY_EMAIL],
  subject: `Inside Joke stats: ${summary}`,
  text,
}));
output('changed', 'true');
output('message', `Update stats: ${summary}`);
