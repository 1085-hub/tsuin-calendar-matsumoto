// 気象庁の天気予報（長野県）から、降水確率を「そのまま」取り出す。
// 気象業務法に配慮し、値の補正・平均・最大値などの加工はしない。◎△×の判定にも使わない。
// 出典：気象庁ホームページ（公共データ利用規約 第1.0版）

export const WEATHER_URL = 'https://www.jma.go.jp/bosai/forecast/data/forecast/200000.json';
export const WEATHER_PAGE = 'https://www.jma.go.jp/bosai/forecast/#area_type=offices&area_code=200000';
const WEEKLY_AREA = '200100'; // 週間予報：長野県 中部・南部（松本を含む）
const SHORT_AREA = '200020'; // 短期予報：長野県 中部

const keyOf = iso => iso.slice(0, 10).replaceAll('-', '');
const hourOf = iso => Number(iso.slice(11, 13));

// 戻り値: { issued, weeklyArea, shortArea, byDate: Map<YYYYMMDD, 降水確率>, slots: Map<YYYYMMDD, [{from, to, pop}]> }
// 取得できないときは null（表は天気なしで出す）
export async function loadWeather(timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(WEATHER_URL, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return null;
    const json = await res.json();
    return parseWeather(json);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function parseWeather(json) {
  const [short, weekly] = json;
  const out = { issued: null, weeklyArea: '', shortArea: '', byDate: new Map(), slots: new Map() };

  // 週間予報：日ごとの降水確率（今日の欄は空のことが多い）
  for (const ts of weekly?.timeSeries || []) {
    const area = ts.areas?.find(a => a.area?.code === WEEKLY_AREA);
    if (!area?.pops) continue;
    out.weeklyArea = area.area.name;
    out.issued = weekly.reportDatetime;
    ts.timeDefines.forEach((t, i) => {
      if (area.pops[i] !== '' && area.pops[i] != null) out.byDate.set(keyOf(t), area.pops[i]);
    });
  }

  // 短期予報：6時間ごとの降水確率（今日・明日）
  for (const ts of short?.timeSeries || []) {
    const area = ts.areas?.find(a => a.area?.code === SHORT_AREA);
    if (!area?.pops) continue;
    out.shortArea = area.area.name;
    out.shortIssued = short.reportDatetime;
    ts.timeDefines.forEach((t, i) => {
      if (area.pops[i] === '' || area.pops[i] == null) return;
      const k = keyOf(t);
      if (!out.slots.has(k)) out.slots.set(k, []);
      const from = hourOf(t);
      out.slots.get(k).push({ from, to: from + 6, pop: area.pops[i] });
    });
  }
  if (!out.byDate.size && !out.slots.size) return null;
  return out;
}
