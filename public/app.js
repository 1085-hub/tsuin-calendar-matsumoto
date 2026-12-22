import {
  indexStops, assessDay, fmt, weekdayLabel, dateKey, normalWeekDates, specialDatesBetween,
  TRANSFER_MIN, SIBLING_WALK_MIN, MAX_TRANSFERS, NEARBY_M, WALK_M_PER_MIN,
} from './routing.js?v=__VERSION__';
import { HOSPITALS } from './hospitals.js?v=__VERSION__';
import { loadWeather, WEATHER_PAGE } from './weather.js?v=__VERSION__';

// 天気：undefined＝読み込み中、null＝取得できなかった
let weather;
let lastSettings = null;

const STORAGE_KEY = 'tsuin-calendar-settings-v1';
const $ = id => document.getElementById(id);

// 時刻表データ（約0.5MB）。読み込めなければ、その旨を画面に出して止める
let data;
try {
  const res = await fetch('data/matsumoto.json?v=__VERSION__');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  data = await res.json();
} catch (e) {
  $('status').textContent = 'バスの時刻表を読み込めませんでした。電波のよい場所で、ページを開き直してください。';
  $('status').classList.add('error');
  $('settings').hidden = true; // 使えない入力欄は見せない
  throw e;
}
$('status').textContent = '';
const byName = indexStops(data);

// ---- 出典の表示 ----
$('src-name').textContent = data.source.name;
$('src-publisher').textContent = `出典：${data.source.publisher}`;
$('src-fetched').textContent = new Date(data.source.fetchedAt).toLocaleString('ja-JP');
const ymd = s => (s ? `${s.slice(0, 4)}年${+s.slice(4, 6)}月${+s.slice(6)}日` : '不明');
$('src-period').textContent = `${ymd(data.source.start)}〜${ymd(data.source.end)}`;
$('a-transfer').textContent = TRANSFER_MIN;
$('a-sibling').textContent = SIBLING_WALK_MIN;
$('a-nearby').textContent = NEARBY_M;
$('a-speed').textContent = WALK_M_PER_MIN;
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
// 保存された設定が使えるか（古い版の設定や、壊れた値で表が出なくなるのを防ぐ）
const usable = s =>
  !!s && byName.has(s.origin) && HOSPITALS.some(h => h.id === s.hospital) &&
  Number.isFinite(s.arriveBy) && s.arriveBy >= 0 && s.arriveBy < 1440 &&
  Number.isFinite(s.walkMin) && s.walkMin >= 0 && Number.isFinite(s.visitMin) && s.visitMin > 0;

// ---- 7日分の表 ----
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const stopName = i => data.stops[i][0];
const routeOf = leg => data.routes[data.trips[leg.trip].r];

function rideText(route) {
  // 歩く区間は、次に乗るバスの行に「（○○まで歩いて○分）」と書き添える
  const parts = [];
  let walkNote = '';
  for (const l of route.legs) {
    if (l.walk) {
      walkNote = stopName(l.from) === stopName(l.to)
        ? `（別ののりばへ歩いて${l.min}分）`
        : `（${esc(stopName(l.from))}から${esc(stopName(l.to))}まで歩いて${l.min}分）`;
      continue;
    }
    parts.push(`${walkNote}${fmt(l.dep)} ${esc(stopName(l.from))} →（${esc(routeOf(l))}）→ ${fmt(l.arr)} ${esc(stopName(l.to))}`);
    walkNote = '';
  }
  return parts.join('<br>乗り換え：');
}

// 降水確率は気象庁の値をそのまま出す（加工しない・判定に使わない）
function rainText(d) {
  if (weather === undefined) return '降水確率：読み込み中…';
  if (weather === null) return '降水確率：取得できませんでした';
  const k = dateKey(d);
  if (weather.byDate.has(k)) return `降水確率 ${weather.byDate.get(k)}%`;
  const slots = weather.slots.get(k);
  if (slots?.length) return `降水確率 ${slots.map(x => `${x.from}〜${x.to}時 ${x.pop}%`).join('／')}`;
  return '降水確率：予報なし';
}

