// Screen logic. In the built page this runs after the library modules, whose
// functions (openHwpx, saveHwpx, editedName, readHwp) are in scope.
{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Checkbox symbols get U+FE0E (text presentation) for display only, never in the data.
  const CK = /[□■☐☑☒○●◯▢▣]/g;
  const showText = (s) => esc(s).replace(CK, (c) => `<span class="ck">${c}\uFE0E</span>`);
  const withVs = (s) => s.replace(CK, (c) => `${c}\uFE0E`);
  const noVs = (s) => s.replace(/\uFE0E/g, '');

  let savedEdits = new Map();
  const state = { doc: null, name: '', kind: null, edits: new Map(), items: new Map(), order: [], sel: null, styles: null, images: new Map(), view: 'ed' };


  function notice(text, ok = false) {
    const n = $('notice');
    n.textContent = text;
    n.className = ok ? 'notice ok' : 'notice';
    n.hidden = !text;
  }

  // ---- rendering ----
  function renderBlocks(blocks, ctx) {
    return blocks.map((b) => {
      if (b.kind === 'para') {
        ctx.n++;
        const where = ctx.cell ? `${ctx.cell} · ${ctx.n}번째 줄` : ctx.box ? `글상자 ${ctx.box} · ${ctx.n}번째 줄` : `본문 ${ctx.n}번째 문단`;
        state.items.set(b.id, { ...b, where });
        state.order.push(b.id);
        const cls = ['p', b.editable ? '' : 'ro', b.text === '' ? 'blank' : ''].join(' ');
        return `<button type="button" class="${cls}" data-id="${esc(b.id)}">${showText(b.text)}</button>`;
      }
      if (b.kind === 'table') {
        ctx.tables++;
        const tn = ctx.tables;
        const cols = Math.max(b.cols, ...b.cells.map((c) => c.col + c.colSpan), 1);
        const cells = b.cells.map((c) => {
          const inner = renderBlocks(c.paras, { ...ctx, n: 0, cell: `표 ${tn} · ${c.row + 1}행 ${c.col + 1}열` });
          return `<div style="grid-row:${c.row + 1} / span ${c.rowSpan};grid-column:${c.col + 1} / span ${c.colSpan}">${inner}</div>`;
        }).join('');
        return `<p class="tag">표 ${tn}</p><div class="tbl" style="grid-template-columns:repeat(${cols},minmax(72px,1fr))">${cells}</div>`;
      }
      ctx.boxes++;
      return `<div class="box">${renderBlocks(b.paras, { ...ctx, n: 0, box: ctx.boxes })}</div>`;
    }).join('');
  }

  function showDoc(html) {
    $('intro').hidden = true;
    $('doc').hidden = false;
    $('panel').hidden = false;
    $('main').className = 'open';
    $('views').hidden = state.kind !== 'hwpx';
    setView('ed');
    $('doc').innerHTML = html;
    $('doc').scrollTop = 0;
    $('fname').textContent = state.name;
    updateCount();
    const first = state.order.find((id) => state.items.get(id).editable) ?? state.order[0];
    select(first ?? null, false);
  }

  function updateCount() {
    const n = state.edits.size;
    $('count').hidden = n === 0;
    $('count').textContent = `${n}곳 고침`;
    $('save').disabled = state.kind !== 'hwpx' || n === 0;
  }

  // ---- selection & editing ----
  function select(id, focus = true) {
    document.querySelector('.p.on')?.classList.remove('on');
    state.sel = id;
    const ed = $('ed');
    if (!id) {
      $('where').textContent = '고칠 수 있는 글자가 없어요';
      ed.value = '';
      ed.readOnly = true;
      return;
    }
    const item = state.items.get(id);
    const el = elFor(id);
    el?.classList.add('on');
    el?.scrollIntoView({ block: 'nearest' });
    $('where').textContent = item.where;
    const ro = state.kind !== 'hwpx' || !item.editable;
    const canCheck = state.kind === 'hwpx' && item.checks;
    $('why').hidden = !(ro || item.mixed);
    $('why').textContent = state.kind === 'hwp'
      ? 'HWP 파일은 읽기만 할 수 있어요. 글자를 길게 눌러 복사할 수 있어요.'
      : !item.editable ? item.reason
        : '이 문단은 글자마다 서식이 달라요. 고치면 서식이 첫 부분 하나로 합쳐질 수 있어요.';
    ed.readOnly = ro;
    ed.value = withVs(state.edits.get(id) ?? item.text);
    renderChecks();
    $('orig').textContent = item.text || '(빈 줄)';
    $('origWrap').hidden = ro;
    $('tab').disabled = ro;
    $('revert').disabled = ro && !canCheck;
    if (focus && !ro) ed.focus({ preventScroll: true });
  }

  function elFor(id) {
    return $('doc').querySelector(`[data-id="${CSS.escape(id)}"]`);
  }

  function setText(id, text) {
    const item = state.items.get(id);
    if (text === item.text) state.edits.delete(id);
    else state.edits.set(id, text);
    const el = elFor(id);
    if (el) {
      el.innerHTML = showText(text);
      el.classList.toggle('ed', state.edits.has(id));
      el.classList.toggle('blank', text === '');
    }
    updateCount();
  }

  $('doc').addEventListener('click', (e) => {
    const b = e.target.closest('.p');
    if (b) select(b.dataset.id);
  });
  $('ed').addEventListener('input', () => {
    if (state.sel && !$('ed').readOnly) {
      setText(state.sel, noVs($('ed').value));
      renderChecks();
    }
  });

  // ---- checkbox buttons ----
  function currentText(id) {
    return state.edits.get(id) ?? state.items.get(id).text;
  }
  function renderChecks() {
    const box = $('checks');
    const item = state.sel && state.items.get(state.sel);
    const spots = item && state.kind === 'hwpx' && item.checks ? checkSpots(currentText(state.sel)) : [];
    box.hidden = spots.length === 0;
    box.innerHTML = spots.map((sp) => `<button type="button" data-i="${sp.index}" aria-pressed="${sp.checked}"><span class="ck">${esc(sp.char)}\uFE0E</span>${esc(sp.label || '체크')}</button>`).join('');
  }
  $('checks').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !state.sel) return;
    const next = toggleAt(currentText(state.sel), Number(b.dataset.i));
    setText(state.sel, next);
    $('ed').value = withVs(next);
    renderChecks();
  });
  $('ed').addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey && !$('ed').readOnly) {
      e.preventDefault();
      insertTab();
    }
  });
  function insertTab() {
    const ed = $('ed');
    const s = ed.selectionStart;
    ed.setRangeText('\t', s, ed.selectionEnd, 'end');
    setText(state.sel, noVs(ed.value));
    ed.focus();
  }
  $('tab').addEventListener('click', insertTab);
  $('revert').addEventListener('click', () => {
    if (!state.sel) return;
    setText(state.sel, state.items.get(state.sel).text);
    $('ed').value = withVs(state.items.get(state.sel).text);
    renderChecks();
  });
  $('next').addEventListener('click', () => {
    const i = state.order.indexOf(state.sel);
    const rest = state.order.slice(i + 1);
    const nxt = rest.find((id) => state.kind !== 'hwpx' || state.items.get(id).editable) ?? rest[0];
    if (nxt) select(nxt);
  });

  // ---- open ----
  $('pick').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (hasUnsaved() && !(await confirmDiscard())) return;
    await openFile(file);
  });

  let discardArmed = false;
  async function confirmDiscard() {
    if (discardArmed) { discardArmed = false; return true; }
    discardArmed = true;
    notice('저장하지 않은 수정이 있어요. 그래도 새 파일을 열려면 [열기]를 한 번 더 눌러 주세요.');
    setTimeout(() => { discardArmed = false; }, 8000);
    return false;
  }

  async function openFile(file) {
    notice('여는 중…', true);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf;
    state.edits = new Map();
    savedEdits = new Map();
    state.items = new Map();
    state.order = [];
    state.name = file.name;
    try {
      if (isZip) {
        state.doc = await openHwpx(bytes, JSZip);
        state.kind = 'hwpx';
        await loadLook(state.doc.zip);
        const ctx = { n: 0, tables: 0, boxes: 0 };
        const html = state.doc.sections.map((s, i) => (i ? '<p class="tag">― 다음 구역 ―</p>' : '') + renderBlocks(s.blocks, ctx)).join('');
        showDoc(html);
        const ro = [...state.items.values()].filter((it) => !it.editable && it.text).length;
        notice(ro ? `열었어요. 회색 문단 ${ro}개는 특수 요소가 있어 읽기만 할 수 있어요.` : '', true);
      } else if (isOle) {
        const r = await readHwp(bytes, inflateRawLenient);
        if (!r.ok) throw new Error(r.message);
        state.doc = null;
        state.kind = 'hwp';
        const blocks = r.paras.map((text, i) => ({ kind: 'para', id: `h${i}`, text, editable: false }));
        showDoc(renderBlocks(blocks, { n: 0, tables: 0, boxes: 0 }));
        notice('HWP 파일은 읽기 전용이에요. PC나 맥의 한글에서 [다른 이름으로 저장 → HWPX]로 저장해 오면 고칠 수 있어요.');
      } else {
        throw new Error('한글 파일(.hwpx 또는 .hwp)이 아닌 것 같아요');
      }
    } catch (err) {
      state.kind = null;
      state.doc = null;
      $('views').hidden = true;
      $('pv').hidden = true;
      $('intro').hidden = false;
      $('doc').hidden = true;
      $('panel').hidden = true;
      $('main').className = 'empty';
      $('fname').textContent = '문서를 열어 주세요';
      notice(err.message || String(err));
    }
    updateCount();
  }

  // ---- preview ----
  async function loadLook(zip) {
    for (const url of state.images.values()) URL.revokeObjectURL(url);
    state.images = new Map();
    const header = zip.file('Contents/header.xml');
    try {
      state.styles = parseHeader(header ? await header.async('string') : '');
    } catch {
      state.styles = parseHeader('');
    }
    const hpf = zip.file('Contents/content.hpf');
    if (!hpf) return;
    const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
    try {
      const walk = async (n) => {
        for (const c of n.children) {
          if (c.type !== 'el') continue;
          const href = c.attrs.href ?? '';
          const ext = href.split('.').pop().toLowerCase();
          if (c.attrs.id && href.startsWith('BinData/') && MIME[ext] && zip.file(href)) {
            const data = await zip.file(href).async('uint8array');
            state.images.set(c.attrs.id, URL.createObjectURL(new Blob([data], { type: MIME[ext] })));
          }
          await walk(c);
        }
      };
      await walk(scanXml(await hpf.async('string')));
    } catch {
      // pictures are optional in the preview
    }
  }

  function renderPaper() {
    const bySec = new Map();
    for (const [id, text] of state.edits) {
      const si = Number(/^s(\d+)-/.exec(id)[1]);
      if (!bySec.has(si)) bySec.set(si, new Map());
      bySec.get(si).set(id, text);
    }
    let page = null;
    const parts = state.doc.sections.map((sec, si) => {
      const xml = bySec.has(si) ? applyEdits(sec.xml, bySec.get(si)) : sec.xml;
      const r = renderPreview(xml, state.styles, state.images);
      page ??= r.page;
      return r.html;
    });
    const paper = $('paper');
    paper.innerHTML = parts.join('<hr class="secbreak">');
    paper.style.width = `${page.widthMm}mm`;
    paper.style.minHeight = `${page.heightMm}mm`;
    paper.style.padding = `${page.marginTopMm}mm ${page.marginRightMm}mm ${page.marginBottomMm}mm ${page.marginLeftMm}mm`;
    fitPaper();
  }

  function fitPaper() {
    const paper = $('paper');
    paper.style.zoom = '1';
    const avail = $('pv').clientWidth - 24;
    const need = paper.offsetWidth;
    if (need > 0 && avail > 0) paper.style.zoom = String(Math.min(1.25, avail / need));
  }
  const pvResize = new ResizeObserver(() => { if (state.view === 'pv') fitPaper(); });
  pvResize.observe($('pv'));

  function setView(v) {
    state.view = v;
    const pv = v === 'pv';
    $('viewEd').classList.toggle('on', !pv);
    $('viewPv').classList.toggle('on', pv);
    $('viewEd').setAttribute('aria-pressed', String(!pv));
    $('viewPv').setAttribute('aria-pressed', String(pv));
    $('doc').hidden = pv;
    $('panel').hidden = pv;
    $('pv').hidden = !pv;
    $('main').classList.toggle('preview', pv);
    if (pv) {
      try {
        renderPaper();
      } catch (err) {
        notice(`미리보기를 만들지 못했어요: ${err.message}`);
        setView('ed');
      }
    }
  }
  $('viewEd').addEventListener('click', () => setView('ed'));
  $('viewPv').addEventListener('click', () => setView('pv'));

  // ---- save ----
  async function buildOutput() {
    return saveHwpx(state.doc, state.edits, JSZip);
  }

  let pendingZip = null;
  $('save').addEventListener('click', async () => {
    if (state.kind !== 'hwpx' || !state.edits.size) return;
    const name = editedName(state.name);
    let bytes;
    try {
      bytes = await buildOutput();
    } catch (err) {
      notice(`저장 파일을 만들지 못했어요: ${err.message}`);
      return;
    }
    const dl = window.claude?.use ? await window.claude.use('downloads').catch(() => null) : null;
    if (!dl) {
      plainDownload(bytes, name);
      return;
    }
    try {
      await dl.save({ filename: name, data: new Blob([bytes]) });
      saved(name);
    } catch (err) {
      if (err?.code === 'rejected_extension' || err?.code === 'extension_not_enabled') {
        pendingZip = { bytes, name: `${name}.zip` };
        $('zipName').textContent = pendingZip.name;
        $('zipDlg').showModal();
      } else if (err?.code === 'declined') {
        notice('저장을 취소했어요.');
      } else if (err?.code === 'host_unavailable') {
        notice('이 앱 화면에서는 파일을 저장할 수 없어요. 크롬 브라우저에서 열어 주세요.');
      } else {
        plainDownload(bytes, name);
      }
    }
  });
  $('zipNo').addEventListener('click', () => { pendingZip = null; $('zipDlg').close(); });
  $('zipYes').addEventListener('click', async () => {
    const p = pendingZip;
    $('zipDlg').close();
    if (!p) return;
    try {
      const dl = await window.claude.use('downloads');
      await dl.save({ filename: p.name, data: new Blob([p.bytes]) });
      saved(p.name, true);
    } catch (err) {
      notice(err?.code === 'declined' ? '저장을 취소했어요.' : `저장하지 못했어요 (${err?.code || err})`);
    }
  });

  function plainDownload(bytes, name) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/hwp+zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    saved(name);
  }

  function saved(name, zip = false) {
    notice(zip
      ? `${name} 으로 저장했어요. 내 파일 › 다운로드에서 이름 끝의 .zip을 지워 주세요. 처음 몇 번은 PC나 맥 한글로 열어 확인해 주세요.`
      : `${name} 으로 저장했어요(다운로드 폴더). 처음 몇 번은 PC나 맥 한글로 열어 확인해 주세요.`, true);
    savedEdits = new Map(state.edits);
  }

  function hasUnsaved() {
    const same = state.edits.size === savedEdits.size && [...state.edits].every(([k, v]) => savedEdits.get(k) === v);
    return state.edits.size > 0 && !same;
  }
  window.addEventListener('beforeunload', (e) => {
    if (hasUnsaved()) e.preventDefault();
  });
}
