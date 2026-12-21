/* =========================================================
   video.js — 동영상 보관함 + 브라우저 안 편집실
   자르기 · 필터 · 속도 · 자막 → Canvas + MediaRecorder로 WebM 렌더
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;
  /* 기본 수록 동영상(암호화 배포본): 잠금 해제 후 복호화한 Blob URL을 씁니다 */
  function thumbMedia(path) {
    if (window.CY && CY.vault) return CY.vault.urlFor(path) || '';
    return path || '';
  }

  /* 동영상 고유 번호: 기본 수록 v01~v232 → #V001~#V232 (로컬 업로드는 #VL001…) */
  function videoNum(id) {
    const m = /^v(\d+)$/i.exec(String(id || ''));
    if (m) return '#V' + String(Number(m[1])).padStart(3, '0');
    return '';
  }

  /* ───────── 동영상 판별 · 드롭 수집 · 대용량 안전 해시 도우미 ───────── */
  const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm|mkv|avi|ogv|3gp|mpg|mpeg|ts)$/i;
  function isVideoFile(file) {
    if (!file) return false;
    const type = String(file.type || '').toLowerCase();
    if (type.indexOf('video/') === 0) return true;
    return VIDEO_EXT_RE.test(file.name || '');
  }
  function videoMime(file) {
    const t = String((file && file.type) || '');
    if (t) return t;
    const n = String((file && file.name) || '').toLowerCase();
    if (/\.webm$/.test(n)) return 'video/webm';
    if (/\.mov$/.test(n)) return 'video/quicktime';
    if (/\.mkv$/.test(n)) return 'video/x-matroska';
    if (/\.avi$/.test(n)) return 'video/x-msvideo';
    return 'video/mp4';
  }
  function filePath(f) {
    return (f && (f._relPath || f.webkitRelativePath || f.name)) || '';
  }
  function sortByPath(files) {
    return files.slice().sort((a, b) => filePath(a).localeCompare(filePath(b), 'ko', { numeric: true, sensitivity: 'base' }));
  }
  function readEntriesAll(reader) {
    return new Promise((resolve, reject) => {
      const out = [];
      const next = () => reader.readEntries(batch => {
        if (!batch || !batch.length) { resolve(out); return; }
        for (let i = 0; i < batch.length; i++) out.push(batch[i]);
        next();
      }, reject);
      next();
    });
  }
  async function walkEntry(entry, out, depth) {
    if (!entry || (depth || 0) > 12) return;
    if (entry.isFile) {
      const file = await new Promise(resolve => entry.file(resolve, () => resolve(null))).catch(() => null);
      if (file && isVideoFile(file)) {
        if (!file.webkitRelativePath && entry.fullPath) {
          try { file._relPath = String(entry.fullPath).replace(/^\//, ''); } catch (e) { /* noop */ }
        }
        out.push(file);
      }
      return;
    }
    if (entry.isDirectory) {
      let children = [];
      try { children = await readEntriesAll(entry.createReader()); } catch (e) { children = []; }
      for (let i = 0; i < children.length; i++) await walkEntry(children[i], out, (depth || 0) + 1);
    }
  }
  function hasDraggedFiles(e) {
    const dt = e && e.dataTransfer;
    if (!dt) return false;
    const types = dt.types ? Array.prototype.slice.call(dt.types) : [];
    return types.indexOf('Files') !== -1 || (dt.files && dt.files.length > 0) || (dt.items && dt.items.length > 0 && types.length === 0);
  }

  /* ───────── 동영상 내용 기반 해시 (중복 동영상 판별) ─────────
     8MB 이하는 파일 전체를 SHA-256, 큰 동영상은 메모리 폭발을 막기 위해
     크기 + 앞 2MB + 가운데 1MB + 뒤 2MB 샘플만 읽어 해시합니다. */
  const HASH_FULL_LIMIT = 8 * 1024 * 1024;
  const HASH_SAMPLE = 2 * 1024 * 1024;
  function bytesToHex(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
    return s;
  }
  /* crypto.subtle을 쓸 수 없는 환경(http LAN 등 비보안 출처)을 위한 내장 SHA-256 */
  function sha256Fallback(data) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const len = data.length;
    const padded = new Uint8Array((((len + 9 + 63) >> 6) << 6));
    padded.set(data);
    padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    const bitLen = len * 8;
    dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(padded.length - 4, bitLen >>> 0, false);
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map(x => x.toString(16).padStart(8, '0')).join('');
  }
  async function hashBlob(blob) {
    if (!blob) return null;
    try {
      let buf;
      if (blob.size <= HASH_FULL_LIMIT) {
        buf = await blob.arrayBuffer();
      } else {
        const midLen = HASH_SAMPLE / 2;
        const midStart = Math.max(0, Math.floor(blob.size / 2) - midLen / 2);
        const parts = await Promise.all([
          blob.slice(0, HASH_SAMPLE).arrayBuffer(),
          blob.slice(midStart, midStart + midLen).arrayBuffer(),
          blob.slice(Math.max(0, blob.size - HASH_SAMPLE)).arrayBuffer()
        ]);
        const tag = new TextEncoder().encode('VID-SAMPLE-V1:' + blob.size + ':');
        buf = new Uint8Array(tag.length + parts.reduce((n, p) => n + p.byteLength, 0));
        buf.set(tag, 0);
        let off = tag.length;
        parts.forEach(p => { buf.set(new Uint8Array(p), off); off += p.byteLength; });
      }
      if (window.crypto && crypto.subtle && crypto.subtle.digest) {
        return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)));
      }
      return sha256Fallback(new Uint8Array(buf));
    } catch (e) { return null; }
  }

  const state = {
    videos: [],
    current: null,
    urls: {},
    thumbUrls: {},
    loading: false,
    saving: false,
    deduping: false,
    storage: null,
    settings: {
      filter: 'original',
      brightness: 100,
      contrast: 100,
      speed: 1,
      start: 0,
      end: 0,
      top: '',
      bottom: ''
    },
    playing: false,
    rendering: false,
    recorder: null,
    chunks: [],
    outputBlob: null,
    outputUrl: null,
    outputMime: 'video/webm',
    rafId: 0,
    audioCtx: null,
    audioSrc: null,
    streamDest: null,
    lastTime: 0,
    /* 구간 재생(A ~ B) — 영상마다 새로 잡고, 다른 영상으로 바꾸면 초기화 */
    clip: { a: null, b: null, loop: true, playing: false, dragging: false, loops: 0, raf: 0 },
    listScroll: 0,
    /* 보관함 조회(검색·필터·정렬) — 내부 값은 원본 이름 키 그대로 */
    lookup: { q: '', year: 'all', family: 'all', theme: 'all', sort: 'new' }
  };

  const el = {};
  const FILTERS = {
    original: { label: '원본', css: 'none', stamp: false },
    cy: { label: '싸이월드 레트로', css: 'sepia(0.2) saturate(1.35) contrast(1.06) brightness(1.05)', stamp: true, tint: 'rgba(255,120,40,0.10)' },
    sepia: { label: '세피아', css: 'sepia(0.82) contrast(1.04) brightness(1.02)', stamp: false },
    mono: { label: '흑백', css: 'grayscale(1) contrast(1.12)', stamp: false },
    vivid: { label: '생생하게', css: 'saturate(1.55) contrast(1.1) brightness(1.02)', stamp: false }
  };

  const Video = {
    state,

    async init() {
      ['videoList', 'videoCount', 'videoInput', 'uploadVideoBtn', 'videoDrop', 'editorCard',
        'uploadVideoFolderBtn', 'videoFolderInput', 'videoDedupeBtn', 'videoDropOverlay',
        'videoStorageBadge', 'videoStorageUsed', 'videoStorageQuota', 'videoStorageBar', 'videoStorageSub',
        'editorCanvas', 'stageEmpty', 'stageBadge', 'stageNum', 'stageSubtitleTop', 'stageSubtitleBottom',
        'trimStart', 'trimEnd', 'trimLabel', 'trimStartLabel', 'trimEndLabel',
        'filterChips', 'filterLabel', 'brightness', 'brightnessOut', 'contrast', 'contrastOut',
        'speed', 'speedLabel', 'subTop', 'subBottom', 'renderBtn', 'presetBtn', 'renderProgress',
        'renderBar', 'renderStatus', 'renderResult', 'renderPreview', 'downloadRender', 'saveRender',
        'mimeLabel', 'playPreview', 'stopPreview', 'mutePreview', 'presetList', 'presetCount',
        'clipBar', 'clipTrack', 'clipRange', 'clipMarkA', 'clipMarkB', 'clipPlayhead',
        'clipNow', 'clipTotal', 'clipRangeLabel', 'clipSetA', 'clipSetB', 'clipPlay', 'clipLoop', 'clipReset',
        'videoSearch', 'videoSearchClear', 'videoYear', 'videoFamily', 'videoTheme', 'videoSort',
        'videoFilterReset', 'videoResultCount', 'videoEmpty', 'videoEmptyReset'
      ].forEach(id => { el[id] = document.getElementById(id); });

      state.canvas = el.editorCanvas;
      state.ctx = el.editorCanvas.getContext('2d');
      state.stage = el.editorCanvas.closest('.stage');

      this.makeVideoElement();
      this.bind();
      await this.load();
      await this.renderPresets();
      await this.refreshStorage();
      this.paintUI();
    },

    makeVideoElement() {
      const v = document.createElement('video');
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.preload = 'auto';
      v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
      document.body.appendChild(v);
      state.video = v;

      v.addEventListener('loadedmetadata', async () => {
        if (!state.current) return;
        const cur = state.current;
        let dur = v.duration;
        if (!isFinite(dur) || dur <= 0) {
          el.renderStatus.textContent = '영상 길이를 확인하는 중…';
          dur = await this.resolveDuration(v);
          if (dur > 0) { try { v.currentTime = 0; } catch (e) { /* noop */ } }
        }
        if (!state.current || state.current !== cur) return;
        if (!dur || !isFinite(dur)) dur = state.current.duration || 0;
        if (dur && (!state.current.duration || !isFinite(state.current.duration))) {
          state.current.duration = dur;
          if (!state.current.builtin) {
            try { CY.store.put('videos', Object.assign({}, state.current, { duration: dur })); } catch (e) { /* noop */ }
          }
          this.renderList();
        }
        state.settings.start = 0;
        state.settings.end = dur;
        el.trimStart.max = String(dur);
        el.trimEnd.max = String(dur);
        el.trimStart.value = '0';
        el.trimEnd.value = String(dur);
        this.resizeCanvas(v.videoWidth, v.videoHeight);
        this.paintTrim();
        this.paintUI();
        this.paintClip();
        this.draw();
      });
      v.addEventListener('seeked', () => { this.draw(); this.paintClip(); });
      v.addEventListener('loadeddata', () => this.draw());
      /* timeupdate·rAF 양쪽에서 구간 끝(B) 도달을 확인해 탭이 가려져도 반복이 끊기지 않게 */
      v.addEventListener('timeupdate', () => {
        this.paintClip();
        this.clipCheck();
      });
      v.addEventListener('play', () => {
        state.playing = true;
        if (!state.rendering) { el.stageBadge.textContent = 'PREVIEW'; el.stageBadge.classList.remove('rec'); }
        this.paintTransport();
      });
      v.addEventListener('pause', () => {
        state.playing = false;
        if (state.clip.playing) {
          state.clip.playing = false;
          cancelAnimationFrame(state.clip.raf || 0); state.clip.raf = 0;
          this.paintClip();
        }
        this.paintTransport();
      });
      v.addEventListener('ended', () => {
        state.playing = false;
        if (state.clip.playing) {
          const c = state.clip, cur = state.current;
          if (c.loop && cur && this.clipDuration() > 0) {
            try { v.currentTime = c.a != null ? c.a : 0; } catch (e) { /* noop */ }
            c.loops = (c.loops || 0) + 1;
            try { v.play(); } catch (e) { /* noop */ }
          } else {
            c.playing = false; cancelAnimationFrame(c.raf || 0); c.raf = 0;
            this.paintClip();
          }
        }
        this.paintTransport();
      });
      v.addEventListener('error', () => {
        if (!state.current) return;
        U.toast('이 영상은 브라우저가 재생할 수 없어요. MP4(H.264)나 WebM으로 변환해 주세요.', 'bad');
      });
    },

    /* MediaRecorder가 만든 WebM처럼 duration이 Infinity인 파일의 실제 길이 구하기 */
    resolveDuration(v) {
      return new Promise((resolve) => {
        if (isFinite(v.duration) && v.duration > 0) return resolve(v.duration);
        let done = false;
        const finish = () => {
          if (done) return; done = true;
          clearTimeout(timer);
          v.removeEventListener('durationchange', finish);
          v.removeEventListener('seeked', finish);
          resolve(isFinite(v.duration) && v.duration > 0 ? v.duration : 0);
        };
        const timer = setTimeout(finish, 3500);
        v.addEventListener('durationchange', finish);
        v.addEventListener('seeked', finish);
        try { v.currentTime = 1e7; } catch (e) { finish(); }
      });
    },

    resizeCanvas(w, h) {      if (!w || !h) return;
      const maxW = 1280;
      const scale = Math.min(1, maxW / w);
      state.canvas.width = Math.round(w * scale);
      state.canvas.height = Math.round(h * scale);
      if (state.stage) state.stage.style.aspectRatio = state.canvas.width + ' / ' + state.canvas.height;
    },

    /* ───────── 보관함 ───────── */
    builtinList() {
      const list = (window.CY_DATA && CY_DATA.videos) || [];
      const hidden = (window.CY && CY.meta && CY.meta.isBuiltinVideoHidden) ? (id) => CY.meta.isBuiltinVideoHidden(id) : () => false;
      return list.filter(v => !hidden(v.id)).map(v => ({
        id: v.id, num: videoNum(v.id), name: v.title || v.memo || v.id, title: v.title || '', date: v.date || '',
        category: (v.themes || [])[0] || '', themes: (v.themes || []).slice(), tags: (v.tags || []).slice(), memo: v.memo || '',
        duration: v.duration || 0, size: v.size || 0, w: v.w, h: v.h,
        created: 0, builtin: true, srcPath: v.src, thumbPath: v.thumb,
        thumb: thumbMedia(v.thumb)
      })).sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(a.id).localeCompare(String(b.id)));
    },

    async load() {
      const uploads = (await CY.store.all('videos')).sort((a, b) => (b.created || 0) - (a.created || 0));
      /* 로컬 업로드는 이른 등록 순으로 #VL001… 번호를 붙임 */
      const upAsc = uploads.slice().sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
      const upNum = {};
      upAsc.forEach((u, i) => { upNum[u.id] = '#VL' + String(i + 1).padStart(3, '0'); });
      uploads.forEach(u => { u.num = upNum[u.id]; });
      state.videos = this.builtinList().concat(uploads);
      if (state.current && !state.videos.some(v => v.id === state.current.id)) this.clearCurrent();
      this.renderList();
      await this.refreshStorage();
      this.refreshBuiltin();
      this.paintUI();
      this.paintClip();
    },

    /* 기본 수록 동영상 썸네일(35장)을 잠금 해제 상태에서 복호화해 목록에 채움 */
    async refreshBuiltin() {
      const built = state.videos.filter(v => v.builtin);
      if (!built.length) return;
      if (!window.CY || !CY.vault) {
        built.forEach(v => { if (v.thumbPath && !v.thumb) v.thumb = v.thumbPath; });
        this.renderList();
        return;
      }
      if (!CY.vault.key) return;
      let changed = false;
      for (const v of built) {
        if (v.thumb || !v.thumbPath) continue;
        try {
          v.thumb = await CY.vault.load(v.thumbPath);
          changed = true;
        } catch (e) { break; }
      }
      if (changed) this.renderList();
    },

    /* 다시 잠글 때: 기본 동영상에서 만든 Blob URL 정리 */
    onVaultLock() {
      state.videos.filter(v => v.builtin).forEach(v => {
        if (state.urls[v.id]) { try { URL.revokeObjectURL(state.urls[v.id]); } catch (e) { /* noop */ } delete state.urls[v.id]; }
        v.thumb = '';
      });
      if (state.current && state.current.builtin) {
        try { this.stopPreview(); } catch (e) { /* noop */ }
        try { this.stopClip(false); } catch (e) { /* noop */ }
        state.current = null;
        this.resetClip(false);
        try { state.video.removeAttribute('src'); state.video.load(); } catch (e) { /* noop */ }
        if (el.stageEmpty) el.stageEmpty.hidden = false;
        if (el.renderBtn) el.renderBtn.disabled = true;
        if (el.presetBtn) el.presetBtn.disabled = true;
        if (el.renderResult) el.renderResult.hidden = true;
        if (state.stage) state.stage.style.aspectRatio = '16 / 9';
      }
      this.renderList();
      this.paintUI();
      this.paintClip();
    },

    /* ───────── 저장 용량 표시 (사진첩과 같은 CY.store.estimate 사용) ───────── */
    async refreshStorage() {
      let est = null;
      try { est = await CY.store.estimate(); } catch (e) { est = null; }
      if (!est) return null;
      state.storage = est;
      const quotaTxt = est.quota ? ('약 ' + U.fmtBytes(est.quota)) : '알 수 없음';
      if (el.videoStorageUsed) el.videoStorageUsed.textContent = U.fmtBytes(est.usage);
      if (el.videoStorageQuota) el.videoStorageQuota.textContent = quotaTxt;
      if (el.videoStorageBar) {
        const pct = est.quota ? Math.min(100, est.usage / est.quota * 100) : 0;
        el.videoStorageBar.style.width = (est.quota ? (est.usage > 0 ? Math.max(2, pct) : 0) : 8) + '%';
      }
      if (el.videoStorageSub) {
        const uploaded = (est.stores && est.stores.videos ? est.stores.videos.count : 0);
        const usingEstimate = est.supported && est.quota;
        el.videoStorageSub.textContent = '올린 영상 ' + uploaded + '편 · ' +
          (usingEstimate ? ((est.usage / est.quota) * 100).toFixed(1) + '% 사용' : 'IndexedDB 합계 기준');
      }
      if (el.videoStorageBadge) {
        el.videoStorageBadge.title = (est.supported && est.quota)
          ? '브라우저가 알려 준 이 사이트의 저장 사용량 · 최대 할당량'
          : '브라우저가 용량 정보를 주지 않아 IndexedDB에 담긴 합계로 표시합니다';
      }
      return est;
    },
    /* ───────── 보관함 조회(검색 · 필터 · 정렬) ───────── */
    lookupActive() {
      const f = state.lookup;
      return !!(f.q || f.year !== 'all' || f.family !== 'all' || f.theme !== 'all');
    },

    /* 영상 한 편의 검색용 문자열 — 번호·제목·메모·날짜(.과 - 모두)·가족(태그+표시명)·종류 */
    lookupHay(v) {
      const tags = Array.isArray(v.tags) ? v.tags : [];
      const themes = (Array.isArray(v.themes) && v.themes.length) ? v.themes : (v.category ? [v.category] : []);
      const date = v.date || '';
      const parts = [
        v.num || '', String(v.num || '').replace('#', ''),
        v.title || '', v.name || '', v.memo || '',
        tags.join(' '), tags.map(t => (U.famLabel ? U.famLabel(t) : t)).join(' '),
        themes.join(' '),
        date, date.replace(/-/g, '.'),
        date.slice(0, 7), date.slice(0, 7).replace('-', '.'),
        date.slice(0, 4)
      ];
      return parts.join(' ').toLowerCase().replace(/\./g, '-');
    },

    /* 고유 번호(#V200 · #VL001)의 종류와 숫자 */
    numInfo(v) {
      const s = String(v.num || '');
      let m = /^#V(\d+)$/i.exec(s);
      if (m) return { kind: 'v', n: parseInt(m[1], 10) };
      m = /^#VL(\d+)$/i.exec(s);
      if (m) return { kind: 'l', n: parseInt(m[1], 10) };
      return null;
    },

    /* 검색 토큰 하나가 영상과 맞는지
       - '#V200' · 'V200' · '200' · '#VL001' · 'L001' 같은 고유 번호(대소문자·# 무관)
       - 날짜/연도('2017', '2017-08', '2017.08.12' — .과 - 모두) · 제목 · 메모 · 가족 태그 · 종류 */
    matchTerm(v, term, hay, info) {
      const raw = term.toLowerCase().replace(/^#/, '');
      let m;
      if ((m = /^v(\d{1,4})$/.exec(raw))) {
        return !!info && info.kind === 'v' && info.n === parseInt(m[1], 10);
      }
      if ((m = /^(?:vl|l)(\d{1,4})$/.exec(raw))) {
        return !!info && info.kind === 'l' && info.n === parseInt(m[1], 10);
      }
      if ((m = /^(\d{1,3})$/.exec(raw))) {
        /* 1~3자리 숫자는 영상 고유 번호로만 찾는다 (2005 같은 연도와 섞이지 않게) */
        const n = parseInt(m[1], 10);
        return !!info && info.n === n;
      }
      return hay.indexOf(raw.replace(/\./g, '-')) !== -1;
    },

    matchesLookup(v, terms, hay, info) {
      const f = state.lookup;
      if (f.year !== 'all' && (v.date || '').slice(0, 4) !== f.year) return false;
      if (f.family !== 'all' && !(Array.isArray(v.tags) && v.tags.indexOf(f.family) !== -1)) return false;
      if (f.theme !== 'all') {
        const themes = (Array.isArray(v.themes) && v.themes.length) ? v.themes : (v.category ? [v.category] : []);
        if (themes.indexOf(f.theme) === -1) return false;
      }
      for (let i = 0; i < terms.length; i++) {
        if (!this.matchTerm(v, terms[i], hay, info)) return false;
      }
      return true;
    },

    /* 검색어·연도·가족·종류를 적용하고 고른 순서로 정렬한 목록 */
    filtered() {
      const f = state.lookup;
      const terms = String(f.q || '').toLowerCase().split(/\s+/).filter(Boolean);
      const numKey = (v) => { const p = this.numInfo(v); return p ? (p.kind === 'v' ? p.n : 100000 + p.n) : 999999; };
      const list = state.videos.filter(v => this.matchesLookup(v, terms, this.lookupHay(v), this.numInfo(v)));
      if (f.sort === 'old') {
        list.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.created || 0) - (b.created || 0) || numKey(a) - numKey(b));
      } else if (f.sort === 'num') {
        list.sort((a, b) => numKey(a) - numKey(b) || (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
      } else {
        list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0) || numKey(a) - numKey(b));
      }
      return list;
    },

    /* 연도·가족·종류 선택지 — 지금 보관함에 있는 영상 기준, 고른 값이 사라지면 '전체'로 */
    buildLookupOptions() {
      const f = state.lookup;
      const D = window.CY_DATA || {};
      if (el.videoFamily) {
        const fams = Array.isArray(D.family) ? D.family : [];
        el.videoFamily.innerHTML = '<option value="all">전체 가족</option>' +
          fams.map(n => '<option value="' + U.esc(n) + '">' + U.esc(U.famLabel ? U.famLabel(n) : n) + '</option>').join('');
        el.videoFamily.value = fams.indexOf(f.family) !== -1 ? f.family : 'all';
        if (el.videoFamily.value !== f.family) f.family = 'all';
      }
      if (el.videoTheme) {
        const themes = Array.isArray(D.themes) ? D.themes.slice() : [];
        state.videos.forEach(v => {
          const list = (Array.isArray(v.themes) && v.themes.length) ? v.themes : (v.category ? [v.category] : []);
          list.forEach(t => { if (t && themes.indexOf(t) === -1) themes.push(t); });
        });
        el.videoTheme.innerHTML = '<option value="all">전체 종류</option>' +
          themes.map(t => '<option value="' + U.esc(t) + '">' + U.esc(t) + '</option>').join('');
        el.videoTheme.value = themes.indexOf(f.theme) !== -1 ? f.theme : 'all';
        if (el.videoTheme.value !== f.theme) f.theme = 'all';
      }
      if (el.videoYear) {
        const years = Array.from(new Set(state.videos.map(v => (v.date || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)))).sort().reverse();
        el.videoYear.innerHTML = '<option value="all">전체 연도</option>' +
          years.map(y => '<option value="' + y + '">' + y + '년</option>').join('');
        el.videoYear.value = years.indexOf(f.year) !== -1 ? f.year : 'all';
        if (el.videoYear.value !== f.year) f.year = 'all';
      }
      if (el.videoSort) el.videoSort.value = f.sort;
    },

    syncLookupChrome() {
      const f = state.lookup;
      const active = this.lookupActive();
      if (el.videoSearchClear) el.videoSearchClear.hidden = !f.q;
      if (el.videoFilterReset) el.videoFilterReset.disabled = !active;
      if (el.videoCount) el.videoCount.classList.toggle('is-filtered', active);
    },

    applyLookup(resetScroll) {
      this.buildLookupOptions();
      this.syncLookupChrome();
      this.renderList({ keepScroll: resetScroll === false });
    },

    resetLookup() {
      state.lookup = { q: '', year: 'all', family: 'all', theme: 'all', sort: 'new' };
      if (el.videoSearch) el.videoSearch.value = '';
      this.applyLookup();
    },

    renderList(opts) {
      const list = el.videoList;
      const keep = !(opts && opts.keepScroll === false);
      /* 목록을 다시 그려도 보던 스크롤 위치는 그대로 유지 (검색·필터를 바꿀 때만 맨 위로) */
      const keepScroll = keep ? (list.scrollTop || state.listScroll || 0) : 0;
      this.buildLookupOptions();
      this.syncLookupChrome();
      const visible = this.filtered();
      const total = state.videos.length;
      const active = this.lookupActive();
      list.innerHTML = '';
      this.paintCounts(visible.length, total, active);
      if (el.videoEmpty) el.videoEmpty.hidden = !(total > 0 && visible.length === 0);
      if (!total) {
        const li = document.createElement('li');
        li.className = 'video-empty';
        li.textContent = '보관함에 표시할 영상이 없어요. ＋ 동영상 올리기로 담아 보세요.';
        list.appendChild(li);
        list.scrollTop = 0;
        state.listScroll = 0;
        return;
      }
      if (!visible.length) {
        list.scrollTop = 0;
        state.listScroll = 0;
        return;
      }
      visible.forEach(v => {
        const li = document.createElement('li');
        const row = document.createElement('div');
        row.className = 'video-item' + (state.current && state.current.id === v.id ? ' is-on' : '');
        row.dataset.id = v.id;
        row.setAttribute('role', 'button');
        row.tabIndex = 0;
        const thumb = document.createElement('span');
        thumb.className = 'v-thumb';
        if (v.thumb) {
          const img = document.createElement('img');
          img.src = v.thumb; img.alt = '';
          thumb.appendChild(img);
        } else thumb.textContent = '🎞️';
        if (v.num) {
          const num = document.createElement('span');
          num.className = 'v-num';
          num.textContent = v.num;
          thumb.appendChild(num);
        }
        const meta = document.createElement('span');
        meta.className = 'v-meta';
        const noteParts = [];
        if (v.category) noteParts.push(v.category);
        if (Array.isArray(v.tags) && v.tags.length) noteParts.push.apply(noteParts, v.tags.map(t => U.famLabel(t)));
        if (v.memo) noteParts.push(v.memo);
        const note = noteParts.join(' · ');
        meta.innerHTML = '<span class="v-name">' + U.esc(v.name) + '</span>' +
          '<span class="v-sub">' + U.fmtClock(v.duration || 0) + ' · ' + U.fmtBytes(v.size) +
          (v.date ? ' · ' + U.esc(U.fmtDate(v.date)) : '') + '</span>' +
          (note ? '<span class="v-sub v-note" title="' + U.esc(note) + '">' + U.esc(note) + '</span>' : '');
        row.appendChild(thumb); row.appendChild(meta);
        /* 기본 영상·직접 올린 영상 모두 삭제 버튼 (기본 영상은 이 브라우저에서만 가림) */
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'v-del';
        del.textContent = '🗑';
        del.dataset.id = v.id;
        del.setAttribute('aria-label', v.name + ' 삭제');
        del.title = v.builtin
          ? '이 영상을 이 브라우저 보관함에서 가리기 (서버 영상은 그대로 · 설정에서 복구)'
          : '이 영상을 보관함에서 지우기 (되돌릴 수 없음)';
        del.addEventListener('click', (e) => { e.stopPropagation(); this.deleteVideo(v.id); });
        row.appendChild(del);
        row.addEventListener('click', () => this.selectVideo(v.id));
        row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.selectVideo(v.id); } });
        li.appendChild(row);
        list.appendChild(li);
      });
      list.scrollTop = keepScroll;
      state.listScroll = list.scrollTop;
    },

    /* 동영상 편수 표시를 한곳에서 갱신 (#videoCount · 결과 건수 · 소개 카드 · 잠금 화면 통계) */
    paintCounts(filteredCount, totalCount, active) {
      const total = totalCount != null ? totalCount : state.videos.length;
      const shown = filteredCount != null ? filteredCount : this.filtered().length;
      const isActive = active != null ? active : this.lookupActive();
      if (el.videoCount) {
        el.videoCount.textContent = isActive ? (shown + ' / ' + total) : String(total);
        el.videoCount.title = isActive ? ('조건에 맞는 영상 ' + shown + '편 · 전체 ' + total + '편') : ('전체 영상 ' + total + '편');
      }
      if (el.videoResultCount) el.videoResultCount.textContent = isActive ? (shown + '편 / 전체 ' + total + '편') : ('전체 ' + total + '편');
      const about = document.getElementById('aboutVideoCount');
      if (about) about.textContent = String(total);
      if (CY.lock && CY.lock.updateStats) { try { CY.lock.updateStats(); } catch (e) { /* noop */ } }
    },

    /* 재생 중인 영상과 무대 비우기 (삭제·복구 시) */
    clearCurrent() {
      try { this.stopPreview(); } catch (e) { /* noop */ }
      try { this.stopClip(false); } catch (e) { /* noop */ }
      state.current = null;
      this.resetClip(false);
      try { state.video.pause(); state.video.removeAttribute('src'); state.video.load(); } catch (e) { /* noop */ }
      if (el.stageEmpty) el.stageEmpty.hidden = false;
      if (el.renderBtn) el.renderBtn.disabled = true;
      if (el.presetBtn) el.presetBtn.disabled = true;
      if (el.renderResult) el.renderResult.hidden = true;
      if (el.renderProgress) el.renderProgress.hidden = true;
      if (state.stage) state.stage.style.aspectRatio = '16 / 9';
      this.draw();
      this.paintUI();
      this.paintClip();
    },

    async selectVideo(id) {
      if (state.rendering) { U.toast('렌더링이 끝난 뒤에 바꿔 주세요.'); return; }
      const v = state.videos.find(x => x.id === id);
      if (!v) return;
      const same = state.current && state.current.id === id;
      this.stopPreview();
      this.stopClip(false);
      /* 다른 영상으로 바꾸면 이전 영상의 A·B 구간은 초기화 */
      if (!same) this.resetClip(false);
      state.current = v;
      state.settings.start = 0;
      state.settings.end = v.duration || 0;
      state.settings.top = '';
      state.settings.bottom = '';
      el.subTop.value = '';
      el.subBottom.value = '';
      el.stageSubtitleTop.textContent = '';
      el.stageSubtitleBottom.textContent = '';
      if (v.builtin) {
        if (!state.urls[id]) {
          if (!window.CY || !CY.vault) {
            state.urls[id] = v.srcPath;
          } else {
            el.stageBadge.textContent = '여는 중…';
            try {
              state.urls[id] = await CY.vault.load(v.srcPath);
            } catch (e) {
              U.toast('영상을 여는 데 실패했어요. 잠금을 다시 해제한 뒤 시도해 주세요.', 'bad');
              this.renderList();
              return;
            }
          }
        }
      }
        if (!state.urls[id]) state.urls[id] = URL.createObjectURL(v.blob);
      state.video.src = state.urls[id];
      if (!state.rendering) { el.stageBadge.textContent = 'PREVIEW'; el.stageBadge.classList.remove('rec'); }
      state.video.load();
      el.stageEmpty.hidden = true;
      el.renderBtn.disabled = false;
      el.presetBtn.disabled = false;
      el.renderResult.hidden = true;
      el.renderProgress.hidden = true;
      this.renderList();
      this.paintUI();
      this.paintClip();
      this.draw();
    },

    async deleteVideo(id) {
      const v = state.videos.find(x => x.id === id);
      if (!v) return;
      if (state.rendering) { U.toast('렌더링이 끝난 뒤에 지워 주세요.'); return; }
      if (v.builtin) return this.hideBuiltinVideo(v);
      if (!confirm('"' + v.name + '" 영상을 보관함에서 지울까요?')) return;
      const wasCurrent = state.current && state.current.id === id;
      if (wasCurrent) this.clearCurrent();
      if (state.urls[id]) { URL.revokeObjectURL(state.urls[id]); delete state.urls[id]; }
      if (state.thumbUrls[id]) { URL.revokeObjectURL(state.thumbUrls[id]); delete state.thumbUrls[id]; }
      await CY.store.del('videos', id);
      await this.load();
      this.draw();
      this.paintUI();
      this.paintClip();
      if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
      U.toast('영상을 지웠어요.');
    },

    /* 기본 제공 영상(v001~v232): 서버 파일은 그대로 두고 이 브라우저에서만 가림
       — 보관함 목록·편수에서 즉시 제외, [백업·설정] 탭에서 모두 복구·백업 JSON에 포함 */
    hideBuiltinVideo(v) {
      if (!v || !v.builtin || !CY.meta || !CY.meta.hideBuiltinVideo) return;
      if (!confirm('이 영상을 동영상 보관함에서 가릴까요?\n서버 영상은 그대로 두고 이 브라우저에서만 안 보이게 하며, [백업·설정] 탭에서 모두 복구할 수 있어요.')) return;
      if (!CY.meta.hideBuiltinVideo(v.id)) return;
      if (state.current && state.current.id === v.id) this.clearCurrent();
      state.videos = state.videos.filter(x => x.id !== v.id);
      this.renderList();
      this.paintUI();
      this.paintClip();
      if (CY.app && CY.app.renderFamily) { try { CY.app.renderFamily(); } catch (e) { /* noop */ } }
      if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
      U.toast('영상을 가렸어요. 설정에서 복구할 수 있어요.');
    },

    /* ───────── 업로드 ───────── */
    bind() {
      /* 🔎 보관함 조회 — 검색어 · 연도 · 가족 · 종류 · 정렬 */
      if (el.videoSearch) {
        const runSearch = U.debounce(() => {
          state.lookup.q = el.videoSearch.value.trim();
          this.applyLookup();
        }, 120);
        el.videoSearch.addEventListener('input', runSearch);
        el.videoSearch.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && el.videoSearch.value) {
            e.preventDefault();
            el.videoSearch.value = '';
            state.lookup.q = '';
            this.applyLookup();
          } else if (e.key === 'Enter') { e.preventDefault(); }
        });
      }
      if (el.videoSearchClear) el.videoSearchClear.addEventListener('click', () => {
        if (el.videoSearch) { el.videoSearch.value = ''; el.videoSearch.focus(); }
        state.lookup.q = '';
        this.applyLookup();
      });
      if (el.videoYear) el.videoYear.addEventListener('change', () => { state.lookup.year = el.videoYear.value; this.applyLookup(); });
      if (el.videoFamily) el.videoFamily.addEventListener('change', () => { state.lookup.family = el.videoFamily.value; this.applyLookup(); });
      if (el.videoTheme) el.videoTheme.addEventListener('change', () => { state.lookup.theme = el.videoTheme.value; this.applyLookup(); });
      if (el.videoSort) el.videoSort.addEventListener('change', () => { state.lookup.sort = el.videoSort.value; this.applyLookup(); });
      if (el.videoFilterReset) el.videoFilterReset.addEventListener('click', () => this.resetLookup());
      if (el.videoEmptyReset) el.videoEmptyReset.addEventListener('click', () => this.resetLookup());

      el.uploadVideoBtn.addEventListener('click', () => el.videoInput.click());
      el.videoInput.addEventListener('change', () => {
        const files = Array.from(el.videoInput.files || []);
        el.videoInput.value = '';
        if (files.length) this.openUpload(files);
      });

      /* 📁 폴더 통째로 올리기: 폴더 안(하위 폴더 포함)의 동영상만 추려서 모달로 */
      if (el.uploadVideoFolderBtn && el.videoFolderInput) {
        el.uploadVideoFolderBtn.addEventListener('click', () => el.videoFolderInput.click());
        el.videoFolderInput.addEventListener('change', () => {
          const all = Array.from(el.videoFolderInput.files || []);
          el.videoFolderInput.value = '';
          const files = sortByPath(all.filter(isVideoFile));
          if (!files.length) {
            U.toast(all.length
              ? '고른 폴더에 올릴 수 있는 동영상이 없어요. (mp4 · mov · webm · m4v · avi · mkv)'
              : '폴더를 고르면 그 안의 동영상을 한꺼번에 모아 올려요.', all.length ? 'bad' : undefined);
            return;
          }
          this.openUpload(files);
        });
      }

      /* 🧹 중복 동영상 정리 */
      if (el.videoDedupeBtn) el.videoDedupeBtn.addEventListener('click', () => this.cleanDuplicates());

      const dz = el.videoDrop;
      dz.addEventListener('click', () => el.videoInput.click());
      ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => {
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* noop */ }
        dz.classList.add('is-over');
      }));
      ['dragleave'].forEach(ev => dz.addEventListener(ev, (e) => {
        e.preventDefault(); dz.classList.remove('is-over');
      }));
      dz.addEventListener('drop', () => { dz.classList.remove('is-over'); });

      /* 드래그 앤 드롭 (동영상 파일 · 폴더 모두, 문서 전체에서) */
      this.bindDrop();

      el.trimStart.addEventListener('input', () => {
        const v = state.settings;
        v.start = Math.min(Number(el.trimStart.value), Math.max(0, v.end - 0.2));
        el.trimStart.value = String(v.start);
        if (state.video.duration && v.start < v.end) {
          if (!state.playing) { state.video.currentTime = v.start; }
        }
        this.paintTrim(); this.draw();
      });
      el.trimEnd.addEventListener('input', () => {
        const v = state.settings;
        v.end = Math.max(Number(el.trimEnd.value), v.start + 0.2);
        el.trimEnd.value = String(v.end);
        if (!state.playing) { state.video.currentTime = Math.max(v.start, Math.min(v.end, state.video.currentTime)); }
        this.paintTrim(); this.draw();
      });

      el.filterChips.addEventListener('click', (e) => {
        const b = e.target.closest('.chip');
        if (!b) return;
        state.settings.filter = b.dataset.filter;
        el.filterChips.querySelectorAll('.chip').forEach(x => x.classList.toggle('is-on', x === b));
        el.filterLabel.textContent = FILTERS[state.settings.filter].label;
        this.draw();
      });
      el.brightness.addEventListener('input', () => {
        state.settings.brightness = Number(el.brightness.value);
        el.brightnessOut.textContent = state.settings.brightness + '%';
        this.draw();
      });
      el.contrast.addEventListener('input', () => {
        state.settings.contrast = Number(el.contrast.value);
        el.contrastOut.textContent = state.settings.contrast + '%';
        this.draw();
      });
      el.speed.addEventListener('input', () => {
        state.settings.speed = Number(el.speed.value);
        el.speedLabel.textContent = state.settings.speed.toFixed(1) + 'x';
        state.video.playbackRate = state.settings.speed;
      });
      el.subTop.addEventListener('input', () => {
        state.settings.top = el.subTop.value;
        el.stageSubtitleTop.textContent = el.subTop.value;
        this.paintSubSize();
      });
      el.subBottom.addEventListener('input', () => {
        state.settings.bottom = el.subBottom.value;
        el.stageSubtitleBottom.textContent = el.subBottom.value;
        this.paintSubSize();
      });
      el.playPreview.addEventListener('click', () => this.playPreview());
      el.stopPreview.addEventListener('click', () => this.stopPreview());
      el.renderBtn.addEventListener('click', () => this.render());
      el.presetBtn.addEventListener('click', () => this.savePreset());
      el.saveRender.addEventListener('click', () => this.saveOutput());
      this.bindClip();
      window.addEventListener('resize', U.debounce(() => this.paintSubSize(), 150));
    },

    /* ───────── 구간 재생 UI (영상 바로 아래 타임라인 바 + 원클릭 버튼) ───────── */
    bindClip() {
      const track = el.clipTrack;
      if (!track) return;
      const fromEvent = (e) => {
        const r = track.getBoundingClientRect();
        const ratio = r.width > 0 ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0;
        return ratio * this.clipDuration();
      };
      let dragging = false;
      track.addEventListener('pointerdown', (e) => {
        if (!state.current) return;
        dragging = true;
        state.clip.dragging = true;
        try { track.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        this.clipSeekTo(fromEvent(e));
      });
      track.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        e.preventDefault();
        this.clipSeekTo(fromEvent(e));
      });
      const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        state.clip.dragging = false;
        try { if (track.releasePointerCapture && e && e.pointerId != null) track.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
        this.clipCheck();
        this.paintClip();
      };
      track.addEventListener('pointerup', endDrag);
      track.addEventListener('pointercancel', endDrag);
      track.addEventListener('keydown', (e) => {
        if (!state.current) return;
        const dur = this.clipDuration();
        let t = (state.video && state.video.currentTime) || 0;
        if (e.key === 'ArrowLeft') t -= e.shiftKey ? 10 : 2;
        else if (e.key === 'ArrowRight') t += e.shiftKey ? 10 : 2;
        else if (e.key === 'Home') t = 0;
        else if (e.key === 'End') t = dur;
        else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); this.toggleClipPlay(); return; }
        else return;
        e.preventDefault();
        this.clipSeekTo(t);
      });
      if (el.clipSetA) el.clipSetA.addEventListener('click', () => this.markClipA());
      if (el.clipSetB) el.clipSetB.addEventListener('click', () => this.markClipB());
      if (el.clipPlay) el.clipPlay.addEventListener('click', () => this.toggleClipPlay());
      if (el.clipLoop) el.clipLoop.addEventListener('click', () => {
        state.clip.loop = !state.clip.loop;
        this.paintClip();
        U.toast(state.clip.loop ? '구간 반복을 켰어요. B에 닿으면 A로 돌아가요.' : '구간 반복을 껐어요. B에 닿으면 멈춰요.');
      });
      if (el.clipReset) el.clipReset.addEventListener('click', () => this.resetClip(true));
    },

    clipDuration() {
      const v = state.video;
      let d = (state.current && state.current.duration) || 0;
      if (v && v.duration && isFinite(v.duration) && v.duration > 0) d = v.duration;
      return (d > 0 && isFinite(d)) ? d : 0;
    },

    paintClip() {
      if (!el.clipTrack) return;
      const v = state.video;
      const dur = this.clipDuration();
      const c = state.clip;
      const cur = (v && isFinite(v.currentTime)) ? Math.max(0, Math.min(dur || 0, v.currentTime || 0)) : 0;
      const pct = (t) => dur > 0 ? Math.max(0, Math.min(100, t / dur * 100)) : 0;
      const hasAB = c.a != null && c.b != null && dur > 0 && c.b > c.a;
      if (el.clipRange) {
        el.clipRange.hidden = !hasAB;
        if (hasAB) {
          const l = pct(c.a), w = pct(c.b) - l;
          el.clipRange.style.left = l + '%';
          el.clipRange.style.width = Math.max(0.8, w) + '%';
        }
      }
      if (el.clipMarkA) {
        el.clipMarkA.hidden = c.a == null || dur <= 0;
        if (c.a != null && dur > 0) el.clipMarkA.style.left = pct(c.a) + '%';
      }
      if (el.clipMarkB) {
        el.clipMarkB.hidden = c.b == null || dur <= 0;
        if (c.b != null && dur > 0) el.clipMarkB.style.left = pct(c.b) + '%';
      }
      if (el.clipPlayhead) el.clipPlayhead.style.left = pct(cur) + '%';
      if (el.clipNow) el.clipNow.textContent = U.fmtClock(cur);
      if (el.clipTotal) el.clipTotal.textContent = U.fmtClock(dur);
      if (el.clipRangeLabel) {
        if (hasAB) el.clipRangeLabel.textContent = U.fmtClock(c.a) + ' ~ ' + U.fmtClock(c.b) + ' (구간 ' + U.fmtClock(Math.max(0, c.b - c.a)) + ')';
        else if (c.a != null && dur > 0) el.clipRangeLabel.textContent = U.fmtClock(c.a) + ' ~ B를 찍어 주세요';
        else if (c.b != null && dur > 0) el.clipRangeLabel.textContent = 'A를 찍어 주세요 ~ ' + U.fmtClock(c.b);
        else el.clipRangeLabel.textContent = '0:00 ~ 0:00';
      }
      const ready = !!state.current && dur > 0 && !state.rendering;
      [el.clipSetA, el.clipSetB, el.clipPlay, el.clipLoop, el.clipReset].forEach(b => { if (b) b.disabled = !ready; });
      if (el.clipTrack) {
        el.clipTrack.classList.toggle('is-disabled', !ready);
        el.clipTrack.setAttribute('aria-valuemin', '0');
        el.clipTrack.setAttribute('aria-valuemax', String(Math.round(dur)));
        el.clipTrack.setAttribute('aria-valuenow', String(Math.round(cur)));
        el.clipTrack.setAttribute('aria-valuetext', U.fmtClock(cur) + ' / ' + U.fmtClock(dur));
        const aTxt = c.a != null ? (' · A ' + U.fmtClock(c.a)) : '';
        const bTxt = c.b != null ? (' · B ' + U.fmtClock(c.b)) : '';
        el.clipTrack.title = '클릭하거나 끌어서 원하는 시점으로 이동' + aTxt + bTxt;
      }
      if (el.clipPlay) {
        el.clipPlay.textContent = c.playing ? '❚❚ 구간 정지' : '▶ 구간 재생';
        el.clipPlay.classList.toggle('is-playing', !!c.playing);
      }
      if (el.clipLoop) {
        el.clipLoop.textContent = '🔁 반복 ' + (c.loop ? 'ON' : 'OFF');
        el.clipLoop.classList.toggle('is-on', !!c.loop);
        el.clipLoop.setAttribute('aria-pressed', String(!!c.loop));
      }
      if (el.clipReset) el.clipReset.disabled = !ready || (c.a == null && c.b == null);
    },

    clipSeekTo(t) {
      const v = state.video;
      const dur = this.clipDuration();
      if (!state.current || !v || dur <= 0) return;
      const nt = Math.max(0, Math.min(Math.max(0, dur - 0.02), t));
      try { v.currentTime = nt; } catch (e) { /* noop */ }
      this.paintClip();
      this.draw();
    },

    markClipA() {
      if (!state.current) { U.toast('먼저 영상을 골라 주세요.'); return; }
      const dur = this.clipDuration();
      if (dur <= 0) { U.toast('영상 길이를 읽는 중이에요. 잠시 뒤 다시 눌러 주세요.'); return; }
      const t = Math.max(0, Math.min(dur, state.video.currentTime || 0));
      const c = state.clip;
      c.a = t;
      if (c.b != null && c.b <= t + 0.1) c.b = null;
      this.paintClip();
      if (c.b != null) U.toast('시작점(A) ' + U.fmtClock(t) + ' · 구간 ' + U.fmtClock(t) + ' ~ ' + U.fmtClock(c.b), 'good');
      else U.toast('시작점(A)을 ' + U.fmtClock(t) + '에 찍었어요. 이제 끝점(B)을 찍어 주세요.', 'good');
    },

    markClipB() {
      if (!state.current) { U.toast('먼저 영상을 골라 주세요.'); return; }
      const dur = this.clipDuration();
      if (dur <= 0) { U.toast('영상 길이를 읽는 중이에요. 잠시 뒤 다시 눌러 주세요.'); return; }
      const t = Math.max(0, Math.min(dur, state.video.currentTime || 0));
      const c = state.clip;
      let autoA = false;
      if (c.a == null) { c.a = 0; autoA = true; }
      if (t <= c.a + 0.1) {
        if (autoA) c.a = null;
        this.paintClip();
        U.toast('끝점(B)은 시작점(A) ' + U.fmtClock(c.a != null ? c.a : 0) + '보다 뒤여야 해요. 영상을 조금 더 진행한 뒤 눌러 주세요.', 'bad');
        return;
      }
      c.b = t;
      this.paintClip();
      U.toast((autoA ? '시작점(A)은 0:00으로 잡았어요 · ' : '') + '구간 ' + U.fmtClock(c.a) + ' ~ ' + U.fmtClock(c.b) + ' 저장 · ▶ 구간 재생을 눌러 보세요.', 'good');
    },

    /* B 도달 확인 — 반복 ON이면 A로 되돌리고, OFF면 B에서 멈춤 */
    clipCheck() {
      const c = state.clip, v = state.video;
      if (!c.playing || c.dragging || !v || !state.current) return;
      if (c.a == null || c.b == null) return;
      if (v.currentTime < c.b - 0.03) return;
      if (c.loop) {
        try { v.currentTime = c.a; } catch (e) { /* noop */ }
        c.loops = (c.loops || 0) + 1;
      } else {
        c.playing = false;
        cancelAnimationFrame(c.raf || 0); c.raf = 0;
        try { v.pause(); } catch (e) { /* noop */ }
        try { v.currentTime = c.b; } catch (e) { /* noop */ }
        this.paintClip();
        this.draw();
      }
    },

    clipTick() {
      cancelAnimationFrame(state.clip.raf || 0);
      const loop = () => {
        const c = state.clip;
        if (!c.playing || state.rendering) return;
        const v = state.video;
        if (!v || !state.current) { c.playing = false; this.paintClip(); return; }
        this.clipCheck();
        if (!c.playing) return;
        this.draw();
        this.paintClip();
        c.raf = requestAnimationFrame(loop);
      };
      state.clip.raf = requestAnimationFrame(loop);
    },

    async toggleClipPlay() {
      const v = state.video;
      if (!state.current) { U.toast('먼저 영상을 골라 주세요.'); return; }
      const c = state.clip;
      if (c.playing) { this.stopClip(); return; }
      const dur = this.clipDuration();
      if (dur <= 0) { U.toast('영상 길이를 읽는 중이에요. 잠시 뒤 다시 눌러 주세요.'); return; }
      if (c.a == null && c.b == null) {
        c.a = 0; c.b = dur;
        U.toast('A·B 구간이 없어 전체(' + U.fmtClock(dur) + ')를 재생해요. 원하는 구간은 시작점(A)·끝점(B)으로 찍어 주세요.');
      } else {
        if (c.a == null) c.a = 0;
        if (c.b == null) c.b = dur;
        if (c.b <= c.a + 0.05) c.b = Math.min(dur, c.a + 0.5);
      }
      /* 편집실의 '[구간 자르기] 미리보기' 루프와 겹치지 않게 그 루프만 멈춤 */
      cancelAnimationFrame(state.rafId);
      c.loops = 0;
      if (v.currentTime < c.a - 0.05 || v.currentTime >= c.b - 0.05) {
        try { v.currentTime = c.a; } catch (e) { /* noop */ }
      }
      v.playbackRate = state.settings.speed;
      v.muted = el.mutePreview ? !!el.mutePreview.checked : false;
      c.playing = true;
      this.paintClip();
      try {
        await v.play();
      } catch (e) {
        c.playing = false;
        this.paintClip();
        U.toast('재생을 시작할 수 없어요. 영상을 다시 골라 주세요.', 'bad');
        return;
      }
      this.paintClip();
      this.clipTick();
    },

    stopClip(paint) {
      const c = state.clip;
      cancelAnimationFrame(c.raf || 0); c.raf = 0;
      const was = c.playing;
      c.playing = false;
      if (was && state.video) { try { state.video.pause(); } catch (e) { /* noop */ } }
      if (paint !== false) this.paintClip();
    },

    resetClip(announce) {
      const c = state.clip;
      const had = c.a != null || c.b != null;
      this.stopClip(false);
      c.a = null; c.b = null; c.loops = 0; c.dragging = false;
      this.paintClip();
      if (announce && had) U.toast('A·B 구간을 지웠어요.');
    },


    /* ───────── 동영상 올리기 (공통 정보 모달 → 순차 저장) ───────── */
    async openUpload(files) {
      if (state.saving) {
        U.toast('동영상을 담고 있어요. 진행률이 끝날 때까지 잠시만 기다려 주세요.');
        return;
      }
      if (!files || !files.length) return;
      const many = files.length >= 3;
      const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0);
      const est = await this.refreshStorage();
      const usageTxt = est ? U.fmtBytes(est.usage) : '—';
      const quotaTxt = est && est.quota ? ('약 ' + U.fmtBytes(est.quota)) : '알 수 없음';
      const storageLine = '  <p class="form-note upload-storage-note">💾 이번 선택 약 ' + U.fmtBytes(totalBytes) +
        ' · 현재 사용 중 ' + usageTxt + ' / 최대 ' + quotaTxt + '</p>';
      const cats = ['여행', '가족모임', '일상', '행사', '기타'];
      const body = '' +
        '<div class="form-grid">' +
        '  <p class="form-note"><b>' + files.length + '편</b>을 올립니다' + (totalBytes ? ' (약 ' + U.fmtBytes(totalBytes) + ')' : '') + '. 공통 정보를 먼저 정하면 영상 한 편씩 차례대로 담아요.</p>' +
        storageLine +
        (many
          ? '  <p class="form-note upload-many-note">🎬 동영상이 ' + files.length + '편으로 많아요! 한 편씩 차례대로 해시·썸네일을 확인해 저장하면서 아래에 <b>진행률(예: 1 / ' + files.length + '편 담는 중…)</b>을 보여 드릴게요. 담는 동안 탭을 닫지 말고 잠시만 기다려 주세요.</p>'
          : '') +
        '  <label>촬영 날짜<input type="date" id="upvDate" value="' + U.todayISO() + '" /></label>' +
        '  <label>분류<select id="upvCategory"><option value="">선택 없음</option>' +
        cats.map(c => '<option value="' + U.esc(c) + '">' + U.esc(c) + '</option>').join('') + '</select></label>' +
        '  <label>메모<input type="text" id="upvMemo" maxlength="80" placeholder="예: 2026 겨울 여행, 주현 생일" /></label>' +
        '  <p class="form-note">동영상은 압축·변환 없이 원본 그대로 이 브라우저(IndexedDB)에만 저장됩니다. 같은 동영상은 내용 해시로 비교해 자동으로 한 번만 담겨요. 브라우저가 재생할 수 없는 형식(AVI·MKV 등)은 건너뛸 수 있어요.</p>' +
        '</div>';
      const foot = '<button class="btn ghost" type="button" data-close="modal">취소</button>' +
        '<button class="btn primary" type="button" id="upvSave">동영상 ' + files.length + '편 담기</button>';
      CY.modal.open({ title: '🎬 동영상 올리기', body, foot });
      document.getElementById('upvSave').addEventListener('click', async () => {
        const date = document.getElementById('upvDate').value || U.todayISO();
        const category = document.getElementById('upvCategory').value;
        const memo = document.getElementById('upvMemo').value.trim();
        CY.modal.close();
        await this.saveFiles(files, { date, category, memo });
      });
    },

    /* 진행률 토스트: '3 / 20편 담는 중…' + 막대 */
    showUploadProgress(total) {
      const stack = document.getElementById('toastStack');
      if (!stack) return null;
      const box = document.createElement('div');
      box.className = 'toast upload-progress';
      box.setAttribute('role', 'status');
      box.innerHTML = '<span class="up-line"><span class="up-text">0 / ' + total + '편 담는 중…</span><b class="up-pct">0%</b></span>' +
        '<span class="up-bar"><i></i></span>';
      stack.appendChild(box);
      return box;
    },
    updateUploadProgress(box, current, total) {
      if (!box) return;
      const pct = total ? Math.round(current / total * 100) : 100;
      const t = box.querySelector('.up-text');
      const p = box.querySelector('.up-pct');
      const bar = box.querySelector('.up-bar i');
      if (t) t.textContent = current + ' / ' + total + '편 담는 중…';
      if (p) p.textContent = pct + '%';
      if (bar) bar.style.width = pct + '%';
    },
    finishUploadProgress(box) {
      if (box && box.parentNode) box.parentNode.removeChild(box);
    },

    /* 용량이 큰 동영상은 한 편씩 해시 → 확인(썸네일·길이) → IndexedDB 저장을 순차 처리 */
    async saveFiles(files, meta) {
      meta = meta || {};
      const total = files.length;
      let ok = 0, dup = 0, fail = 0, i = 0;
      state.saving = true;
      [el.uploadVideoBtn, el.uploadVideoFolderBtn, el.videoDedupeBtn].forEach(b => { if (b) b.disabled = true; });
      const prog = total >= 1 ? this.showUploadProgress(total) : null;
      try {
        /* 이미 담긴 동영상의 해시(없는 기존 동영상은 지금 계산해 저장) + 이번 배치에서 담은 해시 */
        const existing = await CY.store.all('videos');
        const seen = new Set();
        for (const item of existing) {
          let changed = false;
          if (!item.hash) { item.hash = await hashBlob(item.blob); changed = true; }
          if (!item.origHash) { item.origHash = item.hash || await hashBlob(item.blob); changed = true; }
          if (item.hash) seen.add(item.hash);
          if (item.origHash) seen.add(item.origHash);
          if (changed) { try { await CY.store.put('videos', item); } catch (e) { /* noop */ } }
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        for (let n = 0; n < total; n++) {
          const file = files[n];
          this.updateUploadProgress(prog, n + 1, total);
          if (!isVideoFile(file)) { fail++; continue; }
          try {
            const origHash = await hashBlob(file);
            if (origHash && seen.has(origHash)) { dup++; continue; }
            const info = await this.probe(file);
            if (!info.duration) throw new Error('길이를 읽을 수 없음');
            await CY.store.put('videos', {
              id: U.uid('vid'),
              name: file.name,
              type: videoMime(file),
              size: file.size,
              duration: info.duration,
              thumb: info.thumb,
              blob: file,
              hash: origHash,
              origHash: origHash,
              date: meta.date || U.todayISO(),
              category: meta.category || '',
              tags: [],
              memo: meta.memo || '',
              created: Date.now() + i++
            });
            if (origHash) seen.add(origHash);
            ok++;
          } catch (e) {
            console.warn('영상 추가 실패', file.name, e);
            fail++;
          }
          // 진행률 표시가 멈추지 않도록 매 편마다 이벤트 루프에 양보
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      } finally {
        this.finishUploadProgress(prog);
        state.saving = false;
        [el.uploadVideoBtn, el.uploadVideoFolderBtn, el.videoDedupeBtn].forEach(b => { if (b) b.disabled = false; });
      }
      await this.load();
      if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
      if (ok && !state.current) { try { this.selectVideo(state.videos[0].id); } catch (e) { /* noop */ } }
      let msg;
      if (dup > 0) msg = (ok > 0 ? ok + '편 담았어요' : '새로 담은 동영상은 없어요') + ' (중복 ' + dup + '편 제외)';
      else if (ok > 0) msg = ok + '편을 동영상 보관함에 담았어요';
      else msg = '브라우저가 재생할 수 없는 형식이에요. MP4(H.264)·WebM으로 변환해 주세요.';
      if (fail) msg += ' · ' + fail + '편 실패';
      U.toast(msg, fail ? 'bad' : 'good');
    },

    /* ───────── 🧹 중복 동영상 정리 ───────── */
    async cleanDuplicates() {
      if (state.saving) { U.toast('동영상을 담고 있어요. 진행률이 끝날 때까지 잠시만 기다려 주세요.'); return; }
      if (state.deduping) return;
      state.deduping = true;
      const btn = el.videoDedupeBtn;
      const origHTML = btn ? btn.innerHTML : '';
      if (btn) { btn.disabled = true; btn.textContent = '🧹 확인 중…'; }
      try {
        const all = await CY.store.all('videos');
        for (const item of all) {
          let changed = false;
          if (!item.hash) { item.hash = await hashBlob(item.blob); changed = true; }
          if (!item.origHash) { item.origHash = item.hash || await hashBlob(item.blob); changed = true; }
          if (changed) { try { await CY.store.put('videos', item); } catch (e) { /* noop */ } }
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        const groups = new Map();
        all.forEach(it => {
          const k = it.hash || it.origHash;
          if (!k) return;
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(it);
        });
        const dupGroups = Array.from(groups.values()).filter(g => g.length > 1);
        const dupCount = dupGroups.reduce((n, g) => n + g.length - 1, 0);
        if (!dupCount) {
          U.toast('중복된 동영상이 없어요', 'good');
          return;
        }
        if (!confirm('똑같은 동영상 ' + dupCount + '편을 찾았어요. 한 편씩만 남기고 지울까요?')) return;
        let removed = 0, freed = 0;
        for (const g of dupGroups) {
          /* 가장 오래된(created 최소) 한 편만 남김 */
          g.sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
          for (let k = 1; k < g.length; k++) {
            const victim = g[k];
            try {
              await CY.store.del('videos', victim.id);
              if (state.urls[victim.id]) { try { URL.revokeObjectURL(state.urls[victim.id]); } catch (e) { /* noop */ } delete state.urls[victim.id]; }
              if (state.thumbUrls[victim.id]) { try { URL.revokeObjectURL(state.thumbUrls[victim.id]); } catch (e) { /* noop */ } delete state.thumbUrls[victim.id]; }
              if (state.current && state.current.id === victim.id) {
                this.stopPreview();
                state.current = null;
                state.video.removeAttribute('src');
                try { state.video.load(); } catch (e) { /* noop */ }
                el.stageEmpty.hidden = false;
                if (el.renderBtn) el.renderBtn.disabled = true;
                if (el.presetBtn) el.presetBtn.disabled = true;
                if (el.renderResult) el.renderResult.hidden = true;
                if (state.stage) state.stage.style.aspectRatio = '16 / 9';
              }
              freed += (victim.blob && victim.blob.size) || 0;
              removed++;
            } catch (e) { console.warn('중복 동영상 삭제 실패', victim.id, e); }
          }
        }
        await this.load();
        this.draw();
        this.paintUI();
        if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
        U.toast('똑같은 동영상 ' + removed + '편을 정리했어요' + (freed ? ' · ' + U.fmtBytes(freed) + ' 절약' : ''), 'good');
      } catch (e) {
        console.warn('동영상 중복 정리 실패', e);
        U.toast('중복 동영상을 확인하는 중 문제가 생겼어요.', 'bad');
      } finally {
        state.deduping = false;
        if (btn) { btn.disabled = false; btn.innerHTML = origHTML; }
      }
    },

    /* ───────── 드래그 앤 드롭 (동영상 파일 · 폴더 모두 지원) ───────── */
    /* drop 이벤트 직후 dataTransfer가 비워지므로, items/files는 첫 await 전에 동기적으로 붙잡습니다. */
    async collectDroppedData(dataTransfer) {
      const entries = [];
      const plain = [];
      const items = dataTransfer && dataTransfer.items ? Array.from(dataTransfer.items) : [];
      for (const it of items) {
        if (it.kind && it.kind !== 'file') continue;
        let entry = null;
        try { entry = typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null; } catch (err) { entry = null; }
        if (entry) { entries.push(entry); continue; }
        let f = null;
        try { f = typeof it.getAsFile === 'function' ? it.getAsFile() : null; } catch (err) { f = null; }
        if (!f && it.file) f = it.file; // 테스트용 가짜 항목
        if (f) plain.push(f);
      }
      if (!entries.length && !plain.length && dataTransfer && dataTransfer.files) {
        Array.from(dataTransfer.files).forEach(f => plain.push(f));
      }
      let files = [];
      if (entries.length) {
        for (const en of entries) await walkEntry(en, files, 0);
      }
      plain.forEach(f => { if (isVideoFile(f)) files.push(f); });
      return sortByPath(files);
    },

    bindDrop() {
      const ov = el.videoDropOverlay;
      if (!ov) return;
      let depth = 0;

      const canDrop = () => {
        if (CY.lock && !CY.lock.isUnlocked()) return false;
        if (CY.app && CY.app.currentTab && CY.app.currentTab !== 'video') return false;
        const modal = document.getElementById('modal');
        const lb = document.getElementById('lightbox');
        const fr = document.getElementById('frameMode');
        if ((modal && !modal.hidden) || (lb && !lb.hidden) || (fr && !fr.hidden)) return false;
        return true;
      };
      const hide = () => {
        depth = 0;
        if (!ov.hidden) ov.hidden = true;
        document.documentElement.classList.remove('is-video-dragging');
      };

      document.addEventListener('dragenter', (e) => {
        if (!hasDraggedFiles(e) || !canDrop()) return;
        e.preventDefault();
        depth++;
        ov.hidden = false;
        document.documentElement.classList.add('is-video-dragging');
      });
      document.addEventListener('dragover', (e) => {
        if (!hasDraggedFiles(e) || !canDrop()) return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* noop */ }
        if (ov.hidden) ov.hidden = false;
      });
      document.addEventListener('dragleave', (e) => {
        if (!e.dataTransfer) return;
        depth = Math.max(0, depth - 1);
        if (depth === 0) hide();
      });
      document.addEventListener('drop', async (e) => {
        const dt = e.dataTransfer;
        if (!dt) return;
        const allowed = canDrop();
        hide();
        if (!allowed || !hasDraggedFiles(e)) return;
        e.preventDefault();
        if (state.saving) { U.toast('동영상을 담고 있어요. 잠시만 기다려 주세요.'); return; }
        let hasDir = false;
        try {
          const its = dt.items ? Array.from(dt.items) : [];
          for (const it of its) {
            const en = typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null;
            if (en && en.isDirectory) { hasDir = true; break; }
          }
        } catch (err) { /* noop */ }
        if (hasDir || (dt.items && dt.items.length > 1)) U.toast('놓은 동영상을 모으는 중…');
        let files = [];
        try { files = await this.collectDroppedData(dt); } catch (err) { console.warn('드롭한 동영상 수집 실패', err); }
        if (!files.length) {
          U.toast('놓은 항목에서 동영상 파일을 찾지 못했어요.', 'bad');
          return;
        }
        this.openUpload(files);
      });
      window.addEventListener('blur', hide);
      document.addEventListener('dragend', hide);
    },

    async probe(file) {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.muted = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.src = url;

      const waitEvent = (name, ms) => new Promise(res => {
        let done = false;
        const finish = () => { if (done) return; done = true; clearTimeout(t); v.removeEventListener(name, finish); res(); };
        const t = setTimeout(finish, ms);
        v.addEventListener(name, finish);
      });
      const cleanup = () => { try { v.pause(); } catch (e) { /* noop */ } v.removeAttribute('src'); try { v.load(); } catch (e) { /* noop */ } URL.revokeObjectURL(url); };

      try {
        await Promise.race([waitEvent('loadedmetadata', 9000), waitEvent('error', 9000)]);
        if (v.error || !v.videoWidth) throw new Error('디코딩 불가');

        let duration = v.duration;
        // MediaRecorder가 만든 WebM은 duration이 Infinity로 기록되는 경우가 많아 강제로 계산시킨다.
        if (!isFinite(duration) || duration <= 0) {
          v.currentTime = 1e7;
          await Promise.race([waitEvent('durationchange', 3500), waitEvent('seeked', 3500)]);
          duration = v.duration;
          if (isFinite(duration) && duration > 0) {
            v.currentTime = 0;
            await waitEvent('seeked', 2000);
          }
        }
        if (!isFinite(duration) || duration <= 0) throw new Error('길이를 읽을 수 없음');

        // 썸네일
        let thumb = '';
        try {
          const seekTo = Math.min(Math.max(0.1, duration * 0.25), 3);
          if (Math.abs((v.currentTime || 0) - seekTo) > 0.15) {
            v.currentTime = seekTo;
            await waitEvent('seeked', 2500);
          }
          await waitEvent('loadeddata', 1500);
          const w = 240, h = Math.max(1, Math.round(240 * (v.videoHeight || 9) / (v.videoWidth || 16)));
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(v, 0, 0, w, h);
          thumb = c.toDataURL('image/jpeg', .72);
        } catch (e) { thumb = ''; }

        cleanup();
        return { duration, thumb };
      } catch (err) {
        cleanup();
        throw err;
      }
    },

    /* ───────── 그리기 ───────── */
    filterCSS() {
      const f = FILTERS[state.settings.filter] || FILTERS.original;
      let css = f.css === 'none' ? '' : f.css;
      if (state.settings.brightness !== 100) css += ' brightness(' + state.settings.brightness + '%)';
      if (state.settings.contrast !== 100) css += ' contrast(' + state.settings.contrast + '%)';
      return css.trim() || 'none';
    },

    draw() {
      const v = state.video, c = state.canvas, ctx = state.ctx;
      if (!v || !c || !ctx) return;
      if (!state.current || v.readyState < 2) return;
      const W = c.width, H = c.height;
      ctx.clearRect(0, 0, W, H);
      try {
        ctx.filter = this.filterCSS();
        ctx.drawImage(v, 0, 0, W, H);
      } catch (e) { /* 프레임 준비 전 */ }
      ctx.filter = 'none';

      const f = FILTERS[state.settings.filter];
      if (f && f.tint) {
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = f.tint;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
      if (f && f.stamp) this.drawStamp(ctx, W, H);
      // 렌더링 중에는 캔버스에 자막을 굽는다
      if (state.rendering) {
        this.drawSubtitle(ctx, W, H, state.settings.top, 'top');
        this.drawSubtitle(ctx, W, H, state.settings.bottom, 'bottom');
      }
      if (state.rendering) {
        el.renderBar.style.width = Math.min(100, Math.max(0,
          (v.currentTime - state.settings.start) / Math.max(.1, state.settings.end - state.settings.start) * 100)) + '%';
      }
    },

    drawStamp(ctx, W, H) {
      ctx.save();
      const size = Math.max(10, Math.round(H * 0.030));
      ctx.font = '600 ' + size + 'px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255,236,206,.92)';
      ctx.shadowColor = 'rgba(60,30,0,.55)';
      ctx.shadowBlur = size * .35;
      const d = new Date();
      const stamp = 'NADIA ’' + String(d.getFullYear()).slice(2) + ' ' +
        U.pad(d.getMonth() + 1) + '.' + U.pad(d.getDate());
      ctx.fillText(stamp, W - W * 0.035, H - H * 0.045);
      ctx.restore();
    },

    drawSubtitle(ctx, W, H, text, pos) {
      if (!text) return;
      const size = Math.max(14, Math.round(H * 0.052));
      ctx.save();
      ctx.font = '700 ' + size + 'px "Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2, size * 0.16);
      ctx.strokeStyle = 'rgba(0,0,0,.62)';
      ctx.fillStyle = '#fff';
      ctx.shadowColor = 'rgba(0,0,0,.55)';
      ctx.shadowBlur = size * .45;
      const y = pos === 'top' ? H * 0.11 : H * 0.89;
      ctx.strokeText(text, W / 2, y, W * 0.9);
      ctx.fillText(text, W / 2, y, W * 0.9);
      ctx.restore();
    },

    paintSubSize() {
      const w = state.stage ? state.stage.clientWidth : 640;
      const px = Math.max(11, Math.min(24, Math.round(w * 0.045)));
      el.stageSubtitleTop.style.fontSize = px + 'px';
      el.stageSubtitleBottom.style.fontSize = px + 'px';
    },

    paintTrim() {
      const s = state.settings;
      el.trimLabel.textContent = U.fmtClock(s.start) + ' – ' + U.fmtClock(s.end) + ' (구간 ' + U.fmtClock(Math.max(0, s.end - s.start)) + ')';
      el.trimStartLabel.textContent = U.fmtClockTenth(s.start);
      el.trimEndLabel.textContent = U.fmtClockTenth(s.end);
    },

    paintUI() {
      const has = !!state.current;
      el.renderBtn.disabled = !has || state.rendering;
      el.presetBtn.disabled = !has || state.rendering;
      el.playPreview.disabled = !has || state.rendering;
      el.stopPreview.disabled = !has || state.rendering;
      el.mimeLabel.textContent = state.outputMime.replace('video/', '').split(';')[0].toUpperCase();
      if (el.stageNum) {
        el.stageNum.hidden = !has;
        el.stageNum.textContent = has ? (state.current.num || '') : '';
      }
      this.paintTrim();
      this.paintTransport();
      this.paintClip();
    },

    paintTransport() {
      el.playPreview.textContent = state.playing ? '❚❚ 미리보기 정지' : '▶ 자르기 미리보기';
    },

    /* ───────── 미리보기 재생 ───────── */
    async playPreview() {
      const v = state.video;
      if (!state.current) return;
      if (state.playing) { v.pause(); return; }
      if (v.currentTime < state.settings.start || v.currentTime >= state.settings.end - 0.05) {
        v.currentTime = state.settings.start;
      }
      v.playbackRate = state.settings.speed;
      v.muted = el.mutePreview.checked;
      try {
        await v.play();
      } catch (e) {
        U.toast('재생을 시작할 수 없어요. 영상을 다시 골라 주세요.', 'bad');
        return;
      }
      this.tickPreview();
    },
    stopPreview() {
      const v = state.video;
      if (v) { try { v.pause(); } catch (e) { /* noop */ } }
      cancelAnimationFrame(state.rafId);
      const wasClip = state.clip.playing;
      state.clip.playing = false;
      cancelAnimationFrame(state.clip.raf || 0); state.clip.raf = 0;
      state.playing = false;
      this.paintTransport();
      if (wasClip) this.paintClip();
    },
    tickPreview() {
      cancelAnimationFrame(state.rafId);
      const loop = () => {
        const v = state.video;
        if (!v || state.rendering || state.clip.playing) return;
        if (v.currentTime >= state.settings.end - 0.03 && !v.paused) {
          if (v.ended) { v.pause(); return; }
          v.currentTime = state.settings.start;
        }
        this.draw();
        if (!v.paused) state.rafId = requestAnimationFrame(loop);
      };
      state.rafId = requestAnimationFrame(loop);
    },

    /* ───────── 렌더링 ───────── */
    pickMime() {
      const cands = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp8',
        'video/webm'
      ];
      for (const m of cands) {
        if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) return m;
      }
      return 'video/webm';
    },

    async render() {
      if (!state.current || state.rendering) return;
      if (!window.MediaRecorder) {
        U.toast('이 브라우저는 영상 녹화(MediaRecorder)를 지원하지 않아요.', 'bad');
        return;
      }
      const s = state.settings;
      const dur = s.end - s.start;
      if (dur < 0.3) { U.toast('자를 구간이 너무 짧아요. 0.3초 이상으로 맞춰 주세요.', 'bad'); return; }

      state.rendering = true;
      this.stopClip(false);
      state.outputBlob = null;
      if (state.outputUrl) { URL.revokeObjectURL(state.outputUrl); state.outputUrl = null; }
      el.renderResult.hidden = true;
      el.renderProgress.hidden = false;
      el.renderBar.style.width = '0%';
      el.renderStatus.textContent = '렌더링 준비 중…';
      el.stageBadge.textContent = 'REC';
      el.stageBadge.classList.add('rec');
      el.stageSubtitleTop.textContent = '';
      el.stageSubtitleBottom.textContent = '';
      this.paintUI();

      const v = state.video;
      try { v.pause(); } catch (e) { /* noop */ }
      v.playbackRate = s.speed;
      v.muted = false;
      v.volume = 1;
      try { v.currentTime = s.start; } catch (e) { /* noop */ }
      await this.waitSeek(v);

      const stream = state.canvas.captureStream(30);
      let mixed = stream;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          if (!state.audioCtx) state.audioCtx = new AC();
          if (state.audioCtx.state === 'suspended') { try { await state.audioCtx.resume(); } catch (e) { /* noop */ } }
          if (!state.audioSrc) {
            state.audioSrc = state.audioCtx.createMediaElementSource(v);
            state.streamDest = state.audioCtx.createMediaStreamDestination();
            state.audioSrc.connect(state.streamDest);
            const monitor = state.audioCtx.createGain();
            monitor.gain.value = 0.0001; // 미리듣기용(거의 무음)
            state.audioSrc.connect(monitor);
            monitor.connect(state.audioCtx.destination);
          }
          const audioTracks = state.streamDest.stream.getAudioTracks();
          if (audioTracks.length) mixed = new MediaStream(stream.getVideoTracks().concat(audioTracks));
        }
      } catch (e) {
        console.warn('[보물창고] 오디오 트랙을 붙이지 못했습니다:', e);
      }

      const mime = this.pickMime();
      state.outputMime = mime;
      el.mimeLabel.textContent = mime.replace('video/', '').split(';')[0].toUpperCase();
      let rec;
      try {
        rec = new MediaRecorder(mixed, { mimeType: mime, videoBitsPerSecond: 4000000, audioBitsPerSecond: 128000 });
      } catch (e) {
        try { rec = new MediaRecorder(mixed); } catch (e2) {
          state.rendering = false;
          el.renderProgress.hidden = true;
          el.stageBadge.textContent = 'PREVIEW';
          el.stageBadge.classList.remove('rec');
          this.paintUI();
          U.toast('이 브라우저에서는 영상 녹화를 시작할 수 없어요.', 'bad');
          return;
        }
      }
      state.recorder = rec;
      state.chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) state.chunks.push(e.data); };
      rec.onstop = () => this.finishRender();
      el.renderStatus.textContent = '렌더링 중… 0%';

      // 첫 프레임을 그린 뒤 녹화 시작
      this.draw();
      try { await v.play(); } catch (e) { /* 자동재생 차단 시에도 프레임은 그림 */ }
      rec.start(250);

      const timeout = Math.max(12000, dur / Math.max(.5, s.speed) * 1000 * 2 + 9000);
      const startedAt = performance.now();
      const loop = () => {
        if (!state.rendering) return;
        const t = v.currentTime;
        this.draw();
        const pct = Math.min(100, Math.max(0, (t - s.start) / dur * 100));
        el.renderStatus.textContent = '렌더링 중… ' + Math.round(pct) + '% · ' + U.fmtClock(Math.max(0, t - s.start)) + ' / ' + U.fmtClock(dur);
        if (t >= s.end - 0.02 || v.ended || (performance.now() - startedAt) > timeout) {
          try { v.pause(); } catch (e) { /* noop */ }
          setTimeout(() => {
            try { if (rec.state !== 'inactive') rec.stop(); }
            catch (e) { this.finishRender(); }
          }, 240);
          return;
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    },

    waitSeek(v) {
      return new Promise((res) => {
        if (Math.abs(v.currentTime - state.settings.start) < .05 && v.readyState >= 2) return res();
        let done = false;
        const onSeek = () => { if (done) return; done = true; res(); };
        v.addEventListener('seeked', onSeek, { once: true });
        setTimeout(onSeek, 1200);
      });
    },

    finishRender() {
      const blob = new Blob(state.chunks, { type: state.outputMime.split(';')[0] });
      state.rendering = false;
      el.stageBadge.textContent = 'PREVIEW';
      el.stageBadge.classList.remove('rec');
      if (!blob.size) {
        el.renderProgress.hidden = true;
        this.paintUI();
        U.toast('녹화된 데이터가 없어요. 다시 시도해 주세요.', 'bad');
        return;
      }
      state.outputBlob = blob;
      state.outputUrl = URL.createObjectURL(blob);
      el.renderPreview.src = state.outputUrl;
      const ext = /mp4/.test(state.outputMime) ? 'mp4' : 'webm';
      el.downloadRender.href = state.outputUrl;
      el.downloadRender.download = 'nadia-edit-' + Date.now().toString(36) + '.' + ext;
      el.renderResult.hidden = false;
      el.renderProgress.hidden = true;
      el.stageSubtitleTop.textContent = state.settings.top;
      el.stageSubtitleBottom.textContent = state.settings.bottom;
      this.paintUI();
      this.draw();
      el.renderStatus.textContent = '완료 · ' + U.fmtBytes(blob.size);
      U.toast('편집 영상이 완성됐어요. 내려받거나 보관함에 저장하세요.', 'good');
      // 자동 다운로드 (사용자가 바로 받을 수 있게)
      try { el.downloadRender.click(); } catch (e) { /* noop */ }
    },

    async saveOutput() {
      if (!state.outputBlob) return;
      // 작은 썸네일만 저장
      let thumb = '';
      try {
        const src = state.canvas;
        const w = 240, h = Math.max(1, Math.round(240 * src.height / Math.max(1, src.width)));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(src, 0, 0, w, h);
        thumb = c.toDataURL('image/jpeg', .7);
      } catch (e) { thumb = ''; }
      const d = new Date();
      const hash = await hashBlob(state.outputBlob);
      await CY.store.put('videos', {
        id: U.uid('vid'),
        name: '편집본 ' + U.pad(d.getMonth() + 1) + '.' + U.pad(d.getDate()) + ' ' + U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()),
        type: state.outputMime.split(';')[0],
        size: state.outputBlob.size,
        duration: Math.max(0, state.settings.end - state.settings.start) / Math.max(.5, state.settings.speed),
        thumb: thumb,
        blob: state.outputBlob,
        hash: hash,
        origHash: hash,
        date: U.todayISO(),
        category: '',
        tags: [],
        memo: '',
        created: Date.now()
      });
      await this.load();
      if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
      U.toast('편집본을 영상 보관함에 저장했어요.', 'good');
    },

    /* ───────── 프리셋 ───────── */
    savePreset() {
      if (!state.current) return;
      const body = '<div class="form-grid"><label>프리셋 이름<input id="presetName" type="text" maxlength="30" value="' +
        U.esc(FILTERS[state.settings.filter].label + ' · ' + state.settings.speed.toFixed(1) + 'x') + '" /></label>' +
        '<p class="form-note">필터 · 밝기 · 대비 · 속도 · 자막이 함께 저장됩니다. 다른 영상에 그대로 적용할 수 있어요.</p></div>';
      CY.modal.open({
        title: '💾 편집 프리셋 저장', body,
        foot: '<button class="btn ghost" type="button" data-close="modal">취소</button><button class="btn primary" type="button" id="presetSaveBtn">저장</button>'
      });
      document.getElementById('presetSaveBtn').addEventListener('click', async () => {
        const name = (document.getElementById('presetName').value || '').trim() || '이름 없는 프리셋';
        const s = state.settings;
        await CY.store.put('presets', {
          id: U.uid('prs'), name,
          filter: s.filter, brightness: s.brightness, contrast: s.contrast, speed: s.speed,
          top: s.top, bottom: s.bottom, created: Date.now()
        });
        CY.modal.close();
        await this.renderPresets();
        U.toast('프리셋을 저장했어요.', 'good');
      });
    },

    async renderPresets() {
      const presets = (await CY.store.all('presets')).sort((a, b) => (b.created || 0) - (a.created || 0));
      el.presetCount.textContent = String(presets.length);
      el.presetList.innerHTML = '';
      if (!presets.length) {
        el.presetList.innerHTML = '<p class="setting-note">아직 저장한 프리셋이 없어요. 편집실에서 "프리셋 저장"을 눌러 보세요.</p>';
        return;
      }
      presets.forEach(p => {
        const chip = document.createElement('div');
        chip.className = 'preset-chip';
        const apply = document.createElement('button');
        apply.type = 'button';
        apply.style.cssText = 'display:flex;flex-direction:column;align-items:flex-start;background:none;border:0;padding:0;text-align:left;color:inherit';
        apply.innerHTML = '<b>' + U.esc(p.name) + '</b><small>' + U.esc((FILTERS[p.filter] || FILTERS.original).label) + ' · ' + Number(p.speed).toFixed(1) + 'x' +
          (p.top || p.bottom ? ' · 자막' : '') + '</small>';
        apply.addEventListener('click', () => this.applyPreset(p));
        const del = document.createElement('button');
        del.type = 'button'; del.textContent = '✕';
        del.setAttribute('aria-label', p.name + ' 프리셋 삭제');
        del.addEventListener('click', async () => {
          await CY.store.del('presets', p.id);
          await this.renderPresets();
          U.toast('프리셋을 지웠어요.');
        });
        chip.appendChild(apply); chip.appendChild(del);
        el.presetList.appendChild(chip);
      });
    },

    applyPreset(p) {
      if (!state.current) { U.toast('먼저 영상을 골라 주세요.'); return; }
      const s = state.settings;
      s.filter = p.filter || 'original';
      s.brightness = p.brightness || 100;
      s.contrast = p.contrast || 100;
      s.speed = p.speed || 1;
      s.top = p.top || '';
      s.bottom = p.bottom || '';
      el.filterChips.querySelectorAll('.chip').forEach(x => x.classList.toggle('is-on', x.dataset.filter === s.filter));
      el.filterLabel.textContent = (FILTERS[s.filter] || FILTERS.original).label;
      el.brightness.value = String(s.brightness); el.brightnessOut.textContent = s.brightness + '%';
      el.contrast.value = String(s.contrast); el.contrastOut.textContent = s.contrast + '%';
      el.speed.value = String(s.speed); el.speedLabel.textContent = s.speed.toFixed(1) + 'x';
      el.subTop.value = s.top; el.subBottom.value = s.bottom;
      el.stageSubtitleTop.textContent = s.top; el.stageSubtitleBottom.textContent = s.bottom;
      state.video.playbackRate = s.speed;
      this.paintSubSize();
      this.draw();
      U.toast('프리셋 "' + p.name + '"을 적용했어요.');
    }
  };

  CY.video = Video;
})();
