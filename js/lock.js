/* =========================================================
   lock.js — 싸이월드 대문 스타일 잠금 화면 + 암호화 사진 잠금 해제
   · 입장 코드는 사진 암호화 키(AES-GCM-256)를 푸는 열쇠입니다.
     (자세한 내용은 vault.js — PBKDF2-SHA256 + salt)
   · 코드가 맞으면 브라우저에서만 사진을 복호화해 보여 주고,
     헤더의 🔒 잠금을 누르면 복호화한 사진과 키를 모두 메모리에서 해제합니다.
   · 잠금 해제 상태는 탭을 열어 둔 동안(sessionStorage의 세션 키)만 유지됩니다.
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;

  const Lock = {
    el: {},
    attempts: 0,
    locked: true,
    busy: false,

    init() {
      const ids = ['lockScreen', 'lockForm', 'lockInput', 'lockShow', 'lockError', 'lockHint', 'lockNow', 'lockTitle'];
      ids.forEach(id => { this.el[id] = document.getElementById(id); });
      this.screen = this.el.lockScreen;
      this.input = this.el.lockInput;

      this.el.lockForm.addEventListener('submit', (e) => { e.preventDefault(); this.tryUnlock(); });
      this.el.lockShow.addEventListener('click', () => {
        const show = this.input.type === 'password';
        this.input.type = show ? 'text' : 'password';
        this.el.lockShow.setAttribute('aria-pressed', String(show));
        this.el.lockShow.setAttribute('aria-label', show ? '코드 숨기기' : '코드 보기');
        this.input.focus();
      });
      this.input.addEventListener('input', () => {
        this.el.lockError.textContent = '';
        this.screen.classList.remove('is-error');
      });
      this.el.lockNow.addEventListener('click', () => this.lock());
      document.addEventListener('keydown', (e) => {
        if (this.screen.hidden) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
        if (e.key === 'Tab') this.trapFocus(e);
      }, true);
      document.addEventListener('keydown', (e) => {
        if (!this.screen.hidden) return;
        if ((e.key === 'l' || e.key === 'L') && !e.target.matches('input,textarea,select')) this.lock();
      });

      this.updateHint();
      this.updateStats();

      /* 이 탭에서 이미 잠금을 해제한 적이 있으면 세션 키로 조용히 복원 */
      if (CY.vault && CY.vault.hasSession()) {
        this.show();
        this.screen.style.visibility = 'hidden';
        this.restoreSession();
      } else {
        this.show();
      }
    },

    async restoreSession() {
      try {
        const ok = await CY.vault.restore();
        if (ok) {
          this.applyUnlocked();
          this.refreshContents();
          return;
        }
      } catch (e) { /* 아래에서 잠금 화면 표시 */ }
      this.screen.style.visibility = '';
      this.show();
    },

    /* ── 상태 ── */
    isUnlocked() { return !this.locked; },

    /* ── 화면 ── */
    show() {
      this.locked = true;
      this.screen.hidden = false;
      this.screen.style.visibility = '';
      document.documentElement.classList.add('cy-locked');
      document.documentElement.classList.remove('cy-unlocked');
      document.body.style.overflow = 'hidden';
      const page = document.querySelector('.page');
      if (page) { try { page.inert = true; } catch (e) { /* noop */ } page.setAttribute('aria-hidden', 'true'); }
      this.input.value = '';
      this.input.type = 'password';
      this.el.lockError.textContent = '';
      this.updateHint();
      this.updateStats();
      setTimeout(() => this.input.focus(), 60);
    },

    hide() {
      this.screen.hidden = true;
      document.documentElement.classList.remove('cy-locked');
      document.documentElement.classList.add('cy-unlocked');
      document.body.style.overflow = '';
      const page = document.querySelector('.page');
      if (page) { try { page.inert = false; } catch (e) { /* noop */ } page.removeAttribute('aria-hidden'); }
    },

    applyUnlocked() {
      this.locked = false;
      this.hide();
    },

    /* 복호화한 사진 URL로 화면 다시 그리기 */
    refreshContents() {
      if (CY.photos) {
        try { CY.photos.rebuild(); CY.photos.render(); } catch (e) { console.warn('[보물창고] 사진첩 갱신 실패', e); }
      }
      if (CY.video && CY.video.refreshBuiltin) {
        try { CY.video.refreshBuiltin(); } catch (e) { console.warn('[보물창고] 동영상 보관함 갱신 실패', e); }
      }
      if (CY.app && CY.app.renderFamily) {
        try { CY.app.renderFamily(); } catch (e) { /* noop */ }
      }
      this.updateStats();
    },

    unlock() {
      this.applyUnlocked();
      U.toast('어서 오세요, 보물창고의 문이 열렸어요.', 'good');
    },

    lock() {
      if (this.locked) return;
      if (CY.photos) {
        if (!document.getElementById('lightbox').hidden) CY.photos.closeLightbox();
        if (!document.getElementById('frameMode').hidden) CY.photos.closeFrame();
      }
      if (CY.modal) CY.modal.close();
      if (CY.bgm && CY.bgm.playing) CY.bgm.pause();
      if (CY.vault) CY.vault.lock();
      this.show();
      if (CY.photos) {
        try { CY.photos.rebuild(); CY.photos.render(); } catch (e) { /* noop */ }
      }
      if (CY.video && CY.video.onVaultLock) {
        try { CY.video.onVaultLock(); } catch (e) { /* noop */ }
      }
      U.toast('미니홈피를 잠갔어요. 🔒');
    },

    async tryUnlock() {
      if (this.busy) return;
      const code = this.input.value;
      if (!code.trim()) {
        this.fail('입장 코드를 입력해 주세요.');
        return;
      }
      if (!CY.vault) {
        this.fail('암호화 모듈을 불러오지 못했어요. 페이지를 새로고침해 주세요.');
        return;
      }
      this.busy = true;
      const btn = this.screen.querySelector('.lock-enter');
      const origHTML = btn ? btn.innerHTML : '';
      if (btn) { btn.disabled = true; btn.textContent = '암호 확인 중…'; }
      this.el.lockError.textContent = '';
      this.screen.classList.remove('is-error');
      CY.vault.onProgress = (done, total) => {
        if (btn) btn.textContent = '사진 여는 중… ' + done + '/' + total;
      };
      try {
        await CY.vault.unlock(code);
        CY.vault.onProgress = null;
        this.attempts = 0;
        this.el.lockError.textContent = '';
        this.screen.classList.remove('is-error');
        this.unlock();
        this.refreshContents();
        if (CY.app && CY.app.currentTab) CY.app.switchTab(CY.app.currentTab, false);
      } catch (e) {
        CY.vault.onProgress = null;
        if (e && e.code === 'WRONG_CODE') {
          this.attempts++;
          this.fail(this.attempts >= 3
            ? '입장 코드가 맞지 않아요. (3회 이상 실패 · 코드가 생각나지 않으면 가족에게 다시 물어보세요)'
            : '입장 코드가 맞지 않아요. 다시 확인해 주세요.');
          this.input.select();
        } else {
          this.fail((e && e.message) || '암호를 여는 중 문제가 생겼어요.');
        }
      } finally {
        this.busy = false;
        if (btn) { btn.disabled = false; btn.innerHTML = origHTML; }
      }
    },

    fail(msg) {
      this.el.lockError.textContent = msg;
      this.screen.classList.remove('is-error');
      void this.screen.offsetWidth;
      this.screen.classList.add('is-error');
    },

    trapFocus(e) {
      const focusables = this.screen.querySelectorAll('input, button, [href], select, textarea, [tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    },

    updateHint() {
      const hint = this.el.lockHint || document.getElementById('lockHint');
      if (!hint) return;
      hint.textContent = '가족에게 안내받은 입장 코드를 입력해 주세요.';
    },

    updateStats() {
      const foot = document.querySelector('.lock-foot');
      if (!foot) return;
      const photos = (CY.photos && CY.photos.state && CY.photos.state.items.length) || 3179;
      const videoTotal = ((window.CY_DATA && CY_DATA.videos) || []).length || 199;
      const hiddenV = (CY.meta && CY.meta.hiddenBuiltinVideoCount) ? CY.meta.hiddenBuiltinVideoCount() : 0;
      const videos = (CY.video && CY.video.state && CY.video.state.videos)
        ? CY.video.state.videos.length
        : Math.max(0, videoTotal - hiddenV);
      foot.innerHTML = '<span>일촌 <b>5</b>명</span><span>사진 <b>' + photos + '</b>장</span><span>영상 <b>' + videos + '</b>편</span><span>1999–2026</span>';
    }
  };

  CY.lock = Lock;

  /* DOM 준비 즉시 실행 (스크립트는 body 끝) */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => Lock.init());
  else Lock.init();
})();
