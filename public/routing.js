// 経路の計算（ブラウザとNode.jsの両方で動く）
// 方式: Connection Scan Algorithm（時刻順に並べた「区間」を順番に調べる方法）
//
// 仮定（画面にも表示する）
export const TRANSFER_MIN = 3; // 同じバス停での乗り換えに必要な時間（分）
export const SIBLING_WALK_MIN = 2; // 同じ名前の向かい側ののりばへ歩く時間（分）
export const DAY_END_MIN = 30 * 60; // その日の運行の終わり（翌朝6時まで）

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

export function dateKey(d) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export function weekdayLabel(d) {
  return WEEK[d.getDay()];
}

export function fmt(min) {
  if (min == null || !isFinite(min)) return '—';
  const h = Math.floor(min / 60) % 24;
  return `${h}:${String(min % 60).padStart(2, '0')}`;
}

// その日に走る運行パターン
export function activeServices(data, date) {
  const key = dateKey(date);
  const dow = date.getDay();
  const set = new Set();
  data.services.forEach((s, i) => {
    let on = s.start && s.start <= key && key <= s.end && s.days[dow] === 1;
    if (s.add.includes(key)) on = true;
    if (s.remove.includes(key)) on = false;
    if (on) set.add(i);
  });
  return set;
}

// 運行の例外がある日（祝日・年末年始など、ふだんと違うダイヤの日）の一覧
export function exceptionKeys(data) {
  const set = new Set();
  for (const s of data.services) for (const k of [...s.add, ...s.remove]) set.add(k);
  return set;
}

// 曜日ごとの表の基準にする「ふだんの日」：from 以降で、例外のない最初の月〜日を1日ずつ選ぶ
// 戻り値は月曜→日曜の順
export function normalWeekDates(data, from, horizonDays = 120) {
  const ex = exceptionKeys(data);
  const found = new Map();
  for (let k = 0; k < horizonDays && found.size < 7; k++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + k);
    if (found.has(d.getDay()) || ex.has(dateKey(d))) continue;
    if (!activeServices(data, d).size) continue;
    found.set(d.getDay(), d);
  }
  return [1, 2, 3, 4, 5, 6, 0].map(w => found.get(w)).filter(Boolean);
}

// from から days 日の間で、ふだんと違うダイヤの日
export function specialDatesBetween(data, from, days) {
  const ex = exceptionKeys(data);
  const out = [];
  for (let k = 0; k < days; k++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + k);
    if (ex.has(dateKey(d))) out.push(d);
  }
  return out;
}

// 停留所の名前 → 停留所番号の一覧（のりば違いをまとめる）
export function indexStops(data) {
  const byName = new Map();
  data.stops.forEach(([name], i) => {
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(i);
  });
  return byName;
}

// その日の区間（隣り合う2つのバス停の間）を発車時刻の順に並べる
export function buildDay(data, date) {
  const active = activeServices(data, date);
  const conns = [];
  let tripsToday = 0;
  data.trips.forEach((t, ti) => {
    if (!active.has(t.s)) return;
    tripsToday++;
    for (let k = 0; k + 1 < t.st.length; k++) {
      const a = t.st[k], b = t.st[k + 1];
      conns.push({ from: a[0], to: b[0], dep: a[2], arr: b[1], trip: ti, pick: a[3], drop: b[4] });
    }
  });
  conns.sort((x, y) => x.dep - y.dep || x.arr - y.arr);
  return { date, conns, tripsToday };
}

