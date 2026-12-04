/* 세븐포커 칩 엔진
 * 순수 함수만 둔다. 같은 문서에 같은 입력을 넣으면 어느 기기에서나 같은 결과가 나와야
 * 여러 휴대폰이 같은 칩 상태를 공유할 수 있다.
 */
(function (root) {
  'use strict';

  const DEF = { ante: 100, start: 10000, ping: 100, unit: 10, cap: 0, quarter: true, full: false, first: 4 };
  const MAX_PLAYERS = 10;
  const UNDO_MAX = 12;
  const LOG_MAX = 150;
  const IDS_MAX = 60;

  const KIND = {
    die: '다이', check: '체크', call: '콜', ping: '삥', ddadang: '따당',
    quarter: '쿼터', half: '하프', full: '풀', allin: '올인', custom: '직접'
  };

  function fail(msg) { const e = new Error(msg); e.user = true; return e; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function fmt(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR'); }
  function int(x) { const n = Number(x); return Number.isFinite(n) ? Math.floor(n) : NaN; }

  function rounds(cfg) { return 8 - cfg.first; }
  function roundName(cfg, r) { const n = cfg.first + r; return n >= 7 ? '히든' : n + '구'; }
  function pl(g, id) { return g.players.find(p => p.id === id) || null; }
  function nm(g, id) { const p = pl(g, id); return p ? p.name : '알 수 없음'; }
  function potTotal(h) { return h ? Object.values(h.c).reduce((a, b) => a + b, 0) : 0; }
  function live(g) { return !!(g.hand && g.hand.ph !== 'done'); }
  function inLiveHand(g, id) {
    const h = g.hand;
    return !!(h && h.ph !== 'done' && h.ps.includes(id) && h.st[id] !== 'fold');
  }
  function roundU(x, cfg) { const u = Math.max(1, cfg.unit | 0); return Math.round(x / u) * u; }

  function cleanName(s) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return Array.from(t).slice(0, 10).join('');
  }

  function checkCfg(c) {
    const o = Object.assign({}, DEF, c);
    const out = {
      ante: int(o.ante), start: int(o.start), ping: int(o.ping), unit: int(o.unit), cap: int(o.cap),
      quarter: !!o.quarter, full: !!o.full, first: int(o.first)
    };
    if (!(out.ante >= 0 && out.ante <= 1e8)) throw fail('앤티는 0 이상으로 입력해 주세요');
    if (!(out.start >= 1 && out.start <= 1e9)) throw fail('시작 칩은 1 이상으로 입력해 주세요');
    if (!(out.ping >= 1 && out.ping <= 1e8)) throw fail('삥 금액은 1 이상으로 입력해 주세요');
    if (!(out.unit >= 1 && out.unit <= 1e8)) throw fail('반올림 단위는 1 이상으로 입력해 주세요');
    if (!(out.cap >= 0 && out.cap <= 9)) throw fail('레이즈 제한 값이 올바르지 않습니다');
    if (out.first !== 3 && out.first !== 4) throw fail('첫 베팅 라운드는 3구 또는 4구입니다');
    return out;
  }

  /* ---------- 방 문서 ---------- */

  function newDoc(cfg, creator, aid, ts, title) {
    const name = cleanName(creator.name);
    if (!name) throw fail('이름을 입력해 주세요');
    const c = checkCfg(cfg);
    const g = {
      title: String(title || '').trim().slice(0, 20) || name + '님의 테이블',
      cfg: c, players: [{ id: creator.id, name, chips: c.start, buy: c.start, out: false }],
      hand: null, handNo: 0
    };
    return {
      v: 1, aid, ids: [aid], ts, g,
      log: [{ t: ts, m: '테이블을 만들었습니다. ' + name + '님 참가 (칩 ' + fmt(c.start) + ')' }],
      undo: []
    };
  }

  function validDoc(d) {
    return !!(d && Number.isInteger(d.v) && d.v > 0 && typeof d.aid === 'string' && Array.isArray(d.ids) &&
      d.g && Array.isArray(d.g.players) && d.g.cfg && Array.isArray(d.log) && Array.isArray(d.undo));
  }

  /* ---------- 베팅 선택지 ---------- */

  function options(g, pid) {
    const h = g.hand, p = pl(g, pid);
    if (!h || h.ph !== 'bet' || h.turn !== pid || !p || h.st[pid] !== 'in') return null;
    const cfg = g.cfg, chips = p.chips;
    const rb = h.rb[pid] || 0, ca = Math.max(0, h.bet - rb), pot = potTotal(h);
    const responders = h.ps.filter(q => q !== pid && h.st[q] === 'in').length;
    const capped = cfg.cap > 0 && (h.rz[pid] || 0) >= cfg.cap;
    const canRaise = responders > 0 && chips > ca && !capped;
    const mk = (k, want) => ({ k, put: Math.min(want, chips), allin: want >= chips });
    const potBet = (k, f) => mk(k, ca + Math.max(cfg.ping, roundU((pot + ca) * f, cfg)));
    const list = [{ k: 'die', put: 0, allin: false }];
    list.push(ca === 0 ? { k: 'check', put: 0, allin: false } : mk('call', ca));
    if (canRaise) {
      if (h.bet === 0) list.push(mk('ping', cfg.ping));
      if (ca > 0) list.push(mk('ddadang', 2 * ca));
      if (cfg.quarter) list.push(potBet('quarter', 0.25));
      list.push(potBet('half', 0.5));
      if (cfg.full) list.push(potBet('full', 1));
      list.push({ k: 'allin', put: chips, allin: true });
      list.push({ k: 'custom', min: Math.min(ca + cfg.ping, chips), max: chips, put: null, allin: false });
    }
    return { ca, pot, chips, rb, capped, canRaise, list };
  }

  /* ---------- 판돈 나누기 ---------- */

  function pots(h) {
    const alive = h.ps.filter(q => h.st[q] !== 'fold');
    const levels = Array.from(new Set(alive.map(q => h.c[q] || 0))).sort((a, b) => a - b);
    const out = [];
    let prev = 0;
    for (const L of levels) {
      let amt = 0;
      for (const q of h.ps) { const c = h.c[q] || 0; amt += Math.min(c, L) - Math.min(c, prev); }
      const elig = alive.filter(q => (h.c[q] || 0) >= L);
      if (amt > 0) out.push({ amt, elig });
      prev = L;
    }
    let extra = 0;
    for (const q of h.ps) extra += Math.max(0, (h.c[q] || 0) - prev);
    if (extra > 0) {
      if (out.length) out[out.length - 1].amt += extra;
      else out.push({ amt: extra, elig: alive.slice() });
    }
    return out;
  }

  function settle(g, winnersPerPot, L) {
    const h = g.hand;
    const ps = pots(h);
    const gain = {};
    const res = ps.map((pt, i) => {
      let w = pt.elig.length === 1 ? pt.elig.slice() : (winnersPerPot[i] || []);
      w = h.ps.filter(q => w.includes(q));
      if (!w.length || w.some(q => !pt.elig.includes(q))) throw fail('판돈마다 승자를 골라주세요');
      const share = Math.floor(pt.amt / w.length);
      let rem = pt.amt - share * w.length;
      const got = {};
      for (const q of w) {
        const x = share + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        got[q] = x;
        gain[q] = (gain[q] || 0) + x;
      }
      return { amt: pt.amt, elig: pt.elig, win: w, got };
    });
    for (const q of Object.keys(gain)) { const p = pl(g, q); if (p) p.chips += gain[q]; }
    h.ph = 'done';
    h.turn = null;
    h.res = { pots: res, gain };
    const parts = Object.keys(gain).map(q => nm(g, q) + ' +' + fmt(gain[q]));
    L.push(h.no + '번째 판 끝. ' + parts.join(', '));
  }

  /* ---------- 진행 ---------- */

  function nextFrom(order, from, pred) {
    const n = order.length, i0 = order.indexOf(from);
    for (let i = 1; i <= n; i++) { const q = order[(i0 + i) % n]; if (pred(q)) return q; }
    return null;
  }

  function endRound(g, L) {
    const h = g.hand;
    h.turn = null;
    const act = h.ps.filter(q => h.st[q] === 'in');
    const last = h.r >= rounds(g.cfg) - 1;
    if (last || act.length <= 1) {
      h.ph = 'show';
      L.push(last ? roundName(g.cfg, h.r) + ' 베팅 끝. 승자를 골라주세요'
        : '더 걸 수 있는 사람이 없습니다. 남은 카드를 모두 돌리고 승자를 골라주세요');
    } else {
      h.r += 1;
      h.ph = 'first';
      h.rb = {}; h.bet = 0; h.acted = {}; h.rz = {}; h.boss = null;
      L.push(roundName(g.cfg, h.r - 1) + ' 베팅 끝. ' + roundName(g.cfg, h.r) + ' 선을 골라주세요');
    }
  }

  function advance(g, pid, L) {
    const h = g.hand;
    const alive = h.ps.filter(q => h.st[q] !== 'fold');
    if (alive.length === 1) {
      L.push('모두 다이. ' + nm(g, alive[0]) + '님이 판돈을 가져갑니다');
      settle(g, [], L);
      return;
    }
    const act = h.ps.filter(q => h.st[q] === 'in');
    const pend = act.filter(q => !h.acted[q] || (h.rb[q] || 0) < h.bet);
    if (!pend.length) { endRound(g, L); return; }
    h.turn = nextFrom(h.ps, pid, q => pend.includes(q));
  }

  /* ---------- 입력 처리 ---------- */

  function viaNote(g, a, subject) {
    if (!a.by || a.by === subject) return '';
    return ' (' + (pl(g, a.by) ? nm(g, a.by) + '님이' : '관전 기기에서') + ' 대신 입력)';
  }

  const H = {};

  H.add = function (g, a, L) {
    if (g.players.length >= MAX_PLAYERS) throw fail('자리는 최대 ' + MAX_PLAYERS + '개입니다');
    if (!a.p || pl(g, a.p)) throw fail('이미 있는 자리입니다');
    const name = cleanName(a.name);
    if (!name) throw fail('이름을 입력해 주세요');
    if (g.players.some(p => p.name === name)) throw fail('같은 이름이 이미 있습니다. 다른 이름을 써주세요');
    g.players.push({ id: a.p, name, chips: g.cfg.start, buy: g.cfg.start, out: false });
    L.push(name + '님 참가 (칩 ' + fmt(g.cfg.start) + ')' + (live(g) ? '. 다음 판부터 참여' : ''));
  };

  H.rename = function (g, a, L) {
    const p = pl(g, a.p);
    if (!p) throw fail('자리를 찾을 수 없습니다');
    const name = cleanName(a.name);
    if (!name) throw fail('이름을 입력해 주세요');
    if (name === p.name) throw fail('이름이 그대로입니다');
    if (g.players.some(q => q.name === name)) throw fail('같은 이름이 이미 있습니다');
    L.push(p.name + ' → ' + name + ' 이름 변경');
    p.name = name;
  };

  H.move = function (g, a, L) {
    if (live(g)) throw fail('자리 순서는 판이 끝난 뒤에 바꿀 수 있습니다');
    const i = g.players.findIndex(p => p.id === a.p);
    const j = i + (a.d > 0 ? 1 : -1);
    if (i < 0 || j < 0 || j >= g.players.length) throw fail('더 옮길 수 없습니다');
    const t = g.players[i]; g.players[i] = g.players[j]; g.players[j] = t;
    L.push(t.name + '님 자리를 ' + (j + 1) + '번으로 옮김');
  };

  H.out = function (g, a, L) {
    const p = pl(g, a.p);
    if (!p) throw fail('자리를 찾을 수 없습니다');
    if (p.out === !!a.v) throw fail('이미 반영되어 있습니다');
    p.out = !!a.v;
    L.push(p.name + (p.out ? '님 쉬기 (다음 판부터 빠짐)' : '님 복귀 (다음 판부터 참여)'));
  };

  H.remove = function (g, a, L) {
    const p = pl(g, a.p);
    if (!p) throw fail('자리를 찾을 수 없습니다');
    if (g.hand && g.hand.ph !== 'done' && g.hand.ps.includes(a.p)) throw fail('이번 판에 참여 중인 자리는 판이 끝난 뒤에 지울 수 있습니다');
    g.players = g.players.filter(q => q.id !== a.p);
    if (g.hand && g.hand.ph === 'done' && g.hand.ps.includes(a.p)) g.hand = null;
    L.push(p.name + '님 자리 삭제 (칩 ' + fmt(p.chips) + ', 충전 ' + fmt(p.buy) + ')');
  };

  H.buy = function (g, a, L) {
    const p = pl(g, a.p), x = int(a.x);
    if (!p) throw fail('자리를 찾을 수 없습니다');
    if (!(x >= 1 && x <= 1e9)) throw fail('충전할 칩을 1 이상으로 입력해 주세요');
    if (inLiveHand(g, a.p)) throw fail('이번 판이 끝난 뒤에 충전할 수 있습니다');
    p.chips += x; p.buy += x;
    L.push(p.name + '님 ' + fmt(x) + '칩 충전 (총 충전 ' + fmt(p.buy) + ')' + viaNote(g, a, a.p));
  };

  H.give = function (g, a, L) {
    const f = pl(g, a.p), t = pl(g, a.to), x = int(a.x);
    if (!f || !t || f === t) throw fail('보내는 사람과 받는 사람을 확인해 주세요');
    if (!(x >= 1)) throw fail('보낼 칩을 1 이상으로 입력해 주세요');
    if (x > f.chips) throw fail(f.name + '님 칩이 부족합니다');
    if (inLiveHand(g, f.id) || inLiveHand(g, t.id)) throw fail('이번 판이 끝난 뒤에 보낼 수 있습니다');
    f.chips -= x; t.chips += x;
    L.push(f.name + ' → ' + t.name + ' ' + fmt(x) + '칩 보냄' + viaNote(g, a, a.p));
  };

  function cfgText(c) {
    return '앤티 ' + fmt(c.ante) + ', 삥 ' + fmt(c.ping) + ', 단위 ' + fmt(c.unit) +
      ', 레이즈 ' + (c.cap ? '1인당 ' + c.cap + '회' : '제한 없음') + ', 첫 베팅 ' + c.first + '구' +
      (c.quarter ? '' : ', 쿼터 끔') + (c.full ? ', 풀 켬' : '');
  }

  H.cfg = function (g, a, L) {
    const c = checkCfg(a.cfg || g.cfg);
    const cfgChanged = JSON.stringify(c) !== JSON.stringify(g.cfg);
    const title = typeof a.title === 'string' ? a.title.replace(/\s+/g, ' ').trim().slice(0, 20) : '';
    const titleChanged = !!title && title !== g.title;
    if (!cfgChanged && !titleChanged) throw fail('바뀐 설정이 없습니다');
    if (cfgChanged && live(g)) throw fail('게임 설정은 판이 끝난 뒤에 바꿀 수 있습니다');
    if (cfgChanged) { g.cfg = c; L.push('설정 변경: ' + cfgText(c)); }
    if (titleChanged) { g.title = title; L.push('테이블 이름 변경: ' + title); }
  };

  H.start = function (g, a, L) {
    if (live(g)) throw fail('진행 중인 판이 있습니다');
    if (a.hn !== g.handNo + 1) throw fail('이미 새 판이 시작됐습니다');
    const ps = g.players.filter(p => !p.out && p.chips > 0).map(p => p.id);
    if (ps.length < 2) throw fail('칩이 있는 참여자가 2명 이상 있어야 시작할 수 있습니다');
    const h = {
      no: g.handNo + 1, ph: 'first', r: 0, ps, st: {}, c: {}, rb: {}, acted: {}, rz: {},
      bet: 0, turn: null, boss: null, last: null, res: null
    };
    let ante = 0;
    for (const id of ps) {
      const p = pl(g, id), x = Math.min(g.cfg.ante, p.chips);
      p.chips -= x; h.c[id] = x; ante += x;
      h.st[id] = p.chips === 0 ? 'allin' : 'in';
    }
    g.handNo = h.no;
    g.hand = h;
    L.push(h.no + '번째 판 시작. ' + ps.length + '명, 앤티 ' + fmt(g.cfg.ante) + ' (판돈 ' + fmt(ante) + ')');
    if (ps.filter(q => h.st[q] === 'in').length <= 1) {
      h.ph = 'show';
      L.push('앤티로 올인한 사람이 있어 바로 승자를 고릅니다');
    } else {
      L.push(roundName(g.cfg, 0) + ' 선을 골라주세요');
    }
  };

  H.boss = function (g, a, L) {
    const h = g.hand;
    if (!h || h.ph !== 'first' || a.hn !== h.no || a.r !== h.r) throw fail('지금은 선을 고를 수 없습니다');
    if (h.st[a.p] !== 'in') throw fail('베팅할 수 있는 사람 중에서 골라주세요');
    h.boss = a.p; h.turn = a.p; h.ph = 'bet';
    h.rb = {}; h.bet = 0; h.acted = {}; h.rz = {};
    L.push(roundName(g.cfg, h.r) + ' 선: ' + nm(g, a.p));
  };

  H.bet = function (g, a, L) {
    const h = g.hand;
    if (!h || h.ph !== 'bet' || a.hn !== h.no || a.r !== h.r) throw fail('지금은 베팅할 수 없습니다');
    if (h.turn !== a.p) throw fail(nm(g, a.p) + '님 차례가 아닙니다');
    const op = options(g, a.p);
    if (!op) throw fail('지금은 베팅할 수 없습니다');
    const o = op.list.find(x => x.k === a.k);
    if (!o) throw fail('지금은 ' + (KIND[a.k] || '그 베팅') + '을(를) 할 수 없습니다');
    let put = o.put;
    if (a.k === 'custom') {
      put = int(a.put);
      if (!(put >= o.min && put <= o.max)) throw fail(fmt(o.min) + '부터 ' + fmt(o.max) + ' 사이로 입력해 주세요');
    }
    if (int(a.put) !== put) throw fail('금액이 바뀌었습니다. 다시 골라주세요');
    const p = pl(g, a.p);
    const before = h.bet;
    if (a.k === 'die') {
      h.st[a.p] = 'fold';
    } else if (put > 0) {
      p.chips -= put;
      h.rb[a.p] = (h.rb[a.p] || 0) + put;
      h.c[a.p] = (h.c[a.p] || 0) + put;
      if (p.chips === 0) h.st[a.p] = 'allin';
      if (h.rb[a.p] > h.bet) {
        h.bet = h.rb[a.p];
        h.acted = {};
        h.rz[a.p] = (h.rz[a.p] || 0) + 1;
      }
    }
    h.acted[a.p] = true;
    h.last = { p: a.p, k: a.k, put, r: h.r };
    let word = KIND[a.k];
    if (a.k === 'custom') word = h.bet > before ? '레이즈' : '콜';
    let m = nm(g, a.p) + ' ' + word + (put > 0 ? ' ' + fmt(put) : '');
    if (h.st[a.p] === 'allin' && a.k !== 'allin') m += ' (올인)';
    L.push(m + viaNote(g, a, a.p));
    advance(g, a.p, L);
  };

  H.win = function (g, a, L) {
    const h = g.hand;
    if (!h || h.ph !== 'show' || a.hn !== h.no) throw fail('지금은 승자를 고를 수 없습니다');
    if (!Array.isArray(a.w)) throw fail('승자를 골라주세요');
    settle(g, a.w, L);
  };

  H.cancel = function (g, a, L) {
    const h = g.hand;
    if (!h || h.ph === 'done' || a.hn !== h.no) throw fail('무효로 할 판이 없습니다');
    for (const id of h.ps) { const p = pl(g, id); if (p) p.chips += h.c[id] || 0; }
    g.hand = null;
    g.handNo = h.no - 1;
    L.push(h.no + '번째 판 무효. 건 칩을 모두 돌려줌');
  };

  // 자리와 설정은 두고 칩, 충전 합계, 판 번호를 처음으로 되돌린다. 되돌리기로 복구할 수 있다.
  H.reset = function (g, a, L) {
    const ph = g.hand ? g.hand.ph : null;
    if (a.hn !== g.handNo || (a.ph || null) !== ph) throw fail('테이블 상황이 바뀌었습니다. 다시 확인해 주세요');
    const s = g.cfg.start;
    for (const p of g.players) { p.chips = s; p.buy = s; }
    g.hand = null;
    g.handNo = 0;
    L.push('테이블 초기화. 모두 시작 칩 ' + fmt(s) + '부터 다시 시작');
  };

  /* ---------- 문서에 입력 적용 ---------- */

  function apply(doc, a) {
    if (!a || typeof a.id !== 'string' || !a.id) throw fail('잘못된 입력입니다');
    if (doc.ids.includes(a.id)) throw fail('이미 반영된 입력입니다');
    const ts = Number(a.ts) || 0;
    const L = [];
    let g, undo = doc.undo.slice();
    if (a.t === 'undo') {
      const top = undo[undo.length - 1];
      if (!top || top.aid !== a.target) throw fail('되돌릴 입력이 바뀌었습니다. 다시 확인해 주세요');
      g = clone(top.g);
      undo.pop();
      L.push('되돌리기: ' + top.label);
    } else {
      const fn = H[a.t];
      if (!fn) throw fail('알 수 없는 입력입니다');
      g = clone(doc.g);
      fn(g, a, L);
      undo.push({ aid: a.id, label: L[0] || KIND[a.t] || a.t, g: doc.g });
      if (undo.length > UNDO_MAX) undo = undo.slice(-UNDO_MAX);
    }
    let log = doc.log.concat(L.map(m => ({ t: ts, m, b: a.by || null })));
    if (log.length > LOG_MAX) log = log.slice(-LOG_MAX);
    return { v: doc.v + 1, aid: a.id, ids: doc.ids.concat([a.id]).slice(-IDS_MAX), ts, g, log, undo };
  }

  /* ---------- 정산 ---------- */

  function settlement(g) {
    const rows = g.players.map(p => ({ id: p.id, name: p.name, chips: p.chips, buy: p.buy, net: p.chips - p.buy }));
    const inPot = live(g) ? potTotal(g.hand) : 0;
    const totalChips = rows.reduce((s, r) => s + r.chips, 0);
    const totalBuy = rows.reduce((s, r) => s + r.buy, 0);
    const cred = rows.filter(r => r.net > 0).map(r => ({ id: r.id, left: r.net })).sort((a, b) => b.left - a.left);
    const debt = rows.filter(r => r.net < 0).map(r => ({ id: r.id, left: -r.net })).sort((a, b) => b.left - a.left);
    const transfers = [];
    let i = 0, j = 0;
    while (i < debt.length && j < cred.length) {
      const x = Math.min(debt[i].left, cred[j].left);
      transfers.push({ from: debt[i].id, to: cred[j].id, x });
      debt[i].left -= x; cred[j].left -= x;
      if (!debt[i].left) i++;
      if (!cred[j].left) j++;
    }
    return { rows, transfers, inPot, totalChips, totalBuy };
  }

  const API = {
    DEF, KIND, MAX_PLAYERS, fail, fmt, clone, rounds, roundName, pl, nm, potTotal, live, inLiveHand,
    cleanName, checkCfg, cfgText, newDoc, validDoc, options, pots, apply, settlement
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.SP7 = API;
})(typeof self !== 'undefined' ? self : this);
