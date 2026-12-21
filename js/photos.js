/* =========================================================
   photos.js — 사진첩 · 라이트박스 · 전자 액자
   기본 사진(서버) + 내가 올린 사진(IndexedDB)
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;
  const D = CY_DATA;
  /* 암호화 배포본: 잠금 해제 전에는 빈 자리표시자, 해제 후에는 복호화한 Blob URL을 씁니다 */
  const PH = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  function media(path) {
    if (CY.vault) return CY.vault.urlFor(path) || PH;
    return path;
  }
  /* 한 번에 렌더링/복호화하는 사진 수 (2,100장 이상도 빠르게 동작하도록) */
  const PAGE_SIZE = 60;
  function isPlaceholder(url) { return !url || url.indexOf('data:') === 0; }

  /* ───────── 이미지 판별 · 드롭 수집 도우미 (파일 · 폴더 공통) ───────── */
  const PHOTO_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i;
  function isImageFile(file) {
    if (!file) return false;
    const type = String(file.type || '').toLowerCase();
    if (type.indexOf('image/') === 0) return true;
    return PHOTO_EXT_RE.test(file.name || '');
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
      if (file && isImageFile(file)) {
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

  /* ───────── 사진 내용 기반 SHA-256 해시 (중복 사진 판별) ───────── */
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
      const buf = await blob.arrayBuffer();
      if (window.crypto && crypto.subtle && crypto.subtle.digest) {
        return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)));
      }
      return sha256Fallback(new Uint8Array(buf));
    } catch (e) { return null; }
  }

  /* ───────── 64bit dHash(지각 해시) — 로컬 NEW 사진 ↔ 기존/서로 중복 비교 ───────── */
  const DHASH_THRESHOLD = 3;
  function popcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  function wordsFromHex(hex) {
    if (typeof hex !== 'string' || hex.length !== 16) return null;
    const hi = parseInt(hex.slice(0, 8), 16), lo = parseInt(hex.slice(8), 16);
    if (isNaN(hi) || isNaN(lo)) return null;
    return [hi, lo];
  }
  function hammingWords(a, b) {
    return popcount32((a[0] ^ b[0]) >>> 0) + popcount32((a[1] ^ b[1]) >>> 0);
  }
  function minDist4x4(a, b) {
    let best = 65;
    for (let i = 0; i < a.length; i++) {
      for (let j = 0; j < b.length; j++) {
        const d = hammingWords(a[i], b[j]);
        if (d < best) best = d;
      }
    }
    return best;
  }

  const state = {
    items: [],
    uploads: [],
    urlCache: {},
    saving: false,
    deduping: false,
    rotating: false,
    storage: null,
    filters: { family: 'all', theme: 'all', year: 'all', sort: 'new', q: '' },
    visible: [],
    shown: PAGE_SIZE,
    startIdx: 0,
    lbIndex: -1,
    frame: { timer: null, index: 0, playing: true, interval: 5, clockTimer: null },
    scrub: { dragging: false, page: 0, tipTimer: null, raf: 0, io: null }
  };

  const el = {};

  const Photos = {
    state,

    async init() {
      ['photoGrid', 'photoCount', 'familyChips', 'themeChips', 'yearSelect', 'sortSelect', 'photoSearch',
        'photoEmpty', 'photoInput', 'uploadPhotoBtn', 'uploadFolderBtn', 'dedupeBtn', 'folderInput', 'photoDropOverlay', 'slideshowBtn', 'photoReset',
        'photoMore', 'photoMoreWrap',
        'photoPrevWrap', 'photoPrev', 'photoScrubber', 'psTrack', 'psFill', 'psThumb', 'psTip',
        'photoStorageBadge', 'photoStorageUsed', 'photoStorageQuota', 'photoStorageBar', 'photoStorageSub',
        'lightbox', 'lbImage', 'lbCaption', 'lbDate', 'lbMemo', 'lbTags', 'lbPrev', 'lbNext', 'lbClose',
        'lbNum', 'lbRotL', 'lbRotR',
        'lbForm', 'lbDateInput', 'lbMemoInput', 'lbFamilyChecks', 'lbThemeSelect', 'lbDownload', 'lbDelete', 'lbEdit', 'lbFrame',
        'frameMode', 'frameImage', 'frameDate', 'frameMemo', 'frameTag', 'frameIndex', 'frameClock',
        'framePrev', 'frameNext', 'frameToggle', 'frameClose', 'tickerPhotos'
      ].forEach(id => { el[id] = document.getElementById(id); });

      this.buildChips();
      this.buildSelects();
      this.bind();
      await this.load();
      await this.refreshStorage();
      requestAnimationFrame(() => this.syncScrubberToScroll());

      state.frame.interval = CY.meta.get('slideInterval') || 5;
      document.querySelectorAll('.f-int').forEach(b => {
        b.classList.toggle('is-on', Number(b.dataset.sec) === state.frame.interval);
      });
    },

    /* ───────── 데이터 ───────── */
    async load() {
      state.uploads = await CY.store.all('photos');
      this.rebuild();
      this.render();
      await this.refreshStorage();
    },

    /* ───────── 저장 용량 표시 (현재 사용 / 최대) ───────── */
    async refreshStorage() {
      let est = null;
      try { est = await CY.store.estimate(); } catch (e) { est = null; }
      if (!est) return null;
      state.storage = est;
      const quotaTxt = est.quota ? ('약 ' + U.fmtBytes(est.quota)) : '알 수 없음';
      if (el.photoStorageUsed) el.photoStorageUsed.textContent = U.fmtBytes(est.usage);
      if (el.photoStorageQuota) el.photoStorageQuota.textContent = quotaTxt;
      if (el.photoStorageBar) {
        const pct = est.quota ? Math.min(100, est.usage / est.quota * 100) : 0;
        el.photoStorageBar.style.width = (est.quota ? (est.usage > 0 ? Math.max(2, pct) : 0) : 8) + '%';
      }
      if (el.photoStorageSub) {
        const uploaded = (est.stores && est.stores.photos ? est.stores.photos.count : 0);
        const usingEstimate = est.supported && est.quota;
        el.photoStorageSub.textContent = '올린 사진 ' + uploaded + '장 · ' +
          (usingEstimate ? ((est.usage / est.quota) * 100).toFixed(1) + '% 사용' : 'IndexedDB 합계 기준');
      }
      if (el.photoStorageBadge) {
        el.photoStorageBadge.title = (est.supported && est.quota)
          ? '브라우저가 알려 준 이 사이트의 저장 사용량 · 최대 할당량'
          : '브라우저가 용량 정보를 주지 않아 IndexedDB에 담긴 합계로 표시합니다';
      }
      return est;
    },

    rebuild() {
      const ovr = CY.meta.overrides || {};
      /* 라이트박스에서 '가린' 서버 기본 사진은 목록·장수·일촌·검색·전자 액자에서 제외 */
      const hiddenBuiltin = (CY.meta && CY.meta.isBuiltinHidden) ? (id) => CY.meta.isBuiltinHidden(id) : () => false;
      const builtin = D.photos.filter(p => !hiddenBuiltin(p.id)).map((p, idx) => {
        const o = ovr[p.id] || {};
        return Object.assign({}, p, {
          memo: o.memo != null ? o.memo : p.memo,
          date: o.date || p.date,
          tags: o.tags ? o.tags.slice() : p.tags.slice(),
          themes: o.themes ? o.themes.slice() : p.themes.slice(),
          num: '#' + String(p.no || (idx + 1)).padStart(4, '0'),
          src: media(p.src),
          thumb: media(p.thumb),
          srcPath: p.src,
          thumbPath: p.thumb,
          builtin: true
        });
      });
      const upAsc = state.uploads.slice().sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
      const upNum = {};
      upAsc.forEach((it, i) => { upNum[it.id] = '#L' + String(i + 1).padStart(3, '0'); });
      const uploads = state.uploads.map(item => {
        const o = ovr[item.id] || {};
        const cache = state.urlCache[item.id] || (state.urlCache[item.id] = {
          src: URL.createObjectURL(item.blob),
          thumb: URL.createObjectURL(item.thumb || item.blob)
        });
        return {
          id: item.id,
          date: o.date || item.date,
          memo: o.memo != null ? o.memo : (item.memo || ''),
          tags: o.tags ? o.tags.slice() : (item.tags || []).slice(),
          themes: o.themes ? o.themes.slice() : (item.themes || []).slice(),
          w: item.w, h: item.h,
          num: upNum[item.id] || '#L000',
          src: cache.src, thumb: cache.thumb,
          builtin: false,
          name: item.name,
          created: item.created
        };
      });
      state.items = builtin.concat(uploads);
      if (el.tickerPhotos) el.tickerPhotos.textContent = String(state.items.length);
    },

    /* ───────── 칩 · 셀렉트 ───────── */
    buildChips() {
      const fam = el.familyChips;
      fam.innerHTML = '';
      const mk = (value, label, html) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.dataset.value = value;
        if (html) b.innerHTML = html; else b.textContent = label;
        b.addEventListener('click', () => {
          state.filters.family = value;
          this.updateChips(); this.render();
        });
        return b;
      };
      fam.appendChild(mk('all', '전체'));
      D.family.forEach(n => fam.appendChild(mk(n, U.famLabel(n), U.famHTML(n))));

      const th = el.themeChips;
      th.innerHTML = '';
      const mk2 = (value, label) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.dataset.value = value;
        b.textContent = label;
        b.addEventListener('click', () => {
          state.filters.theme = value;
          this.updateChips(); this.render();
        });
        return b;
      };
      th.appendChild(mk2('all', '전체'));
      D.themes.forEach(n => th.appendChild(mk2(n, n)));
      th.appendChild(mk2('__mine', '내가 올림'));
      this.updateChips();
    },
    updateChips() {
      el.familyChips.querySelectorAll('.chip').forEach(b => {
        b.classList.toggle('is-on', b.dataset.value === state.filters.family);
      });
      el.themeChips.querySelectorAll('.chip').forEach(b => {
        b.classList.toggle('is-on', b.dataset.value === state.filters.theme);
      });
    },
    buildSelects() {
      const years = Array.from(new Set(state.items.map(p => (p.date || '').slice(0, 4)).filter(Boolean))).sort().reverse();
      el.yearSelect.innerHTML = '<option value="all">전체 연도</option>' +
        years.map(y => '<option value="' + y + '">' + y + '년</option>').join('');
      el.yearSelect.value = state.filters.year;
    },

    bind() {
      el.yearSelect.addEventListener('change', () => { state.filters.year = el.yearSelect.value; this.render(); });
      el.sortSelect.addEventListener('change', () => { state.filters.sort = el.sortSelect.value; this.render(); });
      el.photoSearch.addEventListener('input', U.debounce(() => { state.filters.q = el.photoSearch.value.trim(); this.render(); }, 160));
      el.photoReset.addEventListener('click', () => {
        state.filters = { family: 'all', theme: 'all', year: 'all', sort: 'new', q: '' };
        el.photoSearch.value = ''; el.yearSelect.value = 'all'; el.sortSelect.value = 'new';
        this.updateChips(); this.render();
      });
      if (el.photoMore) el.photoMore.addEventListener('click', () => this.loadMore());
      if (el.photoPrev) el.photoPrev.addEventListener('click', () => this.prevPage());

      el.uploadPhotoBtn.addEventListener('click', () => el.photoInput.click());
      el.photoInput.addEventListener('change', () => {
        const files = Array.from(el.photoInput.files || []);
        el.photoInput.value = '';
        if (files.length) this.openUpload(files);
      });

      /* 📁 폴더 통째로 올리기: 폴더 안의 이미지 파일만 추려서 모달로 */
      if (el.uploadFolderBtn && el.folderInput) {
        el.uploadFolderBtn.addEventListener('click', () => el.folderInput.click());
        el.folderInput.addEventListener('change', () => {
          const all = Array.from(el.folderInput.files || []);
          el.folderInput.value = '';
          const files = sortByPath(all.filter(isImageFile));
          if (!files.length) {
            U.toast(all.length
              ? '고른 폴더에 올릴 수 있는 사진이 없어요. (jpg · png · webp · gif · heic · bmp · avif)'
              : '폴더를 고르면 그 안의 사진을 한꺼번에 모아 올려요.', all.length ? 'bad' : undefined);
            return;
          }
          this.openUpload(files);
        });
      }

      /* 🧹 중복 사진 정리 */
      if (el.dedupeBtn) el.dedupeBtn.addEventListener('click', () => this.cleanDuplicates());

      /* 드래그 앤 드롭 (사진 파일 · 폴더 모두) */
      this.bindDrop();

      /* 라이트박스 */
      el.lbClose.addEventListener('click', () => this.closeLightbox());
      el.lbPrev.addEventListener('click', () => this.stepLightbox(-1));
      el.lbNext.addEventListener('click', () => this.stepLightbox(1));
      el.lightbox.querySelector('.lb-backdrop').addEventListener('click', () => this.closeLightbox());
      el.lbForm.addEventListener('submit', (e) => { e.preventDefault(); this.saveLightbox(); });
      el.lbDelete.addEventListener('click', () => this.deleteCurrent());
      if (el.lbRotL) el.lbRotL.addEventListener('click', () => this.rotateCurrent(-1));
      if (el.lbRotR) el.lbRotR.addEventListener('click', () => this.rotateCurrent(1));
      if (el.lbImage) el.lbImage.addEventListener('load', () => { if (!el.lightbox.hidden) this.layoutLbImage(); });
      window.addEventListener('resize', U.debounce(() => { if (!el.lightbox.hidden) this.layoutLbImage(); if (el.photoScrubber && !el.photoScrubber.hidden) this.syncScrubberToScroll(); }, 120));
      el.lbFrame.addEventListener('click', () => {
        const p = state.visible[state.lbIndex];
        if (!p) return;
        this.closeLightbox();
        this.openFrame(p.id);
      });

      /* 오른쪽 세로 빠른 이동 스크러버 + 자동 이어보기 */
      this.bindScrubber();
      this.bindAutoMore();

      /* 전자 액자 */
      el.slideshowBtn.addEventListener('click', () => this.openFrame());
      el.lbCaption.addEventListener('dblclick', () => { if (!el.lightbox.hidden) this.openFrame(state.visible[state.lbIndex] && state.visible[state.lbIndex].id); });
      el.frameClose.addEventListener('click', () => this.closeFrame());
      el.framePrev.addEventListener('click', () => this.frameStep(-1, true));
      el.frameNext.addEventListener('click', () => this.frameStep(1, true));
      el.frameToggle.addEventListener('click', () => this.frameTogglePlay());
      document.querySelectorAll('.f-int').forEach(b => {
        b.addEventListener('click', () => {
          state.frame.interval = Number(b.dataset.sec);
          CY.meta.set('slideInterval', state.frame.interval);
          document.querySelectorAll('.f-int').forEach(x => x.classList.toggle('is-on', x === b));
          if (state.frame.playing) this.frameRestart();
        });
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (!el.frameMode.hidden) { this.closeFrame(); return; }
          if (!el.lightbox.hidden) { this.closeLightbox(); return; }
        }
        if (!el.lightbox.hidden) {
          if (e.key === 'ArrowLeft') { e.preventDefault(); this.stepLightbox(-1); }
          if (e.key === 'ArrowRight') { e.preventDefault(); this.stepLightbox(1); }
        } else if (!el.frameMode.hidden) {
          if (e.key === 'ArrowLeft') this.frameStep(-1, true);
          if (e.key === 'ArrowRight') this.frameStep(1, true);
          if (e.key === ' ') { e.preventDefault(); this.frameTogglePlay(); }
        } else if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
          e.preventDefault(); el.photoSearch.focus();
        }
      });
    },

    /* ───────── 필터/렌더 ───────── */
    filtered() {
      const f = state.filters;
      const q = f.q.toLowerCase();
      let list = state.items.filter(p => {
        if (f.family !== 'all' && !(p.tags || []).includes(f.family)) return false;
        if (f.theme === '__mine') { if (p.builtin) return false; }
        else if (f.theme !== 'all' && !(p.themes || []).includes(f.theme)) return false;
        if (f.year !== 'all' && (p.date || '').slice(0, 4) !== f.year) return false;
        if (q) {
          const hay = [p.num, p.title, p.memo, (p.tags || []).join(' '), (p.themes || []).join(' '), p.date, p.name || ''].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      if (f.sort === 'new') list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0));
      else if (f.sort === 'old') list.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.created || 0) - (b.created || 0));
      else list.sort((a, b) => (b.date || '').slice(0, 4).localeCompare((a.date || '').slice(0, 4)) || (b.date || '').localeCompare(a.date || ''));
      return list;
    },

    render(resetPaging) {
      if (resetPaging !== false) { state.shown = PAGE_SIZE; state.startIdx = 0; }
      state.visible = this.filtered();
      const list = state.visible;
      /* 보던 페이지 유지: 사진을 지워 전체 페이지 수가 줄었을 때만 마지막 페이지 안으로 보정 */
      const totalPages = Math.ceil(list.length / PAGE_SIZE);
      if (state.shown > totalPages * PAGE_SIZE) state.shown = totalPages * PAGE_SIZE;
      if (state.shown < PAGE_SIZE) state.shown = PAGE_SIZE;
      /* 스크러버로 이동한 창 시작 위치(startIdx)도 같은 범위 안으로 보정 */
      if (state.startIdx < 0) state.startIdx = 0;
      if (state.startIdx > state.shown - PAGE_SIZE) state.startIdx = Math.max(0, state.shown - PAGE_SIZE);
      if (list.length && state.startIdx >= list.length) state.startIdx = Math.max(0, (Math.max(1, totalPages) - 1) * PAGE_SIZE);
      const shown = Math.min(state.shown, list.length);
      const from = Math.min(state.startIdx, shown);
      el.photoCount.textContent = list.length + '장';
      el.photoEmpty.hidden = list.length > 0;

      let html = '';
      let currentYear = null;
      let countByYear = null;
      if (state.filters.sort === 'year') {
        countByYear = {};
        list.forEach(x => { const y = (x.date || '').slice(0, 4); countByYear[y] = (countByYear[y] || 0) + 1; });
      }
      for (let i = from; i < shown; i++) {
        const p = list[i];
        if (state.filters.sort === 'year') {
          const y = (p.date || '').slice(0, 4);
          if (y !== currentYear) {
            currentYear = y;
            html += '<div class="year-divider"><b>' + U.esc(y) + '</b><span>' + countByYear[y] + '장</span></div>';
          }
        }
        html += this.cardHTML(p);
      }
      el.photoGrid.innerHTML = html;
      el.photoGrid.querySelectorAll('.photo-card').forEach(btn => {
        btn.addEventListener('click', () => this.openLightbox(btn.dataset.id));
      });
      this.hydrateThumbs(el.photoGrid.querySelectorAll('img[data-thumb-path]'));

      if (el.photoPrevWrap) el.photoPrevWrap.hidden = state.startIdx <= 0;

      if (el.photoMoreWrap && el.photoMore) {
        const remain = list.length - shown;
        el.photoMoreWrap.hidden = remain <= 0;
        if (remain > 0) {
          el.photoMore.textContent = '더 보기 (남은 ' + remain + '장)';
          el.photoMore.setAttribute('data-remain', String(remain));
        }
      }

      // 연도 셀렉트는 업로드로 늘어날 수 있음
      const years = Array.from(new Set(state.items.map(p => (p.date || '').slice(0, 4)).filter(Boolean))).sort().reverse();
      const prev = el.yearSelect.value;
      el.yearSelect.innerHTML = '<option value="all">전체 연도</option>' +
        years.map(y => '<option value="' + y + '">' + y + '년</option>').join('');
      el.yearSelect.value = years.includes(prev) ? prev : 'all';

      this.updateScrubber();
    },

    /* ───────── 더 보기 · 이전 사진 · 빠른 이동 스크러버 · 자동 이어보기 ───────── */
    loadMore() {
      const list = state.visible;
      const cur = Math.min(state.shown, list.length);
      if (cur >= list.length) return false;
      state.shown += PAGE_SIZE;
      this.render(false);
      /* 이어 붙인 뒤에는 지금 보고 있는 위치를 손잡이에 반영 */
      this.syncScrubberToScroll();
      return true;
    },

    /* ▲ 이전 사진 60장 보기: 창을 위로 60장 옮겨 보여 줍니다 */
    prevPage() {
      if (state.startIdx <= 0) return;
      state.startIdx = Math.max(0, state.startIdx - PAGE_SIZE);
      state.shown = state.startIdx + PAGE_SIZE;
      this.render(false);
      this.scrollToGridTop();
    },

    /* 스크러버로 선택한 60장 블록으로 바로 이동 */
    jumpToPage(page) {
      const list = state.visible;
      if (!list.length) return;
      const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      const p = Math.min(totalPages - 1, Math.max(0, page));
      state.startIdx = p * PAGE_SIZE;
      state.shown = Math.min(totalPages * PAGE_SIZE, state.startIdx + PAGE_SIZE);
      this.render(false);
      this.scrollToGridTop();
    },

    scrollToGridTop() {
      const target = (el.photoPrevWrap && !el.photoPrevWrap.hidden) ? el.photoPrevWrap : el.photoGrid;
      if (!target) return;
      const top = Math.max(0, target.getBoundingClientRect().top + window.scrollY - 12);
      try { window.scrollTo({ top, behavior: 'auto' }); } catch (e) { window.scrollTo(0, top); }
      this.syncScrubberToScroll();
    },

    /* 사진이 60장을 넘고 사진첩 탭·잠금 해제 상태일 때만 오른쪽 스크러버 표시 */
    updateScrubber() {
      const bar = el.photoScrubber;
      if (!bar) return;
      const list = state.visible;
      const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      const locked = !!(CY.lock && CY.lock.isUnlocked && !CY.lock.isUnlocked());
      const onPhotoTab = !CY.app || !CY.app.currentTab || CY.app.currentTab === 'photo';
      const show = !locked && onPhotoTab && list.length > PAGE_SIZE && totalPages > 1;
      bar.hidden = !show;
      document.documentElement.classList.toggle('has-photo-scrubber', show);
      if (!show) return;
      const cur = Math.min(totalPages - 1, Math.max(0, Math.floor(state.startIdx / PAGE_SIZE)));
      if (el.psTrack) {
        el.psTrack.setAttribute('aria-valuemax', String(totalPages - 1));
        el.psTrack.setAttribute('aria-valuenow', String(cur));
        el.psTrack.setAttribute('aria-valuetext', this.pageLabel(cur));
      }
      if (!state.scrub.dragging) this.paintScrubber(cur);
    },

    /* 스크러버 위치의 사진 번호 · 연.월 (예: #1580 · 2013.08) */
    pageLabel(page) {
      const list = state.visible;
      const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      const p = Math.min(totalPages - 1, Math.max(0, page));
      const it = list[Math.min(list.length - 1, p * PAGE_SIZE)];
      if (!it) return '';
      const ym = (it.date || '').slice(0, 7).replace('-', '.');
      return (it.num || '') + (ym ? ' · ' + ym : '');
    },

    paintScrubber(page) {
      const list = state.visible;
      const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      const p = Math.min(totalPages - 1, Math.max(0, page));
      const ratio = totalPages > 1 ? p / (totalPages - 1) : 0;
      const trackH = el.psTrack ? el.psTrack.clientHeight : 0;
      const thumbH = el.psThumb ? el.psThumb.offsetHeight : 0;
      const y = ratio * Math.max(0, trackH - thumbH);
      if (el.psThumb) el.psThumb.style.top = y + 'px';
      if (el.psFill) el.psFill.style.height = (y + thumbH / 2) + 'px';
      if (el.psTip) {
        el.psTip.textContent = this.pageLabel(p);
        el.psTip.style.top = (y + thumbH / 2) + 'px';
      }
      if (el.psTrack) {
        el.psTrack.setAttribute('aria-valuenow', String(p));
        el.psTrack.setAttribute('aria-valuetext', this.pageLabel(p));
      }
    },

    pageFromPointer(clientY) {
      const totalPages = Math.max(1, Math.ceil(state.visible.length / PAGE_SIZE));
      const r = el.psTrack.getBoundingClientRect();
      const thumbH = el.psThumb ? el.psThumb.offsetHeight : 0;
      const span = Math.max(1, r.height - thumbH);
      const y = Math.min(span, Math.max(0, clientY - r.top - thumbH / 2));
      return Math.round((y / span) * (totalPages - 1));
    },

    showScrubTip(on) {
      if (el.psTip) el.psTip.hidden = !on;
    },

    hideScrubTipSoon(delay) {
      const s = state.scrub;
      clearTimeout(s.tipTimer);
      s.tipTimer = setTimeout(() => this.showScrubTip(false), delay || 700);
    },

    bindScrubber() {
      const track = el.psTrack;
      const bar = el.photoScrubber;
      if (!track || !bar) return;
      const s = state.scrub;
      const start = (e) => {
        if (bar.hidden) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        clearTimeout(s.tipTimer);
        s.dragging = true;
        s.page = this.pageFromPointer(e.clientY);
        bar.classList.add('is-dragging');
        this.showScrubTip(true);
        this.paintScrubber(s.page);
        try { track.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        try { track.focus({ preventScroll: true }); } catch (err) { /* noop */ }
      };
      const move = (e) => {
        if (!s.dragging) return;
        e.preventDefault();
        const p = this.pageFromPointer(e.clientY);
        if (p !== s.page) s.page = p;
        this.paintScrubber(s.page);
      };
      const end = (e) => {
        if (!s.dragging) return;
        s.dragging = false;
        bar.classList.remove('is-dragging');
        try { if (track.hasPointerCapture && track.hasPointerCapture(e.pointerId)) track.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
        this.hideScrubTipSoon();
        this.jumpToPage(s.page);
      };
      track.addEventListener('pointerdown', start);
      track.addEventListener('pointermove', move);
      track.addEventListener('pointerup', end);
      track.addEventListener('pointercancel', end);
      track.addEventListener('keydown', (e) => {
        if (bar.hidden) return;
        const totalPages = Math.max(1, Math.ceil(state.visible.length / PAGE_SIZE));
        const cur = Math.min(totalPages - 1, Math.max(0, Math.floor(state.startIdx / PAGE_SIZE)));
        let next = null;
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = cur + 1;
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = cur - 1;
        else if (e.key === 'PageDown') next = cur + 5;
        else if (e.key === 'PageUp') next = cur - 5;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = totalPages - 1;
        if (next == null) return;
        e.preventDefault();
        next = Math.min(totalPages - 1, Math.max(0, next));
        s.page = next;
        clearTimeout(s.tipTimer);
        this.showScrubTip(true);
        this.paintScrubber(next);
        this.hideScrubTipSoon(900);
        this.jumpToPage(next);
      });
    },

    /* 지금 화면 위쪽에 보이는 사진이 몇 번째 블록인지 (스크롤에 따라 손잡이가 따라 내려감) */
    currentScrollPage() {
      const list = state.visible;
      const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      if (!el.photoGrid) return 0;
      const cards = el.photoGrid.querySelectorAll('.photo-card');
      if (!cards.length) return 0;
      const gridTop = el.photoGrid.getBoundingClientRect().top + window.scrollY;
      const probe = window.scrollY + Math.min(window.innerHeight * 0.35, 320);
      let idx = state.startIdx;
      if (probe > gridTop) {
        let lo = 0, hi = cards.length - 1, found = cards.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const r = cards[mid].getBoundingClientRect();
          if (r.bottom <= probe) lo = mid + 1;
          else { found = mid; hi = mid - 1; }
        }
        idx = state.startIdx + found;
      }
      return Math.min(totalPages - 1, Math.max(0, Math.floor(idx / PAGE_SIZE)));
    },

    syncScrubberToScroll() {
      if (!el.photoScrubber || el.photoScrubber.hidden || state.scrub.dragging) return;
      this.paintScrubber(this.currentScrollPage());
    },

    onScrubScroll() {
      const s = state.scrub;
      if (s.raf) return;
      s.raf = requestAnimationFrame(() => {
        s.raf = 0;
        this.syncScrubberToScroll();
        this.autoMoreCheck();
      });
    },

    /* 그리드 맨 아래 근처에 닿으면 다음 60장 자동으로 이어 불러오기
       (IntersectionObserver + 스크롤 이벤트 보정 — 한 번에 맨 아래로 건너뛰어도 빠지지 않게) */
    autoMoreCheck() {
      const wrap = el.photoMoreWrap;
      if (!wrap || wrap.hidden) return false;
      if (CY.lock && CY.lock.isUnlocked && !CY.lock.isUnlocked()) return false;
      if (CY.app && CY.app.currentTab && CY.app.currentTab !== 'photo') return false;
      const lb = document.getElementById('lightbox');
      if (lb && !lb.hidden) return false;
      const now = Date.now();
      if (state.scrub.lastAuto && now - state.scrub.lastAuto < 320) return false;
      const r = wrap.getBoundingClientRect();
      if (r.top > window.innerHeight + 320) return false;
      state.scrub.lastAuto = now;
      this.loadMore();
      return true;
    },
    bindAutoMore() {
      const wrap = el.photoMoreWrap;
      if (!wrap) return;
      if ('IntersectionObserver' in window) {
        state.scrub.io = new IntersectionObserver((entries) => {
          entries.forEach(en => { if (en.isIntersecting) this.autoMoreCheck(); });
        }, { root: null, rootMargin: '0px 0px 320px 0px', threshold: 0 });
        state.scrub.io.observe(wrap);
      }
      window.addEventListener('scroll', () => { this.onScrubScroll(); }, { passive: true });
    },

    /* 썸네일 지연 복호화: 화면에 그려진 카드의 썸네일만 차례로 풀어서 채웁니다 */
    hydrateThumbs(imgs) {
      if (!CY.vault || !imgs || !imgs.length) return;
      Array.prototype.forEach.call(imgs, img => {
        const path = img.getAttribute('data-thumb-path');
        if (!path) return;
        const cached = CY.vault.urlFor(path);
        if (cached) { img.src = cached; img.removeAttribute('data-thumb-path'); img.classList.remove('is-pending'); return; }
        CY.vault.load(path).then(url => {
          img.src = url;
          img.classList.remove('is-pending');
          img.removeAttribute('data-thumb-path');
        }).catch(() => { img.classList.add('is-error'); });
      });
    },

    angleOf(p) {
      if (!p || !p.builtin) return 0;
      const a = (CY.meta && CY.meta.getRotation) ? CY.meta.getRotation(p.id) : (p.rot || 0);
      return ((Number(a) || 0) % 360 + 360) % 360;
    },

    cardHTML(p) {
      const tags = (p.tags || []).slice(0, 3).map(t => '<span class="ph-badge fam">' + U.famHTML(t) + '</span>').join('');
      const themes = (p.themes || []).slice(0, 2).map(t => '<span class="ph-badge theme">' + U.esc(t) + '</span>').join('');
      const isNew = !p.builtin ? '<span class="ph-badge new">NEW</span>' : '';
      const pending = isPlaceholder(p.thumb);
      const rot = this.angleOf(p);
      const rotAttr = rot ? ' style="--rot:' + rot + 'deg"' : '';
      const thumbAttr = pending
        ? 'src="' + PH + '" data-thumb-path="' + U.esc(p.thumbPath || '') + '" class="is-pending"' + rotAttr
        : 'src="' + U.esc(p.thumb) + '"' + rotAttr;
      return '<button class="photo-card" type="button" data-id="' + U.esc(p.id) + '" data-num="' + U.esc(p.num || '') + '">' +
        '<span class="ph-tape" aria-hidden="true"></span>' +
        '<span class="photo-thumb"><span class="ph-num" aria-label="사진 번호 ' + U.esc(p.num || '') + '">' + U.esc(p.num || '') + '</span><img ' + thumbAttr + ' alt="' + U.esc(p.title || p.memo || p.date) + '" title="' + U.esc(p.title || p.memo || p.date) + '" loading="lazy" decoding="async" /></span>' +
        '<span class="ph-caption"><span class="ph-memo">' + U.esc(p.memo || p.title || '메모 없는 사진') + '</span>' +
        '<span class="ph-date">' + U.esc(U.fmtDate(p.date)) + '</span></span>' +
        '<span class="ph-badges">' + isNew + tags + themes + '</span>' +
        '</button>';
    },

    /* ───────── 사진 올리기 ───────── */
    async openUpload(files) {
      if (state.saving) {
        U.toast('사진을 담고 있어요. 진행률이 끝날 때까지 잠시만 기다려 주세요.');
        return;
      }
      const many = files.length >= 10;
      const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0);
      const est = await this.refreshStorage();
      const usageTxt = est ? U.fmtBytes(est.usage) : '—';
      const quotaTxt = est && est.quota ? ('약 ' + U.fmtBytes(est.quota)) : '알 수 없음';
      const storageLine = '  <p class="form-note upload-storage-note">💾 이번 선택 약 ' + U.fmtBytes(totalBytes) +
        ' · 현재 사용 중 ' + usageTxt + ' / 최대 ' + quotaTxt + '</p>';
      const body = '' +
        '<div class="form-grid">' +
        '  <p class="form-note"><b>' + files.length + '장</b>을 올립니다' + (totalBytes ? ' (약 ' + U.fmtBytes(totalBytes) + ')' : '') + '. 공통 정보를 먼저 정하고, 사진마다 메모는 나중에 고칠 수 있어요.</p>' +
        storageLine +
        (many
          ? '  <p class="form-note upload-many-note">📁 사진이 ' + files.length + '장으로 많아요! 한 장씩 차례대로 담으면서 아래에 <b>진행률(예: 3 / ' + files.length + '장 담는 중…)</b>을 보여 드릴게요. 담는 동안 탭을 닫지 말고 잠시만 기다려 주세요.</p>'
          : '') +
        '  <label>찍은 날짜<input type="date" id="upDate" value="' + U.todayISO() + '" /></label>' +
        '  <fieldset style="border:1px dashed var(--line-2);border-radius:8px;padding:7px 9px;margin:0">' +
        '    <legend style="font-size:10px;color:var(--muted);padding:0 3px">가족 (여러 명 선택 가능)</legend>' +
        '    <div class="check-row" id="upFamily">' + D.family.map(n =>
          '<label><input type="checkbox" value="' + U.esc(n) + '" />' + U.famHTML(n) + '</label>').join('') + '</div>' +
        '  </fieldset>' +
        '  <label>종류<select id="upTheme"><option value="">선택 없음</option>' +
        D.themes.map(t => '<option value="' + U.esc(t) + '">' + U.esc(t) + '</option>').join('') + '</select></label>' +
        '  <label>메모<input type="text" id="upMemo" maxlength="80" placeholder="예: 2026 겨울, 첫눈 오던 날" /></label>' +
        '  <p class="form-note">사진은 이 브라우저(IndexedDB)에만 저장됩니다. 용량을 아끼기 위해 큰 사진은 긴 변 2400px로 줄여 저장해요.</p>' +
        '</div>';
      const foot = '<button class="btn ghost" type="button" data-close="modal">취소</button>' +
        '<button class="btn primary" type="button" id="upSave">사진첩에 담기</button>';
      CY.modal.open({ title: '📷 사진 올리기', body, foot });
      document.getElementById('upSave').addEventListener('click', async () => {
        const date = document.getElementById('upDate').value || U.todayISO();
        const tags = Array.from(document.querySelectorAll('#upFamily input:checked')).map(i => i.value);
        const theme = document.getElementById('upTheme').value;
        const memo = document.getElementById('upMemo').value.trim();
        CY.modal.close();
        await this.saveFiles(files, { date, tags, themes: theme ? [theme] : [], memo });
      });
    },

    /* 진행률 토스트: '3 / 50장 담는 중…' + 막대 */
    showUploadProgress(total) {
      const stack = document.getElementById('toastStack');
      if (!stack) return null;
      const box = document.createElement('div');
      box.className = 'toast upload-progress';
      box.setAttribute('role', 'status');
      box.innerHTML = '<span class="up-line"><span class="up-text">0 / ' + total + '장 담는 중…</span><b class="up-pct">0%</b></span>' +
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
      if (t) t.textContent = current + ' / ' + total + '장 담는 중…';
      if (p) p.textContent = pct + '%';
      if (bar) bar.style.width = pct + '%';
    },
    finishUploadProgress(box) {
      if (box && box.parentNode) box.parentNode.removeChild(box);
    },

    async saveFiles(files, meta) {
      const total = files.length;
      let ok = 0, dup = 0, fail = 0, i = 0;
      state.saving = true;
      if (el.uploadPhotoBtn) el.uploadPhotoBtn.disabled = true;
      if (el.uploadFolderBtn) el.uploadFolderBtn.disabled = true;
      if (el.dedupeBtn) el.dedupeBtn.disabled = true;
      const prog = total >= 1 ? this.showUploadProgress(total) : null;
      try {
        /* 이미 담긴 사진의 해시(없는 기존 사진은 지금 계산해 저장) + 이번 배치에서 담은 해시 */
        const existing = await CY.store.all('photos');
        const seen = new Set();
        for (const item of existing) {
          let changed = false;
          if (!item.hash) { item.hash = await hashBlob(item.blob); changed = true; }
          if (!item.origHash) { item.origHash = item.hash || await hashBlob(item.blob); changed = true; }
          if (item.hash) seen.add(item.hash);
          if (item.origHash) seen.add(item.origHash);
          if (changed) { try { await CY.store.put('photos', item); } catch (e) { /* noop */ } }
        }
        for (let n = 0; n < total; n++) {
          const file = files[n];
          this.updateUploadProgress(prog, n + 1, total);
          if (!isImageFile(file)) { fail++; continue; }
          try {
            /* 1) 원본 파일 해시가 이미 있으면 바로 건너뜀 (다시 인코딩하지 않아 빠름) */
            const origHash = await hashBlob(file);
            if (origHash && seen.has(origHash)) { dup++; continue; }
            /* 2) prepareImage 결과(저장될 blob)의 해시도 비교 — 큰 사진을 다시 올려도 같은 결과면 중복 */
            const prepared = await this.prepareImage(file);
            const hash = await hashBlob(prepared.blob);
            if (hash && seen.has(hash)) { dup++; continue; }
            await CY.store.put('photos', {
              id: U.uid('ph'),
              name: file.name,
              date: meta.date,
              tags: meta.tags.slice(),
              themes: meta.themes.slice(),
              memo: meta.memo + '',
              w: prepared.w, h: prepared.h,
              blob: prepared.blob,
              thumb: prepared.thumb,
              hash: hash,
              origHash: origHash,
              created: Date.now() + i++
            });
            if (hash) seen.add(hash);
            if (origHash) seen.add(origHash);
            ok++;
          } catch (e) {
            console.warn('사진 저장 실패', file.name, e);
            fail++;
          }
          // 진행률 표시가 멈추지 않도록 매 장마다 이벤트 루프에 양보
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      } finally {
        this.finishUploadProgress(prog);
        state.saving = false;
        if (el.uploadPhotoBtn) el.uploadPhotoBtn.disabled = false;
        if (el.uploadFolderBtn) el.uploadFolderBtn.disabled = false;
        if (el.dedupeBtn) el.dedupeBtn.disabled = false;
      }
      state.uploads = await CY.store.all('photos');
      this.rebuild(); this.render();
      if (CY.app && CY.app.renderFamily) { try { CY.app.renderFamily(); } catch (e) { /* noop */ } }
      await this.refreshStorage();
      if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
      let msg;
      if (dup > 0) msg = (ok > 0 ? ok + '장 담았어요' : '새로 담은 사진은 없어요') + ' (중복 ' + dup + '장 제외)';
      else msg = ok + '장을 사진첩에 담았어요';
      if (fail) msg += ' · ' + fail + '장 실패';
      U.toast(msg, fail ? 'bad' : 'good');
    },

    /* ───────── 🧹 중복 사진 정리 (SHA-256 완전 동일 + dHash 4방향 근접 + 기존 3,179장 대조) ───────── */
    async cleanDuplicates() {
      if (state.saving) { U.toast('사진을 담고 있어요. 진행률이 끝날 때까지 잠시만 기다려 주세요.'); return; }
      if (state.deduping) return;
      state.deduping = true;
      const btn = el.dedupeBtn;
      const origHTML = btn ? btn.innerHTML : '';
      if (btn) { btn.disabled = true; btn.textContent = '🧹 확인 중…'; }
      try {
        const all = await CY.store.all('photos');
        /* 해시가 없는 기존 사진은 그 자리에서 계산해 저장 */
        for (const item of all) {
          let changed = false;
          if (!item.hash) { item.hash = await hashBlob(item.blob); changed = true; }
          if (!item.origHash) { item.origHash = item.hash || await hashBlob(item.blob); changed = true; }
          if (changed) { try { await CY.store.put('photos', item); } catch (e) { /* noop */ } }
        }
        /* (a) SHA-256 완전 동일: hash(저장본) · origHash(원본) 중 같은 값을 공유하는 사진을 한 그룹으로 */
        const parent = new Map();
        const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
        const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
        const byKey = new Map();
        all.forEach(it => parent.set(it.id, it.id));
        all.forEach(it => {
          [it.hash, it.origHash].forEach(k => {
            if (!k) return;
            if (byKey.has(k)) union(it.id, byKey.get(k));
            else byKey.set(k, it.id);
          });
        });
        const groups = new Map();
        all.forEach(it => {
          const r = find(it.id);
          if (!groups.has(r)) groups.set(r, []);
          groups.get(r).push(it);
        });
        const dupGroups = Array.from(groups.values()).filter(g => g.length > 1);
        const exactVictims = [];
        for (const g of dupGroups) {
          /* 가장 오래된(created 최소) 한 장만 남김 */
          g.sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
          for (let k = 1; k < g.length; k++) exactVictims.push(g[k]);
        }
        const exactIds = new Set(exactVictims.map(v => v.id));
        const survivors = all.filter(it => !exactIds.has(it.id));

        /* (b) 64bit dHash(4방향 0·90·180·270°) — 로컬 NEW끼리(거리 ≤ 3) + 기존 서버 사진(거리 ≤ 3)과의 겹침 */
        const nearVictims = [];
        const serverVictims = [];
        const hashes = (typeof window !== 'undefined' && Array.isArray(window.CY_PHOTO_HASHES)) ? window.CY_PHOTO_HASHES : null;
        if (survivors.length) {
          if (btn) btn.textContent = '🧹 비슷한 사진 찾는 중…';
          const srv = [];
          if (hashes && hashes.length) {
            for (let i = 0; i < hashes.length; i++) {
              const w = wordsFromHex(hashes[i]);
              if (w) srv.push(w);
            }
          }
          const info = [];
          for (const it of survivors) {
            let hs = null;
            try {
              const hexes = await this.dhash4(it.blob);
              hs = hexes.map(wordsFromHex).filter(Boolean);
            } catch (e) { hs = null; console.warn('dHash 계산 실패', it.id, e); }
            let srvDist = 65;
            if (hs && hs.length && srv.length) {
              for (let i = 0; i < srv.length; i++) {
                for (let k = 0; k < hs.length; k++) {
                  const d = hammingWords(hs[k], srv[i]);
                  if (d < srvDist) srvDist = d;
                }
                if (srvDist === 0) break;
              }
            }
            info.push({ item: it, hs, srvDist });
          }
          const leftover = [];
          info.forEach(li => { if (li.hs && li.srvDist <= DHASH_THRESHOLD) serverVictims.push(li); else leftover.push(li); });
          /* 로컬 NEW 끼리 — dHash(4방향) 거리 ≤ 3 이면 한 그룹 (연결 요소) */
          const lp = new Map();
          const lfind = (x) => { while (lp.get(x) !== x) { lp.set(x, lp.get(lp.get(x))); x = lp.get(x); } return x; };
          const lunion = (a, b) => { const ra = lfind(a), rb = lfind(b); if (ra !== rb) lp.set(ra, rb); };
          leftover.forEach(li => lp.set(li.item.id, li.item.id));
          for (let i = 0; i < leftover.length; i++) {
            for (let j = i + 1; j < leftover.length; j++) {
              const a = leftover[i], b = leftover[j];
              if (!a.hs || !b.hs) continue;
              if (minDist4x4(a.hs, b.hs) <= DHASH_THRESHOLD) lunion(a.item.id, b.item.id);
            }
          }
          const lgroups = new Map();
          leftover.forEach(li => {
            const r = lfind(li.item.id);
            if (!lgroups.has(r)) lgroups.set(r, []);
            lgroups.get(r).push(li.item);
          });
          lgroups.forEach(g => {
            if (g.length < 2) return;
            /* 더 큰 해상도(가로×세로) 우선, 같으면 이른 등록(created 최소) 유지 */
            g.sort((a, b) => ((b.w || 0) * (b.h || 0)) - ((a.w || 0) * (a.h || 0)) || (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
            for (let k = 1; k < g.length; k++) nearVictims.push(g[k]);
          });
        }

        const localCount = exactVictims.length + nearVictims.length;
        const serverCount = serverVictims.length;
        const total = localCount + serverCount;
        if (!total) {
          U.toast('중복된 사진이 없어요', 'good');
          return;
        }
        const msg = '중복 사진 ' + total + '장을 찾았어요.\n' +
          '· 로컬 NEW끼리 겹침: ' + localCount + '장\n' +
          '· 기존 사진 3,179장과 겹침: ' + serverCount + '장\n한 장씩만 남기고 지울까요?';
        if (!confirm(msg)) return;
        let removed = 0, freed = 0;
        const victims = exactVictims.concat(nearVictims, serverVictims.map(li => li.item));
        for (const victim of victims) {
          try {
            await CY.store.del('photos', victim.id);
            CY.meta.clearOverride(victim.id);
            if (state.urlCache[victim.id]) {
              try {
                URL.revokeObjectURL(state.urlCache[victim.id].src);
                URL.revokeObjectURL(state.urlCache[victim.id].thumb);
              } catch (e) { /* noop */ }
              delete state.urlCache[victim.id];
            }
            freed += ((victim.blob && victim.blob.size) || 0) + ((victim.thumb && victim.thumb.size) || 0);
            removed++;
          } catch (e) { console.warn('중복 사진 삭제 실패', victim.id, e); }
        }
        state.uploads = await CY.store.all('photos');
        /* 중복 삭제 후에도 보던 페이지를 그대로 유지 */
        this.rebuild(); this.render(false);
        if (CY.app && CY.app.renderFamily) { try { CY.app.renderFamily(); } catch (e) { /* noop */ } }
        await this.refreshStorage();
        if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
        U.toast('중복 사진 ' + removed + '장을 정리했어요 (로컬 중복 ' + localCount + '장 + 기존 사진과 겹침 ' + serverCount + '장)' + (freed ? ' · ' + U.fmtBytes(freed) + ' 절약' : ''), 'good');
      } catch (e) {
        console.warn('중복 정리 실패', e);
        U.toast('중복 사진을 확인하는 중 문제가 생겼어요.', 'bad');
      } finally {
        state.deduping = false;
        if (btn) { btn.disabled = false; btn.innerHTML = origHTML; }
      }
    },

    /* ───────── 드래그 앤 드롭 (파일 · 폴더 모두 지원) ───────── */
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
      plain.forEach(f => { if (isImageFile(f)) files.push(f); });
      return sortByPath(files);
    },

    bindDrop() {
      const ov = el.photoDropOverlay;
      if (!ov) return;
      let depth = 0;

      const canDrop = () => {
        if (CY.lock && !CY.lock.isUnlocked()) return false;
        if (CY.app && CY.app.currentTab && CY.app.currentTab !== 'photo') return false;
        const modal = document.getElementById('modal');
        const lb = document.getElementById('lightbox');
        const fr = document.getElementById('frameMode');
        if ((modal && !modal.hidden) || (lb && !lb.hidden) || (fr && !fr.hidden)) return false;
        return true;
      };
      const hide = () => {
        depth = 0;
        if (!ov.hidden) ov.hidden = true;
        document.documentElement.classList.remove('is-photo-dragging');
      };

      document.addEventListener('dragenter', (e) => {
        if (!hasDraggedFiles(e) || !canDrop()) return;
        e.preventDefault();
        depth++;
        ov.hidden = false;
        document.documentElement.classList.add('is-photo-dragging');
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
        if (state.saving) { U.toast('사진을 담고 있어요. 잠시만 기다려 주세요.'); return; }
        let hasDir = false;
        try {
          const its = dt.items ? Array.from(dt.items) : [];
          for (const it of its) {
            const en = typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null;
            if (en && en.isDirectory) { hasDir = true; break; }
          }
        } catch (err) { /* noop */ }
        if (hasDir || (dt.items && dt.items.length > 1)) U.toast('놓은 사진을 모으는 중…');
        let files = [];
        try { files = await this.collectDroppedData(dt); } catch (err) { console.warn('드롭한 사진 수집 실패', err); }
        if (!files.length) {
          U.toast('놓은 항목에서 사진 파일을 찾지 못했어요.', 'bad');
          return;
        }
        this.openUpload(files);
      });
      window.addEventListener('blur', hide);
      document.addEventListener('dragend', hide);
    },

    async prepareImage(file) {
      const bitmap = await this.decodeImage(file);
      const maxSide = 2400;
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (bitmap.draw) bitmap.draw(ctx, w, h);
      else ctx.drawImage(bitmap, 0, 0, w, h);
      if (bitmap.close) bitmap.close();

      // 원본이 충분히 작으면 화질을 위해 그대로 두고, 클 때만 줄여서 저장
      let blob = file;
      if (scale < 1 || file.size > 2.5 * 1024 * 1024) {
        blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', .9)) || file;
      }

      // 썸네일
      const tScale = Math.min(1, 520 / Math.max(w, h));
      const tw = Math.max(1, Math.round(w * tScale)), th = Math.max(1, Math.round(h * tScale));
      const tc = document.createElement('canvas'); tc.width = tw; tc.height = th;
      tc.getContext('2d').drawImage(canvas, 0, 0, tw, th);
      const thumb = await new Promise(res => tc.toBlob(res, 'image/jpeg', .78));
      return { blob: blob || file, thumb: thumb || blob || file, w, h };
    },

    decodeImage(file) {
      if (window.createImageBitmap) {
        return createImageBitmap(file).catch(() => this.decodeViaImg(file));
      }
      return this.decodeViaImg(file);
    },
    decodeViaImg(file) {
      return new Promise((res, rej) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { const o = { width: img.naturalWidth, height: img.naturalHeight, _img: img, close() { URL.revokeObjectURL(url); } };
          // drawImage는 HTMLImageElement를 직접 받을 수 있음
          o.draw = (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h);
          res(o);
        };
        img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지를 읽을 수 없음')); };
        img.src = url;
      });
    },

    /* ───────── 라이트박스 ───────── */
    openLightbox(id) {
      const idx = state.visible.findIndex(p => p.id === id);
      if (idx < 0) return;
      state.lbIndex = idx;
      el.lightbox.hidden = false;
      U.scrollLock(true);
      this.paintLightbox();
      el.lbClose.focus();
    },
    stepLightbox(dir) {
      if (!state.visible.length) return;
      state.lbIndex = (state.lbIndex + dir + state.visible.length) % state.visible.length;
      this.paintLightbox();
    },
    /* 원본(큰 사진)을 필요할 때 복호화해서 돌려줍니다 */
    ensureFull(p) {
      if (!p) return Promise.resolve('');
      if (!isPlaceholder(p.src)) return Promise.resolve(p.src);
      if (CY.vault && p.srcPath) {
        return CY.vault.load(p.srcPath).then(url => { p.src = url; return url; });
      }
      return Promise.resolve(p.src);
    },
    paintLightbox() {
      const p = state.visible[state.lbIndex];
      if (!p) return;
      const token = p.id;
      el.lbNum.textContent = p.num || '';
      el.lbNum.dataset.id = p.id;
      el.lbImage.src = p.src;
      if (isPlaceholder(p.src)) {
        this.ensureFull(p).then(url => {
          const cur = state.visible[state.lbIndex];
          if (cur && cur.id === token && !el.lightbox.hidden) el.lbImage.src = url;
        }).catch(() => {});
      }
      el.lbImage.alt = (p.title || p.memo || '가족 사진') + ' · ' + U.fmtDateLong(p.date);
      el.lbCaption.textContent = (state.lbIndex + 1) + ' / ' + state.visible.length;
      el.lbDate.textContent = U.fmtDateLong(p.date) + (p.builtin ? ' · 보물창고' : ' · 내가 올림');
      el.lbMemo.textContent = p.memo || '메모를 남겨 보세요';
      el.lbTags.innerHTML = (p.tags || []).map(t => '<span>' + U.famHTML(t) + '</span>').join('') +
        (p.themes || []).map(t => '<span class="theme">' + U.esc(t) + '</span>').join('');

      el.lbDateInput.value = p.date || '';
      el.lbMemoInput.value = p.memo || '';
      el.lbFamilyChecks.innerHTML = D.family.map(n =>
        '<label><input type="checkbox" value="' + U.esc(n) + '"' + ((p.tags || []).includes(n) ? ' checked' : '') + ' />' + U.famHTML(n) + '</label>').join('');
      el.lbThemeSelect.innerHTML = '<option value="">선택 없음</option>' +
        D.themes.map(t => '<option value="' + U.esc(t) + '"' + ((p.themes || []).includes(t) ? ' selected' : '') + '>' + U.esc(t) + '</option>').join('');
      /* 이제 서버 기본 사진에도 삭제 버튼을 표시합니다(기본 사진은 서버 파일을 두고 이 브라우저에서만 가림) */
      el.lbDelete.hidden = false;
      el.lbDelete.dataset.id = p.id;
      el.lbDelete.dataset.builtin = p.builtin ? '1' : '0';
      el.lbDelete.title = p.builtin
        ? '이 사진을 이 브라우저 사진첩에서 가리기 (서버 사진은 그대로 · 설정에서 모두 복구)'
        : '이 사진을 사진첩에서 지우기 (되돌릴 수 없음)';
      el.lbDownload.dataset.id = p.id;
      el.lbEdit.open = false;
      this.layoutLbImage();
    },
    saveLightbox() {
      const p = state.visible[state.lbIndex];
      if (!p) return;
      const tags = Array.from(el.lbFamilyChecks.querySelectorAll('input:checked')).map(i => i.value);
      const theme = el.lbThemeSelect.value;
      CY.meta.saveOverride(p.id, {
        date: el.lbDateInput.value || p.date,
        memo: el.lbMemoInput.value.trim(),
        tags,
        themes: theme ? [theme] : []
      });
      U.toast('사진 정보를 저장했어요.', 'good');
      /* 정보 수정 후에도 보던 페이지를 그대로 유지 */
      this.rebuild(); this.render(false);
      // 현재 사진 유지
      const idx = state.visible.findIndex(x => x.id === p.id);
      if (idx >= 0) { state.lbIndex = idx; this.paintLightbox(); }
    },
    async deleteCurrent() {
      const p = state.visible[state.lbIndex];
      if (!p) return;
      if (p.builtin) { this.hideBuiltinCurrent(p); return; }
      if (!confirm('이 사진을 사진첩에서 지울까요? 되돌릴 수 없습니다.')) return;
      await CY.store.del('photos', p.id);
      CY.meta.clearOverride(p.id);
      if (state.urlCache[p.id]) {
        URL.revokeObjectURL(state.urlCache[p.id].src);
        URL.revokeObjectURL(state.urlCache[p.id].thumb);
        delete state.urlCache[p.id];
      }
      state.uploads = await CY.store.all('photos');
      /* 사진을 지운 뒤에도 보던 페이지를 그대로 유지 (페이지 수가 줄었을 때만 render 안에서 보정) */
      this.rebuild(); this.render(false);
      await this.refreshStorage();
      if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
      if (!state.visible.length) this.closeLightbox();
      else { state.lbIndex = Math.min(state.lbIndex, state.visible.length - 1); this.paintLightbox(); }
      U.toast('사진을 지웠어요.');
    },
    /* 서버 기본 사진: 파일은 서버에 그대로 두고 이 브라우저에서만 가림
       — 목록·전체 장수·일촌 카운트·검색·전자 액자에서 즉시 제외, 설정 탭에서 모두 복구 */
    hideBuiltinCurrent(p) {
      if (!p || !p.builtin) return;
      if (!confirm('이 사진을 사진첩에서 가릴까요?\n서버 사진은 그대로 두고 이 브라우저에서만 안 보이게 하며, [백업·설정] 탭에서 모두 복구할 수 있어요.')) return;
      if (!CY.meta.hideBuiltin(p.id)) return;
      /* 가린 뒤에도 보던 페이지를 그대로 유지 (페이지 수가 줄었을 때만 render 안에서 보정) */
      this.rebuild(); this.render(false);
      if (CY.app && CY.app.renderFamily) { try { CY.app.renderFamily(); } catch (e) { /* noop */ } }
      if (CY.lock && CY.lock.updateStats) { try { CY.lock.updateStats(); } catch (e) { /* noop */ } }
      if (CY.settings && CY.settings.refresh) { try { CY.settings.refresh(); } catch (e) { /* noop */ } }
      /* 다음 사진으로 이동 (마지막 사진이었으면 이전 사진으로 보정) */
      if (!state.visible.length) this.closeLightbox();
      else { state.lbIndex = Math.min(state.lbIndex, state.visible.length - 1); this.paintLightbox(); }
      U.toast('사진을 가렸어요. 설정에서 복구할 수 있어요.');
    },
    closeLightbox() {
      el.lightbox.hidden = true;
      if (el.frameMode.hidden) U.scrollLock(false);
      el.lbImage.removeAttribute('src');
    },
    downloadCurrent() {
      const p = state.visible[state.lbIndex];
      if (!p) return;
      if (p.builtin) {
        this.ensureFull(p).then(url => {
          const a = document.createElement('a');
          a.href = url; a.download = p.id + '.jpg';
          document.body.appendChild(a); a.click(); a.remove();
        }).catch(() => U.toast('사진을 내려받지 못했어요.', 'bad'));
      } else {
        fetch(p.src).then(r => r.blob()).then(b => U.download(b, (p.name || p.id) + '.jpg'))
          .catch(() => U.toast('내려받기에 실패했어요.', 'bad'));
      }
    },

    /* ───────── 사진 번호 · 회전 (라이트박스) ───────── */
    layoutLbImage() {
      const p = state.visible[state.lbIndex];
      const img = el.lbImage;
      if (!p || !img) return;
      const wrap = document.getElementById('lbImgWrap');
      const ang = this.angleOf(p);
      const quarter = (ang % 180) !== 0;
      const nw = (p.w && p.h) ? p.w : (img.naturalWidth || 1000);
      const nh = (p.w && p.h) ? p.h : (img.naturalHeight || 1000);
      const stage = el.lightbox.querySelector('.lb-stage');
      if (!stage) return;
      const cs = getComputedStyle(stage);
      const availW = Math.max(120, stage.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0));
      const mobile = window.matchMedia('(max-width: 760px)').matches;
      const availH = Math.max(120, mobile ? window.innerHeight * 0.46 : window.innerHeight - 130);
      const dispW = quarter ? nh : nw;
      const dispH = quarter ? nw : nh;
      const scale = Math.min(1, availW / dispW, availH / dispH);
      const lw = Math.max(1, Math.round(nw * scale));
      const lh = Math.max(1, Math.round(nh * scale));
      const vw = Math.max(1, Math.round(dispW * scale));
      const vh = Math.max(1, Math.round(dispH * scale));
      if (wrap) {
        /* 회전 후 차지하는 자리(가로↔세로 바뀐 크기)를 래퍼가 차지해 무대 밖으로 넘치지 않게 */
        wrap.style.width = vw + 'px';
        wrap.style.height = vh + 'px';
        img.style.position = 'absolute';
        img.style.left = '50%';
        img.style.top = '50%';
        img.style.width = lw + 'px';
        img.style.height = lh + 'px';
        img.style.maxWidth = 'none';
        img.style.maxHeight = 'none';
        img.style.transform = 'translate(-50%, -50%) rotate(' + ang + 'deg)';
      } else {
        img.style.width = lw + 'px';
        img.style.height = lh + 'px';
        img.style.maxWidth = 'none';
        img.style.maxHeight = 'none';
        img.style.transform = ang ? 'rotate(' + ang + 'deg)' : '';
      }
      img.dataset.rot = String(ang);
    },

    async rotateCurrent(dir) {
      const p = state.visible[state.lbIndex];
      if (!p) return;
      if (p.builtin) {
        const cur = this.angleOf(p);
        const next = ((cur + dir * 90) % 360 + 360) % 360;
        CY.meta.setRotation(p.id, next);
        p.rot = next;
        this.layoutLbImage();
        /* 카드 썸네일에도 즉시 반영 */
        Array.prototype.forEach.call(el.photoGrid.querySelectorAll('.photo-card'), card => {
          if (card.dataset.id !== p.id) return;
          const im = card.querySelector('.photo-thumb img');
          if (im) im.style.setProperty('--rot', next + 'deg');
        });
        U.toast((p.num || '사진') + '을(를) ' + (dir > 0 ? '오른쪽' : '왼쪽') + '으로 90° 돌렸어요' + (next ? '' : ' (원래 방향)'), 'good');
      } else {
        await this.rotateUpload(p, dir);
      }
    },

    async rotateUpload(p, dir) {
      if (state.rotating) return;
      state.rotating = true;
      const btnL = el.lbRotL, btnR = el.lbRotR;
      if (btnL) btnL.disabled = true;
      if (btnR) btnR.disabled = true;
      try {
        const item = await CY.store.get('photos', p.id);
        if (!item || !item.blob) { U.toast('이 사진의 파일을 찾을 수 없어요.', 'bad'); return; }
        const out = await this.rotateBlob90(item.blob, dir);
        item.blob = out.blob;
        item.thumb = out.thumb;
        item.w = out.w; item.h = out.h;
        try { item.hash = await hashBlob(item.blob); } catch (e) { /* noop */ }
        await CY.store.put('photos', item);
        const k = state.uploads.findIndex(x => x.id === p.id);
        if (k >= 0) state.uploads[k] = item;
        if (state.urlCache[p.id]) {
          try {
            URL.revokeObjectURL(state.urlCache[p.id].src);
            URL.revokeObjectURL(state.urlCache[p.id].thumb);
          } catch (e) { /* noop */ }
          delete state.urlCache[p.id];
        }
        this.rebuild();
        this.render(false);
        const idx = state.visible.findIndex(x => x.id === p.id);
        if (idx >= 0) { state.lbIndex = idx; this.paintLightbox(); }
        U.toast((p.num || '사진') + '을(를) ' + (dir > 0 ? '오른쪽' : '왼쪽') + '으로 90° 돌려 저장했어요.', 'good');
      } catch (e) {
        console.warn('사진 회전 저장 실패', e);
        U.toast('사진을 돌리는 중 문제가 생겼어요.', 'bad');
      } finally {
        state.rotating = false;
        if (btnL) btnL.disabled = false;
        if (btnR) btnR.disabled = false;
      }
    },

    /* Blob을 실제로 90° 회전해 새 Blob + 썸네일 + 바뀐 w/h 반환 (IndexedDB 저장용) */
    async rotateBlob90(blob, dir) {
      const bmp = await this.decodeImage(blob);
      const sw = bmp.width, sh = bmp.height;
      const c = document.createElement('canvas');
      c.width = sh; c.height = sw;
      const ctx = c.getContext('2d');
      ctx.save();
      if (dir > 0) { ctx.translate(sh, 0); ctx.rotate(Math.PI / 2); }
      else { ctx.translate(0, sw); ctx.rotate(-Math.PI / 2); }
      if (bmp.draw) bmp.draw(ctx, sw, sh); else ctx.drawImage(bmp, 0, 0, sw, sh);
      ctx.restore();
      if (bmp.close) bmp.close();
      const outBlob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
      if (!outBlob) throw new Error('이미지를 저장할 수 없음');
      const tScale = Math.min(1, 520 / Math.max(c.width, c.height));
      const tw = Math.max(1, Math.round(c.width * tScale)), th = Math.max(1, Math.round(c.height * tScale));
      const tc = document.createElement('canvas'); tc.width = tw; tc.height = th;
      tc.getContext('2d').drawImage(c, 0, 0, tw, th);
      const thumb = await new Promise(res => tc.toBlob(res, 'image/jpeg', 0.78));
      return { blob: outBlob, thumb: thumb || outBlob, w: c.width, h: c.height };
    },

    /* ───────── 64bit dHash(9×8 흑백) : 4방향(0·90·180·270°) ───────── */
    dhashHexFromCanvas(ctx) {
      const data = ctx.getImageData(0, 0, 9, 8).data;
      const gray = new Float32Array(72);
      for (let i = 0; i < 72; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      let hi = 0, lo = 0, n = 0;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const bit = gray[y * 9 + x + 1] > gray[y * 9 + x] ? 1 : 0;
          if (n < 32) hi = ((hi << 1) | bit) >>> 0;
          else lo = ((lo << 1) | bit) >>> 0;
          n++;
        }
      }
      return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
    },
    async dhash4(blob) {
      const out = [];
      const bmp = await this.decodeImage(blob);
      try {
        const angles = [0, 90, 180, 270];
        for (let k = 0; k < angles.length; k++) {
          const deg = angles[k];
          /* 72×64(=9×8의 8배) 중간 캔버스에 회전해 그린 뒤 9×8로 줄여 해상도가 달라도 흔들리지 않게 */
          const ic = document.createElement('canvas');
          ic.width = 72; ic.height = 64;
          const ix = ic.getContext('2d');
          ix.imageSmoothingEnabled = true; ix.imageSmoothingQuality = 'high';
          ix.save();
          if (deg === 90) { ix.translate(72, 0); ix.rotate(Math.PI / 2); }
          else if (deg === 180) { ix.translate(72, 64); ix.rotate(Math.PI); }
          else if (deg === 270) { ix.translate(0, 64); ix.rotate(-Math.PI / 2); }
          const iw = (deg === 90 || deg === 270) ? 64 : 72;
          const ih = (deg === 90 || deg === 270) ? 72 : 64;
          if (bmp.draw) bmp.draw(ix, iw, ih); else ix.drawImage(bmp, 0, 0, iw, ih);
          ix.restore();
          const c = document.createElement('canvas');
          c.width = 9; c.height = 8;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(ic, 0, 0, 9, 8);
          out.push(this.dhashHexFromCanvas(ctx));
        }
      } finally { if (bmp.close) bmp.close(); }
      return out;
    },

    /* ───────── 전자 액자 ───────── */
    openFrame(startId) {
      if (!state.visible.length) { U.toast('먼저 사진을 골라 주세요.'); return; }
      const idx = startId ? Math.max(0, state.visible.findIndex(p => p.id === startId)) : 0;
      state.frame.index = idx;
      state.frame.playing = true;
      el.frameMode.hidden = false;
      U.scrollLock(true);
      this.paintFrame();
      this.frameRestart();
      this.frameClock();
      clearInterval(state.frame.clockTimer);
      state.frame.clockTimer = setInterval(() => this.frameClock(), 1000);
    },
    frameClock() {
      const d = new Date();
      el.frameClock.textContent = U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()) + '  ' +
        (d.getMonth() + 1) + '.' + U.pad(d.getDate());
    },
    paintFrame() {
      const list = state.visible;
      const p = list[state.frame.index % list.length];
      if (!p) return;
      el.frameImage.onload = () => {
        el.frameImage.style.animation = 'none';
        void el.frameImage.offsetWidth;
        el.frameImage.style.animation = '';
      };
      const token = p.id;
      el.frameImage.src = p.src;
      if (isPlaceholder(p.src)) {
        this.ensureFull(p).then(url => {
          const cur = list[state.frame.index % list.length];
          if (cur && cur.id === token && !el.frameMode.hidden) el.frameImage.src = url;
        }).catch(() => {});
      }
      el.frameImage.alt = p.title || p.memo || '가족 사진';
      el.frameDate.textContent = U.fmtDateLong(p.date);
      el.frameMemo.textContent = p.memo || '';
      const tags = (p.tags || []).concat(p.themes || []);
      el.frameTag.innerHTML = tags.map(t => U.famHTML(t)).join(' · ') || '보물창고';
      el.frameIndex.textContent = (state.frame.index % list.length + 1) + ' / ' + list.length;
    },
    frameStep(dir, manual) {
      const list = state.visible;
      if (!list.length) return;
      state.frame.index = (state.frame.index + dir + list.length) % list.length;
      this.paintFrame();
      if (manual && state.frame.playing) this.frameRestart();
    },
    frameRestart() {
      clearTimeout(state.frame.timer);
      if (!state.frame.playing) return;
      state.frame.timer = setTimeout(() => {
        this.frameStep(1, false);
        this.frameRestart();
      }, state.frame.interval * 1000);
    },
    frameTogglePlay() {
      state.frame.playing = !state.frame.playing;
      el.frameToggle.textContent = state.frame.playing ? '❚❚' : '▶';
      el.frameToggle.setAttribute('aria-label', state.frame.playing ? '일시정지' : '재생');
      el.frameToggle.setAttribute('aria-pressed', String(!state.frame.playing));
      if (state.frame.playing) this.frameRestart();
      else clearTimeout(state.frame.timer);
    },
    closeFrame() {
      clearTimeout(state.frame.timer);
      clearInterval(state.frame.clockTimer);
      el.frameMode.hidden = true;
      U.scrollLock(false);
      el.frameImage.removeAttribute('src');
    }
  };

  /* 다운로드 버튼 연결(라이트박스) */
  document.addEventListener('DOMContentLoaded', () => {
    const dl = document.getElementById('lbDownload');
    if (dl) dl.addEventListener('click', () => Photos.downloadCurrent());
  });

  CY.photos = Photos;
})();
