// 経路計算の結果を、手で時刻表と見比べるために一覧で出す
// 使い方: npm test -- [出発バス停名] [病院] [着きたい時刻]
//   例: npm test -- 松本バスターミナル shiritsu 10:00
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexStops, assessDay, fmt, weekdayLabel } from '../public/routing.js';
import { HOSPITALS } from '../public/hospitals.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(await readFile(path.join(root, 'public', 'data', 'matsumoto.json'), 'utf8'));
const byName = indexStops(data);

const [origin = '松本バスターミナル', hospId = 'shiritsu', time = '10:00', startArg] = process.argv.slice(2);
const hosp = HOSPITALS.find(h => h.id === hospId);
if (!byName.has(origin)) throw new Error(`バス停が見つかりません: ${origin}`);
const [hh, mm] = time.split(':').map(Number);
const start = startArg ? new Date(startArg) : new Date();

const name = i => data.stops[i][0];
console.log(`${origin} → ${hosp.name}（${time}までに着く・診察${hosp.visitMin ?? 120}分）`);
for (let k = 0; k < 7; k++) {
  const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + k);
  const r = assessDay(data, byName, d, { origin, targets: hosp.stops, arriveBy: hh * 60 + mm, visitMin: 120, walkMin: 10 });
  const mark = { ok: '◎', warn: '△', x: '×' }[r.grade];
  const legs = r.go
    ? r.go.legs.map(l => (l.walk ? `(歩${l.min}分)` : `${fmt(l.dep)}${name(l.from)}→${fmt(l.arr)}${name(l.to)}[${data.routes[data.trips[l.trip].r]}]`)).join(' ')
    : '—';
  console.log(
    `${d.getMonth() + 1}/${d.getDate()}(${weekdayLabel(d)}) ${mark} 全便${r.tripsToday} 病院${r.busesAtHospital}便 | 行き ${legs} | 次 ${r.next ? fmt(r.next.dep) + '発' + fmt(r.next.arr) + '着' : 'なし'} | 帰り最初 ${r.backFirst ? fmt(r.backFirst.dep) : 'なし'} 最終 ${r.backLast ? fmt(r.backLast.dep) : 'なし'} | ${r.notes.join('、')}`,
  );
}
