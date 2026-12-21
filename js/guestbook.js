/* =========================================================
   guestbook.js — 추억 방명록 (다이어리)
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;
  const D = CY_DATA;
  const MOODS = ['😊', '🥰', '🌿', '🍂', '✈️', '🎉', '💗', '🙏'];
  const state = { entries: [], mood: '😊' };
  const el = {};

  const Guest = {
    state,

    async init() {
      ['guestForm', 'guestNameSelect', 'guestNameInput', 'guestMoodPicker', 'guestText',
        'guestChars', 'guestList', 'guestCount', 'guestEmpty'].forEach(id => { el[id] = document.getElementById(id); });

      el.guestNameSelect.innerHTML = D.family.map(n => '<option value="' + U.esc(n) + '">' + U.esc(U.famLabel(n)) + '</option>').join('') +
        '<option value="__custom">직접 입력</option>';
      el.guestNameSelect.value = D.family[0];

      el.guestMoodPicker.innerHTML = MOODS.map(m =>
        '<button type="button" data-mood="' + m + '"' + (m === state.mood ? ' class="is-on"' : '') + '>' + m + '</button>').join('');
      el.guestMoodPicker.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-mood]');
        if (!b) return;
        state.mood = b.dataset.mood;
        el.guestMoodPicker.querySelectorAll('button').forEach(x => x.classList.toggle('is-on', x === b));
      });

      el.guestNameSelect.addEventListener('change', () => {
        const custom = el.guestNameSelect.value === '__custom';
        el.guestNameInput.hidden = !custom;
        if (custom) el.guestNameInput.focus();
      });

      el.guestText.addEventListener('input', () => {
        el.guestChars.textContent = el.guestText.value.length + ' / 300';
      });

      el.guestForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.save();
      });

      await this.load();
      this.render();
    },

    async load() {
      state.entries = (await CY.store.all('guest')).sort((a, b) => (b.created || 0) - (a.created || 0));
    },

    async save() {
      const text = el.guestText.value.trim();
      let name = el.guestNameSelect.value;
      if (name === '__custom') name = el.guestNameInput.value.trim();
      if (!name) { U.toast('이름을 적어 주세요.', 'bad'); el.guestNameInput.focus(); return; }
      if (!text) { U.toast('한 줄이라도 남겨 주세요.', 'bad'); el.guestText.focus(); return; }
      await CY.store.put('guest', {
        id: U.uid('g'),
        name: name.slice(0, 12),
        mood: state.mood,
        text: text.slice(0, 300),
        created: Date.now()
      });
      el.guestText.value = '';
      el.guestChars.textContent = '0 / 300';
      await this.load();
      this.render();
      U.toast('방명록을 남겼어요. 고마워요!', 'good');
    },

    render() {
      el.guestCount.textContent = state.entries.length + '개의 글';
      el.guestEmpty.hidden = state.entries.length > 0;
      el.guestList.innerHTML = '';
      state.entries.forEach(g => {
        const li = document.createElement('li');
        li.className = 'guest-item';
        const initial = (g.name || '?').slice(0, 1);
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'g-del'; del.textContent = '✕';
        del.setAttribute('aria-label', g.name + ' 방명록 삭제');
        del.addEventListener('click', () => this.remove(g.id, g.name));
        li.innerHTML =
          '<span class="g-face">' + U.esc(initial) + '</span>' +
          '<div class="g-body">' +
          '  <div class="g-head"><span class="g-name">' + U.esc(U.famLabel(g.name)) + '</span>' +
          '    <span class="g-mood">' + U.esc(g.mood || '') + '</span>' +
          '    <span class="g-date">' + U.relDate(g.created) + '</span></div>' +
          '  <p class="g-text">' + U.esc(g.text) + '</p>' +
          '</div>';
        li.appendChild(del);
        el.guestList.appendChild(li);
      });
    },

    async remove(id, name) {
      if (!confirm(name + '님의 방명록을 지울까요?')) return;
      await CY.store.del('guest', id);
      await this.load();
      this.render();
      U.toast('방명록을 지웠어요.');
    }
  };

  CY.guest = Guest;
})();
