/* =========================================================
   video.js — 동영상 보관함 + 브라우저 안 편집실
   자르기 · 필터 · 속도 · 자막 → Canvas + MediaRecorder로 WebM 렌더
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;

  const state = {
    videos: [],
    current: null,
    urls: {},
    thumbUrls: {},
    loading: false,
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
    lastTime: 0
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
        'editorCanvas', 'stageEmpty', 'stageBadge', 'stageSubtitleTop', 'stageSubtitleBottom',
        'trimStart', 'trimEnd', 'trimLabel', 'trimStartLabel', 'trimEndLabel',
        'filterChips', 'filterLabel', 'brightness', 'brightnessOut', 'contrast', 'contrastOut',
        'speed', 'speedLabel', 'subTop', 'subBottom', 'renderBtn', 'presetBtn', 'renderProgress',
        'renderBar', 'renderStatus', 'renderResult', 'renderPreview', 'downloadRender', 'saveRender',
        'mimeLabel', 'playPreview', 'stopPreview', 'mutePreview', 'presetList', 'presetCount'
      ].forEach(id => { el[id] = document.getElementById(id); });

      state.canvas = el.editorCanvas;
      state.ctx = el.editorCanvas.getContext('2d');
      state.stage = el.editorCanvas.closest('.stage');

      this.makeVideoElement();
      this.bind();
      await this.load();
      await this.renderPresets();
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
          try { CY.store.put('videos', Object.assign({}, state.current, { duration: dur })); } catch (e) { /* noop */ }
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
        this.draw();
      });
      v.addEventListener('seeked', () => this.draw());
      v.addEventListener('loadeddata', () => this.draw());
      v.addEventListener('play', () => {
        state.playing = true;
        if (!state.rendering) { el.stageBadge.textContent = 'PREVIEW'; el.stageBadge.classList.remove('rec'); }
        this.paintTransport();
      });
      v.addEventListener('pause', () => { state.playing = false; this.paintTransport(); });
      v.addEventListener('ended', () => { state.playing = false; this.paintTransport(); });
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
    async load() {
      state.videos = (await CY.store.all('videos')).sort((a, b) => (b.created || 0) - (a.created || 0));
      this.renderList();
    },
    renderList() {
      const list = el.videoList;
      list.innerHTML = '';
      el.videoCount.textContent = String(state.videos.length);
      if (!state.videos.length) {
        const li = document.createElement('li');
        li.className = 'video-empty';
        li.textContent = '아직 올린 영상이 없어요.';
        list.appendChild(li);
        return;
      }
      state.videos.forEach(v => {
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
        const meta = document.createElement('span');
        meta.className = 'v-meta';
        meta.innerHTML = '<span class="v-name">' + U.esc(v.name) + '</span>' +
          '<span class="v-sub">' + U.fmtClock(v.duration || 0) + ' · ' + U.fmtBytes(v.size) + '</span>';
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'v-del'; del.textContent = '✕';
        del.setAttribute('aria-label', v.name + ' 삭제');
        del.addEventListener('click', (e) => { e.stopPropagation(); this.deleteVideo(v.id); });
        row.appendChild(thumb); row.appendChild(meta); row.appendChild(del);
        row.addEventListener('click', () => this.selectVideo(v.id));
        row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.selectVideo(v.id); } });
        li.appendChild(row);
        list.appendChild(li);
      });
    },

    async selectVideo(id) {
      if (state.rendering) { U.toast('렌더링이 끝난 뒤에 바꿔 주세요.'); return; }
      const v = state.videos.find(x => x.id === id);
      if (!v) return;
      this.stopPreview();
      state.current = v;
      state.settings.start = 0;
      state.settings.end = v.duration || 0;
      state.settings.top = '';
      state.settings.bottom = '';
      el.subTop.value = '';
      el.subBottom.value = '';
      el.stageSubtitleTop.textContent = '';
      el.stageSubtitleBottom.textContent = '';
      if (!state.urls[id]) state.urls[id] = URL.createObjectURL(v.blob);
      state.video.src = state.urls[id];
      state.video.load();
      el.stageEmpty.hidden = true;
      el.renderBtn.disabled = false;
      el.presetBtn.disabled = false;
      el.renderResult.hidden = true;
      el.renderProgress.hidden = true;
      this.renderList();
      this.paintUI();
      this.draw();
    },

    async deleteVideo(id) {
      const v = state.videos.find(x => x.id === id);
      if (!v) return;
      if (!confirm('"' + v.name + '" 영상을 보관함에서 지울까요?')) return;
      if (state.current && state.current.id === id) {
        this.stopPreview();
        state.current = null;
        state.video.removeAttribute('src');
        state.video.load();
        el.stageEmpty.hidden = false;
        el.renderBtn.disabled = true;
        el.presetBtn.disabled = true;
        el.renderResult.hidden = true;
        el.stage.style.aspectRatio = '16 / 9';
      }
      if (state.urls[id]) { URL.revokeObjectURL(state.urls[id]); delete state.urls[id]; }
      await CY.store.del('videos', id);
      await this.load();
      this.draw();
      this.paintUI();
      U.toast('영상을 지웠어요.');
    },

    /* ───────── 업로드 ───────── */
    bind() {
      el.uploadVideoBtn.addEventListener('click', () => el.videoInput.click());
      el.videoInput.addEventListener('change', () => {
        const files = Array.from(el.videoInput.files || []);
        el.videoInput.value = '';
        if (files.length) this.addFiles(files);
      });
      const dz = el.videoDrop;
      dz.addEventListener('click', () => el.videoInput.click());
      ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => {
        e.preventDefault(); dz.classList.add('is-over');
      }));
      ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, (e) => {
        e.preventDefault(); dz.classList.remove('is-over');
      }));
      dz.addEventListener('drop', (e) => {
        const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []).filter(f => /^video\//.test(f.type) || /\.(mp4|webm|mov|m4v)$/i.test(f.name));
        if (files.length) this.addFiles(files);
        else U.toast('영상 파일이 아니에요.');
      });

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
      window.addEventListener('resize', U.debounce(() => this.paintSubSize(), 150));
    },

    async addFiles(files) {
      if (!files.length) return;
      U.toast(files.length + '개 영상을 확인하는 중…');
      let ok = 0, bad = 0;
      for (const file of files) {
        if (!/^video\//.test(file.type) && !/\.(mp4|webm|mov|m4v)$/i.test(file.name)) { bad++; continue; }
        try {
          const info = await this.probe(file);
          if (!info.duration) throw new Error('길이를 읽을 수 없음');
          await CY.store.put('videos', {
            id: U.uid('vid'),
            name: file.name,
            type: file.type || 'video/mp4',
            size: file.size,
            duration: info.duration,
            thumb: info.thumb,
            blob: file,
            created: Date.now()
          });
          ok++;
        } catch (e) {
          console.warn('영상 추가 실패', file.name, e);
          bad++;
        }
      }
      await this.load();
      if (ok) {
        U.toast(ok + '개 영상을 보관함에 담았어요' + (bad ? ' · ' + bad + '개는 재생 불가' : ''), bad ? 'bad' : 'good');
        if (!state.current) this.selectVideo(state.videos[0].id);
      } else {
        U.toast('브라우저가 재생할 수 없는 형식이에요. MP4(H.264)·WebM으로 변환해 주세요.', 'bad');
      }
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
      this.paintTrim();
      this.paintTransport();
    },

    paintTransport() {
      el.playPreview.textContent = state.playing ? '❚❚ 일시정지' : '▶ 구간 재생';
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
      state.playing = false;
      this.paintTransport();
    },
    tickPreview() {
      cancelAnimationFrame(state.rafId);
      const loop = () => {
        const v = state.video;
        if (!v || state.rendering) return;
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
      await CY.store.put('videos', {
        id: U.uid('vid'),
        name: '편집본 ' + U.pad(d.getMonth() + 1) + '.' + U.pad(d.getDate()) + ' ' + U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()),
        type: state.outputMime.split(';')[0],
        size: state.outputBlob.size,
        duration: Math.max(0, state.settings.end - state.settings.start) / Math.max(.5, state.settings.speed),
        thumb: thumb,
        blob: state.outputBlob,
        created: Date.now()
      });
      await this.load();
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
