/* =========================================================
   video-editor-fx.js — 동영상 편집실 고급 기능 (video.js 뒤에 로드)
   · ✂️ 영상 편집 열기/닫기 토글 — 평소엔 보관함·무대·구간 재생 바만 보이게
   · 🎵 BGM 믹싱 — 내장 오리지널 4곡(복호화) / 내 기기 음원 · 원본·BGM 볼륨 · 시작 위치 · 페이드 아웃
   · 🎯 강조 마커 — 무대 클릭 배치 (발밑 링 / 머리 위 화살표+라벨 / 주변 어둡게)
   · ✨ 추가 효과 — 재생 속도 선택 · 페이드 인/아웃 · 살짝 확대(줌, 중앙/강조 기준)
   · ✂️ 구간 빼기 — 여러 구간 제외 + 타임라인 빗금 + 미리보기/내보내기 건너뛰기
   · ➕ 영상/사진 삽입 — 인트로 / 중간(지정 초) / 아웃트로, Ken Burns + 블러 배경 + 캡션
   Canvas 미리보기와 WebM 내보내기(MediaRecorder + WebAudio 믹싱)에 같은 렌더 함수 사용
   ========================================================= */
(function () {
  'use strict';
  if (!window.CY || !CY.video) return;
  const U = CY.util;
  const Video = CY.video;

  const byId = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const hexA = (hex, a) => {
    const h = String(hex || '#ffb020').replace('#', '');
    const s = h.length === 3 ? h.split('').map(c => c + c).join('') : (h + '000000').slice(0, 6);
    const n = parseInt(s, 16);
    if (!isFinite(n)) return 'rgba(255,176,32,' + a + ')';
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  };
  const textColor = (hex) => {
    const h = String(hex || '#ffb020').replace('#', '');
    const s = h.length === 3 ? h.split('').map(c => c + c).join('') : (h + '000000').slice(0, 6);
    const n = parseInt(s, 16);
    if (!isFinite(n)) return '#111';
    const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
    return lum > 150 ? '#1a1206' : '#ffffff';
  };
  const fmtSpeed = (v) => (Number(v) === 0.75 ? '0.75x' : Number(v).toFixed(1) + 'x');

  /* 주크박스 오리지널 BGM 4곡 (bgm.js VAULT_TRACKS와 같은 경로) */
  const VAULT_BGM = [
    { path: 'bgm/cyworld-rainy-dotori.mp3', name: '비 오는 날의 도토리' },
    { path: 'bgm/cyworld-sea-breeze.mp3', name: '동해 바다 산들바람' },
    { path: 'bgm/cyworld-starlight-piano.mp3', name: '별빛 피아노' },
    { path: 'bgm/cyworld-thankyou-nadia.mp3', name: '오늘도 고마워, 나디아' }
  ];
  const MARK_STYLES = { ring: '발밑 스포트라이트 링', arrow: '머리 위 화살표 + 라벨', dim: '주변 어둡게' };
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

  const S = {
    attached: false,
    open: false,
    tab: 'trim',
    placing: false,
    cuts: [],        // {id, a, b}  원본 영상 초
    markers: [],     // {id, x, y, style, start, end, size, color, label}
    inserts: [],     // {id, kind, name, file, url, img, mediaDur, dur, caption, at}
    pendingFile: null,
    bgm: { kind: 'none', path: '', name: '', url: null, objUrl: null, dur: 0 },
    origVol: 100,
    bgmVol: 40,
    bgmStart: 0,
    bgmFadeOut: false,
    fadeIn: 0,
    fadeOut: 0,
    zoom: 1,
    zoomFocus: 'center',
    tick: { active: false, mode: null, lastT: -1, introDone: false, outroDone: false, played: new Set() },
    insert: null,        // 미리보기 삽입 재생 중 {clip, list, idx, phase, startedAt, videoEl}
    renderOut: { active: false, outT: 0, totalOut: 0 },
    audioMode: null,     // 'preview' | 'export' | null
    pendingPause: 0,
    lastClipSync: '',
    audio: {
      ctx: null, mainSrc: null, origGain: null, bgmAudio: null, bgmSrc: null, bgmGain: null,
      insVideo: null, insSrc: null, insGain: null, monitor: null, dest: null, failed: false
    }
  };

  let el = null; // 자주 쓰는 새 요소 캐시

  const Fx = {
    state: S,

    /* ───────── 부착 (video.js init 뒤 한 번) ───────── */
    attach() {
      if (S.attached) return;
      S.attached = true;
      const st = Video.state;
      st.fx = S;

      el = {
        studio: byId('editorStudio'), toggle: byId('editorToggle'), presetStrip: byId('presetStrip'),
        tabs: byId('fxTabs'), panels: Array.from(document.querySelectorAll('.fx-panel')),
        stage: document.querySelector('.stage'), canvas: byId('editorCanvas'), placeHint: byId('stagePlaceHint'),
        cutStart: byId('cutStart'), cutEnd: byId('cutEnd'), cutAddBtn: byId('cutAddBtn'), cutList: byId('cutList'), cutSummary: byId('cutSummary'),
        bgmSelect: byId('bgmSelect'), bgmUploadBtn: byId('bgmUploadBtn'), bgmFileInput: byId('bgmFileInput'), bgmNow: byId('bgmNow'),
        origVol: byId('origVol'), origVolOut: byId('origVolOut'), bgmVol: byId('bgmVol'), bgmVolOut: byId('bgmVolOut'),
        bgmStart: byId('bgmStart'), bgmFadeOut: byId('bgmFadeOut'),
        markAddBtn: byId('markAddBtn'), markHint: byId('markHint'), markStyle: byId('markStyle'), markLabel: byId('markLabel'),
        markSize: byId('markSize'), markSizeOut: byId('markSizeOut'), markColor: byId('markColor'), markList: byId('markList'), markCount: byId('markCount'),
        speed: byId('speed'), speedLabel: byId('speedLabel'), fadeIn: byId('fadeIn'), fadeOut: byId('fadeOut'), zoom: byId('zoom'), zoomOut: byId('zoomOut'), zoomFocus: byId('zoomFocus'),
        insPickBtn: byId('insPickBtn'), insFileInput: byId('insFileInput'), insName: byId('insName'), insPos: byId('insPos'), insAt: byId('insAt'),
        insAtHere: byId('insAtHere'), insDur: byId('insDur'), insCaption: byId('insCaption'), insAddBtn: byId('insAddBtn'), insList: byId('insList'), insCount: byId('insCount'),
        mutePreview: byId('mutePreview')
      };

      this.bindToggle();
      this.bindTabs();
      this.bindCuts();
      this.bindBgm();
      this.bindMarkers();
      this.bindEffects();
      this.bindInserts();

      this.populateBgmOptions();
      this.renderCutList();
      this.renderMarkList();
      this.renderInsList();
      this.rebuildZoomFocus();
      this.paintStyle();
      this.paintCuts();
      this.updateBgmNow();
    },

    /* ───────── ✂️ 영상 편집 열기/닫기 ───────── */
    setOpen(open) {
      S.open = !!open;
      if (el.studio) el.studio.hidden = !S.open;
      if (el.presetStrip) el.presetStrip.hidden = !S.open;
      if (el.toggle) {
        el.toggle.textContent = S.open ? '✕ 편집 닫기' : '✂️ 영상 편집 열기';
        el.toggle.classList.toggle('is-open', S.open);
        el.toggle.setAttribute('aria-expanded', String(S.open));
      }
      if (S.open) {
        this.paintStyle();
        this.renderCutList();
        this.renderMarkList();
        this.renderInsList();
      } else if (S.placing) {
        this.setPlacing(false);
      }
    },
    bindToggle() {
      if (el.toggle) el.toggle.addEventListener('click', () => this.setOpen(!S.open));
    },

    bindTabs() {
      if (!el.tabs) return;
      el.tabs.addEventListener('click', (e) => {
        const b = e.target.closest('.fx-tab');
        if (!b) return;
        this.showTab(b.dataset.fxTab);
      });
    },
    showTab(name) {
      S.tab = name;
      if (el.tabs) el.tabs.querySelectorAll('.fx-tab').forEach(b => {
        const on = b.dataset.fxTab === name;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-selected', String(on));
      });
      el.panels.forEach(p => { p.hidden = p.dataset.fxPanel !== name; });
    },

    srcDur() {
      return Video.clipDuration ? Video.clipDuration() : 0;
    },

    /* ───────── ✂️ 구간 빼기 ───────── */
    bindCuts() {
      if (el.cutAddBtn) el.cutAddBtn.addEventListener('click', () => this.addCut());
      if (el.cutStart) el.cutStart.addEventListener('change', () => this.clampCutInputs());
      if (el.cutEnd) el.cutEnd.addEventListener('change', () => this.clampCutInputs());
    },
    syncCutFromClip() {
      const c = Video.state.clip;
      if (!el.cutStart || !el.cutEnd) return;
      if (c.a != null && c.b != null && c.b > c.a + 0.05) {
        /* 같은 A·B로는 한 번만 채워서, 사용자가 손으로 고친 값을 덮어쓰지 않게 */
        const sig = Math.round(c.a * 10) + '-' + Math.round(c.b * 10);
        if (S.lastClipSync === sig) return;
        S.lastClipSync = sig;
        el.cutStart.value = String(Math.round(c.a * 10) / 10);
        el.cutEnd.value = String(Math.round(c.b * 10) / 10);
      } else {
        S.lastClipSync = '';
      }
    },
    clampCutInputs() {
      const dur = this.srcDur();
      let a = Math.max(0, Number(el.cutStart.value) || 0);
      let b = Math.max(0, Number(el.cutEnd.value) || 0);
      if (dur > 0) { a = Math.min(a, dur); b = Math.min(b, dur); }
      el.cutStart.value = String(Math.round(a * 10) / 10);
      el.cutEnd.value = String(Math.round(b * 10) / 10);
    },
    addCut() {
      if (!Video.state.current) { U.toast('먼저 보관함에서 영상을 골라 주세요.'); return; }
      const dur = this.srcDur();
      if (dur <= 0) { U.toast('영상 길이를 읽는 중이에요. 잠시 뒤 다시 눌러 주세요.'); return; }
      this.clampCutInputs();
      let a = Number(el.cutStart.value), b = Number(el.cutEnd.value);
      if (!(b - a > 0.1)) { U.toast('뺄 구간은 시작보다 끝이 0.1초 이상 뒤여야 해요. 구간 재생 바에서 A·B를 찍으면 자동으로 채워져요.', 'bad'); return; }
      const dup = S.cuts.some(c => Math.abs(c.a - a) < 0.05 && Math.abs(c.b - b) < 0.05);
      if (dup) { U.toast('이미 빼 둔 구간이에요.'); return; }
      S.cuts.push({ id: U.uid('cut'), a, b });
      S.cuts.sort((x, y) => x.a - y.a);
      this.renderCutList();
      this.paintCuts();
      U.toast('구간 ' + U.fmtClock(a) + ' ~ ' + U.fmtClock(b) + '을(를) 뺐어요. 미리보기·내보내기에서 건너뜁니다.', 'good');
    },
    removeCut(id) {
      const i = S.cuts.findIndex(c => c.id === id);
      if (i < 0) return;
      const c = S.cuts[i];
      S.cuts.splice(i, 1);
      this.renderCutList();
      this.paintCuts();
      U.toast('제외 구간 ' + U.fmtClock(c.a) + ' ~ ' + U.fmtClock(c.b) + '을(를) 복원했어요.');
    },
    renderCutList() {
      if (!el.cutList) return;
      el.cutList.innerHTML = '';
      if (el.cutSummary) el.cutSummary.textContent = S.cuts.length + '개';
      if (!S.cuts.length) {
        const p = document.createElement('li');
        p.className = 'fx-empty';
        p.textContent = '뺀 구간이 없어요. 구간 재생 바에서 A·B를 찍고 [− 이 구간 빼기]를 눌러 보세요.';
        el.cutList.appendChild(p);
        return;
      }
      S.cuts.forEach((c, i) => {
        const li = document.createElement('li');
        li.className = 'fx-item';
        li.dataset.id = c.id;
        li.innerHTML = '<div class="fx-item-head"><b>✂ 제외 ' + (i + 1) + '</b>' +
          '<span class="fx-item-sum">' + U.fmtClock(c.a) + ' ~ ' + U.fmtClock(c.b) + ' · ' + U.fmtClock(Math.max(0, c.b - c.a)) + '</span>' +
          '<button class="fx-del" type="button" data-act="restore">× 복원</button></div>';
        li.querySelector('[data-act="restore"]').addEventListener('click', () => this.removeCut(c.id));
        el.cutList.appendChild(li);
      });
    },
    /* #clipTrack 위에 제외 구간을 붉은 빗금으로 */
    paintCuts() {
      const track = byId('clipTrack');
      if (!track) return;
      let wrap = byId('clipCuts');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'clipCuts';
        wrap.className = 'clip-cuts';
        wrap.setAttribute('aria-hidden', 'true');
        track.insertBefore(wrap, track.firstChild);
      }
      const dur = this.srcDur();
      const sig = dur.toFixed(2) + '|' + S.cuts.map(c => c.a.toFixed(2) + '-' + c.b.toFixed(2)).join(',');
      if (wrap.dataset.sig === sig) return;
      wrap.dataset.sig = sig;
      wrap.innerHTML = '';
      if (!dur) return;
      S.cuts.forEach((c) => {
        const a = Math.max(0, Math.min(c.a, dur));
        const b = Math.min(dur, Math.max(c.a, c.b));
        if (b - a <= 0.01) return;
        const s = document.createElement('span');
        s.className = 'clip-cut';
        s.style.left = (a / dur * 100) + '%';
        s.style.width = Math.max(0.6, (b - a) / dur * 100) + '%';
        s.title = '제외 구간 ' + U.fmtClock(a) + ' ~ ' + U.fmtClock(b);
        wrap.appendChild(s);
      });
    },
    /* 제외 구간을 뺀 본문 구간들 (원본 초) */
    mainSegments(start, end) {
      const cuts = S.cuts
        .map(c => ({ a: Math.max(start, Math.min(end, Math.min(c.a, c.b))), b: Math.max(start, Math.min(end, Math.max(c.a, c.b))) }))
        .filter(c => c.b - c.a > 0.02)
        .sort((x, y) => x.a - y.a);
      const merged = [];
      cuts.forEach(c => {
        const last = merged[merged.length - 1];
        if (last && c.a <= last.b + 0.02) last.b = Math.max(last.b, c.b);
        else merged.push({ a: c.a, b: c.b });
      });
      const segs = [];
      let cur = start;
      merged.forEach(c => {
        if (c.a > cur + 0.02) segs.push({ from: cur, to: c.a });
        cur = Math.max(cur, c.b);
      });
      if (end > cur + 0.02) segs.push({ from: cur, to: end });
      return segs;
    },
    cutAt(t) {
      for (const c of S.cuts) {
        const a = Math.min(c.a, c.b), b = Math.max(c.a, c.b);
        if (t >= a - 0.005 && t < b - 0.03) return { a, b };
      }
      return null;
    },
    keptSeconds() {
      const s = Video.state.settings;
      return this.mainSegments(s.start, s.end).reduce((n, g) => n + (g.to - g.from), 0);
    },
    buildPlan() {
      const s = Video.state.settings;
      const speed = Math.max(0.25, s.speed || 1);
      const segs = this.mainSegments(s.start, s.end);
      const intros = S.inserts.filter(c => c.at === 'intro');
      const outros = S.inserts.filter(c => c.at === 'outro');
      const mids = S.inserts.filter(c => typeof c.at === 'number').sort((a, b) => a.at - b.at);
      const items = [];
      intros.forEach(c => items.push({ kind: 'insert', clip: c }));
      let mi = 0;
      const firstFrom = segs.length ? segs[0].from : s.end;
      while (mi < mids.length && mids[mi].at <= firstFrom + 0.001) { items.push({ kind: 'insert', clip: mids[mi] }); mi++; }
      segs.forEach((seg) => {
        let cur = seg.from;
        while (mi < mids.length && mids[mi].at < seg.to - 0.02) {
          const p = Math.max(cur, mids[mi].at);
          if (p > cur + 0.02) { items.push({ kind: 'main', from: cur, to: p }); }
          items.push({ kind: 'insert', clip: mids[mi] });
          cur = p; mi++;
        }
        if (seg.to > cur + 0.02) items.push({ kind: 'main', from: cur, to: seg.to });
      });
      while (mi < mids.length) { items.push({ kind: 'insert', clip: mids[mi] }); mi++; }
      outros.forEach(c => items.push({ kind: 'insert', clip: c }));
      items.speed = speed;
      return items;
    },
    planDuration(plan) {
      const speed = Math.max(0.25, Video.state.settings.speed || 1);
      return plan.reduce((n, it) => n + (it.kind === 'main' ? Math.max(0, (it.to - it.from) / speed) : Math.max(0.1, it.clip.dur)), 0);
    },
    outputDuration() {
      try { return this.planDuration(this.buildPlan()); } catch (e) { return 0; }
    },

    /* ───────── 🎵 BGM ───────── */
    populateBgmOptions() {
      if (!el.bgmSelect) return;
      if (window.CY && CY.vault) {
        VAULT_BGM.forEach(t => {
          const o = document.createElement('option');
          o.value = 'enc:' + t.path;
          o.textContent = '🎵 ' + t.name + ' (오리지널)';
          el.bgmSelect.appendChild(o);
        });
      }
    },
    bindBgm() {
      if (el.bgmSelect) el.bgmSelect.addEventListener('change', () => this.onBgmSelect(el.bgmSelect.value));
      if (el.bgmUploadBtn && el.bgmFileInput) {
        el.bgmUploadBtn.addEventListener('click', () => el.bgmFileInput.click());
        el.bgmFileInput.addEventListener('change', async () => {
          const f = (el.bgmFileInput.files || [])[0];
          el.bgmFileInput.value = '';
          if (f) await this.useBgmFile(f);
        });
      }
      if (el.origVol) el.origVol.addEventListener('input', () => {
        S.origVol = Number(el.origVol.value);
        if (el.origVolOut) el.origVolOut.textContent = S.origVol + '%';
        this.applyVolumes();
      });
      if (el.bgmVol) el.bgmVol.addEventListener('input', () => {
        S.bgmVol = Number(el.bgmVol.value);
        if (el.bgmVolOut) el.bgmVolOut.textContent = S.bgmVol + '%';
        this.applyVolumes();
      });
      if (el.bgmStart) el.bgmStart.addEventListener('change', () => {
        S.bgmStart = Math.max(0, Number(el.bgmStart.value) || 0);
        el.bgmStart.value = String(S.bgmStart);
      });
      if (el.bgmFadeOut) el.bgmFadeOut.addEventListener('change', () => { S.bgmFadeOut = !!el.bgmFadeOut.checked; });
    },
    updateBgmNow() {
      if (!el.bgmNow) return;
      const b = S.bgm;
      el.bgmNow.textContent = b.kind === 'none' ? '없음' : b.name;
      el.bgmNow.title = b.kind === 'none' ? '배경 음악 없음' : b.name;
    },
    onBgmSelect(val) {
      const prev = S.bgm;
      if (prev && prev.kind === 'file' && prev.objUrl && val !== 'file') { try { URL.revokeObjectURL(prev.objUrl); } catch (e) { /* noop */ } }
      if (!val) {
        S.bgm = { kind: 'none', path: '', name: '', url: null, objUrl: null, dur: 0 };
        this.stopBgmElement();
      } else if (val.indexOf('enc:') === 0) {
        const path = val.slice(4);
        const t = VAULT_BGM.find(x => x.path === path);
        S.bgm = { kind: 'builtin', path, name: t ? t.name : path, url: null, objUrl: null, dur: 0 };
        this.stopBgmElement();
      }
      this.updateBgmNow();
      this.applyVolumes();
      if ((S.bgm.kind !== 'none') && (Video.state.playing || Video.state.clip.playing)) {
        this.prepareBgm().then(ok => { if (ok) this.startBgmPlayback(); });
      } else if (S.bgm.kind !== 'none' && Video.state.rendering) {
        this.prepareBgm();
      }
    },
    async useBgmFile(f) {
      if (!/^audio\//.test(f.type || '') && !/\.(mp3|m4a|wav|ogg|flac)$/i.test(f.name)) {
        U.toast('음원 파일(MP3 · M4A · WAV)을 골라 주세요.', 'bad');
        return;
      }
      if (f.size > 80 * 1024 * 1024) { U.toast('80MB가 넘는 음원은 넣을 수 없어요.', 'bad'); return; }
      const old = S.bgm;
      if (old && old.objUrl) { try { URL.revokeObjectURL(old.objUrl); } catch (e) { /* noop */ } }
      const url = URL.createObjectURL(f);
      S.bgm = { kind: 'file', path: '', name: f.name.replace(/\.[^.]+$/, ''), url, objUrl: url, dur: 0 };
      if (el.bgmSelect) {
        let opt = el.bgmSelect.querySelector('option[value="file"]');
        if (!opt) { opt = document.createElement('option'); opt.value = 'file'; el.bgmSelect.appendChild(opt); }
        opt.textContent = '📁 내 음원 · ' + f.name;
        el.bgmSelect.value = 'file';
      }
      this.stopBgmElement();
      this.updateBgmNow();
      this.applyVolumes();
      const ok = await this.prepareBgm();
      if (ok) U.toast('내 음원을 BGM으로 골랐어요: ' + f.name, 'good');
      if (ok && (Video.state.playing || Video.state.clip.playing)) this.startBgmPlayback();
    },
    getBgmAudio() {
      const A = S.audio;
      if (A.bgmAudio) return A.bgmAudio;
      const a = new Audio();
      a.preload = 'auto';
      a.addEventListener('ended', () => {
        if (!this.bgmShouldPlay()) return;
        try { a.currentTime = this.bgmStartClamped(); const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
      });
      A.bgmAudio = a;
      return a;
    },
    bgmShouldPlay() {
      const st = Video.state;
      if (S.audioMode === 'export') return !!st.rendering;
      if (S.audioMode === 'preview') return !!(st.playing || st.clip.playing || S.insert);
      return false;
    },
    bgmStartClamped() {
      const a = this.getBgmAudio();
      const want = Math.max(0, Number(S.bgmStart) || 0);
      const d = a.duration;
      if (isFinite(d) && d > 0.3) {
        if (want < d - 0.3) return want;
        return Math.round((want % d) * 10) / 10;
      }
      return want;
    },
    stopBgmElement() {
      const a = S.audio.bgmAudio;
      if (a) { try { a.pause(); a.currentTime = 0; } catch (e) { /* noop */ } }
    },
    async prepareBgm() {
      const b = S.bgm;
      if (b.kind === 'none') { this.stopBgmElement(); return true; }
      if (b.kind === 'builtin') {
        if (!window.CY || !CY.vault) { U.toast('오리지널 BGM은 암호화 배포본에서만 쓸 수 있어요.', 'bad'); return false; }
        if (!CY.vault.key) { U.toast('잠금을 해제하면 오리지널 BGM을 쓸 수 있어요. 🔒', 'bad'); return false; }
        if (!b.url) {
          try { b.url = await CY.vault.decryptOne(b.path); }
          catch (e) { console.warn(e); U.toast('BGM을 여는 데 실패했어요. 잠금을 다시 해제한 뒤 시도해 주세요.', 'bad'); return false; }
        }
      } else if (b.kind === 'file') {
        if (!b.url) return false;
      }
      const a = this.getBgmAudio();
      if (a.getAttribute('src') !== b.url) {
        a.src = b.url;
        try { a.load(); } catch (e) { /* noop */ }
        await new Promise((res) => {
          let done = false;
          const fin = () => { if (done) return; done = true; clearTimeout(t); res(); };
          const t = setTimeout(fin, 4000);
          a.addEventListener('loadedmetadata', fin, { once: true });
          a.addEventListener('error', fin, { once: true });
        });
      }
      b.dur = isFinite(a.duration) ? a.duration : 0;
      return true;
    },
    startBgmPlayback() {
      const b = S.bgm;
      if (b.kind === 'none' || !b.url) return;
      const a = this.getBgmAudio();
      if (a.getAttribute('src') !== b.url) { a.src = b.url; try { a.load(); } catch (e) { /* noop */ } }
      a.muted = false;
      a.volume = 1;
      try { a.currentTime = this.bgmStartClamped(); } catch (e) { /* noop */ }
      try { const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
      this.applyVolumes();
    },
    applyVolumes() {
      const A = S.audio, st = Video.state;
      if (A.ctx) {
        if (A.origGain) A.origGain.gain.value = S.origVol / 100;
        if (A.insGain) A.insGain.gain.value = 1;
        if (A.bgmGain && S.audioMode !== 'export') A.bgmGain.gain.value = S.bgmVol / 100;
      } else {
        if (A.bgmAudio) A.bgmAudio.volume = Math.min(1, S.bgmVol / 100);
        if (st.video && !st.rendering) { try { st.video.volume = Math.min(1, S.origVol / 100); } catch (e) { /* noop */ } }
      }
    },
    updateBgmPreviewGain(v) {
      const A = S.audio;
      if (!A.ctx || !A.bgmGain || S.bgm.kind === 'none') return;
      let mul = 1;
      if (S.bgmFadeOut && v) {
        const s = Video.state.settings;
        const rem = Math.max(0, s.end - (v.currentTime || 0)) / Math.max(0.25, s.speed || 1);
        mul = clamp(rem / 2, 0, 1);
      }
      A.bgmGain.gain.value = (S.bgmVol / 100) * mul;
    },
    updateBgmExportGain(outT, totalOut) {
      const A = S.audio;
      if (!A.ctx || !A.bgmGain) return;
      let mul = 1;
      if (S.bgmFadeOut) mul = clamp((totalOut - outT) / 2, 0, 1);
      A.bgmGain.gain.value = (S.bgmVol / 100) * mul;
    },

    /* ───────── 오디오 그래프 (원본 + BGM + 삽입 영상 믹싱) ───────── */
    getInsertVideoEl() {
      const A = S.audio;
      if (A.insVideo) return A.insVideo;
      let v = byId('fxInsertVideo');
      if (!v) {
        v = document.createElement('video');
        v.id = 'fxInsertVideo';
        v.playsInline = true;
        v.setAttribute('playsinline', '');
        v.preload = 'auto';
        v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
        document.body.appendChild(v);
      }
      A.insVideo = v;
      return v;
    },
    async ensureGraph() {
      const A = S.audio;
      if (A.failed) return null;
      if (A.ctx) return A;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { A.failed = true; return null; }
      try {
        const ctx = new AC();
        const main = Video.state.video;
        const insVideo = this.getInsertVideoEl();
        const bgmAudio = this.getBgmAudio();
        const mainSrc = ctx.createMediaElementSource(main);
        const origGain = ctx.createGain();
        const bgmSrc = ctx.createMediaElementSource(bgmAudio);
        const bgmGain = ctx.createGain();
        const insSrc = ctx.createMediaElementSource(insVideo);
        const insGain = ctx.createGain();
        const monitor = ctx.createGain();
        const dest = ctx.createMediaStreamDestination();
        origGain.gain.value = S.origVol / 100;
        bgmGain.gain.value = S.bgmVol / 100;
        insGain.gain.value = 1;
        monitor.gain.value = 1;
        mainSrc.connect(origGain);
        origGain.connect(dest); origGain.connect(monitor);
        bgmSrc.connect(bgmGain);
        bgmGain.connect(dest); bgmGain.connect(monitor);
        insSrc.connect(insGain);
        insGain.connect(dest); insGain.connect(monitor);
        monitor.connect(ctx.destination);
        Object.assign(A, { ctx, mainSrc, origGain, bgmSrc, bgmGain, insSrc, insGain, monitor, dest });
        return A;
      } catch (e) {
        console.warn('[보물창고] 오디오 그래프를 만들지 못했습니다:', e);
        A.failed = true;
        return null;
      }
    },
    setMonitor(gain) {
      const A = S.audio;
      if (A.ctx && A.monitor) { try { A.monitor.gain.value = gain; } catch (e) { /* noop */ } }
    },

    /* ───────── 🎯 강조 마커 ───────── */
    bindMarkers() {
      if (el.markSize) el.markSize.addEventListener('input', () => {
        if (el.markSizeOut) el.markSizeOut.textContent = Math.round(Number(el.markSize.value) * 100) + '%';
      });
      if (el.markAddBtn) el.markAddBtn.addEventListener('click', () => {
        if (S.placing) { this.setPlacing(false); return; }
        if (!Video.state.current) { U.toast('먼저 보관함에서 영상을 골라 주세요.'); return; }
        this.setPlacing(true);
      });
      if (el.stage) el.stage.addEventListener('click', (e) => this.onStageClick(e));
    },
    setPlacing(on) {
      S.placing = !!on;
      if (el.stage) el.stage.classList.toggle('is-placing', S.placing);
      if (el.placeHint) el.placeHint.hidden = !S.placing;
      if (el.markAddBtn) {
        el.markAddBtn.textContent = S.placing ? '📍 무대를 클릭하세요… (취소)' : '＋ 강조 추가';
        el.markAddBtn.classList.toggle('is-on', S.placing);
      }
      if (el.markHint) el.markHint.textContent = S.placing
        ? '지금 영상 화면(무대)에서 강조할 위치를 클릭하거나 탭하세요.'
        : '추가를 누른 뒤 영상 화면에서 강조할 위치를 클릭하세요.';
    },
    onStageClick(e) {
      if (!S.placing) return;
      const st = Video.state;
      if (!st.current || !el.canvas) return;
      const r = el.canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      const x = clamp((e.clientX - r.left) / r.width, 0, 1);
      const y = clamp((e.clientY - r.top) / r.height, 0, 1);
      const dur = this.srcDur() || st.current.duration || 0;
      const m = {
        id: U.uid('mrk'), x, y,
        style: el.markStyle ? el.markStyle.value : 'ring',
        start: 0, end: dur,
        size: el.markSize ? Number(el.markSize.value) || 1 : 1,
        color: el.markColor ? el.markColor.value : '#ffb020',
        label: el.markLabel ? String(el.markLabel.value || '').trim().slice(0, 24) : ''
      };
      S.markers.push(m);
      this.setPlacing(false);
      this.renderMarkList();
      this.rebuildZoomFocus();
      Video.draw();
      U.toast('강조 #' + S.markers.length + '을(를) 추가했어요 (' + MARK_STYLES[m.style] + '). 시작·끝·크기·색상·라벨을 다듬어 보세요.', 'good');
    },
    removeMarker(id) {
      const i = S.markers.findIndex(m => m.id === id);
      if (i < 0) return;
      S.markers.splice(i, 1);
      this.renderMarkList();
      this.rebuildZoomFocus();
      Video.draw();
    },
    renderMarkList() {
      if (!el.markList) return;
      el.markList.innerHTML = '';
      if (el.markCount) el.markCount.textContent = S.markers.length + '개';
      if (!S.markers.length) {
        const li = document.createElement('li');
        li.className = 'fx-empty';
        li.textContent = '아직 강조가 없어요. [＋ 강조 추가]를 누르고 무대에서 강조할 위치를 클릭해 보세요.';
        el.markList.appendChild(li);
        return;
      }
      const dur = this.srcDur();
      S.markers.forEach((m, i) => {
        const li = document.createElement('li');
        li.className = 'fx-item';
        li.dataset.id = m.id;
        const styleTxt = MARK_STYLES[m.style] || m.style;
        const timeTxt = (m.start <= 0.001 && (!dur || m.end >= dur - 0.05)) ? '전체 구간' : (U.fmtClock(m.start) + ' ~ ' + U.fmtClock(m.end));
        li.innerHTML =
          '<div class="fx-item-head"><b>🎯 강조 #' + (i + 1) + ' · ' + U.esc(styleTxt) + '</b>' +
          '<span class="fx-item-sum">' + U.esc(timeTxt) + (m.label ? ' · ' + U.esc(m.label) : '') + '</span>' +
          '<button class="fx-del" type="button" data-act="del">× 삭제</button></div>' +
          '<div class="fx-item-grid">' +
          '  <label>시작(초)<input type="number" data-k="start" min="0" step="0.1" value="' + (Math.round(m.start * 10) / 10) + '" /></label>' +
          '  <label>끝(초)<input type="number" data-k="end" min="0" step="0.1" value="' + (Math.round(m.end * 10) / 10) + '" /></label>' +
          '  <label>크기<input type="range" data-k="size" min="0.5" max="2" step="0.05" value="' + m.size + '" /></label>' +
          '  <label>색상<input type="color" data-k="color" value="' + U.esc(m.color) + '" /></label>' +
          '  <label class="wide">라벨<input type="text" data-k="label" maxlength="24" value="' + U.esc(m.label || '') + '" placeholder="예: #3 한동현" /></label>' +
          '</div>';
        li.querySelector('[data-act="del"]').addEventListener('click', () => this.removeMarker(m.id));
        li.querySelectorAll('[data-k]').forEach(inp => {
          const k = inp.dataset.k;
          if (k === 'start' || k === 'end') {
            inp.addEventListener('change', () => {
              let v = Number(inp.value);
              if (!isFinite(v)) v = 0;
              const d = this.srcDur() || 999;
              v = clamp(v, 0, d);
              m[k] = Math.round(v * 10) / 10;
              if (m.end < m.start) { if (k === 'start') m.end = m.start; else m.start = m.end; }
              this.renderMarkList();
              Video.draw();
            });
          } else if (k === 'size') {
            inp.addEventListener('input', () => { m.size = clamp(Number(inp.value) || 1, 0.5, 2); Video.draw(); });
          } else if (k === 'color') {
            inp.addEventListener('input', () => { m.color = inp.value || '#ffb020'; Video.draw(); });
          } else if (k === 'label') {
            inp.addEventListener('input', () => {
              m.label = String(inp.value || '').slice(0, 24);
              const sum = li.querySelector('.fx-item-sum');
              if (sum) sum.textContent = timeTxt + (m.label ? ' · ' + m.label : '');
              Video.draw();
            });
          }
        });
        el.markList.appendChild(li);
      });
    },
    rebuildZoomFocus() {
      if (!el.zoomFocus) return;
      const cur = S.zoomFocus || 'center';
      const opts = ['<option value="center">중앙</option>'].concat(S.markers.map((m, i) =>
        '<option value="m:' + U.esc(m.id) + '">강조 #' + (i + 1) + (m.label ? ' (' + U.esc(m.label) + ')' : '') + ' 위치</option>'));
      el.zoomFocus.innerHTML = opts.join('');
      if (cur !== 'center' && !S.markers.some(m => 'm:' + m.id === cur)) S.zoomFocus = 'center';
      el.zoomFocus.value = S.zoomFocus;
    },

    /* ───────── ✨ 추가 효과 ───────── */
    bindEffects() {
      if (el.fadeIn) el.fadeIn.addEventListener('change', () => { S.fadeIn = Number(el.fadeIn.value) || 0; Video.draw(); });
      if (el.fadeOut) el.fadeOut.addEventListener('change', () => { S.fadeOut = Number(el.fadeOut.value) || 0; Video.draw(); });
      if (el.zoom) el.zoom.addEventListener('input', () => {
        S.zoom = clamp(Number(el.zoom.value) || 1, 1, 1.8);
        if (el.zoomOut) el.zoomOut.textContent = S.zoom.toFixed(2).replace(/0$/, '') + 'x';
        Video.draw();
      });
      if (el.zoomFocus) el.zoomFocus.addEventListener('change', () => { S.zoomFocus = el.zoomFocus.value || 'center'; Video.draw(); });
      if (el.mutePreview) el.mutePreview.addEventListener('change', () => {
        const st = Video.state;
        if (S.audio.ctx) { st.video.muted = !!el.mutePreview.checked; }
      });
    },
    paintStyle() {
      if (!el) return;
      if (el.speedLabel) el.speedLabel.textContent = fmtSpeed(Video.state.settings.speed || 1);
    },
    nearestSpeed(v) {
      const want = Number(v) || 1;
      return SPEEDS.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a), 1);
    },

    /* ───────── ➕ 영상/사진 삽입 ───────── */
    bindInserts() {
      if (el.insPickBtn && el.insFileInput) {
        el.insPickBtn.addEventListener('click', () => el.insFileInput.click());
        el.insFileInput.addEventListener('change', async () => {
          const f = (el.insFileInput.files || [])[0];
          el.insFileInput.value = '';
          if (f) await this.pickInsertFile(f);
        });
      }
      if (el.insPos) el.insPos.addEventListener('change', () => {
        const mid = el.insPos.value === 'mid';
        if (el.insAt) el.insAt.disabled = !mid;
        if (mid && el.insAt && Video.state.current) {
          const cur = Math.round((Video.state.video.currentTime || 0) * 10) / 10;
          if (cur > 0) el.insAt.value = String(cur);
        }
      });
      if (el.insAtHere) el.insAtHere.addEventListener('click', () => {
        if (!Video.state.current) { U.toast('먼저 보관함에서 영상을 골라 주세요.'); return; }
        if (el.insPos) el.insPos.value = 'mid';
        if (el.insAt) { el.insAt.disabled = false; el.insAt.value = String(Math.round((Video.state.video.currentTime || 0) * 10) / 10); }
      });
      if (el.insAddBtn) el.insAddBtn.addEventListener('click', () => this.addInsert());
    },
    waitMedia(media, ev, ms) {
      return new Promise((res) => {
        let done = false;
        const fin = () => { if (done) return; done = true; clearTimeout(t); media.removeEventListener(ev, fin); res(); };
        const t = setTimeout(fin, ms);
        media.addEventListener(ev, fin);
      });
    },
    async pickInsertFile(file) {
      const isImg = /^image\//.test(file.type || '') || /\.(jpe?g|png|webp)$/i.test(file.name);
      const isVid = /^video\//.test(file.type || '') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
      if (!isImg && !isVid) { U.toast('사진(JPG · PNG · WebP)이나 영상(MP4 · WebM · MOV) 파일만 넣을 수 있어요.', 'bad'); return; }
      const kind = isImg ? 'image' : 'video';
      if (S.pendingFile && S.pendingFile.url) { try { URL.revokeObjectURL(S.pendingFile.url); } catch (e) { /* noop */ } }
      const url = URL.createObjectURL(file);
      const pf = { kind, name: file.name, file, url, img: null, mediaDur: 0, w: 0, h: 0 };
      if (kind === 'image') {
        const img = new Image();
        await new Promise((res) => { img.onload = res; img.onerror = res; img.src = url; });
        if (!img.naturalWidth) { U.toast('사진을 열지 못했어요.', 'bad'); URL.revokeObjectURL(url); return; }
        pf.img = img; pf.w = img.naturalWidth; pf.h = img.naturalHeight;
      } else {
        const pv = document.createElement('video');
        pv.preload = 'metadata'; pv.muted = true; pv.playsInline = true; pv.setAttribute('playsinline', '');
        pv.src = url;
        try { pv.load(); } catch (e) { /* noop */ }
        await this.waitMedia(pv, 'loadedmetadata', 5000);
        pf.mediaDur = isFinite(pv.duration) ? pv.duration : 0;
        pf.w = pv.videoWidth || 0; pf.h = pv.videoHeight || 0;
        try { pv.removeAttribute('src'); pv.load(); } catch (e) { /* noop */ }
      }
      S.pendingFile = pf;
      if (el.insName) {
        el.insName.textContent = (kind === 'image' ? '🖼 ' : '🎬 ') + file.name +
          (pf.w ? ' · ' + pf.w + '×' + pf.h : '') + (kind === 'video' && pf.mediaDur ? ' · ' + U.fmtClock(pf.mediaDur) : '');
      }
      if (el.insDur) {
        const dflt = kind === 'image' ? 3 : Math.max(1, Math.min(10, Math.round(pf.mediaDur || 3)));
        el.insDur.value = String(dflt);
      }
      if (el.insAddBtn) el.insAddBtn.disabled = false;
    },
    addInsert() {
      const pf = S.pendingFile;
      if (!pf) { U.toast('먼저 삽입할 사진이나 영상을 골라 주세요.'); return; }
      if (!Video.state.current) { U.toast('먼저 보관함에서 영상을 골라 주세요.'); return; }
      const dur = Math.round(clamp(Number(el.insDur ? el.insDur.value : 3) || 3, 1, 10) * 10) / 10;
      const pos = el.insPos ? el.insPos.value : 'intro';
      let at = pos;
      if (pos === 'mid') {
        const d = this.srcDur() || 0;
        at = Math.round(clamp(Number(el.insAt ? el.insAt.value : 0) || 0, 0, d) * 10) / 10;
        if (el.insAt) el.insAt.value = String(at);
      }
      const caption = String((el.insCaption && el.insCaption.value) || '').trim().slice(0, 40);
      const clip = {
        id: U.uid('ins'), kind: pf.kind, name: pf.name, file: pf.file, url: pf.url, img: pf.img,
        mediaDur: pf.mediaDur, dur: (pf.kind === 'video' && pf.mediaDur && dur > pf.mediaDur) ? Math.max(1, Math.round(pf.mediaDur * 10) / 10) : dur,
        caption, at
      };
      S.inserts.push(clip);
      S.pendingFile = null;
      if (el.insName) el.insName.textContent = '선택한 파일 없음';
      if (el.insAddBtn) el.insAddBtn.disabled = true;
      if (el.insCaption) el.insCaption.value = '';
      this.renderInsList();
      U.toast('삽입 클립을 추가했어요 · ' + this.posLabel(clip), 'good');
    },
    removeInsert(id) {
      const i = S.inserts.findIndex(c => c.id === id);
      if (i < 0) return;
      const c = S.inserts[i];
      S.inserts.splice(i, 1);
      if (c.url) { try { URL.revokeObjectURL(c.url); } catch (e) { /* noop */ } }
      if (S.insert && S.insert.clip && S.insert.clip.id === id) this.cancelInsert();
      this.renderInsList();
      U.toast('삽입 클립을 제거했어요.');
    },
    posLabel(c) {
      if (c.at === 'intro') return '맨 앞 (인트로)';
      if (c.at === 'outro') return '맨 뒤 (아웃트로)';
      return U.fmtClock(Number(c.at) || 0) + ' 위치';
    },
    renderInsList() {
      if (!el.insList) return;
      el.insList.innerHTML = '';
      if (el.insCount) el.insCount.textContent = S.inserts.length + '개';
      if (!S.inserts.length) {
        const li = document.createElement('li');
        li.className = 'fx-empty';
        li.textContent = '아직 삽입한 클립이 없어요. 사진/영상을 고르고 위치와 표시 시간을 정해 [＋ 이 클립 추가]를 눌러 보세요.';
        el.insList.appendChild(li);
        return;
      }
      S.inserts.forEach((c, i) => {
        const li = document.createElement('li');
        li.className = 'fx-item';
        li.dataset.id = c.id;
        li.innerHTML =
          '<div class="fx-item-head"><b>' + (c.kind === 'image' ? '🖼' : '🎬') + ' ' + U.esc(c.name) + '</b>' +
          '<span class="fx-item-sum">' + U.esc(this.posLabel(c)) + ' · ' + c.dur + '초' + (c.caption ? ' · "' + U.esc(c.caption) + '"' : '') + '</span>' +
          '<button class="fx-del" type="button" data-act="del">× 제거</button></div>';
        li.querySelector('[data-act="del"]').addEventListener('click', () => this.removeInsert(c.id));
        el.insList.appendChild(li);
      });
    },

    /* ───────── 그리기 공용 (미리보기·내보내기 동일) ───────── */
    zoomCrop(v) {
      const z = S.zoom;
      if (!(z > 1.001) || !v || !v.videoWidth) return null;
      const vw = v.videoWidth, vh = v.videoHeight;
      const sw = vw / z, sh = vh / z;
      let fx = 0.5, fy = 0.5;
      const f = S.zoomFocus;
      if (f && f.indexOf('m:') === 0) {
        const m = S.markers.find(m => m.id === f.slice(2));
        if (m) { fx = m.x; fy = m.y; }
      }
      const sx = clamp(fx * vw - sw / 2, 0, vw - sw);
      const sy = clamp(fy * vh - sh / 2, 0, vh - sh);
      return { sx, sy, sw, sh };
    },
    drawOverlays(ctx, W, H, opts) {
      opts = opts || {};
      if (opts.phase === 'markers') {
        if (opts.srcT == null) return;
        const nowSec = performance.now() / 1000;
        for (const m of S.markers) {
          if (opts.srcT >= m.start - 0.001 && opts.srcT <= m.end + 0.001) this.drawMarker(ctx, W, H, m, nowSec);
        }
      } else if (opts.phase === 'fade') {
        if (!opts.fadeActive) return;
        let alpha = 0;
        if (S.renderOut && S.renderOut.active) alpha = this.fadeAlphaOut(S.renderOut.outT, S.renderOut.totalOut);
        else if (opts.srcT != null) alpha = this.fadeAlphaSrc(opts.srcT);
        if (alpha > 0.002) {
          ctx.save();
          ctx.fillStyle = 'rgba(0,0,0,' + clamp(alpha, 0, 1).toFixed(3) + ')';
          ctx.fillRect(0, 0, W, H);
          ctx.restore();
        }
      }
    },
    fadeAlphaOut(outT, totalOut) {
      let a = 0;
      if (S.fadeIn > 0 && outT < S.fadeIn) a = Math.max(a, 1 - outT / S.fadeIn);
      if (S.fadeOut > 0 && totalOut - outT < S.fadeOut) a = Math.max(a, 1 - (totalOut - outT) / S.fadeOut);
      return clamp(a, 0, 1);
    },
    fadeAlphaSrc(srcT) {
      const s = Video.state.settings;
      const speed = Math.max(0.25, s.speed || 1);
      const outT = Math.max(0, (srcT - s.start) / speed);
      const total = Math.max(0.01, (s.end - s.start) / speed + S.inserts.reduce((n, c) => n + c.dur, 0));
      return this.fadeAlphaOut(outT, total);
    },
    drawMarker(ctx, W, H, m, timeSec) {
      const cx = clamp(m.x, 0, 1) * W, cy = clamp(m.y, 0, 1) * H;
      const sz = m.size || 1;
      const col = m.color || '#ffb020';
      if (m.style === 'ring') {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.5);
        const rx = W * 0.085 * sz * (1 + 0.08 * pulse);
        const ry = rx * 0.36;
        ctx.save();
        const g = ctx.createRadialGradient(cx, cy, ry * 0.2, cx, cy, rx * 1.15);
        g.addColorStop(0, hexA(col, 0.5));
        g.addColorStop(0.65, hexA(col, 0.26));
        g.addColorStop(1, hexA(col, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx * 1.22, ry * 1.45, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = col;
        ctx.shadowBlur = W * 0.022;
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(2, W * 0.006 * sz);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 0.55 + 0.35 * pulse;
        ctx.lineWidth = Math.max(1.5, W * 0.003 * sz);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx * 1.26, ry * 1.26, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (m.style === 'arrow') {
        const bounce = Math.sin(timeSec * 4.2) * H * 0.012;
        const size = Math.max(10, H * 0.055 * sz);
        const arrowH = size * 0.9, arrowW = size * 0.95;
        const tipY = cy - H * 0.03 * sz + bounce;
        ctx.save();
        ctx.fillStyle = col;
        ctx.strokeStyle = 'rgba(0,0,0,.55)';
        ctx.lineWidth = Math.max(1.5, W * 0.0025);
        ctx.shadowColor = 'rgba(0,0,0,.45)';
        ctx.shadowBlur = W * 0.006;
        ctx.beginPath();
        ctx.moveTo(cx, tipY);
        ctx.lineTo(cx - arrowW / 2, tipY - arrowH);
        ctx.lineTo(cx + arrowW / 2, tipY - arrowH);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        const label = String(m.label || '').trim();
        if (label) {
          const fs = Math.max(12, Math.round(H * 0.05 * Math.min(1.4, sz)));
          ctx.font = '800 ' + fs + 'px "Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const tw = Math.min(W * 0.86, ctx.measureText(label).width);
          const padX = fs * 0.55, bh = fs * 1.5;
          const bx = clamp(cx - tw / 2 - padX, 4, Math.max(4, W - tw - padX * 2 - 4));
          const by = Math.max(4, tipY - arrowH - bh - fs * 0.28);
          const r = bh / 2;
          ctx.beginPath();
          ctx.moveTo(bx + r, by);
          ctx.lineTo(bx + tw + padX * 2 - r, by);
          ctx.arcTo(bx + tw + padX * 2, by, bx + tw + padX * 2, by + r, r);
          ctx.lineTo(bx + tw + padX * 2, by + bh - r);
          ctx.arcTo(bx + tw + padX * 2, by + bh, bx + tw + padX * 2 - r, by + bh, r);
          ctx.lineTo(bx + r, by + bh);
          ctx.arcTo(bx, by + bh, bx, by + bh - r, r);
          ctx.lineTo(bx, by + r);
          ctx.arcTo(bx, by, bx + r, by, r);
          ctx.closePath();
          ctx.fillStyle = col;
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,.35)';
          ctx.lineWidth = Math.max(1, W * 0.0018);
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.fillStyle = textColor(col);
          ctx.fillText(label, bx + padX, by + bh / 2 + 1, W * 0.82);
        }
        ctx.restore();
      } else {
        // 주변 어둡게 + 스포트라이트 집중
        const r = Math.max(W * 0.11 * sz, H * 0.17 * sz);
        ctx.save();
        const g = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 1.25);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.72, 'rgba(0,0,0,.36)');
        g.addColorStop(1, 'rgba(0,0,0,.78)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = hexA(col, 0.85);
        ctx.lineWidth = Math.max(2, W * 0.004 * sz);
        ctx.shadowColor = col;
        ctx.shadowBlur = W * 0.02;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.98, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    },

    /* 삽입 클립 프레임 (사진: Ken Burns + 블러 배경 / 영상: 컨테인 + 블러 배경 / 캡션) */
    drawInsertFrame(ctx, W, H, clip, elapsed) {
      if (!ctx || !W || !H) return;
      const dur = Math.max(0.1, clip.dur || 1);
      const p = clamp(elapsed / dur, 0, 1);
      const src = clip.kind === 'image' ? clip.img : (S.audio.insVideo || null);
      ctx.save();
      ctx.fillStyle = '#101828';
      ctx.fillRect(0, 0, W, H);
      if (src && (clip.kind === 'image' ? src.naturalWidth : src.videoWidth)) {
        const sw0 = clip.kind === 'image' ? src.naturalWidth : src.videoWidth;
        const sh0 = clip.kind === 'image' ? src.naturalHeight : src.videoHeight;
        // 배경 블러 (cover + 살짝 확대)
        ctx.save();
        ctx.filter = 'blur(' + Math.round(Math.max(14, W * 0.022)) + 'px) brightness(.62) saturate(1.15)';
        const cs = Math.max(W / sw0, H / sh0) * 1.18;
        const cw = sw0 * cs, ch = sh0 * cs;
        ctx.drawImage(src, (W - cw) / 2, (H - ch) / 2, cw, ch);
        ctx.restore();
        // 앞면 (Ken Burns 줌 + 살짝 팬)
        if (clip.kind === 'image' || src.readyState >= 2) {
          ctx.save();
          const kb = clip.kind === 'image' ? (1.0 + 0.09 * p) : 1.0;
          const base = Math.min(W / sw0, H / sh0);
          const fs = base * kb;
          const fw = sw0 * fs, fh = sh0 * fs;
          const ox = clip.kind === 'image' ? (p - 0.5) * W * 0.022 : 0;
          const oy = clip.kind === 'image' ? (p - 0.5) * H * 0.016 : 0;
          ctx.shadowColor = 'rgba(0,0,0,.55)';
          ctx.shadowBlur = W * 0.02;
          ctx.drawImage(src, (W - fw) / 2 + ox, (H - fh) / 2 + oy, fw, fh);
          ctx.restore();
        }
      }
      // 캡션
      if (clip.caption) {
        const fs = Math.max(14, Math.round(H * 0.046));
        ctx.save();
        ctx.font = '700 ' + fs + 'px "Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = Math.min(W * 0.84, ctx.measureText(clip.caption).width);
        const padX = fs * 0.7, rh = fs * 1.7;
        const bx = (W - tw) / 2 - padX, by = H - H * 0.11 - rh / 2;
        ctx.fillStyle = 'rgba(12,16,28,.68)';
        ctx.beginPath();
        const r = rh / 2;
        ctx.moveTo(bx + r, by);
        ctx.lineTo(bx + tw + padX * 2 - r, by);
        ctx.arcTo(bx + tw + padX * 2, by, bx + tw + padX * 2, by + r, r);
        ctx.lineTo(bx + tw + padX * 2, by + rh - r);
        ctx.arcTo(bx + tw + padX * 2, by + rh, bx + tw + padX * 2 - r, by + rh, r);
        ctx.lineTo(bx + r, by + rh);
        ctx.arcTo(bx, by + rh, bx, by + rh - r, r);
        ctx.lineTo(bx, by + r);
        ctx.arcTo(bx, by, bx + r, by, r);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.shadowColor = 'rgba(0,0,0,.6)';
        ctx.shadowBlur = fs * 0.35;
        ctx.fillText(clip.caption, W / 2, by + rh / 2 + 1, W * 0.8);
        ctx.restore();
      }
      ctx.restore();
    },
    drawInsertLive() {
      const ins = S.insert;
      if (!ins) return false;
      const st = Video.state;
      const ctx = st.ctx, c = st.canvas;
      if (!ctx || !c) return false;
      const elapsed = (performance.now() - ins.startedAt) / 1000;
      this.drawInsertFrame(ctx, c.width, c.height, ins.clip, elapsed);
      const alpha = this.previewInsertFadeAlpha(ins, elapsed);
      if (alpha > 0.002) {
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,' + clamp(alpha, 0, 1).toFixed(3) + ')';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.restore();
      }
      return true;
    },
    previewInsertFadeAlpha(ins, elapsed) {
      if (S.fadeIn <= 0 && S.fadeOut <= 0) return 0;
      const st = Video.state, s = st.settings;
      const speed = Math.max(0.25, s.speed || 1);
      const mainOut = Math.max(0, s.end - s.start) / speed;
      const insTotal = S.inserts.reduce((n, c) => n + c.dur, 0);
      const total = mainOut + insTotal;
      let outT;
      if (ins.phase === 'intro') outT = elapsed;
      else if (ins.phase === 'outro') {
        let remain = 0;
        for (let i = ins.idx; i < ins.list.length; i++) remain += ins.list[i].dur;
        outT = total - remain + elapsed;
      } else {
        outT = Math.max(0, ((st.video.currentTime || 0) - s.start) / speed) + elapsed;
      }
      return this.fadeAlphaOut(outT, total);
    },

    /* ───────── 미리보기 시퀀싱 (video.js tick 루프에서 호출) ───────── */
    resetTickState(mode) {
      S.tick = { active: !!mode, mode: mode || null, lastT: -1, introDone: false, outroDone: false, played: new Set() };
    },
    suppressPause() { S.pendingPause++; },
    consumeSuppressedPause() {
      if (S.pendingPause > 0) { S.pendingPause--; return true; }
      return false;
    },
    pauseForInsert(v) {
      if (v && !v.paused) { this.suppressPause(); try { v.pause(); } catch (e) { /* noop */ } }
    },
    hideSubtitles() {
      ['stageSubtitleTop', 'stageSubtitleBottom'].forEach(id => { const n = byId(id); if (n) n.style.visibility = 'hidden'; });
    },
    showSubtitles() {
      ['stageSubtitleTop', 'stageSubtitleBottom'].forEach(id => { const n = byId(id); if (n) n.style.visibility = ''; });
    },
    isInsertLive() { return !!S.insert; },
    startPreviewInsert(mode, list, idx, phase, v) {
      const clip = list[idx];
      this.pauseForInsert(v);
      cancelAnimationFrame(S.insertRaf || 0);
      S.insert = { clip, list, idx, phase, startedAt: performance.now(), videoEl: null, mode };
      this.hideSubtitles();
      if (clip.kind === 'video') {
        const elv = this.getInsertVideoEl();
        S.insert.videoEl = elv;
        if (elv.dataset.fxsrc !== clip.url) { elv.dataset.fxsrc = clip.url; elv.src = clip.url; try { elv.load(); } catch (e) { /* noop */ } }
        try { elv.currentTime = 0; } catch (e) { /* noop */ }
        try { const p = elv.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
      }
      Video.draw();
      this.runInsertLoop(mode, v);
    },
    /* 삽입 재생 전용 rAF — video.js 루프가 멈춘 경우('ended' 아웃트로)에도 이어서 동작 */
    runInsertLoop(mode, v) {
      cancelAnimationFrame(S.insertRaf || 0);
      const loop = () => {
        const ins = S.insert;
        const st = Video.state;
        if (!ins || st.rendering) return;
        const playing = mode === 'clip' ? !!st.clip.playing : !!st.playing;
        if (!playing) { this.cancelInsert(); return; }
        const elapsed = (performance.now() - ins.startedAt) / 1000;
        const clip = ins.clip;
        let done = elapsed >= clip.dur;
        if (clip.kind === 'video' && ins.videoEl && ins.videoEl.ended) done = true;
        if (!done) {
          this.updateBgmPreviewGain(v);
          this.drawInsertLive();
          S.insertRaf = requestAnimationFrame(loop);
          return;
        }
        this.finishPreviewInsert(mode, v, ins);
        if (S.insert && S.insert !== ins) return; // 다음 클립 루프가 이미 시작됨
        if (S.insert === ins) S.insertRaf = requestAnimationFrame(loop);
      };
      S.insertRaf = requestAnimationFrame(loop);
    },
    finishPreviewInsert(mode, v, ins) {
      const clip = ins.clip;
      if (clip.kind === 'video') {
        const elv = ins.videoEl || S.audio.insVideo;
        const elapsed = (performance.now() - ins.startedAt) / 1000;
        if (elv) {
          if (!elv.ended && elapsed < clip.dur - 0.05) return;
          try { elv.pause(); } catch (e) { /* noop */ }
        }
      }
      if (ins.list && ins.idx + 1 < ins.list.length) {
        this.startPreviewInsert(mode, ins.list, ins.idx + 1, ins.phase, v);
        return;
      }
      S.insert = null;
      this.showSubtitles();
      const ph = ins.phase;
      if (ph === 'intro') {
        this.resetTickState(mode);
        S.tick.introDone = true;
        S.tick.lastT = v.currentTime;
        try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
      } else if (ph === 'mid') {
        const ts = S.tick;
        ts.lastT = v.currentTime;
        try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
      } else if (ph === 'outro') {
        if (mode === 'trim') {
          const s = Video.state.settings;
          this.resetTickState(mode);
          S.tick.lastT = -1;
          try { v.currentTime = s.start; } catch (e) { /* noop */ }
          try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
          if (Video.tickPreview) { try { Video.tickPreview(); } catch (e) { /* noop */ } }
        } else {
          const ts = S.tick;
          ts.lastT = v.currentTime;
          try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
        }
      }
    },
    cancelInsert() {
      cancelAnimationFrame(S.insertRaf || 0);
      S.insertRaf = 0;
      S.insert = null;
      if (S.audio.insVideo) { try { S.audio.insVideo.pause(); } catch (e) { /* noop */ } }
      this.showSubtitles();
    },
    cancelPreviewPlayback() {
      this.cancelInsert();
      const st = Video.state;
      try { st.video.pause(); } catch (e) { /* noop */ }
      cancelAnimationFrame(st.rafId);
      st.playing = false;
      this.onPreviewStop();
      Video.paintTransport();
    },
    /* tick 모드: 'trim' = 자르기 미리보기 루프, 'clip' = A~B 구간 재생 */
    tick(mode, v) {
      const st = Video.state, s = st.settings;
      if (st.rendering) return false;
      if (S.insert) {
        const ins = S.insert;
        const playing = mode === 'clip' ? !!st.clip.playing : !!st.playing;
        if (!playing) { this.cancelInsert(); return false; }
        if (ins.mode && ins.mode !== mode) { this.cancelInsert(); return false; }
        return true; // 전용 rAF(runInsertLoop)가 프레임을 그리고 종료를 처리
      }
      const playing = mode === 'clip' ? !!st.clip.playing : !!st.playing;
      if (!playing) { if (S.tick.active) S.tick.active = false; return false; }
      const dur = this.srcDur();
      if (!dur) return false;
      if (!S.tick.active || S.tick.mode !== mode) this.resetTickState(mode);
      let ts = S.tick;
      const t = v.currentTime;
      const prevT = ts.lastT;
      const bounds = mode === 'clip'
        ? { from: st.clip.a != null ? st.clip.a : 0, to: st.clip.b != null ? st.clip.b : dur }
        : { from: s.start, to: s.end };

      // 제외 구간 건너뛰기
      const cut = this.cutAt(t);
      if (cut) {
        let nt = cut.b;
        if (nt >= bounds.to - 0.02) nt = Math.max(t + 0.05, bounds.to - 0.03);
        nt = Math.min(dur - 0.02, nt);
        try { v.currentTime = nt; } catch (e) { /* noop */ }
        ts.lastT = nt;
        this.updateBgmPreviewGain(v);
        return false;
      }

      // 루프 감지 (시작으로 되돌아옴)
      if (prevT > t + 0.4) { this.resetTickState(mode); ts = S.tick; }

      // 인트로 (자르기 미리보기에서 시작 지점에 섰을 때)
      if (mode === 'trim' && !ts.introDone) {
        ts.introDone = true;
        if (t <= bounds.from + 0.3) {
          const intros = S.inserts.filter(c => c.at === 'intro');
          if (intros.length) {
            ts.lastT = t;
            this.startPreviewInsert(mode, intros, 0, 'intro', v);
            return true;
          }
        }
      }

      // 중간 삽입 (지정 초를 지날 때)
      const mids = S.inserts.filter(c => typeof c.at === 'number' && c.at >= bounds.from - 0.001 && c.at <= bounds.to + 0.001)
        .sort((a, b) => a.at - b.at);
      for (const c of mids) {
        if (ts.played.has(c.id)) continue;
        if (prevT < c.at + 0.001 && t >= c.at - 0.001 && t <= c.at + 0.45) {
          const same = mids.filter(x => !ts.played.has(x.id) && Math.abs(x.at - c.at) < 0.001);
          same.forEach(x => ts.played.add(x.id));
          ts.lastT = t;
          this.startPreviewInsert(mode, same, 0, 'mid', v);
          return true;
        }
      }

      // 아웃트로 (끝 지점에 닿았을 때)
      if (mode === 'trim' && !ts.outroDone && t >= bounds.to - 0.06) {
        ts.outroDone = true;
        const outros = S.inserts.filter(c => c.at === 'outro');
        if (outros.length) {
          ts.lastT = t;
          this.startPreviewInsert(mode, outros, 0, 'outro', v);
          return true;
        }
      }

      ts.lastT = t;
      this.updateBgmPreviewGain(v);
      return false;
    },
    /* 'ended' 이벤트에서 아웃트로를 놓치지 않게 */
    onEnded(v) {
      const st = Video.state;
      if (st.rendering || st.clip.playing) return false;
      if (!st.playing) return false;
      const ts = S.tick;
      if (!ts.active || ts.mode !== 'trim') return false;
      const s = st.settings;
      if (v.currentTime < s.end - 0.2) return false;
      if (!ts.outroDone) {
        ts.outroDone = true;
        const outros = S.inserts.filter(c => c.at === 'outro');
        if (outros.length) {
          this.startPreviewInsert('trim', outros, 0, 'outro', v);
          return true;
        }
      }
      return false;
    },

    /* ───────── 미리보기 시작/정지 훅 ───────── */
    async beforePlay(mode) {
      const st = Video.state;
      this.resetTickState(null);
      this.cancelInsert();
      S.pendingPause = 0;
      const g = await this.ensureGraph();
      S.audioMode = 'preview';
      const muted = !!(el.mutePreview && el.mutePreview.checked);
      if (g) {
        if (g.ctx.state === 'suspended') { try { await g.ctx.resume(); } catch (e) { /* noop */ } }
        try { st.video.muted = muted; } catch (e) { /* noop */ }
        g.origGain.gain.value = S.origVol / 100;
        g.insGain.gain.value = 1;
        this.setMonitor(1);
        if (S.bgm.kind !== 'none') {
          const ok = await this.prepareBgm();
          if (ok) { g.bgmGain.gain.value = S.bgmVol / 100; this.startBgmPlayback(); }
        } else if (g.bgmGain) g.bgmGain.gain.value = 0;
      } else {
        try { st.video.muted = muted; st.video.volume = Math.min(1, S.origVol / 100); } catch (e) { /* noop */ }
        if (S.bgm.kind !== 'none') {
          const ok = await this.prepareBgm();
          if (ok) this.startBgmPlayback();
        }
      }
      return true;
    },
    onPreviewStop() {
      this.cancelInsert();
      S.audioMode = null;
      S.renderOut = { active: false };
      const a = S.audio.bgmAudio;
      if (a) { try { a.pause(); } catch (e) { /* noop */ } }
      const st = Video.state;
      if (S.audio.ctx && !st.rendering) this.setMonitor(1);
    },
    onSelect() {
      this.cancelInsert();
      this.setPlacing(false);
      S.cuts = [];
      S.markers = [];
      S.inserts.forEach(c => { if (c.url) { try { URL.revokeObjectURL(c.url); } catch (e) { /* noop */ } } });
      S.inserts = [];
      if (S.pendingFile && S.pendingFile.url) { try { URL.revokeObjectURL(S.pendingFile.url); } catch (e) { /* noop */ } }
      S.pendingFile = null;
      S.renderOut = { active: false };
      if (el) {
        if (el.insName) el.insName.textContent = '선택한 파일 없음';
        if (el.insAddBtn) el.insAddBtn.disabled = true;
        this.renderCutList(); this.renderMarkList(); this.renderInsList();
        this.rebuildZoomFocus(); this.paintCuts();
      }
    },
    onVaultLock() {
      this.stopBgmElement();
      if (S.bgm.kind === 'builtin') { S.bgm.url = null; }
      const a = S.audio.bgmAudio;
      if (a) { try { a.removeAttribute('src'); a.load(); } catch (e) { /* noop */ } }
    },

    /* ───────── 최종 WebM 내보내기 (MediaRecorder + WebAudio 믹싱) ───────── */
    async seekTo(v, t) {
      return new Promise((res) => {
        let done = false;
        const fin = () => { if (done) return; done = true; clearTimeout(timer); v.removeEventListener('seeked', fin); res(); };
        const timer = setTimeout(fin, 1600);
        v.addEventListener('seeked', fin);
        try { v.currentTime = t; } catch (e) { fin(); }
      });
    },
    paintRenderProgress(outT, totalOut) {
      const pct = Math.min(100, Math.max(0, outT / Math.max(0.01, totalOut) * 100));
      const stNode = byId('renderStatus'), bar = byId('renderBar');
      if (stNode) stNode.textContent = '렌더링 중… ' + Math.round(pct) + '% · ' + U.fmtClock(outT) + ' / ' + U.fmtClock(totalOut);
      if (bar) bar.style.width = pct + '%';
      this.updateBgmExportGain(outT, totalOut);
    },
    async prepareInsertVideo(clip) {
      const elv = this.getInsertVideoEl();
      if (elv.dataset.fxsrc !== clip.url) {
        elv.dataset.fxsrc = clip.url;
        elv.src = clip.url;
        try { elv.load(); } catch (e) { /* noop */ }
        await this.waitMedia(elv, 'loadedmetadata', 5000);
      }
      try { elv.currentTime = 0; } catch (e) { /* noop */ }
      await this.waitMedia(elv, 'seeked', 800);
      return elv;
    },
    async renderMainItem(item, outBase, totalOut) {
      const st = Video.state, s = st.settings, v = st.video;
      const speed = Math.max(0.25, s.speed || 1);
      v.playbackRate = speed;
      try { v.currentTime = item.from; } catch (e) { /* noop */ }
      await this.seekTo(v, item.from);
      try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
      return new Promise((resolve) => {
        const loop = () => {
          if (!st.rendering) { try { v.pause(); } catch (e) { /* noop */ } resolve(0); return; }
          const t = v.currentTime;
          const boundary = t >= item.to - 0.02 || v.ended;
          const el = Math.max(0, (Math.min(t, item.to) - item.from) / speed);
          const outT = Math.min(totalOut, outBase + el);
          S.renderOut = { active: true, outT, totalOut };
          Video.draw();
          this.paintRenderProgress(outT, totalOut);
          if (boundary) {
            try { v.pause(); } catch (e) { /* noop */ }
            setTimeout(() => resolve(Math.max(0.02, el)), 45);
            return;
          }
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      });
    },
    async renderInsertItem(clip, outBase, totalOut) {
      const st = Video.state;
      const ctx = st.ctx;
      const W = st.canvas.width, H = st.canvas.height;
      if (clip.kind === 'image') {
        const t0 = performance.now();
        return new Promise((resolve) => {
          const loop = () => {
            const el = (performance.now() - t0) / 1000;
            const e2 = Math.min(clip.dur, el);
            S.renderOut = { active: true, outT: Math.min(totalOut, outBase + e2), totalOut };
            this.drawInsertFrame(ctx, W, H, clip, e2);
            this.drawOverlays(ctx, W, H, { phase: 'fade', fadeActive: true, srcT: null });
            this.paintRenderProgress(outBase + e2, totalOut);
            if (el >= clip.dur || !st.rendering) { resolve(e2); return; }
            requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
        });
      }
      const elv = await this.prepareInsertVideo(clip);
      elv.playbackRate = 1;
      elv.muted = false;
      try { elv.volume = 1; } catch (e) { /* noop */ }
      try { const p = elv.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ }
      const t0 = performance.now();
      return new Promise((resolve) => {
        const loop = () => {
          const pel = (performance.now() - t0) / 1000;
          const e2 = Math.min(clip.dur, pel);
          S.renderOut = { active: true, outT: Math.min(totalOut, outBase + e2), totalOut };
          this.drawInsertFrame(ctx, W, H, clip, e2);
          this.drawOverlays(ctx, W, H, { phase: 'fade', fadeActive: true, srcT: null });
          this.paintRenderProgress(outBase + e2, totalOut);
          const ended = elv.ended;
          if (pel >= clip.dur || ended || !st.rendering) {
            try { elv.pause(); } catch (e) { /* noop */ }
            const d = ended && isFinite(elv.duration) ? Math.min(clip.dur, elv.duration) : e2;
            resolve(Math.max(0.05, d));
            return;
          }
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      });
    },
    endAudioExport() {
      S.audioMode = null;
      S.renderOut = { active: false };
      const A = S.audio;
      if (A.bgmAudio) { try { A.bgmAudio.pause(); } catch (e) { /* noop */ } }
      if (A.insVideo) { try { A.insVideo.pause(); } catch (e) { /* noop */ } }
    },
    async render() {
      const st = Video.state, s = st.settings, v = st.video, canvas = st.canvas, ctx = st.ctx;
      if (!st.current || st.rendering) return;
      if (!window.MediaRecorder) { U.toast('이 브라우저는 영상 녹화(MediaRecorder)를 지원하지 않아요.', 'bad'); return; }
      const mainDur = s.end - s.start;
      if (mainDur < 0.3) { U.toast('자를 구간이 너무 짧아요. 0.3초 이상으로 맞춰 주세요.', 'bad'); return; }
      if (S.placing) this.setPlacing(false);
      if (S.bgm.kind !== 'none') {
        const ok = await this.prepareBgm();
        if (!ok) return;
      }
      st.rendering = true;
      Video.stopClip(false);
      this.cancelInsert();
      st.outputBlob = null;
      if (st.outputUrl) { URL.revokeObjectURL(st.outputUrl); st.outputUrl = null; }
      const ui = {
        result: byId('renderResult'), prog: byId('renderProgress'), bar: byId('renderBar'), status: byId('renderStatus'),
        badge: byId('stageBadge'), subTop: byId('stageSubtitleTop'), subBot: byId('stageSubtitleBottom'), mime: byId('mimeLabel')
      };
      if (ui.result) ui.result.hidden = true;
      if (ui.prog) ui.prog.hidden = false;
      if (ui.bar) ui.bar.style.width = '0%';
      if (ui.status) ui.status.textContent = '렌더링 준비 중…';
      if (ui.badge) { ui.badge.textContent = 'REC'; ui.badge.classList.add('rec'); }
      if (ui.subTop) ui.subTop.textContent = '';
      if (ui.subBot) ui.subBot.textContent = '';
      Video.paintUI();

      try { v.pause(); } catch (e) { /* noop */ }
      v.muted = false;
      v.volume = 1;
      v.playbackRate = Math.max(0.25, s.speed || 1);

      let graph = null;
      try {
        graph = await this.ensureGraph();
        if (graph) {
          if (graph.ctx.state === 'suspended') { try { await graph.ctx.resume(); } catch (e) { /* noop */ } }
          S.audioMode = 'export';
          this.setMonitor(0);
          graph.origGain.gain.value = S.origVol / 100;
          graph.insGain.gain.value = 1;
          graph.bgmGain.gain.value = S.bgm.kind === 'none' ? 0 : S.bgmVol / 100;
        }
      } catch (e) { console.warn('[보물창고] 내보내기 오디오 준비 실패', e); graph = null; }
      if (S.bgm.kind !== 'none' && graph) this.startBgmPlayback();

      const canvasStream = canvas.captureStream(30);
      let mixed = canvasStream;
      if (graph && graph.dest) {
        const at = graph.dest.stream.getAudioTracks();
        if (at.length) mixed = new MediaStream(canvasStream.getVideoTracks().concat(at));
      }
      const mime = Video.pickMime();
      st.outputMime = mime;
      if (ui.mime) ui.mime.textContent = mime.replace('video/', '').split(';')[0].toUpperCase();
      let rec;
      try {
        rec = new MediaRecorder(mixed, { mimeType: mime, videoBitsPerSecond: 4000000, audioBitsPerSecond: 128000 });
      } catch (e) {
        try { rec = new MediaRecorder(mixed); }
        catch (e2) {
          st.rendering = false;
          this.endAudioExport();
          if (ui.prog) ui.prog.hidden = true;
          if (ui.badge) { ui.badge.textContent = 'PREVIEW'; ui.badge.classList.remove('rec'); }
          Video.paintUI();
          U.toast('이 브라우저에서는 영상 녹화를 시작할 수 없어요.', 'bad');
          return;
        }
      }
      st.recorder = rec;
      st.chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) st.chunks.push(e.data); };
      rec.onstop = () => {
        S.renderOut = { active: false };
        this.endAudioExport();
        if (S.audio.ctx) this.setMonitor(1);
        Video.finishRender();
      };

      const plan = this.buildPlan();
      const totalOut = Math.max(0.3, this.planDuration(plan));
      if (ui.status) ui.status.textContent = '렌더링 중… 0% · 0:00 / ' + U.fmtClock(totalOut);

      // 첫 프레임을 그린 뒤 녹화 시작
      await this.seekTo(v, plan.length && plan[0].kind === 'main' ? plan[0].from : s.start);
      S.renderOut = { active: true, outT: 0, totalOut };
      if (plan.length && plan[0].kind === 'insert') {
        this.drawInsertFrame(ctx, canvas.width, canvas.height, plan[0].clip, 0);
        this.drawOverlays(ctx, canvas.width, canvas.height, { phase: 'fade', fadeActive: true, srcT: null });
      } else { Video.draw(); }
      rec.start(250);

      let outT = 0;
      const startedAt = performance.now();
      const timeout = Math.max(15000, totalOut * 1000 * 2 + 9000);
      try {
        for (const item of plan) {
          if (!st.rendering) break;
          if (performance.now() - startedAt > timeout) { console.warn('[보물창고] 렌더링 시간 초과'); break; }
          if (item.kind === 'main') {
            const d = await this.renderMainItem(item, outT, totalOut);
            outT += d;
          } else {
            const d = await this.renderInsertItem(item.clip, outT, totalOut);
            outT += d;
          }
        }
      } catch (e) { console.warn('[보물창고] 렌더링 중 오류', e); }
      if (ui.status) ui.status.textContent = '마무리 중…';
      await sleep(130);
      try {
        if (rec.state !== 'inactive') rec.stop();
        else { S.renderOut = { active: false }; this.endAudioExport(); if (S.audio.ctx) this.setMonitor(1); Video.finishRender(); }
      } catch (e) {
        S.renderOut = { active: false }; this.endAudioExport(); if (S.audio.ctx) this.setMonitor(1);
        Video.finishRender();
      }
    }
  };

  /* ───────── video.js 메서드 후킹 (파일 수정을 최소화) ───────── */
  const origInit = Video.init;
  Video.init = async function () {
    const r = await origInit.apply(Video, arguments);
    Fx.attach();
    return r;
  };
  const origDraw = Video.draw;
  Video.draw = function () {
    const fx = Fx;
    if (S.insert) {
      const st = Video.state;
      if (st.current && st.video && st.video.readyState >= 2 && fx.drawInsertLive()) return;
    }
    return origDraw.apply(Video, arguments);
  };
  const origSelect = Video.selectVideo;
  Video.selectVideo = async function (id) {
    const same = Video.state.current && Video.state.current.id === id;
    const r = await origSelect.apply(Video, arguments);
    if (!same && Video.state.current && Video.state.current.id === id) Fx.onSelect();
    return r;
  };
  const origClearCurrent = Video.clearCurrent;
  Video.clearCurrent = function () {
    const r = origClearCurrent.apply(Video, arguments);
    if (el) Fx.onSelect();
    return r;
  };
  const origPlayPreview = Video.playPreview;
  Video.playPreview = async function () {
    const st = Video.state;
    if (st.playing) {
      if (S.insert) { Fx.cancelPreviewPlayback(); return; }
      return origPlayPreview.apply(Video, arguments);
    }
    await Fx.beforePlay('trim');
    return origPlayPreview.apply(Video, arguments);
  };
  const origStopPreview = Video.stopPreview;
  Video.stopPreview = function () {
    const r = origStopPreview.apply(Video, arguments);
    Fx.onPreviewStop();
    return r;
  };
  const origToggleClip = Video.toggleClipPlay;
  Video.toggleClipPlay = async function () {
    const st = Video.state;
    if (!st.clip.playing) await Fx.beforePlay('clip');
    return origToggleClip.apply(Video, arguments);
  };
  const origStopClip = Video.stopClip;
  Video.stopClip = function () {
    const r = origStopClip.apply(Video, arguments);
    Fx.onPreviewStop();
    return r;
  };
  const origPaintClip = Video.paintClip;
  Video.paintClip = function () {
    const r = origPaintClip.apply(Video, arguments);
    if (el) { Fx.syncCutFromClip(); Fx.paintCuts(); }
    return r;
  };
  const origPaintUI = Video.paintUI;
  Video.paintUI = function () {
    const r = origPaintUI.apply(Video, arguments);
    Fx.paintStyle();
    return r;
  };
  const origApplyPreset = Video.applyPreset;
  Video.applyPreset = function (p) {
    const q = Object.assign({}, p, { speed: Fx.nearestSpeed(p && p.speed) });
    const r = origApplyPreset.call(Video, q);
    Fx.paintStyle();
    return r;
  };
  const origOnVaultLock = Video.onVaultLock;
  Video.onVaultLock = function () {
    Fx.onVaultLock();
    return origOnVaultLock.apply(Video, arguments);
  };

  CY.videoFx = Fx;
})();
