/* =========================================================
   vault.js — 입장 코드 기반 사진 암호화 보관함 (Web Crypto API)
   · 배포본의 사진은 모두 AES-GCM-256(.enc)으로 암호화되어 있습니다.
   · 입장 코드에서 PBKDF2-SHA256(salt, 250000회)로 256비트 키를 유도합니다.
   · 잠금 해제 시에만 브라우저 메모리에서 복호화해 Blob URL로 보여 주고,
     다시 잠그면 Blob URL을 모두 해제합니다.
   · 코드나 복호화 키는 서버로 보내지 않으며, 이 브라우저 탭의 sessionStorage에만
     잠금 해제 키를 두어 새로고침 동안 유지합니다(탭을 닫으면 사라짐).
   ========================================================= */
(function () {
  'use strict';

  const CONFIG_URL = 'secure/config.json';
  const SESSION_KEY = 'cy_vault_key_v1';
  const FLAG_KEY = 'cy_unlocked_v1';
  const MAGIC = 'NDG1';
  const IV_BYTES = 12;
  const TOKEN = 'NADIA-TREASURE-CHEST-VAULT-OK';
  const CONCURRENCY = 4;

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function enc(text) { return new TextEncoder().encode(text); }

  function wrongCodeError() {
    const e = new Error('입장 코드가 맞지 않아요.');
    e.code = 'WRONG_CODE';
    return e;
  }

  const Vault = {
    key: null,
    configCache: null,
    urls: {},          // 논리 경로('photos/f/x.jpg') → Blob URL
    pending: {},       // 논리 경로 → 복호화 대기 Promise (같은 파일 중복 요청 합치기)
    queue: [],
    active: 0,
    ready: false,
    busy: false,
    onProgress: null,

    supported() {
      return !!(window.crypto && window.crypto.subtle && window.fetch);
    },

    async loadConfig() {
      if (this.configCache) return this.configCache;
      const res = await fetch(CONFIG_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error('암호화 설정을 불러오지 못했어요 (' + res.status + ')');
      this.configCache = await res.json();
      return this.configCache;
    },

    async deriveKey(code, cfg) {
      const kdf = cfg.kdf || {};
      const base = await crypto.subtle.importKey('raw', enc(code), 'PBKDF2', false, ['deriveKey']);
      return crypto.subtle.deriveKey(
        {
          name: 'PBKDF2',
          salt: b64ToBytes(kdf.salt),
          iterations: kdf.iterations || 250000,
          hash: kdf.hash || 'SHA-256'
        },
        base,
        { name: 'AES-GCM', length: 256 },
        true,
        ['decrypt']
      );
    },

    async decryptBuffer(buffer, key, aad) {
      const bytes = new Uint8Array(buffer);
      const magic = String.fromCharCode.apply(null, bytes.subarray(0, 4));
      if (magic !== (this.configCache.magic || MAGIC)) throw new Error('암호화 파일 형식이 올바르지 않아요.');
      const iv = bytes.subarray(4, 4 + (this.configCache.ivBytes || IV_BYTES));
      const data = bytes.subarray(4 + (this.configCache.ivBytes || IV_BYTES));
      return crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv, additionalData: enc(aad) },
        key,
        data
      );
    },

    async verifyKey(key, cfg) {
      try {
        const res = await fetch(cfg.check || 'secure/check.enc', { cache: 'no-store' });
        if (!res.ok) return false;
        const plain = await this.decryptBuffer(await res.arrayBuffer(), key, 'check');
        return new TextDecoder().decode(plain) === TOKEN;
      } catch (e) {
        return false;
      }
    },

    mimeFor(path) {
      const p = path.toLowerCase();
      if (p.endsWith('.png')) return 'image/png';
      if (p.endsWith('.webp')) return 'image/webp';
      if (p.endsWith('.gif')) return 'image/gif';
      if (p.endsWith('.mp3')) return 'audio/mpeg';
      if (p.endsWith('.mp4') || p.endsWith('.m4v')) return 'video/mp4';
      if (p.endsWith('.webm')) return 'video/webm';
      if (p.endsWith('.mov')) return 'video/quicktime';
      return 'image/jpeg';
    },

    builtinPaths() {
      const out = [];
      const photos = (window.CY_DATA && CY_DATA.photos) || [];
      photos.forEach(p => {
        if (p.src && out.indexOf(p.src) < 0) out.push(p.src);
        if (p.thumb && out.indexOf(p.thumb) < 0) out.push(p.thumb);
      });
      return out;
    },

    async decryptOne(path) {
      if (this.urls[path]) return this.urls[path];
      if (!this.key) {
        const e = new Error('잠금을 먼저 해제해 주세요.');
        e.code = 'LOCKED';
        throw e;
      }
      const res = await fetch(path + '.enc');
      if (!res.ok) throw new Error(path + ' 복호화 실패 (' + res.status + ')');
      const plain = await this.decryptBuffer(await res.arrayBuffer(), this.key, path);
      const url = URL.createObjectURL(new Blob([plain], { type: this.mimeFor(path) }));
      this.urls[path] = url;
      return url;
    },

    /* 지연 복호화: 사진 2천 장을 한 번에 풀지 않고, 화면에 보이는 것부터
       큐에 넣어 동시 4개까지만 차례로 복호화합니다. */
    load(path) {
      if (this.urls[path]) return Promise.resolve(this.urls[path]);
      if (this.pending[path]) return this.pending[path];
      if (!this.key) {
        const e = new Error('잠금을 먼저 해제해 주세요.');
        e.code = 'LOCKED';
        return Promise.reject(e);
      }
      const job = { path, res: null, rej: null };
      const p = new Promise((res, rej) => { job.res = res; job.rej = rej; });
      this.pending[path] = p;
      this.queue.push(job);
      this.pump();
      return p;
    },

    pump() {
      while (this.active < CONCURRENCY && this.queue.length) {
        const job = this.queue.shift();
        this.active++;
        this.decryptOne(job.path).then(url => {
          delete this.pending[job.path];
          job.res(url);
        }).catch(err => {
          delete this.pending[job.path];
          job.rej(err);
        }).finally(() => {
          this.active--;
          this.pump();
        });
      }
    },

    /* 한꺼번에 여러 개를 미리 풀 때 (사용 안 해도 됨) */
    async decryptAll(onProgress) {
      const list = this.builtinPaths();
      let done = 0;
      for (const path of list) {
        await this.load(path);
        done++;
        if (onProgress) onProgress(done, list.length);
      }
      this.ready = true;
    },

    saveSession(rawKey) {
      try {
        sessionStorage.setItem(SESSION_KEY, bytesToB64(new Uint8Array(rawKey)));
        sessionStorage.setItem(FLAG_KEY, '1');
      } catch (e) { /* 저장소를 못 쓰면 이번 페이지만 열림 */ }
    },

    hasSession() {
      try { return !!sessionStorage.getItem(SESSION_KEY); } catch (e) { return false; }
    },

    clearSession() {
      try {
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem(FLAG_KEY);
      } catch (e) { /* noop */ }
    },

    /* 입장 코드로 잠금 해제: 키 유도 → 확인 토큰 복호화 → 사진 전체 복호화 */
    async unlock(code) {
      if (!this.supported()) {
        const e = new Error('이 브라우저에서는 암호화 복호화(Web Crypto)를 사용할 수 없어요. HTTPS 또는 localhost로 열어 주세요.');
        e.code = 'UNSUPPORTED';
        throw e;
      }
      this.busy = true;
      try {
        const cfg = await this.loadConfig();
        const key = await this.deriveKey(String(code || '').trim(), cfg);
        const ok = await this.verifyKey(key, cfg);
        if (!ok) throw wrongCodeError();
        this.key = key;
        try { this.saveSession(await crypto.subtle.exportKey('raw', key)); } catch (e) { /* noop */ }
        this.ready = true;
        return true;
      } catch (e) {
        if (e && e.code === 'WRONG_CODE') { this.ready = false; this.key = null; }
        throw e;
      } finally {
        this.busy = false;
      }
    },

    /* 새로고침 후 이 탭의 세션 키로 조용히 복원 */
    async restore() {
      if (!this.supported()) return false;
      let rawB64 = null;
      try { rawB64 = sessionStorage.getItem(SESSION_KEY); } catch (e) { return false; }
      if (!rawB64) return false;
      this.busy = true;
      try {
        const cfg = await this.loadConfig();
        const key = await crypto.subtle.importKey('raw', b64ToBytes(rawB64), { name: 'AES-GCM' }, true, ['decrypt']);
        const ok = await this.verifyKey(key, cfg);
        if (!ok) { this.clearSession(); return false; }
        this.key = key;
        this.ready = true;
        return true;
      } catch (e) {
        this.clearSession();
        return false;
      } finally {
        this.busy = false;
      }
    },

    urlFor(path) {
      return this.urls[path] || '';
    },

    /* 다시 잠그기: 복호화한 Blob URL과 키를 모두 해제 */
    lock() {
      if (window.CY && CY.bgm && typeof CY.bgm.onVaultLock === 'function') {
        try { CY.bgm.onVaultLock(); } catch (e) { /* noop */ }
      }
      Object.keys(this.urls).forEach(k => {
        try { URL.revokeObjectURL(this.urls[k]); } catch (e) { /* noop */ }
      });
      this.urls = {};
      const lockErr = new Error('잠겼어요.');
      this.queue.forEach(job => { try { delete this.pending[job.path]; job.rej(lockErr); } catch (e) { /* noop */ } });
      this.queue = [];
      this.key = null;
      this.ready = false;
      this.clearSession();
    }
  };

  CY.vault = Vault;
})();
