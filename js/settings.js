/* =========================================================
   settings.js — 백업(내보내기/불러오기) · 저장 현황 · 보기 설정
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;
  const Store = CY.store;
  const state = { busy: false };
  const el = {};

  const LABELS = {
    photos: '사진', videos: '영상', music: '음악', docs: '자료', guest: '방명록', presets: '프리셋'
  };

  const Settings = {
    async init() {
      ['storageList', 'storageMeter', 'storageNote', 'exportMedia', 'exportBtn', 'exportStatus',
        'importInput', 'importStatus', 'optAutoplay', 'optSlide', 'optSlideOut', 'resetBtn',
        'restoreHiddenBtn', 'hiddenPhotosNote', 'restoreHiddenVideosBtn', 'hiddenVideosNote'
      ].forEach(id => { el[id] = document.getElementById(id); });

      el.exportBtn.addEventListener('click', () => this.exportAll());
      el.importInput.addEventListener('change', () => {
        const f = el.importInput.files && el.importInput.files[0];
        el.importInput.value = '';
        if (f) this.importFile(f);
      });
      el.optAutoplay.checked = !!CY.meta.get('autoplay');
      el.optAutoplay.addEventListener('change', () => CY.meta.set('autoplay', el.optAutoplay.checked));
      el.optSlide.value = String(CY.meta.get('slideInterval') || 5);
      el.optSlideOut.textContent = el.optSlide.value + '초';
      el.optSlide.addEventListener('input', () => {
        el.optSlideOut.textContent = el.optSlide.value + '초';
        CY.meta.set('slideInterval', Number(el.optSlide.value));
        if (CY.photos) {
          CY.photos.state.frame.interval = Number(el.optSlide.value);
          document.querySelectorAll('.f-int').forEach(b => b.classList.toggle('is-on', Number(b.dataset.sec) === Number(el.optSlide.value)));
        }
      });
      el.resetBtn.addEventListener('click', () => this.reset());
      if (el.restoreHiddenBtn) el.restoreHiddenBtn.addEventListener('click', () => this.restoreHidden());
      if (el.restoreHiddenVideosBtn) el.restoreHiddenVideosBtn.addEventListener('click', () => this.restoreHiddenVideos());

      await this.refresh();
      if (navigator.storage && navigator.storage.addEventListener) {
        try { navigator.storage.addEventListener('quotaexceeded', () => U.toast('브라우저 저장 공간이 가득 찼어요.', 'bad')); } catch (e) { /* noop */ }
      }
    },

    async bytesOf(name) {
      const items = await Store.all(name);
      let bytes = 0;
      items.forEach(it => {
        Object.keys(it).forEach(k => {
          const v = it[k];
          if (U.isBlobish(v)) bytes += v.size || 0;
          else if (typeof v === 'string') bytes += v.length;
        });
      });
      return { count: items.length, bytes };
    },

    async refresh() {
      /* 사진첩 용량 표시와 같은 계산(Store.estimate)을 써서 두 화면의 숫자가 일치합니다 */
      const est = await Store.estimate();
      const rows = [];
      for (const name of CY.STORES) {
        const r = (est.stores && est.stores[name]) || { count: 0, bytes: 0 };
        rows.push('<li><span>' + LABELS[name] + '</span><b>' + r.count + '개 · ' + U.fmtBytes(r.bytes) + '</b></li>');
      }
      el.storageList.innerHTML = rows.join('');

      const usage = est.usage, quota = est.quota;
      const pct = quota ? Math.min(100, usage / quota * 100) : 0;
      el.storageMeter.style.width = (quota ? Math.max(1.5, pct) : 8) + '%';
      const photosCount = (est.stores && est.stores.photos ? est.stores.photos.count : 0);
      const videosCount = (est.stores && est.stores.videos ? est.stores.videos.count : 0);
      /* 라이트박스에서 가린 서버 기본 사진 수 — 복구 버튼과 안내 */
      const hiddenN = (CY.meta && CY.meta.hiddenBuiltinCount) ? CY.meta.hiddenBuiltinCount() : 0;
      if (el.restoreHiddenBtn) {
        el.restoreHiddenBtn.textContent = '가린 기본 사진 ' + hiddenN + '장 모두 복구';
        el.restoreHiddenBtn.disabled = hiddenN === 0;
      }
      if (el.hiddenPhotosNote) {
        el.hiddenPhotosNote.textContent = hiddenN
          ? '가린 기본 사진 ' + hiddenN + '장이 사진첩·검색·전자 액자에서 빠져 있어요. 가린 사진 ID는 백업 JSON에도 함께 담습니다.'
          : '가린 기본 사진이 없어요.';
      }
      /* 동영상 보관함에서 가린 서버 기본 동영상 수 — 복구 버튼과 안내 */
      const hiddenVN = (CY.meta && CY.meta.hiddenBuiltinVideoCount) ? CY.meta.hiddenBuiltinVideoCount() : 0;
      if (el.restoreHiddenVideosBtn) {
        el.restoreHiddenVideosBtn.textContent = '가린 기본 동영상 ' + hiddenVN + '편 모두 복구';
        el.restoreHiddenVideosBtn.disabled = hiddenVN === 0;
      }
      if (el.hiddenVideosNote) {
        el.hiddenVideosNote.textContent = hiddenVN
          ? '가린 기본 동영상 ' + hiddenVN + '편이 동영상 보관함에서 빠져 있어요. 가린 동영상 ID는 백업 JSON에도 함께 담습니다.'
          : '가린 기본 동영상이 없어요.';
      }

      el.storageNote.innerHTML = Store.mode === 'idb'
        ? 'IndexedDB 사용 중 · 전체 ' + U.fmtBytes(usage) + (quota ? ' / ' + U.fmtBytes(quota) + ' (' + pct.toFixed(1) + '%)' : '') +
          '<br />사진 ' + photosCount + '장, 영상 ' + videosCount + '개를 포함해 ' + est.totalItems + '개 항목.'
        : '⚠️ IndexedDB를 쓸 수 없어 <b>메모리 저장</b>으로 동작 중입니다. 새로고침하면 올린 파일이 사라질 수 있어요.<br />파일을 <code>file://</code>로 열지 말고 <code>python3 -m http.server</code>나 정적 호스팅으로 열어 주세요.';
    },

    /* ───────── 내보내기 ───────── */
    async exportAll() {
      if (state.busy) return;
      state.busy = true;
      el.exportBtn.disabled = true;
      el.exportStatus.textContent = '백업을 준비하는 중…';
      const withMedia = el.exportMedia.checked;

      const data = { app: 'nadia-cyworld', version: 1, exportedAt: new Date().toISOString(), meta: CY.meta.raw(), stores: {} };

      let mediaBytes = 0;
      for (const name of CY.STORES) {
        const items = await Store.all(name);
        data.stores[name] = [];
        for (const it of items) {
          const clone = {};
          for (const k of Object.keys(it)) {
            const v = it[k];
            if (U.isBlobish(v)) {
              mediaBytes += v.size || 0;
              if (withMedia) {
                try { clone[k] = { __blob: true, type: v.type, data: await U.blobToDataURL(v) }; }
                catch (e) { clone[k] = null; }
              } else {
                clone[k] = { __blobOmitted: true, type: v.type, size: v.size };
              }
            } else {
              clone[k] = v;
            }
          }
          data.stores[name].push(clone);
        }
        el.exportStatus.textContent = name + ' 정리 중…';
      }

      if (withMedia && mediaBytes > 250 * 1024 * 1024) {
        const go = confirm('포함할 파일이 ' + U.fmtBytes(mediaBytes) + '입니다. 백업 파일이 매우 커지고 시간이 걸릴 수 있어요. 계속할까요?');
        if (!go) {
          state.busy = false; el.exportBtn.disabled = false;
          el.exportStatus.textContent = '취소했어요. 파일 포함을 끄고 다시 시도해도 됩니다.';
          return;
        }
      }

      let json;
      try { json = JSON.stringify(data, null, 2); }
      catch (e) {
        state.busy = false; el.exportBtn.disabled = false;
        el.exportStatus.textContent = '백업을 만들 수 없어요(용량 초과). 파일 포함을 끄고 다시 시도해 주세요.';
        return;
      }
      const blob = new Blob([json], { type: 'application/json' });
      const d = new Date();
      const name = 'nadia-treasure-backup-' + d.getFullYear() + U.pad(d.getMonth() + 1) + U.pad(d.getDate()) + '-' + U.pad(d.getHours()) + U.pad(d.getMinutes()) + '.json';
      U.download(blob, name);
      el.exportStatus.textContent = '⬇ ' + name + ' · ' + U.fmtBytes(blob.size) + ' 저장 완료';
      state.busy = false;
      el.exportBtn.disabled = false;
      U.toast('백업 파일을 만들었어요.', 'good');
      this.refresh();
    },

    /* ───────── 불러오기 ───────── */
    async importFile(file) {
      let data;
      try {
        const text = await file.text();
        data = JSON.parse(text);
      } catch (e) {
        el.importStatus.textContent = 'JSON 파일을 읽을 수 없어요.';
        U.toast('백업 파일이 아니에요.', 'bad');
        return;
      }
      if (!data || !data.stores || (data.app && data.app !== 'nadia-cyworld')) {
        el.importStatus.textContent = '보물창고 백업 파일이 아니에요.';
        U.toast('인식할 수 없는 백업 파일이에요.', 'bad');
        return;
      }
      const counts = Object.keys(data.stores).map(k => (data.stores[k] || []).length + ' ' + (LABELS[k] || k)).join(' · ');
      const body = '<div class="form-grid">' +
        '<p class="form-note">내보낸 시각: ' + U.esc(data.exportedAt ? new Date(data.exportedAt).toLocaleString('ko-KR') : '알 수 없음') + '</p>' +
        '<p class="form-note">담긴 항목: ' + U.esc(counts) + '</p>' +
        '<p class="form-note"><b>합치기</b>는 같은 항목만 덮어쓰고, <b>새로 시작</b>은 지금 데이터를 모두 지운 뒤 복원합니다.</p>' +
        '</div>';
      CY.modal.open({
        title: '⬆ 백업 불러오기', body,
        foot: '<button class="btn ghost" type="button" data-close="modal">취소</button>' +
          '<button class="btn ghost danger" type="button" id="impReplace">새로 시작</button>' +
          '<button class="btn primary" type="button" id="impMerge">합치기</button>'
      });
      document.getElementById('impMerge').addEventListener('click', () => { CY.modal.close(); this.restore(data, false); });
      document.getElementById('impReplace').addEventListener('click', () => {
        if (!confirm('지금 이 브라우저의 추가 데이터를 모두 지우고 백업으로 바꿉니다. 계속할까요?')) return;
        CY.modal.close(); this.restore(data, true);
      });
    },

    async restore(data, replace) {
      el.importStatus.textContent = '복원하는 중…';
      try {
        for (const name of CY.STORES) {
          const items = data.stores[name] || [];
          if (replace) await Store.clear(name);
          for (const raw of items) {
            const item = {};
            for (const k of Object.keys(raw)) {
              const v = raw[k];
              if (v && v.__blob && v.data) {
                try { item[k] = U.dataURLToBlob(v.data); } catch (e) { /* 건너뜀 */ }
              } else if (v && v.__blobOmitted) {
                /* 파일 없이 내보낸 백업: 해당 파일은 복원하지 않음 */
              } else {
                item[k] = v;
              }
            }
            await Store.put(name, item);
          }
        }
        CY.meta.restore(data.meta);
        await this.reloadModules();
        if (CY.app && CY.app.renderFamily) { try { CY.app.renderFamily(); } catch (e) { /* noop */ } }
        if (CY.lock && CY.lock.updateStats) { try { CY.lock.updateStats(); } catch (e) { /* noop */ } }
        el.importStatus.textContent = '복원 완료 · ' + new Date().toLocaleTimeString('ko-KR');
        U.toast('백업을 복원했어요.', 'good');
        this.refresh();
      } catch (e) {
        console.error(e);
        el.importStatus.textContent = '복원 중 문제가 생겼어요: ' + e.message;
        U.toast('복원에 실패했어요.', 'bad');
      }
    },

    async reloadModules() {
      if (CY.photos) { await CY.photos.load(); CY.photos.render(); }
      if (CY.video) { await CY.video.load(); }
      if (CY.library) { await CY.library.load(); CY.library.render(); }
      if (CY.guest) { await CY.guest.load(); CY.guest.render(); }
      if (CY.bgm) { CY.bgm.setUserTracks((await Store.all('music')).sort((a, b) => a.created - b.created)); }
      if (CY.video && CY.video.renderPresets) await CY.video.renderPresets();
    },

    /* 라이트박스에서 가린 서버 기본 사진을 모두 사진첩으로 되돌리기 */
    async restoreHidden() {
      const n = (CY.meta && CY.meta.hiddenBuiltinCount) ? CY.meta.hiddenBuiltinCount() : 0;
      if (!n) { U.toast('복구할 가린 기본 사진이 없어요.'); return; }
      if (!confirm('가린 기본 사진 ' + n + '장을 모두 사진첩으로 되돌릴까요?')) return;
      const restored = CY.meta.restoreBuiltin();
      if (CY.photos) { try { await CY.photos.load(); } catch (e) { console.warn('사진첩 갱신 실패', e); } }
      if (CY.app && CY.app.renderFamily) { try { CY.app.renderFamily(); } catch (e) { /* noop */ } }
      if (CY.lock && CY.lock.updateStats) { try { CY.lock.updateStats(); } catch (e) { /* noop */ } }
      await this.refresh();
      U.toast('가린 기본 사진 ' + restored + '장을 모두 복구했어요.', 'good');
    },

    /* 동영상 보관함에서 가린 서버 기본 동영상을 모두 보관함으로 되돌리기 */
    async restoreHiddenVideos() {
      const n = (CY.meta && CY.meta.hiddenBuiltinVideoCount) ? CY.meta.hiddenBuiltinVideoCount() : 0;
      if (!n) { U.toast('복구할 가린 기본 동영상이 없어요.'); return; }
      if (!confirm('가린 기본 동영상 ' + n + '편을 모두 동영상 보관함으로 되돌릴까요?')) return;
      const restored = CY.meta.restoreBuiltinVideos();
      if (CY.video) {
        try { await CY.video.load(); CY.video.renderList(); CY.video.paintUI(); CY.video.paintClip(); }
        catch (e) { console.warn('동영상 보관함 갱신 실패', e); }
      }
      if (CY.lock && CY.lock.updateStats) { try { CY.lock.updateStats(); } catch (e) { /* noop */ } }
      await this.refresh();
      U.toast('가린 기본 동영상 ' + restored + '편을 모두 복구했어요.', 'good');
    },

    async reset() {
      if (!confirm('이 브라우저에 저장한 사진·영상·음악·자료·방명록·프리셋을 모두 지울까요? 되돌릴 수 없습니다.')) return;
      if (!confirm('마지막 확인입니다. 지우기 전에 백업을 만들어 두셨나요?')) return;
      for (const name of CY.STORES) await Store.clear(name);
      CY.meta.reset();
      U.toast('추가 데이터를 모두 비웠어요. 새로 불러옵니다…');
      setTimeout(() => location.reload(), 700);
    }
  };

  CY.settings = Settings;
})();