function renderWeatherSource() {
  const el = $('weather-source');
  if (weather === undefined) el.textContent = '読み込み中…';
  else if (weather === null) el.textContent = '今は取得できませんでした（表のほかの部分には影響しません）。';
  else {
    const at = new Date(weather.issued).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    el.textContent = `長野県「${weather.weeklyArea}」の週間天気予報（今日の分は「${weather.shortArea}」の6時間ごとの予報）を、そのまま表示しています。発表：${at}。`;
  }
}

// 表示の種類：'days'＝これから7日間（天気あり）、'weekly'＝曜日ごと（予約日を決める用、天気なし）
let view = 'days';
const md = d => `${d.getMonth() + 1}/${d.getDate()}（${weekdayLabel(d)}）`;

let renderedDay = '';
function render(s) {
  lastSettings = s;
  renderedDay = new Date().toDateString();
  const hosp = HOSPITALS.find(h => h.id === s.hospital);
  $('result-title').textContent = `${s.origin} から ${hosp.name}へ（${fmt(s.arriveBy)}までに着く）`;
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const weekly = view === 'weekly';
  for (const b of document.querySelectorAll('.view-tab')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  $('view-title').textContent = weekly ? '曜日ごと（ふだんの週）' : 'これから7日間';

  const dates = weekly
    ? normalWeekDates(data, start)
    : Array.from({ length: 7 }, (_, k) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + k));

  if (weekly) {
    const specials = specialDatesBetween(data, start, 70);
    $('view-note').innerHTML =
      `病院の予約日を決めるときの目安です。祝日と年末年始を除いた、ふだんのダイヤで計算しています（計算に使った日：${dates.map(md).join('、')}）。` +
      (specials.length
        ? `<br><strong>ふだんと違うダイヤの日（これから10週間）：${specials.map(md).join('、')}</strong>。この日は「これから7日間」の表か、公式の時刻表で確かめてください。`
        : '');
  } else {
    $('view-note').textContent = '日付ごとのダイヤ（祝日・年末年始を含む）と、気象庁の降水確率を表示しています。';
  }

  const rows = [];
  for (const d of dates) {
    const r = assessDay(data, byName, d, { ...s, targets: hosp.stops });
    const dow = weekdayLabel(d);
    const dowCls = d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : '';
    const dateHtml = weekly
      ? `${dow}曜日`
      : `${d.getMonth() + 1}/${d.getDate()}<span class="dow ${dowCls}">（${dow}）</span>`;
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
        <div class="date ${weekly ? `weekday ${dowCls}` : ''}">${dateHtml}</div>
        <div class="mark ${r.grade}" aria-label="${{ ok: '行きやすい', warn: '行けるが注意', x: '行けない' }[r.grade]}">${mark}</div>
        <div class="body">
          ${body}
          ${r.notes.length ? `<p class="notes">${r.notes.map(esc).join('／')}</p>` : ''}
          ${weekly ? '' : `<p class="rain">☂ ${esc(rainText(d))}<span class="rain-src">（気象庁の予報）</span></p>`}
          <p class="count">${weekly ? 'この曜日' : 'この日'}、病院のバス停に止まるバス：${r.busesAtHospital}便</p>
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
  if (!Number.isFinite(s.arriveBy)) {
    alert('④ 病院に着きたい時刻を入れてください');
    $('arrive').focus();
    return;
  }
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
for (const b of document.querySelectorAll('.view-tab')) {
  b.addEventListener('click', () => {
    view = b.dataset.view;
    if (lastSettings) render(lastSettings);
  });
}

// 保存済みの設定があれば、開いたらすぐ表を出す（本人は開くだけでよい）
const saved = load();
if (usable(saved)) {
  writeForm(saved);
  render(saved);
} else {
  fillStops();
}

// 開いたまま日付が変わったら、表を今日からに描き直す
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && lastSettings && renderedDay !== new Date().toDateString()) render(lastSettings);
});

// 天気はあとから読み込み、届いたら表を描き直す（届かなくても表は使える）
$('weather-link').href = WEATHER_PAGE;
renderWeatherSource();
loadWeather().then(w => {
  weather = w;
  renderWeatherSource();
  if (lastSettings) render(lastSettings);
});
