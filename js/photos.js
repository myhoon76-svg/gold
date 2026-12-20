/* =========================================================
   photos.js — 사진첩 · 라이트박스 · 전자 액자
   기본 34장 + 내가 올린 사진(IndexedDB)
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

  const state = {
    items: [],
    uploads: [],
    urlCache: {},
    saving: false,
    filters: { family: 'all', theme: 'all', year: 'all', sort: 'new', q: '' },
    visible: [],
    lbIndex: -1,
    frame: { timer: null, index: 0, playing: true, interval: 5, clockTimer: null }
  };

  const el = {};

  const Photos = {
    state,

    async init() {
      ['photoGrid', 'photoCount', 'familyChips', 'themeChips', 'yearSelect', 'sortSelect', 'photoSearch',
        'photoEmpty', 'photoInput', 'uploadPhotoBtn', 'uploadFolderBtn', 'folderInput', 'photoDropOverlay', 'slideshowBtn', 'photoReset',
        'lightbox', 'lbImage', 'lbCaption', 'lbDate', 'lbMemo', 'lbTags', 'lbPrev', 'lbNext', 'lbClose',
        'lbForm', 'lbDateInput', 'lbMemoInput', 'lbFamilyChecks', 'lbThemeSelect', 'lbDownload', 'lbDelete', 'lbEdit', 'lbFrame',
        'frameMode', 'frameImage', 'frameDate', 'frameMemo', 'frameTag', 'frameIndex', 'frameClock',
        'framePrev', 'frameNext', 'frameToggle', 'frameClose', 'tickerPhotos'
      ].forEach(id => { el[id] = document.getElementById(id); });

      this.buildChips();
      this.buildSelects();
      this.bind();
      await this.load();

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
    },

    rebuild() {
      const ovr = CY.meta.overrides || {};
      const builtin = D.photos.map(p => {
        const o = ovr[p.id] || {};
        return Object.assign({}, p, {
          memo: o.memo != null ? o.memo : p.memo,
          date: o.date || p.date,
          tags: o.tags ? o.tags.slice() : p.tags.slice(),
          themes: o.themes ? o.themes.slice() : p.themes.slice(),
          src: media(p.src),
          thumb: media(p.thumb),
          srcPath: p.src,
          thumbPath: p.thumb,
          builtin: true
        });
      });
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
      const mk = (value, label) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.dataset.value = value;
        b.textContent = label;
        b.addEventListener('click', () => {
          state.filters.family = value;
          this.updateChips(); this.render();
        });
        return b;
      };
      fam.appendChild(mk('all', '전체'));
      D.family.forEach(n => fam.appendChild(mk(n, n)));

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

      /* 드래그 앤 드롭 (사진 파일 · 폴더 모두) */
      this.bindDrop();

      /* 라이트박스 */
      el.lbClose.addEventListener('click', () => this.closeLightbox());
      el.lbPrev.addEventListener('click', () => this.stepLightbox(-1));
      el.lbNext.addEventListener('click', () => this.stepLightbox(1));
      el.lightbox.querySelector('.lb-backdrop').addEventListener('click', () => this.closeLightbox());
      el.lbForm.addEventListener('submit', (e) => { e.preventDefault(); this.saveLightbox(); });
      el.lbDelete.addEventListener('click', () => this.deleteCurrent());
      el.lbFrame.addEventListener('click', () => {
        const p = state.visible[state.lbIndex];
        if (!p) return;
        this.closeLightbox();
        this.openFrame(p.id);
      });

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
          const hay = [p.memo, (p.tags || []).join(' '), (p.themes || []).join(' '), p.date, p.name || ''].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      if (f.sort === 'new') list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0));
      else if (f.sort === 'old') list.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.created || 0) - (b.created || 0));
      else list.sort((a, b) => (b.date || '').slice(0, 4).localeCompare((a.date || '').slice(0, 4)) || (b.date || '').localeCompare(a.date || ''));
      return list;
    },

    render() {
      state.visible = this.filtered();
      const list = state.visible;
      el.photoCount.textContent = list.length + '장';
      el.photoEmpty.hidden = list.length > 0;

      let html = '';
      let currentYear = null;
      list.forEach(p => {
        if (state.filters.sort === 'year') {
          const y = (p.date || '').slice(0, 4);
          if (y !== currentYear) {
            currentYear = y;
            const count = list.filter(x => (x.date || '').slice(0, 4) === y).length;
            html += '<div class="year-divider"><b>' + U.esc(y) + '</b><span>' + count + '장</span></div>';
          }
        }
        html += this.cardHTML(p);
      });
      el.photoGrid.innerHTML = html;
      el.photoGrid.querySelectorAll('.photo-card').forEach(btn => {
        btn.addEventListener('click', () => this.openLightbox(btn.dataset.id));
      });

      // 연도 셀렉트는 업로드로 늘어날 수 있음
      const years = Array.from(new Set(state.items.map(p => (p.date || '').slice(0, 4)).filter(Boolean))).sort().reverse();
      const prev = el.yearSelect.value;
      el.yearSelect.innerHTML = '<option value="all">전체 연도</option>' +
        years.map(y => '<option value="' + y + '">' + y + '년</option>').join('');
      el.yearSelect.value = years.includes(prev) ? prev : 'all';
    },

    cardHTML(p) {
      const tags = (p.tags || []).slice(0, 3).map(t => '<span class="ph-badge">' + U.esc(t) + '</span>').join('');
      const themes = (p.themes || []).slice(0, 2).map(t => '<span class="ph-badge theme">' + U.esc(t) + '</span>').join('');
      const isNew = !p.builtin ? '<span class="ph-badge new">NEW</span>' : '';
      return '<button class="photo-card" type="button" data-id="' + U.esc(p.id) + '">' +
        '<span class="ph-tape" aria-hidden="true"></span>' +
        '<span class="photo-thumb"><img src="' + U.esc(p.thumb) + '" alt="' + U.esc(p.memo || p.date) + '" loading="lazy" decoding="async" /></span>' +
        '<span class="ph-caption"><span class="ph-memo">' + U.esc(p.memo || '메모 없는 사진') + '</span>' +
        '<span class="ph-date">' + U.esc(U.fmtDate(p.date)) + '</span></span>' +
        '<span class="ph-badges">' + isNew + tags + themes + '</span>' +
        '</button>';
    },

    /* ───────── 사진 올리기 ───────── */
    openUpload(files) {
      if (state.saving) {
        U.toast('사진을 담고 있어요. 진행률이 끝날 때까지 잠시만 기다려 주세요.');
        return;
      }
      const many = files.length >= 10;
      const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0);
      const body = '' +
        '<div class="form-grid">' +
        '  <p class="form-note"><b>' + files.length + '장</b>을 올립니다' + (totalBytes ? ' (약 ' + U.fmtBytes(totalBytes) + ')' : '') + '. 공통 정보를 먼저 정하고, 사진마다 메모는 나중에 고칠 수 있어요.</p>' +
        (many
          ? '  <p class="form-note upload-many-note">📁 사진이 ' + files.length + '장으로 많아요! 한 장씩 차례대로 담으면서 아래에 <b>진행률(예: 3 / ' + files.length + '장 담는 중…)</b>을 보여 드릴게요. 담는 동안 탭을 닫지 말고 잠시만 기다려 주세요.</p>'
          : '') +
        '  <label>찍은 날짜<input type="date" id="upDate" value="' + U.todayISO() + '" /></label>' +
        '  <fieldset style="border:1px dashed var(--line-2);border-radius:8px;padding:7px 9px;margin:0">' +
        '    <legend style="font-size:10px;color:var(--muted);padding:0 3px">가족 (여러 명 선택 가능)</legend>' +
        '    <div class="check-row" id="upFamily">' + D.family.map(n =>
          '<label><input type="checkbox" value="' + U.esc(n) + '" />' + U.esc(n) + '</label>').join('') + '</div>' +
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
      let ok = 0, fail = 0, i = 0;
      state.saving = true;
      if (el.uploadPhotoBtn) el.uploadPhotoBtn.disabled = true;
      if (el.uploadFolderBtn) el.uploadFolderBtn.disabled = true;
      const prog = total >= 1 ? this.showUploadProgress(total) : null;
      try {
        for (let n = 0; n < total; n++) {
          const file = files[n];
          this.updateUploadProgress(prog, n + 1, total);
          if (!isImageFile(file)) { fail++; continue; }
          try {
            const prepared = await this.prepareImage(file);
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
              created: Date.now() + i++
            });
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
      }
      state.uploads = await CY.store.all('photos');
      this.rebuild(); this.render();
      if (CY.app && CY.app.renderFamily) { try { CY.app.renderFamily(); } catch (e) { /* noop */ } }
      U.toast(ok + '장을 사진첩에 담았어요' + (fail ? ' · ' + fail + '장 실패' : ''), fail ? 'bad' : 'good');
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
    paintLightbox() {
      const p = state.visible[state.lbIndex];
      if (!p) return;
      el.lbImage.src = p.src;
      el.lbImage.alt = (p.memo || '가족 사진') + ' · ' + U.fmtDateLong(p.date);
      el.lbCaption.textContent = (state.lbIndex + 1) + ' / ' + state.visible.length;
      el.lbDate.textContent = U.fmtDateLong(p.date) + (p.builtin ? ' · 보물창고' : ' · 내가 올림');
      el.lbMemo.textContent = p.memo || '메모를 남겨 보세요';
      el.lbTags.innerHTML = (p.tags || []).map(t => '<span>' + U.esc(t) + '</span>').join('') +
        (p.themes || []).map(t => '<span class="theme">' + U.esc(t) + '</span>').join('');

      el.lbDateInput.value = p.date || '';
      el.lbMemoInput.value = p.memo || '';
      el.lbFamilyChecks.innerHTML = D.family.map(n =>
        '<label><input type="checkbox" value="' + U.esc(n) + '"' + ((p.tags || []).includes(n) ? ' checked' : '') + ' />' + U.esc(n) + '</label>').join('');
      el.lbThemeSelect.innerHTML = '<option value="">선택 없음</option>' +
        D.themes.map(t => '<option value="' + U.esc(t) + '"' + ((p.themes || []).includes(t) ? ' selected' : '') + '>' + U.esc(t) + '</option>').join('');
      el.lbDelete.hidden = p.builtin;
      el.lbDelete.dataset.id = p.id;
      el.lbDownload.dataset.id = p.id;
      el.lbEdit.open = false;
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
      this.rebuild(); this.render();
      // 현재 사진 유지
      const idx = state.visible.findIndex(x => x.id === p.id);
      if (idx >= 0) { state.lbIndex = idx; this.paintLightbox(); }
    },
    async deleteCurrent() {
      const p = state.visible[state.lbIndex];
      if (!p || p.builtin) return;
      if (!confirm('이 사진을 사진첩에서 지울까요? 되돌릴 수 없습니다.')) return;
      await CY.store.del('photos', p.id);
      CY.meta.clearOverride(p.id);
      if (state.urlCache[p.id]) {
        URL.revokeObjectURL(state.urlCache[p.id].src);
        URL.revokeObjectURL(state.urlCache[p.id].thumb);
        delete state.urlCache[p.id];
      }
      state.uploads = await CY.store.all('photos');
      this.rebuild(); this.render();
      if (!state.visible.length) this.closeLightbox();
      else { state.lbIndex = Math.min(state.lbIndex, state.visible.length - 1); this.paintLightbox(); }
      U.toast('사진을 지웠어요.');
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
        const a = document.createElement('a');
        a.href = p.src; a.download = p.id + '.jpg';
        document.body.appendChild(a); a.click(); a.remove();
      } else {
        fetch(p.src).then(r => r.blob()).then(b => U.download(b, (p.name || p.id) + '.jpg'))
          .catch(() => U.toast('내려받기에 실패했어요.', 'bad'));
      }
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
      el.frameImage.src = p.src;
      el.frameImage.alt = p.memo || '가족 사진';
      el.frameDate.textContent = U.fmtDateLong(p.date);
      el.frameMemo.textContent = p.memo || '';
      const tags = (p.tags || []).concat(p.themes || []);
      el.frameTag.textContent = tags.join(' · ') || '보물창고';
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
