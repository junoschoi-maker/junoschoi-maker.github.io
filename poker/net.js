/* 실시간 동기화
 * 공개 MQTT 브로커 두 곳(EMQX, Mosquitto 테스트 서버)에 방 문서를 암호화해 올리고 받는다.
 * 방 코드에서 주제 이름과 AES-GCM 키를 만들기 때문에 브로커는 내용을 읽을 수 없다.
 * 문서마다 버전 번호가 있고, 같은 버전이 둘이면 입력 id가 큰 쪽을 모두가 똑같이 고른다.
 * 밀린 내 입력은 최신 문서 위에 다시 적용하고, 규칙에 안 맞으면 취소한다.
 */
(function (root) {
  'use strict';
  const E = root.SP7;
  const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const DEFAULT_BROKERS = [
    { name: 'EMQX', url: 'wss://broker.emqx.io:8084/mqtt' },
    { name: 'Mosquitto', url: 'wss://test.mosquitto.org:8081/mqtt' }
  ];
  const te = new TextEncoder(), td = new TextDecoder();

  function randCode(n) {
    const b = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(b, x => ALPHA[x & 31]).join('');
  }
  function randId(n) {
    const b = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(b, x => (x % 36).toString(36)).join('');
  }
  function normCode(s) {
    return String(s || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V')
      .replace(/[^0-9A-Z]/g, '');
  }
  function validCode(c) { return typeof c === 'string' && c.length === 12 && Array.from(c).every(ch => ALPHA.includes(ch)); }
  function fmtCode(c) { return c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8); }
  function hex(u8) { return Array.from(u8, b => b.toString(16).padStart(2, '0')).join(''); }

  function brokers() {
    try {
      const q = new URLSearchParams(location.search).get('mqtt');
      if (q) return q.split(',').filter(Boolean).map((url, i) => ({ name: 'B' + (i + 1), url }));
    } catch (e) { /* 기본값 사용 */ }
    return DEFAULT_BROKERS;
  }

  async function derive(code) {
    const t = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode('sp7|topic|' + code)));
    const k = await crypto.subtle.digest('SHA-256', te.encode('sp7|key|' + code));
    const key = await crypto.subtle.importKey('raw', k, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const base = 'sp7/v1/' + hex(t).slice(0, 24);
    return { key, base, aad: te.encode(base) };
  }

  async function seal(R, obj) {
    const raw = root.fflate.deflateSync(te.encode(JSON.stringify(obj)));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: R.aad }, R.key, raw));
    const out = new Uint8Array(13 + ct.length);
    out[0] = 1; out.set(iv, 1); out.set(ct, 13);
    return out;
  }

  async function unseal(R, u8) {
    if (!u8 || u8.length < 30 || u8[0] !== 1) throw new Error('bad payload');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(1, 13), additionalData: R.aad }, R.key, u8.slice(13));
    return JSON.parse(td.decode(root.fflate.inflateSync(new Uint8Array(pt))));
  }

  function store(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 공간 없음 */ } }
  function read(k) { try { const s = localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }

  class Sync {
    constructor(code, h) {
      this.code = code;
      this.h = h;               // onDoc(doc, src), onNet(info), onPeers(map), onNotice(msg)
      this.cur = null;
      this.pend = [];
      this.links = [];
      this.peers = {};
      this.cid = 'sp7' + randId(10);
      this.R = null;
      this.fresh = false;
      this.timers = [];
      this.hiddenAt = 0;
      this.stopped = false;
    }

    async start(initialDoc) {
      this.R = await derive(this.code);
      if (this.stopped) return;
      if (initialDoc) { this.cur = initialDoc; this.fresh = true; this.save(); this.h.onDoc(initialDoc, 'create'); }
      else {
        const c = read('sp7:doc:' + this.code);
        if (c && E.validDoc(c)) { this.cur = c; this.h.onDoc(c, 'cache'); }
      }
      this.links = brokers().map((b, i) => this.link(b, i));
      this.timers.push(setInterval(() => this.tick(), 4000));
      this.timers.push(setInterval(() => this.hb(), 20000));
      this.onVis = () => {
        if (document.visibilityState === 'hidden') this.hiddenAt = Date.now();
        else this.wake(Date.now() - this.hiddenAt > 15000);
      };
      this.onOnline = () => this.wake(true);
      this.onShow = e => { if (e.persisted) this.wake(true); };
      document.addEventListener('visibilitychange', this.onVis);
      window.addEventListener('online', this.onOnline);
      window.addEventListener('pageshow', this.onShow);
      this.net();
    }

    stop() {
      this.stopped = true;
      this.timers.forEach(t => clearInterval(t));
      for (const L of this.links) { clearTimeout(L.healT); try { L.c.end(true); } catch (e) { /* 무시 */ } }
      if (this.onVis) document.removeEventListener('visibilitychange', this.onVis);
      if (this.onOnline) window.removeEventListener('online', this.onOnline);
      if (this.onShow) window.removeEventListener('pageshow', this.onShow);
      clearTimeout(this.hbT);
    }

    link(b, i) {
      const L = { b, i, c: null, subbed: false, top: null, q: Promise.resolve(), pq: Promise.resolve(), healT: 0 };
      const c = root.mqtt.connect(b.url, {
        clientId: this.cid + '_' + i, clean: true, keepalive: 30, reconnectPeriod: 3000,
        connectTimeout: 10000, protocolVersion: 4, resubscribe: false, queueQoSZero: false
      });
      L.c = c;
      c.on('connect', () => {
        L.top = null;
        c.subscribe(this.R.base + '/#', { qos: 1 }, err => {
          if (err || this.stopped) return;
          L.subbed = true;
          this.net();
          if (this.fresh && this.cur) this.pub(L, this.cur);
          this.heal(L, 3000);
          this.hb();
        });
      });
      const down = () => { if (L.subbed) { L.subbed = false; this.net(); } };
      c.on('close', down);
      c.on('offline', down);
      c.on('error', () => { /* 재접속은 라이브러리가 처리 */ });
      c.on('message', (topic, payload) => {
        L.q = L.q.then(() => this.msg(L, topic, payload)).catch(() => { /* 깨진 메시지는 버림 */ });
      });
      return L;
    }

    async msg(L, topic, payload) {
      const u8 = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
      let obj;
      try { obj = await unseal(this.R, u8); } catch (e) { return; }
      if (topic === this.R.base + '/doc') this.consider(L, obj);
      else if (topic === this.R.base + '/hb') this.onHb(obj);
    }

    consider(L, d) {
      if (!E.validDoc(d)) return;
      L.top = { v: d.v, aid: d.aid };
      const c = this.cur;
      if (!c || d.v > c.v || (d.v === c.v && d.aid > c.aid)) this.accept(d);
      else if (d.v === c.v && d.aid === c.aid) this.ack(d);
      this.heal(L, 1200 + Math.random() * 1500);
    }

    // 내 입력은 1분 동안 기억해 둔다. 받아들인 문서에 빠져 있으면 그 위에 다시 적용한다.
    ack(d) {
      let n = 0;
      for (const m of this.pend) if (!m.ok && d.ids.includes(m.a.id)) { m.ok = true; n++; }
      if (n) this.net();
    }

    accept(d) {
      this.cur = d;
      this.fresh = false;
      const now = Date.now();
      this.pend = this.pend.filter(m => now - m.t0 < 60000 && d.v - m.v < 40);
      const lost = this.pend.filter(m => !d.ids.includes(m.a.id));
      if (lost.length) {
        let base = d;
        const dropped = [];
        for (const m of lost) {
          try { base = E.apply(base, m.a); m.ok = false; m.t = now; m.v = base.v; }
          catch (e) { dropped.push(e.message); this.pend = this.pend.filter(x => x !== m); }
        }
        this.ack(d);
        if (base !== d) {
          this.cur = base; this.save();
          this.h.onDoc(base, 'rebase');
          this.pubAll(base);
        } else { this.save(); this.h.onDoc(d, 'net'); }
        if (dropped.length) this.h.onNotice('다른 기기 입력과 겹쳐서 내 입력이 취소됐습니다. ' + dropped[0]);
        return;
      }
      this.ack(d);
      this.save();
      this.h.onDoc(d, 'net');
    }

    submit(a) {
      if (!this.cur) throw E.fail('테이블 정보를 아직 받지 못했습니다');
      if (!this.online()) throw E.fail('연결이 끊겨 있습니다. 다시 연결되면 입력해 주세요');
      const nd = E.apply(this.cur, a);
      this.cur = nd;
      const now = Date.now();
      this.pend.push({ a, t: now, t0: now, ok: false, v: nd.v });
      if (this.pend.length > 30) this.pend = this.pend.slice(-30);
      this.save();
      this.h.onDoc(nd, 'local');
      this.pubAll(nd);
      return nd;
    }

    pubAll(d) {
      const p = seal(this.R, d);
      for (const L of this.links) this.pub(L, d, p);
    }

    pub(L, d, sealed) {
      const p = sealed || seal(this.R, d);
      L.pq = L.pq.then(() => p).then(buf => {
        if (!L.subbed || this.stopped) return;
        L.c.publish(this.R.base + '/doc', buf, { qos: 1, retain: true });
        L.top = { v: d.v, aid: d.aid };
      }).catch(() => { /* 다음 점검에서 다시 보냄 */ });
    }

    heal(L, ms) {
      clearTimeout(L.healT);
      L.healT = setTimeout(() => {
        const c = this.cur;
        if (!c || !L.subbed || this.stopped) return;
        if (!L.top || L.top.v < c.v || (L.top.v === c.v && L.top.aid !== c.aid)) this.pub(L, c);
      }, ms);
    }

    tick() {
      const waiting = this.pend.filter(m => !m.ok);
      if (waiting.length && this.cur && waiting.some(m => Date.now() - m.t > 8000)) {
        waiting.forEach(m => { m.t = Date.now(); });
        this.pubAll(this.cur);
      }
      const now = Date.now();
      let changed = false;
      for (const k of Object.keys(this.peers)) if (now - this.peers[k].t > 60000) { delete this.peers[k]; changed = true; }
      if (changed) this.h.onPeers(this.peers);
    }

    hb() {
      if (!this.R || this.stopped) return;
      const me = this.h.me ? this.h.me() : null;
      seal(this.R, { c: this.cid, p: me, t: Date.now() }).then(buf => {
        for (const L of this.links) if (L.subbed) L.c.publish(this.R.base + '/hb', buf, { qos: 0, retain: false });
      }).catch(() => { /* 무시 */ });
    }

    onHb(o) {
      if (!o || typeof o.c !== 'string' || o.c === this.cid) return;
      if (!this.peers[o.c]) { clearTimeout(this.hbT); this.hbT = setTimeout(() => this.hb(), 300 + Math.random() * 1200); }
      this.peers[o.c] = { p: typeof o.p === 'string' ? o.p : null, t: Date.now() };
      this.h.onPeers(this.peers);
    }

    wake(force) {
      if (this.stopped) return;
      for (const L of this.links) {
        const c = L.c;
        if (force && c.connected) {
          L.subbed = false;
          c.end(true, {}, () => { if (!this.stopped) c.reconnect(); });
        } else if (!c.connected && !c.reconnecting) c.reconnect();
      }
      this.net();
      setTimeout(() => this.hb(), 1500);
    }

    online() { return this.links.some(L => L.subbed); }
    pending() { return this.pend.filter(m => !m.ok).length; }
    net() { this.h.onNet({ up: this.links.filter(L => L.subbed).map(L => L.b.name), total: this.links.length, pend: this.pending() }); }
    save() { if (this.cur) store('sp7:doc:' + this.code, this.cur); }
  }

  root.SP7NET = { Sync, randCode, randId, normCode, validCode, fmtCode, store, read, derive, seal, unseal };
})(typeof self !== 'undefined' ? self : this);
