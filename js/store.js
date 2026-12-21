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
    /* 가족 이름 표시: 앞 띠 아이콘 + 이름 + 뒤 숫자 (표시 전용 — 내부 데이터·태그·저장 키는 이름 그대로 유지) */
    FAMILY_ICON: { '명훈': '🐲', '민정': '🐴', '재현': '🐑', '동현': '🐷', '주현': '🐰' },
    FAMILY_NO: { '명훈': '0830', '민정': '1430', '재현': '0215', '동현': '0815', '주현': '0448' },
    /* 정면 얼굴 인라인 SVG — 유니코드에 용·말·양의 정면 얼굴 이모지가 없어(🐲·🐴·🐑은 측면/전신) HTML 표시에서만
       명훈(용)·민정(말)·재현(양)은 정면 얼굴 SVG로 그립니다. 텍스트 표시(famLabel)는 🐲🐴🐑 유지 (동현 🐷 · 주현 🐰는 정면 이모지 그대로) */
    FAMILY_SVG: {
      '명훈': '<svg class="fam-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6.9C7.4 6.4 6.1 5.1 5.7 3.1c1.6.2 3.1 1.2 4.2 2.8z" fill="#f6cf6f" stroke="#dba844" stroke-width=".5" stroke-linejoin="round"/><path d="M15 6.9c1.6-.5 2.9-1.8 3.3-3.8-1.6.2-3.1 1.2-4.2 2.8z" fill="#f6cf6f" stroke="#dba844" stroke-width=".5" stroke-linejoin="round"/><path d="M5.6 11.3 2.5 10.5l2 2.9z" fill="#2f9a72"/><path d="M18.4 11.3l3.1-.8-2 2.9z" fill="#2f9a72"/><ellipse cx="12" cy="12.9" rx="6.9" ry="6.4" fill="#45b583"/><path d="M10.9 6.7 12 5.2l1.1 1.5z" fill="#2f9a72"/><circle cx="9.1" cy="11.6" r="1.8" fill="#fff"/><circle cx="14.9" cy="11.6" r="1.8" fill="#fff"/><circle cx="9.35" cy="11.8" r=".95" fill="#1f2d2a"/><circle cx="14.65" cy="11.8" r=".95" fill="#1f2d2a"/><circle cx="9.05" cy="11.5" r=".32" fill="#fff"/><circle cx="14.35" cy="11.5" r=".32" fill="#fff"/><circle cx="7.5" cy="14.1" r="1.05" fill="#ff9e8f" opacity=".5"/><circle cx="16.5" cy="14.1" r="1.05" fill="#ff9e8f" opacity=".5"/><ellipse cx="12" cy="16.4" rx="4.1" ry="2.85" fill="#d9f0ab"/><circle cx="10.9" cy="15.6" r=".5" fill="#2a6a52"/><circle cx="13.1" cy="15.6" r=".5" fill="#2a6a52"/><path d="M10.5 17.3c.7.8 2.3.8 3 0" stroke="#2a6a52" stroke-width=".8" fill="none" stroke-linecap="round"/><path d="M8.1 16.3C6.3 16.5 4.9 15.9 3.9 14.7" stroke="#eac25a" stroke-width=".95" fill="none" stroke-linecap="round"/><path d="M15.9 16.3c1.8.2 3.2-.4 4.2-1.6" stroke="#eac25a" stroke-width=".95" fill="none" stroke-linecap="round"/></svg>',
      '민정': '<svg class="fam-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="5.9" r="2.5" fill="#6b4a2f"/><circle cx="9.6" cy="6.6" r="2" fill="#6b4a2f"/><circle cx="14.4" cy="6.6" r="2" fill="#6b4a2f"/><ellipse cx="5.9" cy="10.8" rx="1.5" ry="3.1" fill="#6b4a2f" transform="rotate(14 5.9 10.8)"/><ellipse cx="18.1" cy="10.8" rx="1.5" ry="3.1" fill="#6b4a2f" transform="rotate(-14 18.1 10.8)"/><path d="M7.2 7.4C6.3 5.4 6.5 3.7 7.4 3.2c1.1.6 1.9 1.9 2.2 3.7z" fill="#9a6641"/><path d="M16.8 7.4c.9-2 .7-3.7-.2-4.2-1.1.6-1.9 1.9-2.2 3.7z" fill="#9a6641"/><ellipse cx="7.8" cy="5.3" rx=".6" ry="1.25" fill="#e3ac93" transform="rotate(-14 7.8 5.3)"/><ellipse cx="16.2" cy="5.3" rx="1.25" ry=".6" fill="#e3ac93" transform="rotate(14 16.2 5.3)"/><ellipse cx="12" cy="13.7" rx="5.7" ry="6.6" fill="#b98055"/><path d="M12 7.5c1.1 1.9 1.5 4.3 1.3 6.6-.15 1.2-.5 2-1.3 2.5-.8-.5-1.15-1.3-1.3-2.5-.2-2.3.2-4.7 1.3-6.6z" fill="#f8e6cf"/><circle cx="9.05" cy="12.3" r="1.2" fill="#2a1f18"/><circle cx="14.95" cy="12.3" r="1.2" fill="#2a1f18"/><circle cx="8.7" cy="11.95" r=".38" fill="#fff"/><circle cx="14.6" cy="11.95" r=".38" fill="#fff"/><circle cx="7.4" cy="15" r="1" fill="#ff9e8f" opacity=".42"/><circle cx="16.6" cy="15" r="1" fill="#ff9e8f" opacity=".42"/><ellipse cx="12" cy="18.5" rx="3.9" ry="2.15" fill="#f5dcc3"/><circle cx="10.55" cy="18.25" r=".55" fill="#7a4a2e"/><circle cx="13.45" cy="18.25" r=".55" fill="#7a4a2e"/><path d="M12 19.3v.45M12 19.75c-.6.5-1.4.5-1.8.1M12 19.75c.6.5 1.4.5 1.8.1" stroke="#7a4a2e" stroke-width=".75" fill="none" stroke-linecap="round"/></svg>',
      '재현': '<svg class="fam-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="#d8c3a9"><circle cx="7.2" cy="7.6" r="3.8"/><circle cx="12" cy="5.6" r="4.1"/><circle cx="16.8" cy="7.6" r="3.8"/><circle cx="5.6" cy="10.9" r="3.2"/><circle cx="18.4" cy="10.9" r="3.2"/></g><g fill="#fffdf6"><circle cx="7.2" cy="7.6" r="3.25"/><circle cx="12" cy="5.6" r="3.55"/><circle cx="16.8" cy="7.6" r="3.25"/><circle cx="5.6" cy="10.9" r="2.65"/><circle cx="18.4" cy="10.9" r="2.65"/></g><ellipse cx="4.5" cy="12.4" rx="2.3" ry="1.45" fill="#ecc0a4" transform="rotate(-24 4.5 12.4)"/><ellipse cx="19.5" cy="12.4" rx="2.3" ry="1.45" fill="#ecc0a4" transform="rotate(24 19.5 12.4)"/><ellipse cx="12" cy="14" rx="6" ry="6.3" fill="#f4d2b8" stroke="#d6a98e" stroke-width=".8"/><circle cx="9.6" cy="13.3" r="1.15" fill="#2a2622"/><circle cx="14.4" cy="13.3" r="1.15" fill="#2a2622"/><circle cx="9.25" cy="12.95" r=".35" fill="#fff"/><circle cx="14.05" cy="12.95" r=".35" fill="#fff"/><ellipse cx="12" cy="15.8" rx="1.65" ry="1.15" fill="#e58c8c"/><path d="M12 16.95v.75M12 17.7c-.55.7-1.35.8-1.9.35M12 17.7c.55.7 1.35.8 1.9.35" stroke="#8a5a4a" stroke-width=".85" fill="none" stroke-linecap="round"/><circle cx="8.2" cy="15.6" r="1" fill="#f2a39c" opacity=".5"/><circle cx="15.8" cy="15.6" r="1" fill="#f2a39c" opacity=".5"/></svg>'
    },
    famIcon(name) { return U.FAMILY_ICON[name] || ''; },
    famSVG(name) { return U.FAMILY_SVG[name] || ''; },
    famNo(name) { return U.FAMILY_NO[name] || ''; },
    famLabel(name) {
      const ic = U.FAMILY_ICON[name], no = U.FAMILY_NO[name];
      return (ic ? ic + ' ' : '') + String(name == null ? '' : name) + (no ? '(' + no + ')' : '');
    },
    famHTML(name) {
      const ic = U.FAMILY_ICON[name], svg = U.FAMILY_SVG[name], no = U.FAMILY_NO[name];
      const mark = svg || ic;
      return (mark ? '<span class="fam-ico' + (svg ? ' fam-ico-svg' : '') + '" aria-hidden="true">' + mark + '</span> ' : '') +
        U.esc(name == null ? '' : name) + (no ? '<span class="fam-no">(' + no + ')</span>' : '');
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
  const LS_DEL_V = 'cy_deleted_builtin_videos_v1';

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

    /* 동영상 보관함에서 '가린' 기본 동영상 ID 목록 — 영상 파일은 서버에 두고 이 브라우저에서만 숨김 */
    deletedBuiltinVideos: (function () {
      const raw = readJSON(LS_DEL_V, []);
      return Array.isArray(raw) ? raw.filter(x => typeof x === 'string' && x) : [];
    })(),
    isBuiltinVideoHidden(id) { return this.deletedBuiltinVideos.indexOf(id) !== -1; },
    hiddenBuiltinVideoCount() { return this.deletedBuiltinVideos.length; },
    hideBuiltinVideo(id) {
      if (!id || this.deletedBuiltinVideos.indexOf(id) !== -1) return false;
      this.deletedBuiltinVideos.push(id);
      writeJSON(LS_DEL_V, this.deletedBuiltinVideos);
      return true;
    },
    restoreBuiltinVideos() {
      const n = this.deletedBuiltinVideos.length;
      if (!n) return 0;
      this.deletedBuiltinVideos = [];
      writeJSON(LS_DEL_V, this.deletedBuiltinVideos);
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
        [LS_KEY, LS_OVR, LS_MOOD, LS_VISIT, LS_ROT, LS_DEL, LS_DEL_V].forEach(k => localStorage.removeItem(k));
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
        deletedBuiltinVideos: this.deletedBuiltinVideos.slice(),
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
      if (obj.deletedBuiltinVideos) {
        this.deletedBuiltinVideos = Array.isArray(obj.deletedBuiltinVideos) ? obj.deletedBuiltinVideos.filter(x => typeof x === 'string' && x) : [];
        writeJSON(LS_DEL_V, this.deletedBuiltinVideos);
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
