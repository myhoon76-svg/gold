/* =========================================================
   bgm.js — 싸이월드 감성 주크박스
   ① 내장 3곡: Web Audio API로 직접 연주하는 오르골/피아노/패드 멜로디
   ② 싸이월드 감성 오리지널 4곡: AES-GCM-256(.mp3.enc)을 잠금 해제 상태에서
      CY.vault로 복호화해 Blob URL(audio/mpeg)로 <audio> 재생
   ③ 내 음악: 사용자가 올린 오디오 파일(IndexedDB) 재생
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;

  /* 음이름 → 주파수 */
  const SEMI = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  function freq(note) {
    const m = /^([A-G][#b]?)(\d)$/.exec(note);
    if (!m) return 0;
    const n = SEMI[m[1]] + (Number(m[2]) + 1) * 12;
    return 440 * Math.pow(2, (n - 69) / 12);
  }

  /* ───────── 내장 3곡 ───────── */
  const BUILTIN = [
    {
      id: 'builtin-dotori',
      name: '도토리 추억',
      sub: '내장 오르골 · 1번 트랙',
      bpm: 112, beatsPerBar: 3, timbre: 'musicbox', level: .95,
      melody: [
        ['G4', 1], ['C5', 1], ['E5', 1], ['G5', 2], ['E5', 1],
        ['A4', 1], ['C5', 1], ['F5', 1], ['A5', 2], ['F5', 1],
        ['G4', 1], ['B4', 1], ['D5', 1], ['G5', 2], ['D5', 1],
        ['E5', 1], ['D5', 1], ['C5', 1], ['C5', 3],
        ['E5', 1], ['G5', 1], ['C6', 1], ['B5', 2], ['G5', 1],
        ['A5', 1], ['G5', 1], ['F5', 1], ['E5', 3],
        ['D5', 1], ['E5', 1], ['F5', 1], ['G5', 2], ['A5', 1],
        ['G5', 1], ['F5', 1], ['D5', 1], ['C5', 3]
      ],
      chords: [
        ['C3', 'G3'], ['C3', 'G3'], ['F2', 'C3'], ['F2', 'C3'],
        ['G2', 'D3'], ['G2', 'D3'], ['C3', 'G3'], ['C3', 'G3'],
        ['C3', 'G3'], ['G2', 'D3'], ['A2', 'E3'], ['F2', 'C3'],
        ['G2', 'D3'], ['G2', 'D3'], ['G2', 'D3'], ['C3', 'G3']
      ]
    },
    {
      id: 'builtin-afternoon',
      name: '따뜻한 오후',
      sub: '내장 피아노 · 2번 트랙',
      bpm: 78, beatsPerBar: 4, timbre: 'piano', level: 1,
      melody: [
        ['A4', 1.5], ['C5', .5], ['F5', 2], ['E5', 1], ['D5', 1], ['C5', 2],
        ['D5', 1], ['F5', 1], ['A5', 1], ['G5', 1], ['F5', 3], ['C5', 1],
        ['A4', 1], ['Bb4', 1], ['C5', 2], ['D5', 2], ['C5', 2],
        ['Bb4', 1], ['A4', 1], ['G4', 2], ['F4', 3], ['C4', 1],
        ['C5', 1], ['D5', 1], ['F5', 1], ['A5', 1], ['G5', 2], ['F5', 2],
        ['E5', 1], ['D5', 1], ['C5', 2], ['F5', 3], ['A4', 1],
        ['G4', 1], ['A4', 1], ['Bb4', 1], ['C5', 1], ['D5', 2], ['F5', 2],
        ['E5', 1], ['D5', 1], ['C5', 2], ['F4', 4]
      ],
      chords: [
        ['F2', 'C3'], ['C3', 'G3'], ['Bb2', 'F3'], ['F2', 'C3'],
        ['Bb2', 'F3'], ['F2', 'C3'], ['C3', 'G3'], ['F2', 'C3'],
        ['F2', 'C3'], ['C3', 'G3'], ['Bb2', 'F3'], ['F2', 'C3'],
        ['Bb2', 'F3'], ['F2', 'C3'], ['C3', 'G3'], ['F2', 'C3']
      ]
    },
    {
      id: 'builtin-seastar',
      name: '밤바다 별빛',
      sub: '내장 패드 · 3번 트랙',
      bpm: 66, beatsPerBar: 6, timbre: 'pad', level: .9,
      melody: [
        ['A4', 3], ['E5', 3], ['D5', 2], ['C5', 2], ['B4', 2],
        ['A4', 6], ['E5', 3], ['G5', 3], ['F5', 2], ['E5', 2], ['D5', 2],
        ['E5', 6], ['A5', 3], ['G5', 3], ['F5', 2], ['E5', 2], ['D5', 2],
        ['C5', 6], ['B4', 3], ['D5', 3], ['E5', 4], ['A4', 2], ['A4', 6]
      ],
      chords: [
        ['A2', 'E3'], ['A2', 'E3'], ['F2', 'C3'], ['F2', 'C3'],
        ['C3', 'G3'], ['G2', 'D3'], ['A2', 'E3'], ['F2', 'C3'],
        ['C3', 'G3'], ['G2', 'D3'], ['A2', 'E3'], ['A2', 'E3']
      ]
    }
  ];

  /* ───────── 싸이월드 감성 오리지널 4곡 (암호화 .mp3.enc, 잠금 해제 시 복호화) ───────── */
  const VAULT_TRACKS = [
    {
      id: 'enc-rainy-dotori',
      name: '비 오는 날의 도토리',
      sub: '싸이월드 감성 BGM · 오리지널 1 · R&B 힙합 발라드',
      path: 'bgm/cyworld-rainy-dotori.mp3'
    },
    {
      id: 'enc-sea-breeze',
      name: '동해 바다 산들바람',
      sub: '싸이월드 감성 BGM · 오리지널 2 · 어쿠스틱 포크 팝',
      path: 'bgm/cyworld-sea-breeze.mp3'
    },
    {
      id: 'enc-starlight-piano',
      name: '별빛 피아노',
      sub: '싸이월드 감성 BGM · 오리지널 3 · 피아노 연주곡',
      path: 'bgm/cyworld-starlight-piano.mp3'
    },
    {
      id: 'enc-thankyou-nadia',
      name: '오늘도 고마워, 나디아',
      sub: '싸이월드 감성 BGM · 오리지널 4 · 인디 팝 발라드',
      path: 'bgm/cyworld-thankyou-nadia.mp3'
    }
  ];

  const BGM = {
    tracks: BUILTIN.slice(),
    userTracks: [],
    current: 0,
    playing: false,
    offset: 0,          // 내장곡: 루프 안 현재 위치(초)
    loopStart: 0,       // AudioContext 기준 이번 루프 시작 시각
    loopDur: 0,
    scheduledUntil: 0,
    sources: [],
    ctx: null,
    master: null,
    delay: null,
    delayGain: null,
    audio: null,        // 사용자 음악·오리지널 BGM용 <audio>
    audioUrl: null,
    audioEnc: false,    // 현재 <audio> src가 vault가 관리하는 복호화 Blob URL인지
    loopToken: 0,
    rafId: null,
    listeners: [],

    /* ── 초기화 ── */
    init() {
      this.audio = new Audio();
      this.audio.preload = 'auto';
      this.audio.addEventListener('timeupdate', () => this.emit());
      this.audio.addEventListener('ended', () => { if (this.playing) this.next(true); });
      this.audio.addEventListener('play', () => { this.playing = true; this.emit(); });
      this.audio.addEventListener('pause', () => { this.playing = false; this.emit(); });
      this.audio.volume = (CY.meta.get('volume') != null ? CY.meta.get('volume') : 55) / 100;
      this.buildTrackList();
      this.bindUI();
      this.renderPlaylist();
      this.paintMeta();
      this.startClock();
    },

    onChange(fn) { this.listeners.push(fn); },
    emit() { this.listeners.forEach(fn => { try { fn(this.state()); } catch (e) { /* noop */ } }); },

    state() {
      const tr = this.track();
      let pos = 0, dur = 0;
      if (tr && tr.builtin) {
        dur = this.loopDur || this.loopLength(tr);
        if (this.playing) pos = (this.offset + (this.ctx ? this.ctx.currentTime - this.loopStart : 0)) % dur;
        else pos = Math.min(this.offset, dur);
      } else if (tr) {
        dur = this.audio.duration || 0;
        pos = this.audio.currentTime || 0;
      }
      return { track: tr, playing: this.playing, pos, dur, index: this.current };
    },

    /* ── 목록 ── */
    track() { return this.tracks[this.current] || null; },
    buildTrackList() {
      this.tracks = BUILTIN.map(t => Object.assign({ builtin: true }, t))
        .concat(VAULT_TRACKS.map(t => Object.assign({ builtin: false, enc: true }, t)))
        .concat(this.userTracks);
      if (this.current >= this.tracks.length) this.current = 0;
    },
    setUserTracks(list) {
      this.userTracks = (list || []).map(m => ({
        id: m.id, name: m.name, sub: '내 음악 · ' + U.fmtBytes(m.size), builtin: false, blob: m.blob, mime: m.type
      }));
      const wasId = this.track() && this.track().id;
      this.buildTrackList();
      const idx = this.tracks.findIndex(t => t.id === wasId);
      this.current = idx >= 0 ? idx : 0;
      this.renderPlaylist();
      this.paintMeta();
      this.emit();
    },

    /* ── 재생 제어 ── */
    async toggle() {
      if (this.playing) this.pause();
      else await this.play();
    },
    async play() {
      const tr = this.track();
      if (!tr) return;
      if (tr.builtin) {
        this.ensureCtx();
        if (this.ctx.state === 'suspended') { try { await this.ctx.resume(); } catch (e) { /* noop */ } }
        this.stopSources();
        this.playing = true;
        this.loopDur = this.loopLength(tr);
        this.loopStart = this.ctx.currentTime + .08;
        this.scheduleLoop(this.loopStart, this.offset % this.loopDur);
        this.emit();
      } else {
        let url = null;
        if (tr.enc) {
          if (!CY.vault || !CY.vault.key) {
            U.toast('잠금을 해제하면 오리지널 BGM을 들을 수 있어요. 🔒', 'bad');
            this.paintMeta();
            this.renderPlaylist();
            return;
          }
          try {
            url = await CY.vault.decryptOne(tr.path);
          } catch (e) {
            U.toast('오리지널 BGM을 여는 데 실패했어요. 잠금을 다시 해제한 뒤 시도해 주세요.', 'bad');
            console.warn(e);
            this.paintMeta();
            this.renderPlaylist();
            return;
          }
        } else {
          if (!tr.blob) { U.toast('음악 파일을 찾을 수 없어요. 다시 추가해 주세요.', 'bad'); return; }
          url = (this.audioUrl === tr.id && this.audio.getAttribute('src')) || URL.createObjectURL(tr.blob);
        }
        if (this.audioUrl !== tr.id || this.audio.getAttribute('src') !== url) {
          this._releaseAudio();
          this.audio.src = url;
          this.audioUrl = tr.id;
          this.audioEnc = !!tr.enc;
        }
        try {
          await this.audio.play();
          this.playing = true;
          this.emit();
        } catch (e) {
          U.toast('재생할 수 없는 음악 파일이에요.', 'bad');
          console.warn(e);
        }
      }
      this.paintMeta();
      this.renderPlaylist();
    },

    /* <audio>에 물린 소스를 정리. 사용자 음악의 Blob URL만 해제하고,
       오리지널 BGM의 복호화 URL은 보관함(vault)이 캐시·해제를 맡는다. */
    _releaseAudio() {
      if (!this.audio) return;
      try { this.audio.pause(); } catch (e) { /* noop */ }
      const src = this.audio.getAttribute('src');
      if (src && !this.audioEnc && /^blob:/.test(src)) {
        try { URL.revokeObjectURL(src); } catch (e) { /* noop */ }
      }
      if (src) {
        try { this.audio.removeAttribute('src'); this.audio.load(); } catch (e) { /* noop */ }
      }
      this.audioUrl = null;
      this.audioEnc = false;
    },

    /* 잠금 버튼(🔒)으로 보관함이 잠길 때: 복호화 BGM 재생을 멈추고 소스를 비운다 */
    onVaultLock() {
      if (this.audio) {
        try { this.audio.pause(); } catch (e) { /* noop */ }
        const src = this.audio.getAttribute('src');
        if (src) {
          try { this.audio.removeAttribute('src'); this.audio.load(); } catch (e) { /* noop */ }
        }
      }
      this.audioUrl = null;
      this.audioEnc = false;
      const tr = this.track();
      if (tr && tr.enc) { this.playing = false; this.offset = 0; }
      /* 싸이월드 40선 유튜브 플레이어가 재생 중이면 함께 멈춘다 */
      if (window.CY && CY.cy40 && typeof CY.cy40.pauseExternal === 'function') {
        try { CY.cy40.pauseExternal(); } catch (e) { /* noop */ }
      }
      this.emit();
      this.paintMeta();
      this.renderPlaylist();
    },
    pause() {
      const tr = this.track();
      if (tr && tr.builtin) {
        if (this.ctx) {
          const elapsed = Math.max(0, this.ctx.currentTime - this.loopStart);
          this.offset = (this.offset + elapsed) % (this.loopDur || 1);
        }
        this.stopSources();
      } else {
        this.audio.pause();
      }
      this.playing = false;
      this.emit();
      this.paintMeta();
      this.renderPlaylist();
    },
    stop() {
      this.pause();
      if (this.track() && this.track().builtin) this.offset = 0;
      else { try { this.audio.currentTime = 0; } catch (e) { /* noop */ } }
      this.emit(); this.paintMeta();
    },
    async next(auto) {
      if (this.track() && this.track().builtin) this.stopSources();
      else this._releaseAudio();
      const wasPlaying = this.playing || auto;
      this.offset = 0; this.playing = false;
      this.current = (this.current + 1) % Math.max(1, this.tracks.length);
      this.paintMeta(); this.renderPlaylist();
      if (wasPlaying) { await this.play(); }
      this.emit();
    },
    async prev() {
      if (this.track() && this.track().builtin) this.stopSources();
      else this._releaseAudio();
      const wasPlaying = this.playing;
      this.offset = 0; this.playing = false;
      this.current = (this.current - 1 + this.tracks.length) % Math.max(1, this.tracks.length);
      this.paintMeta(); this.renderPlaylist();
      if (wasPlaying) { await this.play(); }
      this.emit();
    },
    async select(index) {
      if (index === this.current) { await this.toggle(); return; }
      if (this.track() && this.track().builtin) this.stopSources(); else this._releaseAudio();
      const wasPlaying = this.playing;
      this.current = index; this.offset = 0; this.playing = false;
      this.paintMeta(); this.renderPlaylist();
      if (wasPlaying) await this.play();
      this.emit();
    },
    setVolume(v) {
      const vol = Math.max(0, Math.min(100, Number(v) || 0));
      CY.meta.set('volume', vol);
      if (this.master && this.ctx) this.master.gain.setTargetAtTime(vol / 100 * .9, this.ctx.currentTime, .03);
      this.audio.volume = vol / 100;
    },

    /* ── Web Audio 그래프 ── */
    ensureCtx() {
      if (this.ctx) return this.ctx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      const vol = (CY.meta.get('volume') != null ? CY.meta.get('volume') : 55) / 100;
      this.master.gain.value = vol * .9;
      // 은은한 공간감
      this.delay = this.ctx.createDelay(1.0);
      this.delay.delayTime.value = .29;
      this.delayGain = this.ctx.createGain();
      this.delayGain.gain.value = .17;
      const fb = this.ctx.createGain();
      fb.gain.value = .22;
      const wet = this.ctx.createGain();
      wet.gain.value = .18;
      this.master.connect(this.ctx.destination);
      this.master.connect(this.delay);
      this.delay.connect(fb); fb.connect(this.delay);
      this.delay.connect(wet); wet.connect(this.ctx.destination);
      return this.ctx;
    },
    loopLength(tr) {
      const totalBeats = tr.melody.reduce((s, n) => s + n[1], 0);
      return totalBeats * 60 / tr.bpm;
    },
    stopSources() {
      this.sources.forEach(s => { try { s.stop(); } catch (e) { /* noop */ } try { s.disconnect(); } catch (e) { /* noop */ } });
      this.sources = [];
      this.loopToken++;
    },
    note(ctx, dest, f, at, dur, timbre, level) {
      if (!f) return;
      const env = ctx.createGain();
      const out = ctx.createGain();
      out.gain.value = level == null ? 1 : level;
      let attack = .01, decay = Math.max(.12, dur * 1.7), peak = .16;
      if (timbre === 'piano') { attack = .012; peak = .13; decay = Math.max(.2, Math.min(2.4, dur * 1.9)); }
      if (timbre === 'pad') { attack = Math.min(1.1, dur * .35); peak = .075; decay = Math.max(.6, dur * 1.3); }
      env.gain.setValueAtTime(0.0001, at);
      env.gain.exponentialRampToValueAtTime(peak, at + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
      const oscs = [];
      if (timbre === 'musicbox') {
        const o1 = ctx.createOscillator(); o1.type = 'triangle'; o1.frequency.value = f;
        const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
        const g2 = ctx.createGain(); g2.gain.value = .28;
        o1.connect(env); o2.connect(g2); g2.connect(env);
        oscs.push(o1, o2);
      } else if (timbre === 'piano') {
        const o1 = ctx.createOscillator(); o1.type = 'triangle'; o1.frequency.value = f;
        const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f;
        o2.detune.value = 4;
        const g2 = ctx.createGain(); g2.gain.value = .5;
        const mix = ctx.createGain();
        o1.connect(mix); o2.connect(g2); g2.connect(mix);
        mix.connect(env);
        oscs.push(o1, o2);
      } else {
        const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = f;
        const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f;
        o2.detune.value = -6;
        const o3 = ctx.createOscillator(); o3.type = 'triangle'; o3.frequency.value = f * 2;
        const g3 = ctx.createGain(); g3.gain.value = .12;
        o1.connect(env); o2.connect(env); o3.connect(g3); g3.connect(env);
        oscs.push(o1, o2, o3);
      }
      env.connect(out);
      out.connect(dest);
      oscs.forEach(o => { o.start(at); o.stop(at + attack + decay + .05); this.sources.push(o); });
      if (this.sources.length > 600) this.sources.splice(0, 300);
    },
    scheduleLoop(startAt, offset) {
      const ctx = this.ctx, tr = this.track();
      if (!ctx || !tr) return;
      const spb = 60 / tr.bpm;
      const totalBeats = tr.melody.reduce((s, n) => s + n[1], 0);
      const loopBeats = tr.chords.length * tr.beatsPerBar;
      const beats = Math.max(totalBeats, loopBeats);
      const dur = beats * spb;
      this.loopDur = dur;

      // 멜로디
      let b = 0;
      tr.melody.forEach(([n, d]) => {
        const noteStart = b * spb;
        if (noteStart + d * spb > offset) {
          const at = startAt + Math.max(0, noteStart - offset);
          this.note(ctx, this.master, freq(n), at, d * spb, tr.timbre, (tr.level || 1));
        }
        b += d;
      });
      // 코드(패드)
      tr.chords.forEach((ch, i) => {
        const noteStart = i * tr.beatsPerBar * spb;
        if (noteStart + tr.beatsPerBar * spb > offset) {
          const at = startAt + Math.max(0, noteStart - offset);
          ch.forEach(cn => this.note(ctx, this.master, freq(cn), at, tr.beatsPerBar * spb * .95, tr.timbre === 'pad' ? 'pad' : 'pianosoft', .42));
        }
      });
      // 다음 루프 예약
      const token = this.loopToken;
      const nextIn = Math.max(200, (startAt + dur - 1.2 - ctx.currentTime) * 1000);
      clearTimeout(this._loopTimer);
      this._loopTimer = setTimeout(() => {
        if (!this.playing || token !== this.loopToken || !this.ctx) return;
        this.scheduleLoop(this.ctx.currentTime + .12, 0);
      }, nextIn);
    },

    /* ── UI ── */
    bindUI() {
      const play = document.getElementById('playBtn');
      const prev = document.getElementById('prevBtn');
      const next = document.getElementById('nextBtn');
      const vol = document.getElementById('volume');
      const quick = document.getElementById('soundQuick');
      if (!play) return;
      play.addEventListener('click', () => this.toggle());
      prev.addEventListener('click', () => this.prev());
      next.addEventListener('click', () => this.next());
      vol.addEventListener('input', () => this.setVolume(vol.value));
      vol.value = CY.meta.get('volume') != null ? CY.meta.get('volume') : 55;
      quick.addEventListener('click', () => this.toggle());
      const progress = document.getElementById('progress');
      progress.addEventListener('click', (e) => {
        const tr = this.track();
        if (!tr) return;
        const r = progress.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        if (tr.builtin) {
          this.offset = ratio * (this.loopDur || this.loopLength(tr));
          if (this.playing) { this.stopSources(); this.play(); }
          else this.emit();
        } else if (this.audio.duration) {
          this.audio.currentTime = ratio * this.audio.duration;
        }
      });
    },
    paintMeta() {
      const tr = this.track();
      const title = document.getElementById('trackTitle');
      const sub = document.getElementById('trackSub');
      const play = document.getElementById('playBtn');
      const quick = document.getElementById('soundQuick');
      const label = document.getElementById('soundQuickLabel');
      const juke = document.querySelector('.jukebox');
      if (!title) return;
      title.textContent = tr ? tr.name : '재생할 곡 없음';
      sub.textContent = tr ? tr.sub : '';
      const playing = this.playing;
      play.textContent = playing ? '❚❚' : '▶';
      play.setAttribute('aria-label', playing ? '일시정지' : '재생');
      play.setAttribute('aria-pressed', String(playing));
      quick.setAttribute('aria-pressed', String(playing));
      if (label) label.textContent = playing ? 'BGM ON' : 'BGM OFF';
      if (juke) juke.classList.toggle('is-playing', playing);
    },
    renderPlaylist() {
      const ul = document.getElementById('playlist');
      const count = document.getElementById('playlistCount');
      if (!ul) return;
      ul.innerHTML = '';
      this.tracks.forEach((tr, i) => {
        const li = document.createElement('li');
        const row = document.createElement('div');
        row.className = 'pl-item' + (i === this.current ? ' is-on' : '');
        const num = document.createElement('span'); num.className = 'pl-num';
        num.textContent = i === this.current && this.playing ? '▶' : String(i + 1).padStart(2, '0');
        const name = document.createElement('button');
        name.type = 'button'; name.className = 'pl-name';
        name.style.cssText = 'text-align:left;background:none;border:0;font:inherit;color:inherit;padding:0;';
        name.textContent = tr.name;
        name.title = tr.name + ' 재생';
        name.addEventListener('click', () => this.select(i));
        row.appendChild(num); row.appendChild(name);
        if (tr.enc) {
          const tag = document.createElement('span');
          tag.className = 'pl-tag';
          tag.textContent = '오리지널';
          row.appendChild(tag);
        }
        if (!tr.builtin && !tr.enc) {
          const del = document.createElement('button');
          del.type = 'button'; del.className = 'pl-del'; del.textContent = '✕';
          del.setAttribute('aria-label', tr.name + ' 삭제');
          del.addEventListener('click', (e) => {
            e.stopPropagation();
            this.removeUserTrack(tr.id);
          });
          row.appendChild(del);
        }
        li.appendChild(row);
        ul.appendChild(li);
      });
      if (count) count.textContent = String(this.tracks.length);
    },
    async removeUserTrack(id) {
      await CY.store.del('music', id);
      const list = await CY.store.all('music');
      this.setUserTracks(list.sort((a, b) => a.created - b.created));
      U.toast('플레이리스트에서 지웠어요.');
    },
    startClock() {
      const tick = () => {
        const s = this.state();
        const bar = document.getElementById('progressBar');
        const now = document.getElementById('timeNow');
        const all = document.getElementById('timeAll');
        const progress = document.getElementById('progress');
        if (bar) bar.style.width = (s.dur ? Math.min(100, s.pos / s.dur * 100) : 0) + '%';
        if (now) now.textContent = U.fmtClock(s.pos);
        if (all) all.textContent = s.dur ? U.fmtClock(s.dur) : '0:00';
        if (progress) progress.setAttribute('aria-valuenow', String(Math.round(s.dur ? s.pos / s.dur * 100 : 0)));
        this.rafId = requestAnimationFrame(tick);
      };
      cancelAnimationFrame(this.rafId);
      tick();
    }
  };

  /* pianosoft 음색 보정: piano와 동일하지만 더 부드럽게 */
  const baseNote = BGM.note;
  BGM.note = function (ctx, dest, f, at, dur, timbre, level) {
    return baseNote.call(this, ctx, dest, f, at, dur, timbre === 'pianosoft' ? 'piano' : timbre, timbre === 'pianosoft' ? (level == null ? .42 : level * .8) : level);
  };

  CY.bgm = BGM;
})();

/* =========================================================
   싸이월드 40선 — 유튜브 플레이리스트 (1132 PLAYLIST) + ★ 특별 트랙
   · 기본 영상: https://www.youtube.com/watch?v=d77YfrWW8eo (2:41:33, 재수정·음질개선 버전)
   · 특별 트랙: https://www.youtube.com/watch?v=jghOezDjBtc (🌊 신비한 바다의 나디아 오프닝)
   · 항목마다 자기 videoId를 가질 수 있고, 없으면 기본 플레이리스트(VIDEO_ID)로 재생합니다.
   · 곡을 누르면 youtube-nocookie.com/embed/<videoId> iframe을 그 곡의 타임스탬프(start)로 불러옵니다.
   · 유튜브 임베드가 막힌 환경에서도 100% 들을 수 있게 '유튜브에서 바로 열기'(watch?v=<videoId>&t=초s) 링크를 함께 둡니다.
   · 유튜브 재생을 시작할 때 주크박스 BGM이 재생 중이면 자동으로 일시정지합니다.
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;
  const VIDEO_ID = 'd77YfrWW8eo';        // 싸이월드 40선 플레이리스트 영상(39곡)
  const NADIA_ID = 'jghOezDjBtc';        // ★ 특별 트랙: 신비한 바다의 나디아 오프닝
  const DEFAULT_VIDEO = VIDEO_ID;
  const EMBED_BASE = 'https://www.youtube-nocookie.com/embed/';
  const WATCH_BASE = 'https://www.youtube.com/watch?v=';

  /* 맨 위 ★ 특별 트랙 + 사용자가 보낸 이미지 그대로 1~40번(17번은 건너뛴 원본 목록), 모두 40곡 */
  const SONGS = [
    { n: '★', t: '00:00', name: '🌊 신비한 바다의 나디아 오프닝', videoId: NADIA_ID, special: true },
    { n: 1, t: '00:01', name: '프리스타일 - Y', videoId: VIDEO_ID },
    { n: 2, t: '04:35', name: '샵(S#arp) - 내입술 따뜻한 커피처럼', videoId: VIDEO_ID },
    { n: 3, t: '08:19', name: '윤미래 - Memories', videoId: VIDEO_ID },
    { n: 4, t: '12:30', name: '박명호 - 사진(하늘만 바라봐)', videoId: VIDEO_ID },
    { n: 5, t: '16:27', name: '에픽하이 - 우산', videoId: VIDEO_ID },
    { n: 6, t: '21:22', name: '리쌍 - Ballerino', videoId: VIDEO_ID },
    { n: 7, t: '25:44', name: '키네틱플로우 - 몽환의 숲', videoId: VIDEO_ID },
    { n: 8, t: '29:49', name: 'MC몽 - 너에게 쓰는 편지', videoId: VIDEO_ID },
    { n: 9, t: '33:15', name: '브라운 아이즈 - 벌써 일년', videoId: VIDEO_ID },
    { n: 10, t: '36:41', name: '김동률 - 다시 사랑한다 말할까', videoId: VIDEO_ID },
    { n: 11, t: '41:27', name: '프리스타일 - 수취인불명', videoId: VIDEO_ID },
    { n: 12, t: '45:25', name: '싸이 - 낙원', videoId: VIDEO_ID },
    { n: 13, t: '49:07', name: 'MC 스나이퍼 - BK Love', videoId: VIDEO_ID },
    { n: 14, t: '53:28', name: '타우 - 우리들의 행복한 시간', videoId: VIDEO_ID },
    { n: 15, t: '57:15', name: '넬 - 기억을 걷는 시간', videoId: VIDEO_ID },
    { n: 16, t: '01:02:27', name: '다이나믹 듀오 - Ring My Bell', videoId: VIDEO_ID },
    { n: 18, t: '01:06:15', name: '바이브 - Promise U', videoId: VIDEO_ID },
    { n: 19, t: '01:10:19', name: '포맨 - 다시 사랑할 수 있을까', videoId: VIDEO_ID },
    { n: 20, t: '01:14:59', name: 'Brown Eyed Girls - Far Away', videoId: VIDEO_ID },
    { n: 21, t: '01:18:41', name: '키네틱플로우 - 헤어지던 밤', videoId: VIDEO_ID },
    { n: 22, t: '01:23:04', name: '리쌍 - 헤어지지 못하는 여자, 떠나가지 못하는 남자', videoId: VIDEO_ID },
    { n: 23, t: '01:27:47', name: '임정희 - 눈물이 안났어', videoId: VIDEO_ID },
    { n: 24, t: '01:31:24', name: '씨야 - 사랑의 인사', videoId: VIDEO_ID },
    { n: 25, t: '01:35:56', name: 'izi - 응급실', videoId: VIDEO_ID },
    { n: 26, t: '01:39:38', name: '버즈 - 남자를 몰라', videoId: VIDEO_ID },
    { n: 27, t: '01:43:47', name: '에이트 - 사랑을 잃고 난 노래하네', videoId: VIDEO_ID },
    { n: 28, t: '01:47:47', name: '리쌍 - Rush', videoId: VIDEO_ID },
    { n: 29, t: '01:51:38', name: '나얼 - 귀로', videoId: VIDEO_ID },
    { n: 30, t: '01:56:03', name: '김종국 & SG 워너비 - 바람만 바람만', videoId: VIDEO_ID },
    { n: 31, t: '02:00:23', name: '마골피 - 비행소녀', videoId: VIDEO_ID },
    { n: 32, t: '02:05:59', name: '버즈 - 가시', videoId: VIDEO_ID },
    { n: 33, t: '02:08:58', name: 'MC 스나이퍼 - 봄이여 오라', videoId: VIDEO_ID },
    { n: 34, t: '02:12:42', name: '리즈 - 그댄 행복에 살텐데', videoId: VIDEO_ID },
    { n: 35, t: '02:17:21', name: '바이브 - 사진을 보다가', videoId: VIDEO_ID },
    { n: 36, t: '02:21:56', name: '클래지콰이 - She Is', videoId: VIDEO_ID },
    { n: 37, t: '02:25:40', name: '더 넛츠 - 잔소리', videoId: VIDEO_ID },
    { n: 38, t: '02:29:36', name: '임정희 - 시계태엽', videoId: VIDEO_ID },
    { n: 39, t: '02:33:05', name: '배치기 - 현관을 열면', videoId: VIDEO_ID },
    { n: 40, t: '02:37:48', name: '이루 - 까만안경', videoId: VIDEO_ID }
  ];

  function toSec(t) {
    const p = String(t).split(':').map((x) => Number(x) || 0);
    if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
    if (p.length === 2) return p[0] * 60 + p[1];
    return p[0] || 0;
  }

  const Cy40 = {
    videoId: VIDEO_ID,
    specialVideoId: NADIA_ID,
    watchUrl: WATCH_BASE + VIDEO_ID,
    songs: SONGS,
    youtubeActive: false,
    currentSong: null,
    els: {},

    init() {
      if (this._inited) return;
      this._inited = true;
      const $ = (id) => document.getElementById(id);
      const els = this.els = {
        section: $('cy40'), toggle: $('cy40Toggle'), all: $('cy40All'), body: $('cy40Body'),
        stage: $('cy40Stage'), frame: $('cy40Frame'), placeholder: $('cy40Placeholder'),
        now: $('cy40Now'), open: $('cy40Open'), search: $('cy40Search'), count: $('cy40Count'),
        list: $('cy40List'), empty: $('cy40Empty')
      };
      if (!els.list || !els.toggle || !els.body) return;

      this.renderList();
      this.setOpen(true); /* 기본 펼침 — ★ 신비한 바다의 나디아 오프닝이 바로 보이게 */
      els.toggle.addEventListener('click', () => this.setOpen(els.body.hidden));
      els.search.addEventListener('input', () => this.filter());
      els.list.addEventListener('click', (e) => {
        const btn = e.target.closest('.cy40-item');
        if (!btn) return;
        const song = SONGS[Number(btn.dataset.idx)] || SONGS.find((s) => String(s.n) === btn.dataset.num);
        if (song) this.playSong(song, btn);
      });

      /* 주크박스 BGM을 새로 재생하면 유튜브 재생을 잠시 멈춘다 */
      if (CY.bgm && typeof CY.bgm.onChange === 'function') {
        CY.bgm.onChange((s) => { if (s && s.playing && this.youtubeActive) this.pauseExternal(); });
      }
    },

    setOpen(open) {
      const { body, toggle } = this.els;
      if (!body || !toggle) return;
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? '목록 닫기 ▴' : '목록 열기 ▾';
    },

    renderList() {
      const { list } = this.els;
      if (!list) return;
      const frag = document.createDocumentFragment();
      SONGS.forEach((song, idx) => {
        const li = document.createElement('li');
        li.className = 'cy40-li';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cy40-item';
        const sec = toSec(song.t);
        btn.dataset.idx = String(idx);
        btn.dataset.num = String(song.n);
        btn.dataset.time = song.t;
        btn.dataset.sec = String(sec);
        btn.dataset.video = song.videoId || DEFAULT_VIDEO;
        btn.title = song.name + ' · ' + (sec > 0 ? song.t + '부터 재생' : '처음부터 재생');
        if (song.special) { li.classList.add('is-special'); btn.classList.add('is-special'); }
        const num = document.createElement('span'); num.className = 'cy40-num'; num.textContent = String(song.n);
        const name = document.createElement('span'); name.className = 'cy40-name'; name.textContent = song.name;
        const time = document.createElement('span'); time.className = 'cy40-time'; time.textContent = song.t;
        btn.appendChild(num); btn.appendChild(name); btn.appendChild(time);
        li.appendChild(btn);
        frag.appendChild(li);
      });
      list.textContent = '';
      list.appendChild(frag);
      this.filter();
    },

    filter() {
      const { search, count, list, empty } = this.els;
      if (!list) return;
      const q = (search && search.value ? search.value : '').trim().toLowerCase();
      let shown = 0;
      list.querySelectorAll('.cy40-item').forEach((btn) => {
        const li = btn.parentElement;
        const hay = (btn.dataset.num + ' ' + btn.dataset.time + ' ' + btn.querySelector('.cy40-name').textContent).toLowerCase();
        const hit = !q || hay.includes(q);
        if (li) li.hidden = !hit;
        if (hit) shown++;
      });
      if (count) count.textContent = shown + '곡';
      if (empty) empty.hidden = shown > 0;
    },

    embedUrl(sec, videoId) {
      const vid = videoId || DEFAULT_VIDEO;
      let url = EMBED_BASE + encodeURIComponent(vid) + '?start=' + sec + '&autoplay=1&rel=0&playsinline=1&hl=ko&enablejsapi=1';
      if (/^https?:$/.test(location.protocol)) url += '&origin=' + encodeURIComponent(location.origin);
      return url;
    },

    watchHref(videoId, sec) {
      return WATCH_BASE + encodeURIComponent(videoId || DEFAULT_VIDEO) + '&t=' + sec + 's';
    },

    playSong(song, btn) {
      const els = this.els;
      if (!els.frame) return;
      /* 1) 주크박스 BGM이 재생 중이면 자동으로 일시정지 — 소리가 겹치지 않게 */
      if (CY.bgm && CY.bgm.playing) {
        try { CY.bgm.pause(); } catch (e) { /* noop */ }
        U.toast('주크박스 BGM을 잠시 멈췄어요.');
      }
      this.setOpen(true);
      const sec = toSec(song.t);
      const vid = song.videoId || DEFAULT_VIDEO;
      const url = this.embedUrl(sec, vid);

      els.frame.hidden = false;
      if (els.placeholder) els.placeholder.hidden = true;
      const cur = els.frame.getAttribute('src') || '';
      if (cur === url) {
        /* 같은 곡을 다시 누르면 처음부터 다시 재생 */
        els.frame.src = 'about:blank';
        setTimeout(() => { try { els.frame.src = url; } catch (e) { /* noop */ } }, 30);
      } else {
        els.frame.src = url;
      }
      this.youtubeActive = true;
      this.currentSong = song;

      const label = song.special ? '★ 특별 트랙' : song.n + '번';
      if (els.now) els.now.textContent = label + ' · ' + song.name + ' — ' + (sec > 0 ? song.t + '부터' : '처음부터');
      if (els.open) els.open.href = this.watchHref(vid, sec);

      els.list.querySelectorAll('.cy40-item').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('is-on', on);
        if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      });
    },

    /* 유튜브 iframe을 잠시 멈춤 (주크박스 BGM 재생 시작·대문 잠금 시) */
    pauseExternal() {
      const frame = this.els && this.els.frame;
      this.youtubeActive = false;
      if (!frame || frame.hidden) return;
      try {
        frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), 'https://www.youtube-nocookie.com');
      } catch (e) { /* noop */ }
    }
  };

  CY.cy40 = Cy40;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => Cy40.init());
  else Cy40.init();
})();
