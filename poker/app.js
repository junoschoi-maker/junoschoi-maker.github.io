/* 세븐포커 칩 화면 */
(function () {
  'use strict';
  const E = window.SP7, N = window.SP7NET;
  const app = document.getElementById('app');
  const sheetEl = document.getElementById('sheet');
  const toastEl = document.getElementById('toast');
  const fmt = E.fmt;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BASE = location.origin + location.pathname + location.search;
  const ICON_MENU = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  const S = {
    code: null, sync: null, doc: null, me: null,
    net: { up: [], total: 2 }, peers: {}, onlineKey: '',
    proxy: null, sel: null, sheet: null,
    lost: false, lostT: 0, lastPot: -1, wake: null, wakeOn: false
  };

  /* ---------- 공통 ---------- */

  function supported() {
    return !!(window.crypto && crypto.subtle && window.mqtt && window.fflate && window.TextEncoder && window.SP7NET);
  }
  function val(id) { const el = document.getElementById(id); return el ? el.value : ''; }
  function hm(t) { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function myPid() { return S.me && S.doc && E.pl(S.doc.g, S.me) ? S.me : null; }
  function nm(id) { return E.nm(S.doc.g, id); }
  let toastT = 0;
  function toast(m) {
    toastEl.textContent = m;
    toastEl.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.classList.remove('show'), 3400);
  }
  function setMe(v) { S.me = v; N.store('sp7:me:' + S.code, v); }

  function send(a) {
    if (!S.sync) return false;
    try {
      S.sync.submit(Object.assign({ id: N.randId(12), ts: Date.now(), by: myPid() }, a));
      return true;
    } catch (e) {
      toast(e && e.user ? e.message : '처리하지 못했습니다. 다시 시도해 주세요');
      if (!(e && e.user)) console.error(e);
      return false;
    }
  }

  /* ---------- 칩 탑 ---------- */

  const CHIP = ['#e8b64e', '#d0483d', '#3b72c8', '#f4ecd9', '#232323', '#2aa198'];
  const SIDE = ['#b88a2e', '#9a3128', '#284f8f', '#c6bba3', '#050505', '#1c7069'];
  function chipCount(pot, cfg) {
    if (!(pot > 0)) return 0;
    const base = Math.max(1, cfg.ante || cfg.ping);
    return Math.max(1, Math.min(14, 1 + Math.floor(Math.log2(pot / base + 1) * 1.7)));
  }
  function tower(n, drop) {
    let s = '<svg class="tower" viewBox="0 0 100 124" aria-hidden="true"><ellipse cx="50" cy="114" rx="42" ry="9" fill="rgba(0,0,0,.3)"/>';
    if (!n) s += '<ellipse cx="50" cy="102" rx="34" ry="10" fill="none" stroke="rgba(244,236,217,.35)" stroke-width="2" stroke-dasharray="5 6"/>';
    for (let i = 0; i < n; i++) {
      const c = i % 6, y = 104 - i * 7, x = 50 + ((i * 3) % 5) - 2;
      const stripe = c === 3 ? 'rgba(11,58,42,.55)' : 'rgba(255,255,255,.82)';
      s += '<g' + (drop && i === n - 1 ? ' class="drop"' : '') + '>' +
        '<ellipse cx="' + x + '" cy="' + (y + 3) + '" rx="34" ry="10" fill="' + SIDE[c] + '"/>' +
        '<rect x="' + (x - 34) + '" y="' + (y - 3) + '" width="68" height="6" fill="' + SIDE[c] + '"/>' +
        '<ellipse cx="' + x + '" cy="' + (y - 3) + '" rx="34" ry="10" fill="' + CHIP[c] + '"/>' +
        '<ellipse cx="' + x + '" cy="' + (y - 3) + '" rx="27" ry="7.6" fill="none" stroke="' + stripe + '" stroke-width="3.2" stroke-dasharray="6 7"/></g>';
    }
    return s + '</svg>';
  }

  /* ---------- 라우팅 ---------- */

  function route() {
    const code = N.normCode(location.hash.replace(/^#/, ''));
    if (N.validCode(code)) { if (code !== S.code) enter(code); }
    else { leave(); renderHome(); }
  }

  function enter(code, doc) {
    leave();
    S.code = code;
    S.me = N.read('sp7:me:' + code);
    S.doc = null; S.proxy = null; S.sel = null; S.lost = false; S.lastPot = -1;
    S.net = { up: [], total: 2 }; S.peers = {}; S.onlineKey = '';
    S.sync = new N.Sync(code, { onDoc, onNet, onPeers, onNotice: toast, me: () => myPid() });
    render();
    S.sync.start(doc).catch(err => { console.error(err); toast('연결 준비에 실패했습니다. 새로고침해 주세요'); });
    clearTimeout(S.lostT);
    S.lostT = setTimeout(() => { if (!S.doc && S.code === code) { S.lost = true; render(); } }, 12000);
  }

  function leave() {
    if (S.sync) S.sync.stop();
    S.sync = null; S.code = null; S.doc = null;
    clearTimeout(S.lostT);
    closeSheet();
    document.title = '세븐포커 칩';
  }

  function remember(code, title) {
    let r = N.read('sp7:rooms') || [];
    if (r[0] && r[0].code === code && r[0].title === title) return;
    r = r.filter(x => x.code !== code);
    r.unshift({ code, title, t: Date.now() });
    N.store('sp7:rooms', r.slice(0, 8));
  }

  /* ---------- 동기화 이벤트 ---------- */

  function onDoc(doc, src) {
    const prev = S.doc && S.doc.g.hand;
    const prevTurn = prev && prev.ph === 'bet' ? prev.turn : null;
    S.doc = doc; S.lost = false;
    remember(S.code, doc.g.title);
    if (S.me && S.me !== 'watch' && !E.pl(doc.g, S.me)) setMe(null);
    const h = doc.g.hand;
    const turn = h && h.ph === 'bet' ? h.turn : null;
    if (S.proxy && S.proxy !== turn) S.proxy = null;
    if (turn && turn === S.me && prevTurn !== turn && src !== 'local') {
      try { if (navigator.vibrate) navigator.vibrate([80, 60, 80]); } catch (e) { /* 진동 미지원 */ }
    }
    document.title = (turn && turn === S.me ? '내 차례 | ' : '') + doc.g.title;
    if (S.sheet && S.sheet.type === 'custom' && (!h || h.ph !== 'bet' || h.turn !== S.sheet.params.p)) closeSheet();
    render();
    refreshSheet();
  }

  function onNet(n) {
    const same = n.up.join() === S.net.up.join() && n.total === S.net.total && n.pend === S.net.pend;
    S.net = n;
    if (!same) render();
  }

  function onlineSet() {
    const now = Date.now(), set = new Set();
    for (const k of Object.keys(S.peers)) if (S.peers[k].p && now - S.peers[k].t < 60000) set.add(S.peers[k].p);
    return set;
  }

  function onPeers(p) {
    S.peers = p;
    const key = Array.from(onlineSet()).sort().join();
    if (key !== S.onlineKey) { S.onlineKey = key; render(); }
  }

  /* ---------- 화면 ---------- */

  function render() {
    if (!S.code) return;
    if (!S.doc) return renderLoading();
    if (!myPid() && S.me !== 'watch') return renderJoin();
    renderTable();
  }

  function ledClass() { const u = S.net.up.length; return u === 0 ? '' : u < S.net.total ? 'half' : 'ok'; }
  function netText() { const u = S.net.up.length; return u === 0 ? '연결 중' : '연결됨' + (u < S.net.total ? ' (' + S.net.up.join(', ') + ')' : ''); }

  function topbar(g, joining) {
    const pend = S.sync && S.sync.pending();
    return '<header class="top"><button class="ttl" data-act="' + (joining ? 'menu' : 'invite') + '"><b>' + esc(g.title) + '</b>' +
      '<small><i class="led ' + ledClass() + '"></i>' + esc(netText()) + (pend ? ' | 보내는 중' : '') +
      (S.me === 'watch' ? ' | 구경 중' : '') + '</small></button>' +
      (joining ? '' : '<button class="pill" data-act="invite">초대</button>') +
      '<button class="icon" data-act="menu" aria-label="메뉴">' + ICON_MENU + '</button></header>';
  }

  function ruleFields(c, x) {
    return '<div class="g2"><label class="fld"><span>반올림 단위</span><input id="' + x + '-unit" type="number" inputmode="numeric" min="1" value="' + c.unit + '"></label>' +
      '<label class="fld"><span>첫 베팅</span><select id="' + x + '-first"><option value="3"' + (c.first === 3 ? ' selected' : '') + '>3구부터 (5번 베팅)</option>' +
      '<option value="4"' + (c.first === 4 ? ' selected' : '') + '>4구부터 (4번 베팅)</option></select></label></div>' +
      '<label class="fld"><span>한 라운드 1인당 레이즈</span><select id="' + x + '-cap">' +
      [0, 1, 2, 3].map(n => '<option value="' + n + '"' + (c.cap === n ? ' selected' : '') + '>' + (n ? n + '회까지' : '제한 없음') + '</option>').join('') + '</select></label>' +
      '<label class="chk"><input type="checkbox" id="' + x + '-quarter"' + (c.quarter ? ' checked' : '') + '> 쿼터 버튼 사용</label>' +
      '<label class="chk"><input type="checkbox" id="' + x + '-full"' + (c.full ? ' checked' : '') + '> 풀 버튼 사용 (판돈만큼 레이즈)</label>';
  }
  function readRules(x, base) {
    const v = id => document.getElementById(x + '-' + id);
    return Object.assign({}, base, {
      unit: +v('unit').value, first: +v('first').value, cap: +v('cap').value,
      quarter: v('quarter').checked, full: v('full').checked
    });
  }

  function renderHome() {
    document.title = '세븐포커 칩';
    const saved = N.read('sp7:cfg') || {};
    if (!saved.cfgv) delete saved.first;
    const c = Object.assign({}, E.DEF, saved);
    const name = N.read('sp7:name') || '';
    const rooms = N.read('sp7:rooms') || [];
    app.innerHTML =
      '<header class="hero">' + tower(6, false) + '<div><h1>세븐포커 칩</h1><p>카드는 테이블에서 치고, 칩은 각자 휴대폰으로 주고받습니다. 링크를 받은 친구는 설치나 로그인 없이 같은 테이블에 들어옵니다.</p></div></header>' +
      '<form class="card" id="createForm"><h2>새 테이블 만들기</h2>' +
      '<label class="fld"><span>내 이름</span><input id="c-name" maxlength="10" autocomplete="nickname" value="' + esc(name) + '" placeholder="예: 준호"></label>' +
      '<label class="fld"><span>테이블 이름 (선택)</span><input id="c-title" maxlength="20" placeholder="예: 금요일 포커"></label>' +
      '<div class="g3"><label class="fld"><span>시작 칩</span><input id="c-start" type="number" inputmode="numeric" min="1" value="' + c.start + '"></label>' +
      '<label class="fld"><span>앤티</span><input id="c-ante" type="number" inputmode="numeric" min="0" value="' + c.ante + '"></label>' +
      '<label class="fld"><span>삥</span><input id="c-ping" type="number" inputmode="numeric" min="1" value="' + c.ping + '"></label></div>' +
      '<details class="more"><summary>세부 규칙 <small style="font-weight:500">반올림, 레이즈 제한, 쿼터, 풀</small></summary>' + ruleFields(c, 'c') + '</details>' +
      '<button class="big primary" type="submit">테이블 만들기</button></form>' +
      '<section class="card"><h2>코드로 들어가기</h2><form class="row" id="codeForm"><input class="inp" id="j-code" placeholder="XXXX-XXXX-XXXX" autocapitalize="characters" autocomplete="off" spellcheck="false"><button class="primary" type="submit">들어가기</button></form>' +
      (rooms.length ? '<h3>최근 테이블</h3><ul class="rooms">' + rooms.map(r => '<li><a href="#' + esc(r.code) + '"><span>' + esc(r.title || '테이블') + '</span><small>' + esc(N.fmtCode(r.code)) + '</small></a></li>').join('') + '</ul>' : '') +
      '</section>' +
      '<p class="foot">칩 정보는 공개 MQTT 서버(EMQX, Mosquitto)를 거쳐 오가며, 방 코드로 암호화되어 서버에서는 내용을 볼 수 없습니다. 링크를 아는 사람은 누구나 테이블에 들어올 수 있으니 함께 치는 친구에게만 보내주세요.</p>';
    bindForms();
  }

  function renderLoading() {
    document.title = '세븐포커 칩';
    app.innerHTML = S.lost
      ? '<div class="center"><div><h2>테이블을 찾지 못했습니다</h2><p class="hint">링크가 정확한지, 인터넷이 연결되어 있는지 확인해 주세요. 테이블에 있던 사람이 다시 접속하면 불러옵니다.</p>' +
        '<div class="btnrow" style="margin-top:16px"><button data-act="retry">다시 시도</button><button data-act="home">처음으로</button></div></div></div>'
      : '<div class="center"><div><div class="spin"></div><p>테이블을 불러오는 중입니다</p><p class="hint">' + esc(netText()) + '</p></div></div>';
  }

  function renderJoin() {
    const g = S.doc.g;
    const name = N.read('sp7:name') || '';
    app.innerHTML = topbar(g, true) +
      '<form class="card" id="joinForm"><h2>' + esc(g.title) + ' 참가</h2>' +
      '<p class="hint" style="margin-top:-6px">시작 칩 ' + fmt(g.cfg.start) + ' | ' + esc(E.cfgText(g.cfg)) + '</p>' +
      '<label class="fld"><span>내 이름</span><input id="j-name" maxlength="10" value="' + esc(name) + '" placeholder="예: 민수" autocomplete="nickname"></label>' +
      '<button class="big primary" type="submit">참가하기</button></form>' +
      (g.players.length ? '<section class="card"><h2>이미 자리가 있다면</h2><p class="hint" style="margin-top:-6px">다른 기기로 다시 들어왔다면 내 이름을 누르세요</p><div class="seatpick">' +
        g.players.map(p => '<button data-act="claim" data-p="' + esc(p.id) + '">' + esc(p.name) + '<small>' + fmt(p.chips) + '</small></button>').join('') + '</div></section>' : '') +
      '<section class="card"><button class="big ghost" data-act="watch">구경만 하기</button><p class="hint">구경하는 기기에서도 선 고르기, 대신 입력, 승자 고르기를 할 수 있습니다</p></section><div class="spacer"></div>';
    bindForms();
  }

  function lastWord(l) {
    const w = l.k === 'custom' ? '베팅' : E.KIND[l.k];
    return w + (l.put ? ' ' + fmt(l.put) : '');
  }

  function potBox(g, h) {
    const livePot = !!(h && h.ph !== 'done');
    const pot = h ? E.potTotal(h) : 0;
    const shown = livePot ? pot : 0;
    const drop = livePot && S.lastPot >= 0 && pot > S.lastPot;
    S.lastPot = shown;
    let meta = '', sub = '';
    if (!h) {
      meta = '<span class="chip">' + (g.handNo + 1) + '번째 판 준비</span>';
      sub = '앤티 <b class="n">' + fmt(g.cfg.ante) + '</b> | 삥 <b class="n">' + fmt(g.cfg.ping) + '</b>';
    } else if (h.ph === 'done') {
      meta = '<span class="chip">' + h.no + '번째 판 끝</span>';
      sub = '지난 판돈 <b class="n">' + fmt(pot) + '</b>';
    } else {
      meta = '<span class="chip">' + h.no + '번째 판</span><span class="chip gold">' + E.roundName(g.cfg, h.r) + '</span>';
      if (h.ph === 'first') sub = '선을 고르는 중';
      else if (h.ph === 'bet') {
        sub = h.bet ? '현재 베팅 <b class="n">' + fmt(h.bet) + '</b>' : '아직 건 사람 없음';
        if (h.last && h.last.r === h.r) sub += ' | 방금 ' + esc(nm(h.last.p)) + ' ' + esc(lastWord(h.last));
      } else sub = '승자를 고르는 중';
    }
    return '<section class="potbox">' + tower(chipCount(shown, g.cfg), drop) +
      '<div><div class="meta">' + meta + '</div><div class="potlabel">판돈</div><div class="potnum">' + fmt(shown) + '</div><div class="potsub">' + sub + '</div></div></section>';
  }

  function seatRow(p, i, g, h, online) {
    const me = p.id === S.me;
    const tags = [];
    let cls = 'seat', right = '';
    if (me) { cls += ' me'; tags.push('<em class="tg me">나</em>'); }
    if (h && h.ps.includes(p.id)) {
      const st = h.st[p.id];
      if (h.ph === 'bet' && h.boss === p.id) tags.push('<em class="tg boss">선</em>');
      if (h.ph === 'bet' && h.turn === p.id) { cls += ' turn'; tags.push('<em class="tg turn">차례</em>'); }
      if (h.ph !== 'done') {
        if (st === 'fold') { cls += ' fold'; tags.push('<em class="tg">다이</em>'); }
        if (st === 'allin') tags.push('<em class="tg allin">올인</em>');
      }
      if (h.ph === 'first' || h.ph === 'bet') {
        const rb = h.rb[p.id] || 0;
        if (rb) right = '<small class="rb"><i></i>' + fmt(rb) + '</small>';
      } else if (h.ph === 'show') {
        right = '<small class="rb mute">낸 칩 ' + fmt(h.c[p.id] || 0) + '</small>';
      } else if (h.ph === 'done' && h.res) {
        const net = (h.res.gain[p.id] || 0) - (h.c[p.id] || 0);
        right = '<small class="rb ' + (net > 0 ? 'up' : net < 0 ? 'down' : 'mute') + '">' + (net > 0 ? '+' : '') + fmt(net) + '</small>';
      }
    } else if (h && h.ph !== 'done') tags.push('<em class="tg dim">다음 판부터</em>');
    if (p.out) tags.push('<em class="tg dim">쉬는 중</em>');
    else if (p.chips === 0 && !E.inLiveHand(g, p.id)) tags.push('<em class="tg warn">칩 없음</em>');
    const on = me || online.has(p.id);
    return '<li><button class="' + cls + '" data-act="player" data-p="' + esc(p.id) + '"><span class="no">' + (i + 1) + '</span>' +
      '<span class="who"><b>' + esc(p.name) + '</b>' + (on ? '<i class="on" title="접속 중"></i>' : '') + tags.join('') + '</span>' +
      '<span class="nums"><strong>' + fmt(p.chips) + '</strong>' + right + '</span></button></li>';
  }

  function feed(d) {
    const items = d.log.slice(-3).reverse();
    const u = d.undo[d.undo.length - 1];
    return '<section class="feed"><div class="feedhead"><b>최근 기록</b>' +
      (u ? '<button class="mini warn" data-act="undo">되돌리기</button>' : '') +
      '<button class="mini" data-act="log">전체</button></div><ol>' +
      items.map(x => '<li><time>' + hm(x.t) + '</time><span>' + esc(x.m) + '</span></li>').join('') + '</ol></section>';
  }

  function resultBlock(g, h) {
    if (!h || h.ph !== 'done' || !h.res) return '';
    const rows = Object.keys(h.res.gain).map(q => '<li><span>' + esc(nm(q)) + '</span><span class="n">' + fmt(h.res.gain[q]) + ' 가져감</span></li>').join('');
    return '<div class="result"><b>' + h.no + '번째 판 결과</b><ul>' + rows + '</ul></div>';
  }

  function dockIdle(g, h) {
    const elig = g.players.filter(p => !p.out && p.chips > 0);
    const can = elig.length >= 2;
    const broke = g.players.filter(p => !p.out && p.chips === 0);
    let hint = '';
    if (!can) hint = '칩이 있는 참여자가 2명 이상 있어야 시작할 수 있습니다. 위의 초대 버튼으로 친구를 불러주세요.';
    else if (g.handNo === 0) hint = '베팅 순서는 자리 번호 순서입니다. 실제로 앉은 시계 방향 순서와 다르면 자리를 눌러 옮겨주세요.';
    if (broke.length) hint += (hint ? ' ' : '') + '칩이 없는 사람(' + broke.map(p => esc(p.name)).join(', ') + ')은 자리를 눌러 충전할 수 있습니다.';
    return '<div class="dock">' + resultBlock(g, h) +
      '<div class="dhead"><b>' + (g.handNo + 1) + '번째 판</b><span>' + elig.length + '명 참여 | 앤티 ' + fmt(g.cfg.ante) + '</span></div>' +
      '<button class="big primary" data-act="start"' + (can ? '' : ' disabled') + '>새 판 시작</button>' +
      (hint ? '<p class="hint">' + hint + '</p>' : '') + '</div>';
  }

  function dockBoss(g, h) {
    const can = h.ps.filter(q => h.st[q] === 'in');
    return '<div class="dock"><div class="dhead"><b>' + E.roundName(g.cfg, h.r) + ' 선 고르기</b><span>오픈 카드가 가장 높은 사람을 눌러주세요</span></div>' +
      '<div class="grid">' + can.map(q => '<button class="bt pick" data-act="boss" data-p="' + esc(q) + '"><span>' + esc(nm(q)) + '</span><b>' + fmt(E.pl(g, q).chips) + '</b></button>').join('') + '</div></div>';
  }

  const ORDER = ['die', 'check', 'call', 'ping', 'ddadang', 'quarter', 'half', 'full', 'allin', 'custom'];
  function betBtn(o, p) {
    const label = o.k === 'custom' ? '직접 입력' : E.KIND[o.k];
    const amt = o.k === 'custom' ? fmt(o.min) + '부터' : (o.put ? fmt(o.put) : '');
    return '<button class="bt k-' + o.k + '" data-act="bet" data-k="' + o.k + '" data-put="' + (o.put == null ? '' : o.put) + '" data-p="' + esc(p) + '">' +
      '<span>' + label + '</span>' + (amt ? '<b>' + amt + '</b>' : '') + (o.allin && o.k !== 'allin' ? '<i>올인</i>' : '') + '</button>';
  }

  function dockBet(g, h) {
    const turn = h.turn;
    const mine = turn === S.me;
    const actor = mine || S.proxy === turn ? turn : null;
    const op = E.options(g, turn);
    if (!op) return '<div class="dock"><p class="hint">진행 정보를 확인하는 중입니다</p></div>';
    const callText = op.ca ? '콜 ' + fmt(op.ca) : '앞에서 건 사람 없음';
    if (!actor) {
      return '<div class="dock"><div class="dhead"><b>' + esc(nm(turn)) + '님 차례</b><span>' + callText + '</span></div>' +
        '<button class="big ghost" data-act="proxy" data-p="' + esc(turn) + '">' + esc(nm(turn)) + '님 대신 입력</button>' +
        '<p class="hint">휴대폰이 없거나 자리를 비운 사람 대신 누를 때만 쓰세요</p></div>';
    }
    const btns = ORDER.map(k => op.list.find(o => o.k === k)).filter(Boolean).map(o => betBtn(o, actor)).join('');
    return '<div class="dock ' + (mine ? 'mine' : 'proxy') + '"><div class="dhead"><b>' + (mine ? '내 차례' : esc(nm(turn)) + '님 대신 입력') + '</b>' +
      '<span>' + callText + ' | 남은 칩 ' + fmt(op.chips) + '</span>' + (mine ? '' : '<button class="mini" data-act="proxyoff">취소</button>') + '</div>' +
      (op.capped ? '<p class="hint" style="margin:-4px 2px 8px">이번 라운드 레이즈 횟수를 다 써서 콜 또는 다이만 할 수 있습니다</p>' : '') +
      '<div class="grid">' + btns + '</div></div>';
  }

  function ensureSel(h) {
    const ps = E.pots(h);
    if (!S.sel || S.sel.hn !== h.no || S.sel.w.length !== ps.length) {
      S.sel = { hn: h.no, w: ps.map(pt => pt.elig.length === 1 ? pt.elig.slice() : []), m: ps.map(() => false) };
    }
    return ps;
  }

  function dockShow(g, h) {
    const ps = ensureSel(h);
    const early = h.r < E.rounds(g.cfg) - 1;
    const parts = ps.map((pt, i) => {
      const title = ps.length === 1 ? '판돈' : i === 0 ? '메인 판돈' : ps.length === 2 ? '사이드 판돈' : '사이드 판돈 ' + i;
      const top = '<div class="ph"><b>' + title + '</b><strong>' + fmt(pt.amt) + '</strong>';
      if (pt.elig.length === 1) {
        return '<div class="potsel auto">' + top + '<span>' + esc(nm(pt.elig[0])) + '님만 건 칩이라 돌려받습니다</span></div></div>';
      }
      return '<div class="potsel">' + top + '<span>' + pt.elig.map(q => esc(nm(q))).join(', ') + ' 대결</span></div><div class="wins">' +
        pt.elig.map(q => '<button class="pickw' + (S.sel.w[i].includes(q) ? ' on' : '') + '" data-act="pickw" data-i="' + i + '" data-p="' + esc(q) + '">' + esc(nm(q)) + '</button>').join('') + '</div></div>';
    }).join('');
    const ready = ps.every((pt, i) => S.sel.w[i].length > 0);
    return '<div class="dock"><div class="dhead"><b>승자 고르기</b><span>' + (early ? '남은 카드를 모두 돌린 뒤 골라주세요' : '패를 펼치고 이긴 사람을 골라주세요') + '</span></div>' +
      parts + '<button class="big primary" data-act="win"' + (ready ? '' : ' disabled') + '>판돈 나눠주기</button>' +
      '<p class="hint">비긴 사람이 있으면 여러 명을 고르세요. 판돈을 똑같이 나눕니다.</p></div>';
  }

  function dock(g, h) {
    if (!h || h.ph === 'done') return dockIdle(g, h);
    if (h.ph === 'first') return dockBoss(g, h);
    if (h.ph === 'bet') return dockBet(g, h);
    return dockShow(g, h);
  }

  function renderTable() {
    const d = S.doc, g = d.g, h = g.hand;
    const online = onlineSet();
    app.innerHTML = topbar(g, false) +
      (S.net.up.length ? '' : '<div class="banner">연결이 끊겼습니다. 다시 연결하는 중이라 지금은 입력할 수 없습니다.</div>') +
      potBox(g, h) +
      '<ol class="seats">' + g.players.map((p, i) => seatRow(p, i, g, h, online)).join('') + '</ol>' +
      feed(d) + '<div class="spacer"></div>' + dock(g, h);
  }

  /* ---------- 시트 ---------- */

  function head(title, sub) {
    return '<div class="ph2"><h2>' + title + (sub ? '<small>' + sub + '</small>' : '') + '</h2><button class="icon" data-act="close" aria-label="닫기">' + ICON_X + '</button></div>';
  }

  const SHEETS = {
    menu() {
      const d = S.doc, g = d && d.g, h = g && g.hand;
      const seated = !!(g && (myPid() || S.me === 'watch'));
      const items = [];
      if (seated) {
        items.push(['settle', '정산', '손익과 주고받을 칩']);
        items.push(['addseat', '자리 추가', '휴대폰 없는 사람 자리 만들기']);
        items.push(['settings', '게임 설정', E.cfgText(g.cfg)]);
        items.push(['log', '전체 기록', d.log.length + '개']);
      }
      items.push(['help', '베팅 계산 방법', '삥, 따당, 쿼터, 하프 등']);
      if (seated && 'wakeLock' in navigator) items.push(['wake', S.wakeOn ? '화면 꺼짐 방지 끄기' : '화면 꺼짐 방지 켜기', '게임 중 화면이 꺼지지 않게 합니다']);
      if (g) items.push(['switch', '내 자리 바꾸기', S.me === 'watch' ? '지금은 구경 중' : '다른 자리로 연결하거나 구경하기']);
      if (seated && h && h.ph !== 'done') items.push(['cancel', '이번 판 무효', '이번 판에 건 칩을 모두 돌려줍니다', 'red']);
      if (seated) items.push(['reset', '테이블 초기화', '자리는 그대로, 모두 칩 ' + fmt(g.cfg.start) + '부터', 'red']);
      items.push(['home', '다른 테이블로', '처음 화면으로 갑니다']);
      return head('메뉴') + '<ul class="menu">' + items.map(([a, t, s, c]) => '<li><button data-act="' + a + '" class="' + (c || '') + '"><span>' + esc(t) + '</span><small>' + esc(s) + '</small></button></li>').join('') + '</ul>';
    },

    invite() {
      const url = BASE + '#' + S.code;
      let qr = '';
      try { const q = window.qrcode(0, 'M'); q.addData(url); q.make(); qr = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); } catch (e) { qr = ''; }
      return head('친구 초대') + (qr ? '<div class="qr">' + qr + '</div>' : '') +
        '<p class="code">' + esc(N.fmtCode(S.code)) + '</p>' +
        '<input class="inp" id="invurl" readonly value="' + esc(url) + '" aria-label="초대 링크">' +
        '<div class="btnrow" style="margin-top:10px"><button data-act="copy">링크 복사</button>' + (navigator.share ? '<button data-act="share">공유하기</button>' : '') + '</div>' +
        '<p class="hint">카메라로 QR을 찍거나 링크를 누르면 바로 들어옵니다. 링크를 아는 사람은 누구나 칩을 움직일 수 있으니 함께 치는 친구에게만 보내주세요.</p>';
    },

    player(prm) {
      const g = S.doc.g, pp = E.pl(g, prm.p);
      if (!pp) return null;
      const i = g.players.indexOf(pp), net = pp.chips - pp.buy, me = pp.id === S.me;
      const lock = E.inLiveHand(g, pp.id), lv = E.live(g);
      const others = g.players.filter(q => q.id !== pp.id);
      const quick = Array.from(new Set([g.cfg.start, Math.round(g.cfg.start / 2), g.cfg.ping * 10])).filter(x => x > 0);
      return head(esc(pp.name) + (me ? ' (나)' : ''), (i + 1) + '번 자리') +
        '<div class="stats"><div><small>지금 칩</small><b>' + fmt(pp.chips) + '</b></div><div><small>충전 합계</small><b>' + fmt(pp.buy) + '</b></div>' +
        '<div><small>손익</small><b class="' + (net > 0 ? 'up' : net < 0 ? 'down' : '') + '">' + (net > 0 ? '+' : '') + fmt(net) + '</b></div></div>' +
        '<div class="sec"><h3>칩 충전</h3>' + (lock ? '<p class="hint">이번 판이 끝난 뒤에 충전할 수 있습니다</p>'
          : '<form class="row" id="buyForm" data-p="' + esc(pp.id) + '"><input class="inp" id="buyx" type="number" inputmode="numeric" min="1" placeholder="충전할 칩"><button class="primary" type="submit">충전</button></form>' +
            '<div class="quick">' + quick.map(x => '<button type="button" data-act="fill" data-t="buyx" data-x="' + x + '">' + fmt(x) + '</button>').join('') + '</div>') + '</div>' +
        '<div class="sec"><h3>칩 보내기</h3>' + (lock || !others.length ? '<p class="hint">' + (lock ? '이번 판이 끝난 뒤에 보낼 수 있습니다' : '받을 사람이 없습니다') + '</p>'
          : '<form id="giveForm" data-p="' + esc(pp.id) + '"><div class="g2"><label class="fld"><span>받는 사람</span><select id="giveto">' + others.map(q => '<option value="' + esc(q.id) + '">' + esc(q.name) + '</option>').join('') + '</select></label>' +
            '<label class="fld"><span>칩</span><input id="givex" type="number" inputmode="numeric" min="1" max="' + pp.chips + '" placeholder="보낼 칩"></label></div>' +
            '<button class="big ghost" type="submit">' + esc(pp.name) + '님 칩 보내기</button></form>') + '</div>' +
        '<div class="sec"><h3>이름 바꾸기</h3><form class="row" id="renameForm" data-p="' + esc(pp.id) + '"><input class="inp" id="rnm" maxlength="10" value="' + esc(pp.name) + '"><button class="ghost" type="submit">변경</button></form></div>' +
        '<div class="sec"><h3>자리</h3><div class="btnrow">' +
          '<button data-act="out" data-p="' + esc(pp.id) + '" data-v="' + (pp.out ? 0 : 1) + '">' + (pp.out ? '다시 참여' : '쉬기') + '</button>' +
          (lv ? '' : '<button data-act="move" data-p="' + esc(pp.id) + '" data-d="-1"' + (i === 0 ? ' disabled' : '') + '>앞 자리로</button><button data-act="move" data-p="' + esc(pp.id) + '" data-d="1"' + (i === g.players.length - 1 ? ' disabled' : '') + '>뒷 자리로</button>') +
          (me ? '' : '<button data-act="claim" data-p="' + esc(pp.id) + '">이 자리를 내 자리로</button>') + '</div>' +
          (lv ? '<p class="hint">자리 순서는 판이 끝난 뒤에 바꿀 수 있습니다</p>' : '<p class="hint">베팅은 자리 번호 순서대로 돌아갑니다</p>') +
          '<button class="big danger" data-act="remove" data-p="' + esc(pp.id) + '" style="margin-top:12px">자리 삭제</button></div>';
    },

    custom(prm) {
      const g = S.doc.g, op = E.options(g, prm.p);
      const o = op && op.list.find(x => x.k === 'custom');
      if (!o) return null;
      const steps = Array.from(new Set([g.cfg.ping, g.cfg.ping * 5, g.cfg.ping * 10])).filter(x => x > 0);
      return head('직접 입력', esc(nm(prm.p))) + '<form id="customForm" data-p="' + esc(prm.p) + '">' +
        '<p class="hint" style="margin-top:0">이번에 낼 칩 전체를 적어주세요. 콜 금액(' + fmt(op.ca) + ')을 포함하며, ' + fmt(o.min) + '부터 ' + fmt(o.max) + '까지 낼 수 있습니다.</p>' +
        '<label class="fld"><span>낼 칩</span><input id="cx" type="number" inputmode="numeric" min="' + o.min + '" max="' + o.max + '" value="' + o.min + '" autofocus></label>' +
        '<div class="quick">' + steps.map(x => '<button type="button" data-act="cadd" data-x="' + x + '">+' + fmt(x) + '</button>').join('') +
        '<button type="button" data-act="fill" data-t="cx" data-x="' + o.min + '">최소</button><button type="button" data-act="fill" data-t="cx" data-x="' + o.max + '">올인</button></div>' +
        '<button class="big primary" type="submit" style="margin-top:14px">걸기</button></form>';
    },

    settle() {
      const g = S.doc.g, st = E.settlement(g);
      const sum = st.totalChips + st.inPot;
      const rows = st.rows.map(r => '<tr><td>' + esc(r.name) + '</td><td class="n">' + fmt(r.buy) + '</td><td class="n">' + fmt(r.chips) + '</td>' +
        '<td class="n ' + (r.net > 0 ? 'up' : r.net < 0 ? 'down' : '') + '">' + (r.net > 0 ? '+' : '') + fmt(r.net) + '</td></tr>').join('');
      const xf = st.transfers.length
        ? '<ul class="xfer">' + st.transfers.map(t => '<li><span>' + esc(nm(t.from)) + ' → ' + esc(nm(t.to)) + '</span><b class="n">' + fmt(t.x) + '칩</b></li>').join('') + '</ul>'
        : '<p class="hint">주고받을 칩이 없습니다</p>';
      return head('정산') +
        (st.inPot ? '<p class="banner" style="margin:0 0 10px">진행 중인 판돈(' + fmt(st.inPot) + ')은 빼고 계산했습니다. 판이 끝난 뒤에 보면 정확합니다.</p>' : '') +
        '<table class="tbl"><thead><tr><th>이름</th><th>충전</th><th>지금 칩</th><th>손익</th></tr></thead><tbody>' + rows + '</tbody>' +
        '<tfoot><tr><td colspan="4">칩 합계 ' + fmt(sum) + (st.inPot ? ' (판돈 포함)' : '') + ', 충전 합계 ' + fmt(st.totalBuy) + (sum === st.totalBuy ? ' (일치)' : ' (차이 ' + fmt(sum - st.totalBuy) + ', 삭제한 자리 확인 필요)') + '</td></tr></tfoot></table>' +
        '<div class="sec" style="margin-top:12px"><h3>이렇게 주고받으면 끝납니다</h3>' + xf + '</div>';
    },

    log() {
      const d = S.doc, g = d.g, u = d.undo[d.undo.length - 1];
      return head('전체 기록', d.log.length + '개') +
        (u ? '<button class="big ghost" data-act="undo" style="margin-bottom:8px">되돌리기: ' + esc(u.label) + '</button>' : '') +
        '<ol class="loglist">' + d.log.slice().reverse().map(x => {
          const who = x.b && E.pl(g, x.b) ? E.nm(g, x.b) : '';
          const tail = who && x.m.indexOf(who) !== 0 ? ' <em>' + esc(who) + '</em>' : '';
          return '<li><time>' + hm(x.t) + '</time><span>' + esc(x.m) + tail + '</span></li>';
        }).join('') + '</ol>';
    },

    settings() {
      const g = S.doc.g, c = g.cfg, lv = E.live(g);
      return head('게임 설정') + '<form id="cfgForm"><label class="fld"><span>테이블 이름</span><input id="s-title" maxlength="20" value="' + esc(g.title) + '"></label>' +
        (lv ? '<p class="banner" style="margin:0 0 12px">판이 진행 중이라 테이블 이름만 바꿀 수 있습니다. 나머지는 판이 끝난 뒤에 바꿔주세요.</p>' : '') +
        '<fieldset' + (lv ? ' disabled' : '') + ' style="border:0;padding:0;margin:0">' +
        '<div class="g3"><label class="fld"><span>앤티</span><input id="s-ante" type="number" inputmode="numeric" min="0" value="' + c.ante + '"></label>' +
        '<label class="fld"><span>삥</span><input id="s-ping" type="number" inputmode="numeric" min="1" value="' + c.ping + '"></label>' +
        '<label class="fld"><span>새 참가자 칩</span><input id="s-start" type="number" inputmode="numeric" min="1" value="' + c.start + '"></label></div>' +
        ruleFields(c, 's') + '</fieldset><button class="big primary" type="submit" style="margin-top:8px">저장</button></form>';
    },

    addseat() {
      return head('자리 추가') + '<form id="seatForm"><p class="hint" style="margin-top:0">휴대폰이 없는 사람도 자리를 만들어 두면 다른 사람이 대신 입력할 수 있습니다. 시작 칩은 ' + fmt(S.doc.g.cfg.start) + '입니다.</p>' +
        '<label class="fld"><span>이름</span><input id="seatname" maxlength="10" placeholder="예: 영희" autofocus></label><button class="big primary" type="submit">추가</button></form>';
    },

    switch() {
      const g = S.doc.g;
      return head('내 자리 바꾸기') + '<p class="hint" style="margin-top:0">이 기기를 어느 자리로 쓸지 고르세요</p><div class="seatpick">' +
        g.players.map(p => '<button data-act="claim" data-p="' + esc(p.id) + '"' + (p.id === S.me ? ' disabled' : '') + '>' + esc(p.name) + '<small>' + fmt(p.chips) + '</small></button>').join('') +
        '</div><div class="btnrow" style="margin-top:14px"><button data-act="watch"' + (S.me === 'watch' ? ' disabled' : '') + '>구경만 하기</button><button data-act="newseat">새로 참가하기</button></div>';
    },

    help() {
      const c = S.doc ? S.doc.g.cfg : E.DEF;
      const flow = c.first === 3
        ? '3구: 2장은 뒷면, 1장은 앞면으로 받고 첫 베팅을 합니다. 4구, 5구, 6구: 앞면 카드를 1장씩 더 받을 때마다 베팅합니다. 히든: 마지막 1장을 뒷면으로 받고 마지막 베팅을 합니다. 한 판에 5번 베팅합니다.'
        : '4장을 받아 1장을 버리고 1장을 공개합니다. 4구, 5구, 6구: 앞면 카드를 1장씩 더 받을 때마다 베팅합니다. 히든: 마지막 1장을 뒷면으로 받고 마지막 베팅을 합니다. 한 판에 4번 베팅합니다.';
      return head('베팅 계산 방법') + '<div class="help"><dl>' +
        '<dt>진행 순서</dt><dd>' + flow + '</dd>' +
        '<dt>앤티</dt><dd>판이 시작되면 모두 ' + fmt(c.ante) + '씩 판돈에 냅니다.</dd>' +
        '<dt>선</dt><dd>라운드마다 오픈 카드가 가장 높은 사람을 골라주세요. 선부터 자리 번호 순서로 돌아갑니다.</dd>' +
        '<dt>체크, 콜</dt><dd>앞에서 건 사람이 없으면 체크, 있으면 그만큼 맞추는 콜입니다.</dd>' +
        '<dt>삥</dt><dd>아무도 걸지 않았을 때 삥 금액(' + fmt(c.ping) + ')만큼 겁니다.</dd>' +
        '<dt>따당</dt><dd>내가 콜할 금액의 두 배를 냅니다.</dd>' +
        '<dt>쿼터, 하프, 풀</dt><dd>콜 금액을 먼저 넣고, 그 상태 판돈의 1/4, 1/2, 전부를 더 얹습니다. 예: 판돈 1,000에 콜 200이면 하프는 200 + 600 = 800입니다.</dd>' +
        '<dt>반올림과 최소 금액</dt><dd>쿼터, 하프, 풀의 더 얹는 금액은 ' + fmt(c.unit) + ' 단위로 반올림하고, 삥보다 작으면 삥만큼 얹습니다.</dd>' +
        '<dt>올인과 사이드 판돈</dt><dd>칩이 모자라면 가진 만큼만 겁니다. 판돈은 자동으로 메인과 사이드로 나뉘고, 판돈마다 승자를 고르면 됩니다.</dd>' +
        '<dt>되돌리기</dt><dd>잘못 누른 입력은 최근 기록의 되돌리기로 최대 12단계까지 취소할 수 있습니다.</dd>' +
        '</dl><p class="hint">칩 정보는 공개 MQTT 서버(EMQX, Mosquitto) 두 곳으로 오가며, 방 코드로 암호화되어 서버에서는 내용을 볼 수 없습니다.</p></div>';
    },

    confirm(prm) {
      return head(esc(prm.title)) + (prm.body ? '<p style="margin:0 0 14px">' + esc(prm.body) + '</p>' : '') +
        '<div class="btnrow"><button data-act="close">취소</button><button class="' + (prm.danger ? 'danger' : 'primary') + '" data-act="ok">' + esc(prm.ok) + '</button></div>';
    }
  };

  const LIVE_SHEETS = ['menu', 'invite', 'log', 'settle', 'help', 'switch'];

  function openSheet(type, params) { S.sheet = { type, params: params || {} }; renderSheet(true); }
  function closeSheet() { S.sheet = null; sheetEl.hidden = true; sheetEl.innerHTML = ''; }
  function renderSheet(first) {
    const sh = S.sheet;
    if (!sh) return;
    let body;
    try { body = SHEETS[sh.type](sh.params); } catch (e) { console.error(e); body = null; }
    if (body == null) return closeSheet();
    const old = sheetEl.querySelector('.panel');
    const top = old ? old.scrollTop : 0;
    sheetEl.innerHTML = '<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true">' + body + '</div>';
    sheetEl.hidden = false;
    const panel = sheetEl.querySelector('.panel');
    if (!first) { panel.style.animation = 'none'; sheetEl.querySelector('.scrim').style.animation = 'none'; panel.scrollTop = top; }
    bindForms();
    if (first) { const f = panel.querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 60); }
  }
  function refreshSheet() {
    const sh = S.sheet;
    if (!sh) return;
    if (LIVE_SHEETS.includes(sh.type)) return renderSheet(false);
    if (sh.type === 'player') {
      const ae = document.activeElement;
      if (!(ae && sheetEl.contains(ae) && /INPUT|SELECT/.test(ae.tagName))) renderSheet(false);
    }
  }
  function confirmBox(title, body, ok, fn, danger) { openSheet('confirm', { title, body, ok, fn, danger }); }

  /* ---------- 입력 ---------- */

  const FORMS = {
    createForm() {
      if (!supported()) return toast('이 브라우저에서는 쓸 수 없습니다. 최신 크롬이나 사파리로 열어주세요');
      const name = E.cleanName(val('c-name'));
      if (!name) return toast('이름을 입력해 주세요');
      let cfg;
      try { cfg = E.checkCfg(readRules('c', { start: +val('c-start'), ante: +val('c-ante'), ping: +val('c-ping') })); }
      catch (e) { return toast(e.message); }
      N.store('sp7:name', name);
      N.store('sp7:cfg', Object.assign({ cfgv: 2 }, cfg));
      const code = N.randCode(12), pid = N.randId(8);
      const doc = E.newDoc(cfg, { id: pid, name }, N.randId(12), Date.now(), val('c-title'));
      N.store('sp7:me:' + code, pid);
      enter(code, doc);
      location.hash = code;
      openSheet('invite');
    },
    codeForm() {
      const c = N.normCode(val('j-code'));
      if (!N.validCode(c)) return toast('코드 12자리를 확인해 주세요');
      location.hash = c;
    },
    joinForm() {
      const name = E.cleanName(val('j-name'));
      if (!name) return toast('이름을 입력해 주세요');
      const pid = N.randId(8), prev = S.me;
      N.store('sp7:name', name);
      setMe(pid);
      if (!send({ t: 'add', p: pid, name, by: pid })) { setMe(prev); render(); }
      else closeSheet();
    },
    customForm(f) {
      const h = S.doc.g.hand;
      const put = Math.floor(+val('cx'));
      if (send({ t: 'bet', p: f.dataset.p, k: 'custom', put, hn: h.no, r: h.r })) { closeSheet(); S.proxy = null; render(); }
    },
    cfgForm() {
      const g = S.doc.g;
      const cfg = E.live(g) ? g.cfg : readRules('s', { ante: +val('s-ante'), ping: +val('s-ping'), start: +val('s-start') });
      if (send({ t: 'cfg', cfg, title: val('s-title') })) { closeSheet(); toast('저장했습니다'); }
    },
    buyForm(f) {
      const x = Math.floor(+val('buyx'));
      if (send({ t: 'buy', p: f.dataset.p, x })) toast(nm(f.dataset.p) + '님 ' + fmt(x) + '칩 충전');
    },
    giveForm(f) {
      const x = Math.floor(+val('givex')), to = val('giveto');
      if (send({ t: 'give', p: f.dataset.p, to, x })) toast(nm(f.dataset.p) + ' → ' + nm(to) + ' ' + fmt(x) + '칩');
    },
    renameForm(f) {
      if (send({ t: 'rename', p: f.dataset.p, name: val('rnm') })) toast('이름을 바꿨습니다');
    },
    seatForm() {
      const name = E.cleanName(val('seatname'));
      if (!name) return toast('이름을 입력해 주세요');
      if (send({ t: 'add', p: N.randId(8), name })) { closeSheet(); toast(name + '님 자리를 추가했습니다'); }
    }
  };

  function bindForms() {
    for (const id of Object.keys(FORMS)) {
      const f = document.getElementById(id);
      if (f && !f.dataset.bound) {
        f.dataset.bound = '1';
        f.addEventListener('submit', e => { e.preventDefault(); FORMS[id](f); });
      }
    }
  }

  async function setWake(on) {
    if (!('wakeLock' in navigator)) return toast('이 브라우저는 화면 꺼짐 방지를 지원하지 않습니다');
    S.wakeOn = on;
    if (on) {
      try { S.wake = await navigator.wakeLock.request('screen'); toast('게임 중 화면이 꺼지지 않습니다'); }
      catch (e) { S.wakeOn = false; toast('화면 꺼짐 방지를 켜지 못했습니다'); }
    } else {
      try { if (S.wake) await S.wake.release(); } catch (e) { /* 무시 */ }
      S.wake = null;
      toast('화면 꺼짐 방지를 껐습니다');
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (S.wakeOn && document.visibilityState === 'visible' && 'wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then(w => { S.wake = w; }).catch(() => { /* 무시 */ });
    }
  });

  const A = {
    home() { location.hash = ''; },
    retry() { if (S.code) enter(S.code); },
    close() { closeSheet(); },
    ok() { const sh = S.sheet; closeSheet(); if (sh && sh.params.fn) sh.params.fn(); },
    menu() { openSheet('menu'); },
    invite() { openSheet('invite'); },
    log() { openSheet('log'); },
    settle() { openSheet('settle'); },
    settings() { openSheet('settings'); },
    help() { openSheet('help'); },
    addseat() { openSheet('addseat'); },
    switch() { openSheet('switch'); },
    player(el) { openSheet('player', { p: el.dataset.p }); },
    wake() { closeSheet(); setWake(!S.wakeOn); },
    start() { send({ t: 'start', hn: S.doc.g.handNo + 1 }); },
    boss(el) { const h = S.doc.g.hand; send({ t: 'boss', p: el.dataset.p, hn: h.no, r: h.r }); },
    proxy(el) { S.proxy = el.dataset.p; render(); },
    proxyoff() { S.proxy = null; render(); },
    bet(el) {
      const h = S.doc.g.hand, k = el.dataset.k, p = el.dataset.p;
      if (k === 'custom') return openSheet('custom', { p });
      const put = +el.dataset.put;
      const go = () => { if (send({ t: 'bet', p, k, put, hn: h.no, r: h.r })) S.proxy = null; render(); };
      if (k === 'allin') return confirmBox((p === S.me ? '' : nm(p) + '님 ') + '올인 ' + fmt(put), '가진 칩을 모두 겁니다.', '올인', go);
      go();
    },
    pickw(el) {
      const h = S.doc.g.hand;
      if (!h || h.ph !== 'show') return;
      const ps = ensureSel(h), i = +el.dataset.i, q = el.dataset.p;
      const w = S.sel.w[i];
      S.sel.w[i] = w.includes(q) ? w.filter(x => x !== q) : w.concat([q]);
      S.sel.m[i] = true;
      for (let j = i + 1; j < ps.length; j++) {
        if (S.sel.m[j] || ps[j].elig.length === 1) continue;
        const sel = S.sel.w[i];
        S.sel.w[j] = sel.length && sel.every(x => ps[j].elig.includes(x)) ? sel.slice() : [];
      }
      render();
    },
    win() {
      const h = S.doc.g.hand;
      if (!h || h.ph !== 'show') return;
      ensureSel(h);
      const a = { t: 'win', hn: h.no, w: S.sel.w.map(x => x.slice()) };
      let prev;
      try { prev = E.apply(S.doc, Object.assign({ id: 'preview-' + N.randId(6), ts: Date.now() }, a)); }
      catch (e) { return toast(e.message); }
      const gain = prev.g.hand.res.gain;
      confirmBox('판돈을 나눠줄까요?', Object.keys(gain).map(q => nm(q) + ' ' + fmt(gain[q])).join(', '), '나눠주기', () => send(a));
    },
    undo() {
      const d = S.doc, u = d.undo[d.undo.length - 1];
      if (!u) return;
      confirmBox('되돌릴까요?', u.label, '되돌리기', () => send({ t: 'undo', target: u.aid }));
    },
    cancel() {
      const h = S.doc.g.hand;
      if (!h || h.ph === 'done') return;
      confirmBox('이번 판을 무효로 할까요?', '모두가 이번 판에 건 칩을 그대로 돌려받습니다.', '무효로 하기', () => send({ t: 'cancel', hn: h.no }), true);
    },
    reset() {
      const g = S.doc.g, hn = g.handNo, ph = g.hand ? g.hand.ph : null;
      const body = '자리와 설정은 그대로 두고, 모두의 칩과 충전 합계를 시작 칩(' + fmt(g.cfg.start) + ')으로 되돌립니다. 판 번호도 1번부터 다시 셉니다. ' +
        (E.live(g) ? '진행 중인 판도 사라집니다. ' : '') + '잘못 눌렀다면 최근 기록의 되돌리기로 복구할 수 있습니다.';
      confirmBox('테이블을 초기화할까요?', body, '초기화', () => { if (send({ t: 'reset', hn, ph })) toast('테이블을 초기화했습니다'); }, true);
    },
    claim(el) { setMe(el.dataset.p); closeSheet(); render(); toast(nm(el.dataset.p) + '님 자리로 연결했습니다'); },
    watch() { setMe('watch'); closeSheet(); render(); },
    newseat() { setMe(null); closeSheet(); render(); },
    out(el) { if (send({ t: 'out', p: el.dataset.p, v: el.dataset.v === '1' })) toast(el.dataset.v === '1' ? '다음 판부터 빠집니다' : '다음 판부터 참여합니다'); },
    move(el) { send({ t: 'move', p: el.dataset.p, d: +el.dataset.d }); },
    remove(el) {
      const p = el.dataset.p, pp = E.pl(S.doc.g, p);
      if (!pp) return;
      const net = pp.chips - pp.buy;
      confirmBox(pp.name + '님 자리를 지울까요?', net ? '손익 ' + (net > 0 ? '+' : '') + fmt(net) + '칩 기록도 함께 사라져 정산에서 빠집니다.' : '정산에서도 빠집니다.', '삭제', () => send({ t: 'remove', p }), true);
    },
    fill(el) { const t = document.getElementById(el.dataset.t); if (t) { t.value = el.dataset.x; t.focus(); } },
    cadd(el) {
      const t = document.getElementById('cx');
      if (!t) return;
      const v = Math.min(+t.max, Math.max(+t.min, (+t.value || 0) + +el.dataset.x));
      t.value = v;
    },
    copy() {
      const url = BASE + '#' + S.code;
      const done = () => toast('링크를 복사했습니다');
      const fallback = () => {
        const i = document.getElementById('invurl');
        if (!i) return toast('링크를 길게 눌러 복사해 주세요');
        i.focus(); i.select();
        try { document.execCommand('copy') ? done() : toast('링크를 길게 눌러 복사해 주세요'); } catch (e) { toast('링크를 길게 눌러 복사해 주세요'); }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, fallback);
      else fallback();
    },
    share() {
      const url = BASE + '#' + S.code;
      navigator.share({ title: S.doc ? S.doc.g.title : '세븐포커 칩', text: '세븐포커 칩 테이블 링크입니다', url }).catch(() => { /* 취소 */ });
    }
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = A[el.dataset.act];
    if (!fn) return;
    e.preventDefault();
    fn(el);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.sheet) closeSheet(); });
  window.addEventListener('hashchange', route);

  if (!supported()) {
    app.innerHTML = '<div class="center"><div><h2>이 브라우저에서는 열 수 없습니다</h2><p class="hint">최신 크롬이나 사파리에서 다시 열어주세요. 카카오톡에서 열었다면 오른쪽 아래 메뉴에서 다른 브라우저로 열기를 눌러주세요.</p></div></div>';
    return;
  }
  const r = new URLSearchParams(location.search).get('r');
  if (r && !location.hash) history.replaceState(null, '', location.pathname + '#' + N.normCode(r));
  route();
  window.__sp7 = { S, E, N };
})();