// 歩いて乗り換えられる、近くのバス停（例：松本駅お城口 ↔ 松本バスターミナル ↔ 松本駅アルプス口）
export const NEARBY_M = 200; // 名前の違うバス停でも、直線でこの距離以内なら歩いて乗り換えられるとする
export const WALK_M_PER_MIN = 50; // 歩く速さ（分速50m＝時速3km。高齢の方を想定）
const neighborCache = new WeakMap();
function distM(a, b) {
  const rad = Math.PI / 180;
  const x = (b[2] - a[2]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
  const y = (b[1] - a[1]) * rad;
  return Math.sqrt(x * x + y * y) * 6371000;
}
// stop から歩いて行けるバス停と、その時間（分）の一覧
function neighborsOf(data, byName, stop) {
  let all = neighborCache.get(data);
  if (!all) {
    all = data.stops.map(() => []);
    const S = data.stops;
    for (let i = 0; i < S.length; i++) {
      for (let j = i + 1; j < S.length; j++) {
        let min;
        if (S[i][0] === S[j][0]) min = SIBLING_WALK_MIN; // 同じ名前：向かい側ののりば
        else {
          const d = distM(S[i], S[j]);
          if (!(d <= NEARBY_M)) continue;
          // 道は直線より長い（1.3倍）。名前の違うバス停へは道路の横断などで2分足す
          min = Math.ceil((d * 1.3) / WALK_M_PER_MIN) + 2;
        }
        all[i].push({ stop: j, min });
        all[j].push({ stop: i, min });
      }
    }
    neighborCache.set(data, all);
  }
  return all[stop];
}

export const MAX_TRANSFERS = 3; // 乗り換えは3回まで
// 乗り換えの少ない経路を優先する幅（分）。乗り換えが1回減るなら、この分だけ早く出る（遅く着く）経路を選ぶ
export const FEWER_TRANSFER_SLACK_MIN = 20;

// 「deadline までに targets に着く」ために、origins を出る一番遅い便を探す。
// 乗り換えの回数ごと（0回、1回、2回）に計算し、乗り換えの少ないものを優先する。
export function latestDeparture(data, byName, day, origins, targets, deadline) {
  const n = data.stops.length;
  const isTarget = new Uint8Array(n);
  targets.forEach(s => (isTarget[s] = 1));
  const { conns } = day;
  const rounds = []; // rounds[k] = { latest, ptr }：乗り換えk回まで

  for (let k = 0; k <= MAX_TRANSFERS; k++) {
    const prev = rounds[k - 1];
    const latest = prev ? Float64Array.from(prev.latest) : new Float64Array(n).fill(-Infinity);
    const ptr = prev ? prev.ptr.slice() : new Array(n);
    const tripOn = new Uint8Array(data.trips.length);
    const tripExit = new Int32Array(data.trips.length).fill(-1);
    for (let i = conns.length - 1; i >= 0; i--) {
      const c = conns[i];
      let ok = false;
      if (c.drop) {
        const need = isTarget[c.to] ? deadline : prev ? prev.latest[c.to] - TRANSFER_MIN : -Infinity;
        if (c.arr <= need) {
          ok = true;
          tripExit[c.trip] = i; // より手前で降りられるなら、そちらを優先
        }
      }
      if (tripOn[c.trip]) ok = true;
      if (!ok) continue;
      tripOn[c.trip] = 1;
      if (c.pick && !isTarget[c.from]) {
        if (c.dep > latest[c.from]) {
          latest[c.from] = c.dep;
          ptr[c.from] = { round: k, board: i, exit: tripExit[c.trip] };
        }
        // 近くのバス停から歩いてきてこの便に乗る場合（この停留所にもっと遅い便があっても調べる）
        for (const { stop: sib, min } of neighborsOf(data, byName, c.from)) {
          if (c.dep - min > latest[sib]) {
            latest[sib] = c.dep - min;
            ptr[sib] = { round: k, walkTo: c.from, min, board: i, exit: tripExit[c.trip] };
          }
        }
      }
    }
    rounds.push({ latest, ptr });
  }

  // 乗り換え回数ごとの一番よい出発
  const options = rounds.map(({ latest }) => {
    let best = -1;
    for (const o of origins) if (latest[o] > -Infinity && (best < 0 || latest[o] > latest[best])) best = o;
    return best < 0 ? null : { stop: best, dep: latest[best] };
  });
  const top = options[MAX_TRANSFERS];
  if (!top) return null;
  const k = options.findIndex(o => o && o.dep >= top.dep - FEWER_TRANSFER_SLACK_MIN);
  const start = options[k];

  const legs = [];
  let cur = start.stop, round = k;
  for (let guard = 0; guard < 20 && !isTarget[cur]; guard++) {
    const p = rounds[round].ptr[cur];
    if (!p) return null;
    if (p.walkTo != null) {
      legs.push({ walk: true, from: cur, to: p.walkTo, min: p.min });
      cur = p.walkTo;
    }
    const b = conns[p.board], e = conns[p.exit];
    legs.push({ trip: b.trip, from: b.from, to: e.to, dep: b.dep, arr: e.arr });
    cur = e.to;
    round = p.round - 1;
    if (!isTarget[cur] && round < 0) return null;
  }
  return summarize(legs);
}

// startTime 以降に origins を出て、targets に一番早く着く便を探す（乗り換えの少ないものを優先）
export function earliestArrival(data, byName, day, origins, targets, startTime) {
  const n = data.stops.length;
  const isTarget = new Uint8Array(n);
  targets.forEach(s => (isTarget[s] = 1));
  const { conns } = day;
  const rounds = []; // rounds[k] = { ready, ptr, bestArr, bestPtr }

  for (let k = 0; k <= MAX_TRANSFERS; k++) {
    const prev = rounds[k - 1];
    const ready = prev ? Float64Array.from(prev.ready) : new Float64Array(n).fill(Infinity);
    const ptr = prev ? prev.ptr.slice() : new Array(n);
    // 乗れる場所：k=0 は出発地だけ、k≥1 は前の回で降りた場所
    const boardable = prev ? prev.ready : (() => {
      const r = new Float64Array(n).fill(Infinity);
      for (const o of origins) r[o] = startTime;
      return r;
    })();
    if (!prev) for (const o of origins) ready[o] = startTime;
    let bestArr = prev ? prev.bestArr : Infinity;
    let bestPtr = prev ? prev.bestPtr : null;
    const tripBoard = new Int32Array(data.trips.length).fill(-1);

    for (let i = 0; i < conns.length; i++) {
      const c = conns[i];
      if (c.dep > bestArr) break;
      if (tripBoard[c.trip] < 0 && c.pick && !isTarget[c.from] && boardable[c.from] <= c.dep) tripBoard[c.trip] = i;
      if (tripBoard[c.trip] < 0 || !c.drop) continue;
      if (isTarget[c.to]) {
        if (c.arr < bestArr) {
          bestArr = c.arr;
          bestPtr = { round: k, board: tripBoard[c.trip], exit: i };
        }
      } else {
        if (c.arr + TRANSFER_MIN < ready[c.to]) {
          ready[c.to] = c.arr + TRANSFER_MIN;
          ptr[c.to] = { round: k, board: tripBoard[c.trip], exit: i };
        }
        // 降りたあと近くのバス停へ歩く場合（降りた停留所にもっと早く着く便があっても調べる）
        for (const { stop: sib, min } of neighborsOf(data, byName, c.to)) {
          const t = c.arr + min + TRANSFER_MIN;
          if (t < ready[sib]) {
            ready[sib] = t;
            ptr[sib] = { round: k, walkFrom: c.to, min, board: tripBoard[c.trip], exit: i };
          }
        }
      }
    }
    rounds.push({ ready, ptr, bestArr, bestPtr });
  }

  const top = rounds[MAX_TRANSFERS];
  if (!top.bestPtr) return null;
  const chosen = rounds.find(r => r.bestPtr && r.bestArr <= top.bestArr + FEWER_TRANSFER_SLACK_MIN);

  const originSet = new Set(origins);
  const legs = [];
  let p = chosen.bestPtr;
  for (let guard = 0; guard < 20; guard++) {
    const b = conns[p.board], e = conns[p.exit];
    legs.unshift({ trip: b.trip, from: b.from, to: e.to, dep: b.dep, arr: e.arr });
    let cur = b.from;
    if (p.round === 0 || originSet.has(cur)) break;
    let q = rounds[p.round - 1].ptr[cur];
    if (q && q.walkFrom != null) {
      legs.unshift({ walk: true, from: q.walkFrom, to: cur, min: q.min });
    }
    if (!q || q.board == null) return null;
    p = q;
  }
  return summarize(legs);
}

function summarize(legs) {
  const rides = legs.filter(l => !l.walk);
  if (!rides.length) return null;
  // 最初に別のバス停まで歩くなら、その分だけ早く出る
  const lead = legs[0].walk ? legs[0].min : 0;
  return { legs, dep: rides[0].dep - lead, arr: rides[rides.length - 1].arr, transfers: rides.length - 1 };
}

// 1日分の評価
// opts: { origin: 停留所名, targets: [停留所名], arriveBy: 分, visitMin: 分, walkMin: 分 }
export function assessDay(data, byName, date, opts) {
  const day = buildDay(data, date);
  const origins = byName.get(opts.origin) || [];
  const targets = opts.targets.flatMap(n => byName.get(n) || []);
  const r = { date, tripsToday: day.tripsToday };

  // 病院のバス停に止まる便の数（その日）
  const targetSet = new Set(targets);
  r.busesAtHospital = new Set(
    day.conns.filter(c => targetSet.has(c.to) || targetSet.has(c.from)).map(c => c.trip),
  ).size;

  // いちばん早く着く行き方のうち、出発がいちばん遅いものを選ぶ。
  // （早いバスに乗っても乗り継ぎ先で長く待つだけ、という案内を避ける）
  const latestSameArrival = (from, to, found) => {
    if (!found) return found;
    const later = latestDeparture(data, byName, day, from, to, found.arr);
    return later && later.dep > found.dep && later.arr <= found.arr ? later : found;
  };

  r.go = latestDeparture(data, byName, day, origins, targets, opts.arriveBy);
  if (r.go) {
    r.leaveHome = r.go.dep - opts.walkMin;
    r.waitAtHospital = opts.arriveBy - r.go.arr;
    r.next = latestSameArrival(origins, targets,
      earliestArrival(data, byName, day, origins, targets, r.go.dep + 1));
  }
  r.visitEnd = opts.arriveBy + opts.visitMin;
  r.backFirst = latestSameArrival(targets, origins,
    earliestArrival(data, byName, day, targets, origins, r.visitEnd));
  r.backLast = latestDeparture(data, byName, day, targets, origins, DAY_END_MIN);
  if (r.backLast && r.backLast.dep < r.visitEnd) r.backLast = null;

  // 行きやすさの判定（基準は画面に表示する）
  const notes = [];
  if (!r.go) notes.push('着きたい時刻までに行けるバスがない');
  if (!r.backFirst) notes.push('診察のあとに帰れるバスがない');
  if (r.go && r.backFirst) {
    if (!r.next) notes.push('乗り遅れると、その日はもう行けない');
    else if (r.next.arr - opts.arriveBy > 60) notes.push(`乗り遅れると${r.next.arr - opts.arriveBy}分遅れる`);
    if (r.waitAtHospital > 60) notes.push(`病院に${r.waitAtHospital}分早く着く`);
    const backWait = r.backFirst.dep - r.visitEnd;
    if (backWait > 60) notes.push(`帰りのバスまで${backWait}分待つ`);
  }
  r.notes = notes;
  r.grade = !r.go || !r.backFirst ? 'x' : notes.length ? 'warn' : 'ok';
  return r;
}
