/* =========================================================
   library.js — 도서 · 자료실 (PDF · 텍스트/마크다운 · 메모 · 링크)
   ========================================================= */
(function () {
  'use strict';
  const U = CY.util;
  const CATS = ['도서', '가족 기록', '문서/자료'];
  const state = { docs: [], cat: 'all', q: '', seeded: false };
  const el = {};

  const KIND_META = {
    pdf: { ico: '📕', cls: 'pdf', label: 'PDF' },
    text: { ico: '📄', cls: 'text', label: '텍스트' },
    memo: { ico: '📝', cls: 'memo', label: '메모' },
    link: { ico: '🔗', cls: 'link', label: '링크' }
  };

  const Library = {
    state,

    async init() {
      ['docGrid', 'docCount', 'docChips', 'docSearch', 'docInput', 'uploadDocBtn',
        'addMemoBtn', 'addLinkBtn', 'docEmpty'].forEach(id => { el[id] = document.getElementById(id); });

      this.buildChips();
      this.bind();
      await this.load();
      await this.seedIfEmpty();
      this.render();
    },

    buildChips() {
      el.docChips.innerHTML = '';
      const mk = (value, label) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip' + (value === state.cat ? ' is-on' : '');
        b.dataset.value = value; b.textContent = label;
        b.addEventListener('click', () => {
          state.cat = value;
          el.docChips.querySelectorAll('.chip').forEach(x => x.classList.toggle('is-on', x === b));
          this.render();
        });
        return b;
      };
      el.docChips.appendChild(mk('all', '전체'));
      CATS.forEach(c => el.docChips.appendChild(mk(c, c)));
    },

    bind() {
      el.docSearch.addEventListener('input', U.debounce(() => { state.q = el.docSearch.value.trim().toLowerCase(); this.render(); }, 160));
      el.uploadDocBtn.addEventListener('click', () => el.docInput.click());
      el.docInput.addEventListener('change', () => {
        const files = Array.from(el.docInput.files || []);
        el.docInput.value = '';
        if (files.length) this.askUpload(files);
      });
      el.addMemoBtn.addEventListener('click', () => this.openMemo());
      el.addLinkBtn.addEventListener('click', () => this.openLink());
    },

    async load() {
      state.docs = (await CY.store.all('docs')).sort((a, b) => (b.created || 0) - (a.created || 0));
    },

    async seedIfEmpty() {
      if (state.docs.length) return;
      if (localStorage.getItem('cy_seeded_docs') === '1') return;
      await CY.store.put('docs', {
        id: 'doc-welcome',
        kind: 'memo',
        title: '처음 오신 분께 — 보물창고 사용법',
        category: '가족 기록',
        description: '사진·영상·자료·방명록을 어떻게 쓰는지 짧게 적어 두었어요.',
        body: [
          '# 보물창고 사용법',
          '',
          '이 홈페이지는 **가족만의 작은 서랍**입니다. 서버 없이 브라우저 안에서만 동작해요.',
          '',
          '## 사진첩',
          '- 기본으로 2011년부터 2026년까지 가족 사진 34장이 들어 있어요.',
          '- 오른쪽 위 **＋ 사진 올리기**로 내 사진을 더할 수 있고, 사진을 누르면 크게 보기 · 메모/태그 고치기가 됩니다.',
          '- **전자 액자**를 누르면 슬라이드쇼가 시작됩니다.',
          '',
          '## 동영상 & 편집실',
          '- 영상을 올리고 구간 자르기 · 필터 · 속도 · 자막을 넣어 **WebM 파일**로 내려받을 수 있어요.',
          '',
          '## 자료실 · 방명록',
          '- PDF·텍스트·메모·링크를 분류해 두고 바로 열람합니다.',
          '- 가족이 한 줄씩 마음을 남기는 방명록도 있어요.',
          '',
          '## 백업',
          '- 설정 탭에서 JSON으로 내보내면 다른 기기로 옮길 수 있어요.',
          '- 단, 올린 파일은 **이 브라우저에만** 저장됩니다. 브라우저 데이터를 지우면 함께 사라져요.'
        ].join('\n'),
        created: Date.now()
      });
      try { localStorage.setItem('cy_seeded_docs', '1'); } catch (e) { /* noop */ }
      await this.load();
    },

    filtered() {
      const q = state.q;
      return state.docs.filter(d => {
        if (state.cat !== 'all' && d.category !== state.cat) return false;
        if (!q) return true;
        return [d.title, d.description, d.category, d.body, d.fileName].join(' ').toLowerCase().includes(q);
      });
    },

    render() {
      const list = this.filtered();
      el.docCount.textContent = list.length + '개';
      el.docEmpty.hidden = list.length > 0;
      el.docGrid.innerHTML = '';
      list.forEach(d => {
        const km = KIND_META[d.kind] || KIND_META.memo;
        const card = document.createElement('div');
        card.className = 'doc-card';
        card.setAttribute('role', 'button');
        card.tabIndex = 0;
        card.innerHTML =
          '<span class="doc-ico ' + km.cls + '">' + km.ico + '</span>' +
          '<span class="doc-body">' +
          '  <span class="doc-title">' + U.esc(d.title) + '</span>' +
          '  <span class="doc-desc">' + U.esc(d.description || (d.kind === 'link' ? d.url : (d.body || '').slice(0, 90)) || '설명 없음') + '</span>' +
          '  <span class="doc-meta"><span class="doc-cat">' + U.esc(d.category || '문서/자료') + '</span>' +
          '    <span>' + km.label + '</span><span>' + U.fmtDate(new Date(d.created || Date.now()).toISOString().slice(0, 10)) + '</span></span>' +
          '</span>';
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'doc-del'; del.textContent = '✕';
        del.setAttribute('aria-label', d.title + ' 삭제');
        del.addEventListener('click', (e) => { e.stopPropagation(); this.remove(d.id); });
        card.appendChild(del);
        card.addEventListener('click', () => this.open(d.id));
        card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.open(d.id); } });
        el.docGrid.appendChild(card);
      });
    },

    /* ───────── 추가 ───────── */
    askUpload(files) {
      const body = '<div class="form-grid">' +
        '<p class="form-note">' + files.length + '개 파일을 올립니다: ' + files.map(f => U.esc(f.name)).join(', ') + '</p>' +
        '<label>분류<select id="docCat">' + CATS.map(c => '<option' + (c === '문서/자료' ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label>' +
        '<label>설명 (선택)<input id="docDesc" type="text" maxlength="80" placeholder="예: 2026 가족 여행 기록" /></label>' +
        '<p class="form-note">PDF는 화면 안에서, 텍스트·마크다운은 읽기 좋게 펼쳐 보여 드립니다. 파일은 이 브라우저에만 저장됩니다.</p>' +
        '</div>';
      CY.modal.open({
        title: '📚 자료 올리기', body,
        foot: '<button class="btn ghost" type="button" data-close="modal">취소</button><button class="btn primary" type="button" id="docSave">올리기</button>'
      });
      document.getElementById('docSave').addEventListener('click', async () => {
        const category = document.getElementById('docCat').value;
        const desc = document.getElementById('docDesc').value.trim();
        CY.modal.close();
        let ok = 0;
        for (const file of files) {
          const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
          const isText = /\.(txt|md|markdown)$/i.test(file.name) || /^text\//.test(file.type);
          if (!isPdf && !isText) { U.toast(file.name + ' — PDF·텍스트만 올릴 수 있어요.', 'bad'); continue; }
          const item = {
            id: U.uid('doc'),
            kind: isPdf ? 'pdf' : 'text',
            title: file.name.replace(/\.[^.]+$/, ''),
            category,
            description: desc || file.name,
            fileName: file.name,
            size: file.size,
            created: Date.now()
          };
          if (isText) {
            try { item.body = await file.text(); } catch (e) { item.body = ''; }
          } else {
            item.blob = file;
          }
          await CY.store.put('docs', item);
          ok++;
        }
        await this.load(); this.render();
        if (ok) U.toast(ok + '개 자료를 정리했어요.', 'good');
      });
    },

    openMemo() {
      const body = '<div class="form-grid">' +
        '<label>제목<input id="memoTitle" type="text" maxlength="60" placeholder="예: 2026년 가족 계획" /></label>' +
        '<label>분류<select id="memoCat">' + CATS.map(c => '<option' + (c === '가족 기록' ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label>' +
        '<label>내용<textarea id="memoBody" rows="7" maxlength="4000" placeholder="자유롭게 적어 주세요."></textarea></label>' +
        '</div>';
      CY.modal.open({
        title: '✏️ 메모 쓰기', body,
        foot: '<button class="btn ghost" type="button" data-close="modal">취소</button><button class="btn primary" type="button" id="memoSave">저장</button>'
      });
      document.getElementById('memoSave').addEventListener('click', async () => {
        const title = document.getElementById('memoTitle').value.trim();
        const text = document.getElementById('memoBody').value.trim();
        if (!title || !text) { U.toast('제목과 내용을 모두 적어 주세요.', 'bad'); return; }
        await CY.store.put('docs', {
          id: U.uid('doc'), kind: 'memo', title,
          category: document.getElementById('memoCat').value,
          description: text.slice(0, 80),
          body: text, created: Date.now()
        });
        CY.modal.close();
        await this.load(); this.render();
        U.toast('메모를 보관했어요.', 'good');
      });
    },

    openLink() {
      const body = '<div class="form-grid">' +
        '<label>제목<input id="linkTitle" type="text" maxlength="60" placeholder="예: 가족 여행 사진 원본 폴더" /></label>' +
        '<label>주소<input id="linkUrl" type="url" maxlength="400" placeholder="https://" /></label>' +
        '<label>분류<select id="linkCat">' + CATS.map(c => '<option' + (c === '문서/자료' ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label>' +
        '<label>설명 (선택)<input id="linkDesc" type="text" maxlength="80" /></label>' +
        '</div>';
      CY.modal.open({
        title: '🔗 링크 추가', body,
        foot: '<button class="btn ghost" type="button" data-close="modal">취소</button><button class="btn primary" type="button" id="linkSave">저장</button>'
      });
      document.getElementById('linkSave').addEventListener('click', async () => {
        const title = document.getElementById('linkTitle').value.trim();
        let url = document.getElementById('linkUrl').value.trim();
        if (!title || !url) { U.toast('제목과 주소를 적어 주세요.', 'bad'); return; }
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        await CY.store.put('docs', {
          id: U.uid('doc'), kind: 'link', title, url,
          category: document.getElementById('linkCat').value,
          description: document.getElementById('linkDesc').value.trim(),
          created: Date.now()
        });
        CY.modal.close();
        await this.load(); this.render();
        U.toast('링크를 저장했어요.', 'good');
      });
    },

    /* ───────── 열람 ───────── */
    async open(id) {
      const d = state.docs.find(x => x.id === id);
      if (!d) return;
      if (!d._url && d.blob) d._url = URL.createObjectURL(d.blob);
      let bodyHTML = '';
      if (d.kind === 'pdf') {
        bodyHTML = '<div class="reader">' +
          '<div class="reader-meta"><span class="doc-cat">' + U.esc(d.category) + '</span><span>' + U.fmtBytes(d.size) + '</span><span>' + U.esc(d.fileName || '') + '</span></div>' +
          '<iframe id="pdfFrame" src="' + d._url + '" title="' + U.esc(d.title) + '"></iframe>' +
          '<p class="form-note">화면에 보이지 않으면 아래 버튼으로 새 창에서 열거나 내려받아 주세요.</p>' +
          '</div>';
      } else if (d.kind === 'link') {
        bodyHTML = '<div class="reader"><div class="reader-meta"><span class="doc-cat">' + U.esc(d.category) + '</span><span>링크</span></div>' +
          '<p style="font-size:12px;word-break:break-all"><a href="' + U.esc(d.url) + '" target="_blank" rel="noopener noreferrer">' + U.esc(d.url) + '</a></p>' +
          (d.description ? '<p class="form-note">' + U.esc(d.description) + '</p>' : '') + '</div>';
      } else if (d.kind === 'memo') {
        bodyHTML = '<div class="reader"><div class="reader-meta"><span class="doc-cat">' + U.esc(d.category) + '</span><span>' + U.fmtDate(new Date(d.created).toISOString().slice(0, 10)) + '</span></div>' +
          '<div class="md">' + renderText(d.body || '', true) + '</div></div>';
      } else {
        const isMd = /\.(md|markdown)$/i.test(d.fileName || '');
        bodyHTML = '<div class="reader"><div class="reader-meta"><span class="doc-cat">' + U.esc(d.category) + '</span><span>' + U.fmtBytes(d.size) + '</span></div>' +
          (isMd ? '<div class="md">' + renderText(d.body || '', true) + '</div>'
                : '<pre>' + U.esc(d.body || '') + '</pre>') + '</div>';
      }

      let foot = '<button class="btn ghost" type="button" data-close="modal">닫기</button>';
      if (d.kind === 'pdf') {
        foot = '<button class="btn ghost" type="button" id="pdfOpen">새 창에서 열기</button>' +
          '<button class="btn ghost" type="button" id="pdfDown">⬇ 내려받기</button>' + foot;
      } else if (d.kind === 'memo' || d.kind === 'text') {
        foot = '<button class="btn ghost" type="button" id="txtDown">⬇ 텍스트로 내려받기</button>' + foot;
      } else if (d.kind === 'link') {
        foot = '<a class="btn primary" href="' + U.esc(d.url) + '" target="_blank" rel="noopener noreferrer">사이트 열기 ↗</a>' + foot;
      }
      foot += '<button class="btn ghost danger" type="button" id="docDelete">삭제</button>';

      CY.modal.open({ title: '📖 ' + d.title, body: bodyHTML, foot });

      const pdfOpen = document.getElementById('pdfOpen');
      if (pdfOpen) pdfOpen.addEventListener('click', () => window.open(d._url, '_blank', 'noopener'));
      const pdfDown = document.getElementById('pdfDown');
      if (pdfDown) pdfDown.addEventListener('click', () => U.download(d.blob, d.fileName || d.title + '.pdf'));
      const txtDown = document.getElementById('txtDown');
      if (txtDown) txtDown.addEventListener('click', () => U.download(new Blob([d.body || ''], { type: 'text/plain;charset=utf-8' }), (d.title || 'memo') + '.txt'));
      document.getElementById('docDelete').addEventListener('click', () => { CY.modal.close(); this.remove(d.id); });
    },

    async remove(id) {
      const d = state.docs.find(x => x.id === id);
      if (!d) return;
      if (!confirm('"' + d.title + '" 자료를 지울까요?')) return;
      if (d._url) URL.revokeObjectURL(d._url);
      await CY.store.del('docs', id);
      await this.load(); this.render();
      U.toast('자료를 지웠어요.');
    }
  };

  /* 아주 작은 마크다운 렌더러 (안전: 먼저 escape) */
  function renderText(text, lightMd) {
    if (!lightMd) return U.esc(text);
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    let out = '', inList = false, inQuote = false, inCode = false, codeBuf = [];
    const inline = (s) => U.esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    const closeList = () => { if (inList) { out += '</ul>'; inList = false; } };
    const closeQuote = () => { if (inQuote) { out += '</blockquote>'; inQuote = false; } };
    lines.forEach(line => {
      if (/^```/.test(line.trim())) {
        if (inCode) { out += '<pre style="white-space:pre-wrap;font-family:var(--mono);font-size:11px;background:var(--cream-2);padding:8px;border-radius:6px;margin:0 0 8px">' + U.esc(codeBuf.join('\n')) + '</pre>'; codeBuf = []; inCode = false; }
        else { closeList(); closeQuote(); inCode = true; }
        return;
      }
      if (inCode) { codeBuf.push(line); return; }
      if (/^\s*$/.test(line)) { closeList(); closeQuote(); return; }
      let m;
      if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
        closeList(); closeQuote();
        const lv = m[1].length;
        out += '<h' + lv + '>' + inline(m[2]) + '</h' + lv + '>';
      } else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) {
        closeQuote();
        if (!inList) { out += '<ul>'; inList = true; }
        out += '<li>' + inline(m[1]) + '</li>';
      } else if ((m = /^\s*>\s?(.*)$/.exec(line))) {
        closeList();
        if (!inQuote) { out += '<blockquote>'; inQuote = true; }
        out += inline(m[1]) + '<br />';
      } else {
        closeList(); closeQuote();
        out += '<p>' + inline(line) + '</p>';
      }
    });
    closeList(); closeQuote();
    if (inCode) out += '<pre>' + U.esc(codeBuf.join('\n')) + '</pre>';
    return out;
  }

  CY.library = Library;
})();
