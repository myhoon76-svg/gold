/* =========================================================
   store.js — 브라우저 저장소(IndexedDB) + 공용 유틸리티
   IndexedDB를 쓸 수 없는 환경(file://, 사생활 보호 모드)에서는
   메모리 + localStorage로 자동 전환합니다.
   ========================================================= */
(function () {
  'use strict';

  window.CY = window.CY || {};

  /* ───────── 공용 유틸 ───────── */
  const U = {
    $: (sel, root) => (root || document).querySelector(sel),
    $$: (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel)),
    uid(prefix) {
      return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    },
    esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
    /* 가족 이름 앞 띠 아이콘 (표시 전용 — 내부 데이터·태그·저장 키는 이름 그대로 유지) */
    FAMILY_ICON: { '명훈': '🐲', '민정': '🐴', '재현': '🐑', '동현': '🐷', '주현': '🐰' },
    famIcon(name) { return U.FAMILY_ICON[name] || ''; },
    famLabel(name) {
      const ic = U.FAMILY_ICON[name];
      return ic ? ic + ' ' + name : String(name == null ? '' : name);
    },
    famHTML(name) {
      const ic = U.FAMILY_ICON[name];
      return (ic ? '<span class="fam-ico" aria-hidden="true">' + ic + '</span> ' : '') + U.esc(name == null ? '' : name);
    },
    pad(n) { return String(n).padStart(2, '0'); },
    todayISO() {
      const d = new Date();
      return d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate());
    },
    fmtDate(iso, opts) {
      if (!iso) return '';
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
      if (!m) return iso;
      if (opts && opts.dot) return m[1] + '.' + m[2] + '.' + m[3];
      return m[1] + '.' + m[2] + '.' + m[3];
    },
    fmtDateLong(iso) {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
      if (!m) return '';
      return m[1] + '년 ' + Number(m[2]) + '월 ' + Number(m[3]) + '일';
    },
    fmtClock(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
      return m + ':' + U.pad(s);
    },
    fmtClockTenth(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      const m = Math.floor(sec / 60), s = (sec % 60);
      return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
    },
    fmtBytes(n) {
      if (!n && n !== 0) return '—';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
      return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    },
    relDate(ts) {
      const d = new Date(ts), now = new Date();
      const sameDay = d.toDateString() === now.toDateString();
      if (sameDay) return '오늘 ' + U.pad(d.getHours()) + ':' + U.pad(d.getMinutes());
      const y = new Date(now.getTime() - 86400000);
      if (d.toDateString() === y.toDateString()) return '어제 ' + U.pad(d.getHours()) + ':' + U.pad(d.getMinutes());
      return d.getFullYear() + '.' + U.pad(d.getMonth() + 1) + '.' + U.pad(d.getDate()) + ' ' + U.pad(d.getHours()) + ':' + U.pad(d.getMinutes());
    },
    debounce(fn, wait) {
      let t;
      return function () {
        const args = arguments, ctx = this;
        clearTimeout(t);
        t = setTimeout(() => fn.apply(ctx, args), wait || 200);
      };
    },
    isBlobish(v) {
      return (typeof Blob !== 'undefined' && v instanceof Blob);
    },
    blobToDataURL(blob) {
      return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.readAsDataURL(blob);
      });
    },
    dataURLToBlob(dataUrl) {
      const parts = String(dataUrl).split(',');
      const mime = (/data:([^;]+)/.exec(parts[0]) || [])[1] || 'application/octet-stream';
      const bin = atob(parts[1] || '');
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    },
    download(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    },
    scrollLock(on) {
      document.body.style.overflow = on ? 'hidden' : '';
    }
  };
  CY.util = U;

  /* ───────── 토스트 ───────── */
  const toastStack = () => document.getElementById('toastStack');
  U.toast = function (msg, kind) {
    const stack = toastStack();
    if (!stack) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 300);
    }, 2600);
  };

  /* ───────── 모달 ───────── */
  const Modal = {
    el: null, body: null, foot: null, titleEl: null, returnFocus: null,
    init() {
      this.el = document.getElementById('modal');
      this.body = document.getElementById('modalBody');
      this.foot = document.getElementById('modalFoot');
      this.titleEl = document.getElementById('modalTitle');
      const close = () => this.close();
      document.getElementById('modalClose').addEventListener('click', close);
      this.el.querySelector('.modal-backdrop').addEventListener('click', close);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !this.el.hidden) { e.stopPropagation(); this.close(); }
      });
    },
    open(opts) {
      this.returnFocus = document.activeElement;
      this.titleEl.textContent = opts.title || '';
      this.body.innerHTML = opts.body || '';
      this.foot.innerHTML = opts.foot || '';
      this.el.hidden = false;
      U.scrollLock(true);
      const focusEl = this.body.querySelector('input,select,textarea,button') || document.getElementById('modalClose');
      setTimeout(() => focusEl && focusEl.focus(), 30);
      return { body: this.body, foot: this.foot };
    },
    close() {
      if (!this.el) return;
      this.el.hidden = true;
      if (document.getElementById('lightbox').hidden && document.getElementById('frameMode').hidden) U.scrollLock(false);
      this.body.innerHTML = '';
      this.foot.innerHTML = '';
      if (this.returnFocus && this.returnFocus.focus) { try { this.returnFocus.focus(); } catch (e) { /* noop */ } }
    }
  };
  CY.modal = Modal;

  /* ───────── IndexedDB 래퍼 ───────── */
  const DB_NAME = 'nadia-cyworld';
  const DB_VERSION = 1;
  const STORES = ['photos', 'videos', 'music', 'docs', 'guest', 'presets'];

  const Store = {
    mode: 'pending',       // 'idb' | 'memory'
    db: null,
    mem: {},
    readyPromise: null,

    init() {
      if (this.readyPromise) return this.readyPromise;
      STORES.forEach(s => { this.mem[s] = new Map(); });
      this.readyPromise = new Promise((resolve) => {
        const fallback = (why) => {
          this.mode = 'memory';
          this.hydrateMemory();
          console.warn('[보물창고] IndexedDB를 쓸 수 없어 메모리 저장으로 전환합니다:', why);
          resolve(this.mode);
        };
        if (!('indexedDB' in window)) return fallback('IndexedDB 미지원');
        let req;
        try { req = indexedDB.open(DB_NAME, DB_VERSION); }
        catch (e) { return fallback(e.message); }
        let done = false;
        const timer = setTimeout(() => { if (!done) { done = true; fallback('시간 초과'); } }, 4000);
        req.onupgradeneeded = () => {
          const d = req.result;
          STORES.forEach(name => {
            if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: 'id' });
          });
        };
        req.onsuccess = () => {
          if (done) return;
          done = true; clearTimeout(timer);
          this.db = req.result;
          this.mode = 'idb';
          this.db.onversionchange = () => { try { this.db.close(); } catch (e) { /* noop */ } };
          resolve(this.mode);
        };
        req.onerror = () => { if (done) return; done = true; clearTimeout(timer); fallback(req.error && req.error.message); };
        req.onblocked = () => { /* 다른 탭이 닫히면 계속 */ };
      });
      return this.readyPromise;
    },

    /* 메모리 모드에서 글자만 있는 데이터는 localStorage에 보존 */
    hydrateMemory() {
      STORES.forEach(name => {
        try {
          const raw = localStorage.getItem('cy_mem_' + name);
          if (!raw) return;
          JSON.parse(raw).forEach(obj => this.mem[name].set(obj.id, obj));
        } catch (e) { /* noop */ }
      });
    },
    persistMemory(name) {
      if (this.mode !== 'memory') return;
      const safe = [];
      this.mem[name].forEach(obj => {
        const clone = Object.assign({}, obj);
        let hasBlob = false;
        Object.keys(clone).forEach(k => {
          if (U.isBlobish(clone[k])) { hasBlob = true; delete clone[k]; }
        });
        clone._blobDropped = hasBlob;
        safe.push(clone);
      });
      try { localStorage.setItem('cy_mem_' + name, JSON.stringify(safe)); } catch (e) { /* 용량 초과 */ }
    },

    _tx(name, mode, fn) {
      return new Promise((resolve, reject) => {
        let tx;
        try { tx = this.db.transaction(name, mode); }
        catch (e) { return reject(e); }
        const store = tx.objectStore(name);
        let result;
        try { result = fn(store); } catch (e) { return reject(e); }
        tx.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('aborted'));
      });
    },

    put(name, obj) {
      if (!obj.id) obj.id = U.uid(name);
      if (this.mode !== 'idb') {
        this.mem[name].set(obj.id, obj);
        this.persistMemory(name);
        return Promise.resolve(obj.id);
      }
      return this._tx(name, 'readwrite', store => store.put(obj)).then(() => obj.id);
    },
    get(name, id) {
      if (this.mode !== 'idb') return Promise.resolve(this.mem[name].get(id) || null);
      return this._tx(name, 'readonly', store => store.get(id)).then(v => v || null);
    },
    all(name) {
      if (this.mode !== 'idb') {
        return Promise.resolve(Array.from(this.mem[name].values()));
      }
      return this._tx(name, 'readonly', store => store.getAll()).then(v => v || []);
    },
    del(name, id) {
      if (this.mode !== 'idb') {
        const ok = this.mem[name].delete(id);
        this.persistMemory(name);
        return Promise.resolve(ok);
      }
      return this._tx(name, 'readwrite', store => store.delete(id));
    },
    clear(name) {
      if (this.mode !== 'idb') {
        this.mem[name].clear();
        try { localStorage.removeItem('cy_mem_' + name); } catch (e) { /* noop */ }
        return Promise.resolve();
      }
      return this._tx(name, 'readwrite', store => store.clear());
    },
    async counts() {
      const out = {};
      for (const name of STORES) {
        out[name] = (await this.all(name)).length;
      }
      return out;
    },
    /* 보관함별 항목 수 · 용량 합계 (IndexedDB에 담긴 Blob 크기 + 문자열 길이) */
    async usageBreakdown() {
      const out = { stores: {}, totalItems: 0, totalBytes: 0 };
      for (const name of STORES) {
        const items = await this.all(name);
        let bytes = 0;
        items.forEach(it => {
          Object.keys(it).forEach(k => {
            const v = it[k];
            if (U.isBlobish(v)) bytes += v.size || 0;
            else if (typeof v === 'string') bytes += v.length;
          });
        });
        out.stores[name] = { count: items.length, bytes };
        out.totalItems += items.length;
        out.totalBytes += bytes;
      }
      return out;
    },
    /* 브라우저 저장 사용량/할당량 + IndexedDB 합계 — 사진첩 용량 표시와 설정 저장 현황이 함께 씁니다 */
    async estimate() {
      const bd = await this.usageBreakdown();
      let usage = bd.totalBytes, quota = 0, supported = false;
      if (navigator.storage && navigator.storage.estimate) {
        try {
          const est = await navigator.storage.estimate();
          if (est && typeof est.usage === 'number') {
            usage = est.usage || bd.totalBytes;
            quota = est.quota || 0;
            supported = true;
          }
        } catch (e) { /* noop */ }
      }
      return { usage, quota, supported, totalBytes: bd.totalBytes, totalItems: bd.totalItems, stores: bd.stores };
    }
  };
  CY.store = Store;

  /* ───────── localStorage 기반 설정/메타 ───────── */
  const LS_KEY = 'cy_settings_v1';
  const LS_OVR = 'cy_overrides_v1';
  const LS_MOOD = 'cy_moods_v1';
  const LS_VISIT = 'cy_visit_v1';
  const LS_ROT = 'cy_photo_rot_v1';
  const LS_DEL = 'cy_deleted_builtin_v1';

  const defaults = {
    intro: '가족의 사진과 마음을 모아 두는 작은 서랍.',
    mood: 'happy',
    volume: 55,
    autoplay: false,
    slideInterval: 5,
    guestMood: '😊'
  };

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { console.warn('[보물창고] localStorage 저장 실패', e); return false; }
  }

  const Meta = {
    settings: Object.assign({}, defaults, readJSON(LS_KEY, {})),
    save() { writeJSON(LS_KEY, this.settings); },
    get(k) { return this.settings[k]; },
    set(k, v) { this.settings[k] = v; this.save(); },

    overrides: readJSON(LS_OVR, {}),
    saveOverride(id, patch) {
      this.overrides[id] = Object.assign({}, this.overrides[id], patch);
      writeJSON(LS_OVR, this.overrides);
    },
    clearOverride(id) {
      delete this.overrides[id];
      writeJSON(LS_OVR, this.overrides);
    },

    /* 기본(서버) 사진 회전 각도(0/90/180/270) — 사진 ID별로 localStorage에 보관 */
    rotations: readJSON(LS_ROT, {}),
    getRotation(id) {
      const a = Number(this.rotations[id]) || 0;
      return ((a % 360) + 360) % 360;
    },
    setRotation(id, deg) {
      const a = ((Number(deg) || 0) % 360 + 360) % 360;
      if (a) this.rotations[id] = a; else delete this.rotations[id];
      writeJSON(LS_ROT, this.rotations);
      return a;
    },

    /* 라이트박스에서 '가린' 서버 기본 사진 ID 목록 — 사진 파일은 서버에 두고 이 브라우저에서만 숨김 */
    deletedBuiltin: (function () {
      const raw = readJSON(LS_DEL, []);
      return Array.isArray(raw) ? raw.filter(x => typeof x === 'string' && x) : [];
    })(),
    isBuiltinHidden(id) { return this.deletedBuiltin.indexOf(id) !== -1; },
    hiddenBuiltinCount() { return this.deletedBuiltin.length; },
    hideBuiltin(id) {
      if (!id || this.deletedBuiltin.indexOf(id) !== -1) return false;
      this.deletedBuiltin.push(id);
      writeJSON(LS_DEL, this.deletedBuiltin);
      return true;
    },
    restoreBuiltin() {
      const n = this.deletedBuiltin.length;
      if (!n) return 0;
      this.deletedBuiltin = [];
      writeJSON(LS_DEL, this.deletedBuiltin);
      return n;
    },

    moods: readJSON(LS_MOOD, {}),
    setMood(key, dateISO) {
      const d = dateISO || U.todayISO();
      this.moods[d] = key;
      this.settings.mood = key; this.save();
      writeJSON(LS_MOOD, this.moods);
    },

    visits: (function () {
      const t = U.todayISO();
      let v = readJSON(LS_VISIT, { date: t, today: 0, total: 0 });
      if (v.date !== t) { v = { date: t, today: 0, total: v.total || 0 }; }
      v.today += 1; v.total += 1;
      writeJSON(LS_VISIT, v);
      return v;
    })(),

    reset() {
      try {
        [LS_KEY, LS_OVR, LS_MOOD, LS_VISIT, LS_ROT, LS_DEL].forEach(k => localStorage.removeItem(k));
        STORES.forEach(n => localStorage.removeItem('cy_mem_' + n));
      } catch (e) { /* noop */ }
    },
    raw() {
      return {
        settings: this.settings,
        overrides: this.overrides,
        moods: this.moods,
        rotations: this.rotations,
        deletedBuiltin: this.deletedBuiltin.slice(),
        visits: this.visits
      };
    },
    restore(obj) {
      if (!obj) return;
      if (obj.settings) { this.settings = Object.assign({}, defaults, obj.settings); writeJSON(LS_KEY, this.settings); }
      if (obj.overrides) { this.overrides = obj.overrides; writeJSON(LS_OVR, this.overrides); }
      if (obj.moods) { this.moods = obj.moods; writeJSON(LS_MOOD, this.moods); }
      if (obj.rotations) { this.rotations = obj.rotations; writeJSON(LS_ROT, this.rotations); }
      if (obj.deletedBuiltin) {
        this.deletedBuiltin = Array.isArray(obj.deletedBuiltin) ? obj.deletedBuiltin.filter(x => typeof x === 'string' && x) : [];
        writeJSON(LS_DEL, this.deletedBuiltin);
      }
      if (obj.visits) { writeJSON(LS_VISIT, obj.visits); }
    }
  };
  CY.meta = Meta;
  CY.STORES = STORES;

  /* ───────── 전역 키보드/클릭 편의 ───────── */
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-close]');
    if (!el) return;
    const which = el.getAttribute('data-close');
    if (which === 'modal') Modal.close();
  });
})();
