// 松本市路線バスのGTFSを取得して、画面で使う小さなJSONに変換する。
// 使い方: npm run data
// 元データは data/ に置き（Gitには入れない）、変換結果は public/data/ に出力する。
// 元データのライセンス: CC BY 4.0（出典: 松本市）

import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FEED_URL =
  'https://api.gtfs-data.jp/v2/organizations/matsumotocity/feeds/guruttomatsumotobus3/files/feed.zip?rid=current';
const rawDir = path.join(root, 'data', 'matsumoto');
const outFile = path.join(root, 'public', 'data', 'matsumoto.json');

// --- CSV（引用符つきの値にも対応） ---
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

async function load(name, required = true) {
  try {
    return parseCsv(await readFile(path.join(rawDir, name), 'utf8'));
  } catch (e) {
    if (required) throw e;
    return [];
  }
}

// "25:10:00" のような24時を超える時刻も、0時からの分で表す
const toMin = t => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

async function main() {
  // 1. 取得
  await rm(rawDir, { recursive: true, force: true });
  await mkdir(rawDir, { recursive: true });
  const res = await fetch(FEED_URL);
  if (!res.ok) throw new Error(`取得に失敗: ${res.status}`);
  const zipPath = path.join(rawDir, 'feed.zip');
  await writeFile(zipPath, Buffer.from(await res.arrayBuffer()));
  // Windows 10以降に標準で入っている tar でzipを展開する
  execFileSync('tar', ['-xf', zipPath, '-C', rawDir]);
  const fetchedAt = new Date().toISOString();

  // 2. 読み込み
  const [stops, routes, trips, stopTimes, calendar, calDates, feedInfo, translations] = await Promise.all([
    load('stops.txt'), load('routes.txt'), load('trips.txt'), load('stop_times.txt'),
    load('calendar.txt', false), load('calendar_dates.txt', false), load('feed_info.txt', false),
    load('translations.txt', false),
  ]);

  // 3. 停留所（同じ名前ののりばを1つにまとめる）
  const kana = {};
  for (const t of translations) {
    if (t.table_name === 'stops' && t.field_name === 'stop_name' && t.language === 'ja-Hrkt') {
      kana[t.field_value || t.record_id] = t.translation;
    }
  }
  const stopIndex = new Map();
  const stopList = [];
  for (const s of stops) {
    if (s.location_type && s.location_type !== '0') continue;
    stopIndex.set(s.stop_id, stopList.length);
    stopList.push([s.stop_name, +(+s.stop_lat).toFixed(6), +(+s.stop_lon).toFixed(6)]);
  }
  const kanaByName = {};
  for (const s of stops) {
    const k = kana[s.stop_name] || kana[s.stop_id];
    if (k) kanaByName[s.stop_name] = k;
  }

  // 4. 運行日
  const serviceIndex = new Map();
  const services = [];
  const svc = id => {
    if (!serviceIndex.has(id)) {
      serviceIndex.set(id, services.length);
      services.push({ id, days: [0, 0, 0, 0, 0, 0, 0], start: '', end: '', add: [], remove: [] });
    }
    return services[serviceIndex.get(id)];
  };
  for (const c of calendar) {
    const s = svc(c.service_id);
    // 日曜=0 ... 土曜=6（JavaScriptの getDay() と同じ並び）
    s.days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(d => +c[d]);
    s.start = c.start_date;
    s.end = c.end_date;
  }
  for (const d of calDates) {
    const s = svc(d.service_id);
    (d.exception_type === '1' ? s.add : s.remove).push(d.date);
  }

  // 5. 便
  const routeName = Object.fromEntries(routes.map(r => [r.route_id, r.route_long_name || r.route_short_name]));
  const routeNames = [...new Set(Object.values(routeName))];
  const timesByTrip = new Map();
  for (const st of stopTimes) {
    if (!timesByTrip.has(st.trip_id)) timesByTrip.set(st.trip_id, []);
    timesByTrip.get(st.trip_id).push(st);
  }
  const tripList = [];
  for (const t of trips) {
    const sts = (timesByTrip.get(t.trip_id) || []).sort((a, b) => a.stop_sequence - b.stop_sequence);
    if (sts.length < 2) continue;
    tripList.push({
      s: svc(t.service_id) && serviceIndex.get(t.service_id),
      r: routeNames.indexOf(routeName[t.route_id]),
      h: t.trip_headsign,
      // [停留所番号, 着(分), 発(分), 乗車可=1, 降車可=1]
      st: sts.map(x => [
        stopIndex.get(x.stop_id),
        toMin(x.arrival_time),
        toMin(x.departure_time),
        x.pickup_type === '1' ? 0 : 1,
        x.drop_off_type === '1' ? 0 : 1,
      ]),
    });
  }

  const fi = feedInfo[0] || {};
  const out = {
    source: {
      name: '松本市路線バス（GTFS-JP）',
      publisher: fi.feed_publisher_name || '松本市',
      license: 'CC BY 4.0',
      url: 'https://gtfs-data.jp/',
      version: fi.feed_version || '',
      start: fi.feed_start_date || '',
      end: fi.feed_end_date || '',
      fetchedAt,
    },
    stops: stopList,
    kana: kanaByName,
    routes: routeNames,
    services,
    trips: tripList,
  };
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, JSON.stringify(out));
  console.log(`停留所 ${stopList.length} / 便 ${tripList.length} / 運行パターン ${services.length} → ${path.relative(root, outFile)}`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
