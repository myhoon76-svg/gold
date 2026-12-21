/* =========================================================
   app.js — 미니홈피 부팅 · 탭 · 프로필 · 일촌 · 카운터
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;
  const D = CY_DATA;
  const MOOD_PHRASE = {
    happy: '행복한 하루', memory: '추억에 잠긴 하루', travel: '여행을 꿈꾸는 하루',
    thanks: '감사한 하루', calm: '평온한 하루', flutter: '설레는 하루'
  };
  const TABS = ['photo', 'video', 'library', 'guest', 'settings'];
  const TAB_NAMES = { photo: '사진첩', video: '동영상', library: '도서·자료실', guest: '추억 방명록', settings: '백업·설정' };

  const App = {
    currentTab: 'photo',

    async boot() {
      CY.modal.init();
      const mode = await CY.store.init();

      this.paintCounters();
      this.renderMoods();
      this.bindTabs();
      this.bindIntro();
      this.bindMusicUpload();
      this.bindShortcuts();
      this.bindAutoplay();

      await Promise.all([
        CY.photos.init(),
        CY.video.init(),
        CY.library.init(),
        CY.guest.init(),
        CY.settings.init()
      ]);

      CY.bgm.init();
      const music = (await CY.store.all('music')).sort((a, b) => (a.created || 0) - (b.created || 0));
      CY.bgm.setUserTracks(music);

      this.renderFamily();
      this.initialTab();
      if (CY.lock) CY.lock.updateStats();

      if (mode === 'memory') {
        setTimeout(() => U.toast('이 환경에서는 브라우저 저장소가 막혀 있어요. http:// 로 열면 올리기가 저장됩니다.', 'bad'), 900);
      }
      document.documentElement.dataset.ready = '1';
    },

    /* ───────── 카운터 ───────── */
    paintCounters() {
      const v = CY.meta.visits;
      const fmt = (n) => String(n).padStart(Math.max(4, String(n).length), '0');
      const set = (id, val) => { const n = document.getElementById(id); if (n) n.textContent = val; };
      set('todayCount', fmt(v.today));
      set('totalCount', fmt(v.total));
      set('sbToday', fmt(v.today));
      set('sbTotal', fmt(v.total));
      const today = new Date();
      set('moodToday', (today.getMonth() + 1) + '.' + U.pad(today.getDate()));
    },

    /* ───────── 오늘의 기분 ───────── */
    renderMoods() {
      const wrap = document.getElementById('moodList');
      const cur = document.getElementById('moodCurrent');
      const key = CY.meta.get('mood') || (CY.meta.moods[U.todayISO()] || 'happy');
      const paint = (k) => {
        const m = D.moods.find(x => x.key === k) || D.moods[0];
        cur.innerHTML = '<span class="mood-emoji">' + m.emoji + '</span><span>' + U.esc(MOOD_PHRASE[m.key] || m.label) + '</span>';
        wrap.querySelectorAll('.mood-btn').forEach(b => {
          const on = b.dataset.mood === m.key;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', String(on));
        });
      };
      wrap.innerHTML = D.moods.map(m =>
        '<button type="button" class="mood-btn" data-mood="' + m.key + '" title="' + U.esc(m.label) + '" aria-label="오늘의 기분: ' + U.esc(m.label) + '">' + m.emoji + '</button>').join('');
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('.mood-btn');
        if (!b) return;
        const k = b.dataset.mood;
        CY.meta.setMood(k);
        paint(k);
        U.toast('오늘의 기분을 "' + (D.moods.find(x => x.key === k) || {}).label + '"(으)로 남겼어요.', 'good');
      });
      paint(key);
    },

    /* ───────── 탭 ───────── */
    bindTabs() {
      document.querySelectorAll('.tab').forEach(btn => {
        btn.addEventListener('click', () => this.switchTab(btn.dataset.tab, true));
      });
      document.querySelectorAll('[data-goto]').forEach(a => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          this.switchTab(a.dataset.goto, true);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      });
      window.addEventListener('hashchange', () => {
        const t = location.hash.replace('#', '');
        if (TABS.includes(t)) this.switchTab(t, false);
      });
      document.addEventListener('keydown', (e) => {
        if (CY.lock && !CY.lock.isUnlocked()) return;
        if (e.target.matches('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
        const n = Number(e.key);
        if (n >= 1 && n <= 5) this.switchTab(TABS[n - 1], true);
      });
    },
    switchTab(tab, pushHash) {
      if (!TABS.includes(tab)) return;
      this.currentTab = tab;
      document.querySelectorAll('.tab').forEach(b => {
        const on = b.dataset.tab === tab;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
      });
      document.querySelectorAll('.panel').forEach(p => {
        const on = p.id === 'panel-' + tab;
        p.classList.toggle('is-active', on);
        p.hidden = !on;
      });
      if (pushHash && location.hash !== '#' + tab) {
        try { history.replaceState(null, '', '#' + tab); } catch (e) { /* noop */ }
      }
      if (tab === 'video' && CY.video) CY.video.paintSubSize();
      if (tab === 'settings' && CY.settings) CY.settings.refresh();
      if (tab === 'guest' && CY.guest) CY.guest.render();
      if (tab === 'photo' && CY.photos) CY.photos.render();
    },
    initialTab() {
      const t = location.hash.replace('#', '');
      this.switchTab(TABS.includes(t) ? t : 'photo', false);
    },

    /* ───────── 소개 편집 ───────── */
    bindIntro() {
      const text = document.getElementById('introText');
      const edit = document.getElementById('introEdit');
      const form = document.getElementById('introForm');
      const input = document.getElementById('introInput');
      const cancel = document.getElementById('introCancel');
      const intro = CY.meta.get('intro');
      text.textContent = intro || '한 줄 소개를 적어 보세요.';
      edit.addEventListener('click', () => {
        input.value = CY.meta.get('intro') || '';
        form.hidden = false;
        edit.hidden = true;
        input.focus();
        input.select();
      });
      cancel.addEventListener('click', () => { form.hidden = true; edit.hidden = false; });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = input.value.trim();
        CY.meta.set('intro', v);
        text.textContent = v || '한 줄 소개를 적어 보세요.';
        form.hidden = true;
        edit.hidden = false;
        U.toast('소개를 저장했어요.', 'good');
      });
    },

    /* ───────── 일촌 ───────── */
    renderFamily() {
      const ul = document.getElementById('familyList');
      if (!ul) return;
      const items = CY.photos ? CY.photos.state.items : [];
      ul.innerHTML = D.family.map(name => {
        const count = items.filter(p => (p.tags || []).includes(name)).length;
        return '<li><button type="button" class="family-item" data-name="' + U.esc(name) + '">' +
          '<span class="fam-face" aria-hidden="true">' + U.esc(name.slice(0, 1)) + '</span>' +
          '<span class="fam-name">' + U.famHTML(name) + '</span>' +
          '<span class="fam-badge">일촌</span>' +
          '<span class="fam-count">' + count + '장</span>' +
          '</button></li>';
      }).join('');
      ul.querySelectorAll('.family-item').forEach(btn => {
        btn.addEventListener('click', () => {
          const name = btn.dataset.name;
          if (!CY.photos) return;
          CY.photos.state.filters.family = name;
          CY.photos.updateChips();
          CY.photos.render();
          this.switchTab('photo', true);
          ul.querySelectorAll('.family-item').forEach(x => x.classList.toggle('is-on', x === btn));
          U.toast(name + ' 태그가 붙은 사진 ' + CY.photos.state.visible.length + '장을 모았어요.');
        });
      });
    },

    /* ───────── 내 음악 추가 ───────── */
    bindMusicUpload() {
      const btn = document.getElementById('addMusicBtn');
      const input = document.getElementById('musicInput');
      if (!btn || !input) return;
      btn.addEventListener('click', () => input.click());
      input.addEventListener('change', async () => {
        const files = Array.from(input.files || []);
        input.value = '';
        if (!files.length) return;
        let ok = 0;
        for (const f of files) {
          if (!/^audio\//.test(f.type) && !/\.(mp3|m4a|wav|ogg|flac)$/i.test(f.name)) {
            U.toast(f.name + ' — 음악 파일이 아니에요.', 'bad');
            continue;
          }
          if (f.size > 60 * 1024 * 1024) {
            U.toast(f.name + ' — 60MB가 넘는 파일은 추가할 수 없어요.', 'bad');
            continue;
          }
          await CY.store.put('music', {
            id: U.uid('mus'),
            name: f.name.replace(/\.[^.]+$/, ''),
            type: f.type || 'audio/mpeg',
            size: f.size,
            blob: f,
            created: Date.now()
          });
          ok++;
        }
        if (!ok) return;
        const list = (await CY.store.all('music')).sort((a, b) => (a.created || 0) - (b.created || 0));
        CY.bgm.setUserTracks(list);
        U.toast(ok + '곡을 주크박스에 추가했어요.', 'good');
        const idx = CY.bgm.tracks.length - ok;
        CY.bgm.select(idx);
      });
    },

    /* ───────── 단축키 ───────── */
    bindShortcuts() {
      document.addEventListener('keydown', (e) => {
        if (CY.lock && !CY.lock.isUnlocked()) return;
        if (e.target.matches('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === 'm' || e.key === 'M') { CY.bgm.toggle(); }
      });
    },

    /* ───────── 자동재생(첫 상호작용) ───────── */
    bindAutoplay() {
      if (!CY.meta.get('autoplay')) return;
      if (CY.lock && !CY.lock.isUnlocked()) return;
      const once = async () => {
        document.removeEventListener('pointerdown', once);
        if (CY.lock && !CY.lock.isUnlocked()) return;
        if (!CY.bgm.playing) {
          try { await CY.bgm.play(); } catch (e) { /* noop */ }
        }
      };
      document.addEventListener('pointerdown', once, { once: true });
    }
  };

  CY.app = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => App.boot());
  } else {
    App.boot();
  }
})();
