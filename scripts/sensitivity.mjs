// 計算の仮定を1つずつ変えて、◎△×がどれだけ変わるかを数える
// 使い方: node scripts/sensitivity.mjs [間引き=1]
//   ふだんの1週間（祝日・年末年始を除く7日）× バス停 × 2病院 × 着きたい時刻（9時・10時・14時）で比べる
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'public/routing.js'), 'utf8');
const data = JSON.parse(fs.readFileSync(path.join(root, 'public/data/matsumoto.json'), 'utf8'));
const { HOSPITALS } = await import(pathToFileURL(path.join(root, 'public/hospitals.js')).href);
const step = Number(process.argv[2] || 1);

// routing.js の定数を書き換えた版を一時ファイルに作って読み込む
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sens-'));
let n = 0;
async function variant({ transfer = 3, sibling = 2, maxTr = 3, slack = 20, limit = 60, nearby = 200, speed = 50 }) {
  const s = src
    .replace(/TRANSFER_MIN = \d+;/, `TRANSFER_MIN = ${transfer};`)
    .replace(/SIBLING_WALK_MIN = \d+;/, `SIBLING_WALK_MIN = ${sibling};`)
    .replace(/MAX_TRANSFERS = \d+;/, `MAX_TRANSFERS = ${maxTr};`)
    .replace(/FEWER_TRANSFER_SLACK_MIN = \d+;/, `FEWER_TRANSFER_SLACK_MIN = ${slack};`)
    .replace(/NEARBY_M = \d+;/, `NEARBY_M = ${nearby};`)
    .replace(/WALK_M_PER_MIN = \d+;/, `WALK_M_PER_MIN = ${speed};`)
    .replace(/> 60\)/g, `> ${limit})`);
  const f = path.join(tmp, `routing${n++}.mjs`);
  fs.writeFileSync(f, s);
  return import(pathToFileURL(f).href);
}

const base = await variant({});
const byName = base.indexStops(data);
const hospitalStops = new Set(HOSPITALS.flatMap(h => h.stops));
const origins = [...byName.keys()].filter(x => !hospitalStops.has(x)).sort().filter((_, i) => i % step === 0);
const week = base.normalWeekDates(data, new Date(2027, 0, 12));
const times = [9 * 60, 10 * 60, 14 * 60];

const keyOf = i => {
  const nd = week.length, nt = times.length, no = origins.length;
  const d = week[i % nd], t = times[Math.floor(i / nd) % nt], o = origins[Math.floor(i / nd / nt) % no], h = HOSPITALS[Math.floor(i / nd / nt / no)];
  return `${o}→${h.name} ${t / 60}時着 ${d.getMonth() + 1}/${d.getDate()}`;
};
function grades(mod) {
  const out = [];
  for (const h of HOSPITALS) for (const o of origins) for (const t of times) for (const d of week) {
    const r = mod.assessDay(data, byName, d, { origin: o, walkMin: 10, arriveBy: t, visitMin: 120, targets: h.stops });
    out.push(r.grade);
  }
  return out;
}

const t0 = Date.now();
const g0 = grades(base);
const count = g => ({ ok: g.filter(x => x === 'ok').length, warn: g.filter(x => x === 'warn').length, x: g.filter(x => x === 'x').length });
const c0 = count(g0);
console.log(`対象：バス停${origins.length}か所 × 病院${HOSPITALS.length} × 時刻${times.length} × ${week.length}日 = ${g0.length}件（基準の計算 ${Math.round((Date.now() - t0) / 1000)}秒）`);
console.log(`基準（乗り換え3分・向かい側2分・近くのバス停200m・分速50m・乗り換え3回まで・優先幅20分・△の境目60分）：◎${c0.ok} △${c0.warn} ×${c0.x}`);

const cases = [
  ['乗り換えの時間 3分→0分', { transfer: 0 }],
  ['乗り換えの時間 3分→5分', { transfer: 5 }],
  ['乗り換えの時間 3分→10分', { transfer: 10 }],
  ['向かい側へ歩く時間 2分→5分', { sibling: 5 }],
  ['歩いて乗り換えられる距離 200m→0m（近くの別のバス停へ歩かない）', { nearby: 0 }],
  ['歩いて乗り換えられる距離 200m→300m', { nearby: 300 }],
  ['歩く速さ 分速50m→分速35m', { speed: 35 }],
  ['乗り換えの上限 3回→2回', { maxTr: 2 }],
  ['乗り換えの少ない経路を優先する幅 20分→0分', { slack: 0 }],
  ['乗り換えの少ない経路を優先する幅 20分→40分', { slack: 40 }],
  ['△の境目 60分→30分', { limit: 30 }],
  ['△の境目 60分→90分', { limit: 90 }],
];
const order = { ok: 0, warn: 1, x: 2 };
for (const [label, opts] of cases) {
  const g = grades(await variant(opts));
  const c = count(g);
  let changed = 0, worse = 0, better = 0;
  const kinds = {}, examples = [];
  const mark = { ok: '◎', warn: '△', x: '×' };
  g.forEach((x, i) => {
    if (x === g0[i]) return;
    changed++; order[x] > order[g0[i]] ? worse++ : better++;
    const k = mark[g0[i]] + '→' + mark[x];
    kinds[k] = (kinds[k] || 0) + 1;
    if (examples.length < 3 && process.env.EXAMPLES) examples.push(keyOf(i) + ' ' + k);
  });
  console.log(`${label}：◎${c.ok} △${c.warn} ×${c.x}｜変わった ${changed}件（${(100 * changed / g.length).toFixed(1)}%）うち悪くなった ${worse}・よくなった ${better}｜内訳 ${Object.entries(kinds).map(([k, v]) => k + ' ' + v).join('、')}`);
  for (const e of examples) console.log('    例：' + e);
}
fs.rmSync(tmp, { recursive: true, force: true });
