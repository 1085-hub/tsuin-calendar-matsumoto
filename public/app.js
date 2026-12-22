import {
  indexStops, assessDay, fmt, weekdayLabel,
  TRANSFER_MIN, SIBLING_WALK_MIN, MAX_TRANSFERS,
} from './routing.js';
import { HOSPITALS } from './hospitals.js';

const STORAGE_KEY = 'tsuin-calendar-settings-v1';
const $ = id => document.getElementById(id);

const data = await (await fetch('data/matsumoto.json')).json();
const byName = indexStops(data);

// ---- 出典の表示 ----
$('src-name').textContent = data.source.name;
$('src-publisher').textContent = `出典：${data.source.publisher}`;
$('src-fetched').textContent = new Date(data.source.fetchedAt).toLocaleString('ja-JP');
const ymd = s => (s ? `${s.slice(0, 4)}年${+s.slice(4, 6)}月${+s.slice(6)}日` : '不明');
$('src-period').textContent = `${ymd(data.source.start)}〜${ymd(data.source.end)}`;
$('a-transfer').textContent = TRANSFER_MIN;
$('a-sibling').textContent = SIBLING_WALK_MIN;
$('a-maxtr').textContent = MAX_TRANSFERS;

// ---- バス停の一覧（名前とひらがなで探せる） ----
const hospitalStopNames = new Set(HOSPITALS.flatMap(h => h.stops));
const stopNames = [...byName.keys()]
  .filter(n => !hospitalStopNames.has(n))
  .sort((a, b) => (data.kana[a] || a).localeCompare(data.kana[b] || b, 'ja'));
const toHira = s => s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

function fillStops(query = '') {
  const q = toHira(query.trim());
  const sel = $('stop');
  const current = sel.value;
  sel.innerHTML = '';
  const hits = stopNames.filter(n => !q || n.includes(query.trim()) || toHira(data.kana[n] || '').includes(q));
  for (const n of hits.slice(0, 300)) {
    const o = document.createElement('option');
    o.value = n;
    o.textContent = data.kana[n] ? `${n}（${data.kana[n]}）` : n;
    sel.append(o);
  }
  if (hits.includes(current)) sel.value = current;
}
$('stop-search').addEventListener('input', e => fillStops(e.target.value));
$('stop').addEventListener('change', e => ($('stop-chosen').textContent = e.target.value));

// ---- 病院の選択肢 ----
$('hospitals').innerHTML = HOSPITALS.map(
  (h, i) => `<label><input type="radio" name="hospital" value="${h.id}" ${i === 0 ? 'checked' : ''}> ${h.name}</label>`,
).join('');

// ---- 設定の保存（この端末の中だけ） ----
function readForm() {
  const [hh, mm] = $('arrive').value.split(':').map(Number);
  return {
    origin: $('stop').value,
    walkMin: Math.max(0, Number($('walk').value) || 0),
    hospital: document.querySelector('input[name="hospital"]:checked').value,
    arriveBy: hh * 60 + mm,
    visitMin: Number($('visit').value),
  };
}
function writeForm(s) {
  fillStops();
  if (byName.has(s.origin)) {
    $('stop').value = s.origin;
    $('stop-chosen').textContent = s.origin;
  }
  $('walk').value = s.walkMin;
  const r = document.querySelector(`input[name="hospital"][value="${s.hospital}"]`);
  if (r) r.checked = true;
  $('arrive').value = `${String(Math.floor(s.arriveBy / 60)).padStart(2, '0')}:${String(s.arriveBy % 60).padStart(2, '0')}`;
  $('visit').value = String(s.visitMin);
}
const load = () => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
};

// ---- 7日分の表 ----
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const stopName = i => data.stops[i][0];
const routeOf = leg => data.routes[data.trips[leg.trip].r];

function rideText(route) {
  return route.legs
    .filter(l => !l.walk)
    .map(l => `${fmt(l.dep)} ${esc(stopName(l.from))} →（${esc(routeOf(l))}）→ ${fmt(l.arr)} ${esc(stopName(l.to))}`)
    .join('<br>乗り換え：');
}

function render(s) {
  const hosp = HOSPITALS.find(h => h.id === s.hospital);
  $('result-title').textContent = `${s.origin} から ${hosp.name}へ（${fmt(s.arriveBy)}までに着く）`;
  const today = new Date();
  const rows = [];
  for (let k = 0; k < 7; k++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + k);
    const r = assessDay(data, byName, d, { ...s, targets: hosp.stops });
    const dow = weekdayLabel(d);
    const dowCls = d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : '';
    const mark = { ok: '◎', warn: '△', x: '×' }[r.grade];
    let body;
    if (!r.go) {
      body = `<p class="leave">この時刻に間に合うバスはありません</p>`;
    } else {
      const next = r.next
        ? `${fmt(r.next.dep)}発 → ${fmt(r.next.arr)}着${r.next.arr > s.arriveBy ? `（${r.next.arr - s.arriveBy}分遅れ）` : '（間に合う）'}`
        : 'その日はもうありません';
      const back = r.backFirst
        ? `${fmt(r.backFirst.dep)}発（最終 ${r.backLast ? fmt(r.backLast.dep) : fmt(r.backFirst.dep)}発）`
        : '診察のあとに帰れるバスはありません';
      body = `
        <p class="leave">家を出る：<strong>${fmt(r.leaveHome)}</strong>　病院に着く：${fmt(r.go.arr)}</p>
        <ul class="detail">
          <li class="ride">乗るバス：${rideText(r.go)}</li>
          <li>乗り遅れたら：${next}</li>
          <li>帰りのバス：${back}</li>
        </ul>`;
    }
    rows.push(`
      <article class="day ${r.grade}">
        <div class="date">${d.getMonth() + 1}/${d.getDate()}<span class="dow ${dowCls}">（${dow}）</span></div>
        <div class="mark ${r.grade}" aria-label="${{ ok: '行きやすい', warn: '行けるが注意', x: '行けない' }[r.grade]}">${mark}</div>
        <div class="body">
          ${body}
          ${r.notes.length ? `<p class="notes">${r.notes.map(esc).join('／')}</p>` : ''}
          <p class="count">この日、病院のバス停に止まるバス：${r.busesAtHospital}便</p>
        </div>
      </article>`);
  }
  $('days').innerHTML = rows.join('');
  $('result').hidden = false;
  $('settings').hidden = true;
}

$('form').addEventListener('submit', e => {
  e.preventDefault();
  const s = readForm();
  if (!s.origin) {
    alert('① 自宅にいちばん近いバス停を選んでください');
    $('stop-search').focus();
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  render(s);
  $('result').scrollIntoView({ behavior: 'smooth' });
});
$('edit').addEventListener('click', () => {
  $('settings').hidden = false;
  $('settings').scrollIntoView({ behavior: 'smooth' });
});
$('print').addEventListener('click', () => window.print());

// 保存済みの設定があれば、開いたらすぐ表を出す（本人は開くだけでよい）
const saved = load();
if (saved && byName.has(saved.origin)) {
  writeForm(saved);
  render(saved);
} else {
  fillStops();
}
