'use strict';

// pdf-lib は CDN から読み込まれ window.PDFLib に入る
const { PDFDocument } = PDFLib;

// ── ユーティリティ ────────────────────────────────────────────

function setStatus(id, type, msg) {
  const el = document.getElementById(id);
  el.className = 'status ' + type;
  el.textContent = msg;
}

function clearStatus(id) {
  const el = document.getElementById(id);
  el.className = 'status';
  el.textContent = '';
}

function downloadBytes(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

// ページ番号文字列をパース → 1始まりの数値配列
function parsePageNumbers(str, totalPages) {
  const nums = new Set();
  for (const part of str.split(',')) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes('-')) {
      const [a, b] = p.split('-').map(s => parseInt(s, 10));
      if (isNaN(a) || isNaN(b) || a < 1 || b > totalPages || a > b) {
        throw new Error(`無効な範囲: "${p}"（このPDFは${totalPages}ページあります）`);
      }
      for (let i = a; i <= b; i++) nums.add(i);
    } else {
      const n = parseInt(p, 10);
      if (isNaN(n) || n < 1 || n > totalPages) {
        throw new Error(`無効なページ番号: "${p}"（このPDFは${totalPages}ページあります）`);
      }
      nums.add(n);
    }
  }
  if (nums.size === 0) throw new Error('ページ番号を入力してください');
  return [...nums].sort((a, b) => a - b);
}

// ── タブ切り替え ──────────────────────────────────────────────

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

// ══════════════════════════════════════════════════
//  PDF 結合
// ══════════════════════════════════════════════════

const mergeInput = document.getElementById('merge-input');
const mergeList  = document.getElementById('merge-list');
const mergeActions = document.getElementById('merge-actions');
const mergeBtn   = document.getElementById('merge-btn');

let mergeFiles = []; // { file, name }

mergeInput.addEventListener('change', () => {
  for (const f of mergeInput.files) {
    mergeFiles.push({ file: f, name: f.name });
  }
  mergeInput.value = '';
  renderMergeList();
  clearStatus('merge-status');
});

function renderMergeList() {
  mergeList.innerHTML = '';
  mergeFiles.forEach((item, i) => {
    const li = document.createElement('li');
    li.className = 'file-item';
    li.innerHTML = `
      <span class="page-icon">📄</span>
      <span class="name" title="${item.name}">${item.name}</span>
      <div class="file-item-btns">
        <button class="icon-btn" data-action="up" data-i="${i}" title="上へ">↑</button>
        <button class="icon-btn" data-action="down" data-i="${i}" title="下へ">↓</button>
        <button class="icon-btn del" data-action="del" data-i="${i}" title="削除">✕</button>
      </div>`;
    mergeList.appendChild(li);
  });

  mergeList.querySelectorAll('.icon-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.i);
      const action = btn.dataset.action;
      if (action === 'up' && idx > 0) {
        [mergeFiles[idx - 1], mergeFiles[idx]] = [mergeFiles[idx], mergeFiles[idx - 1]];
      } else if (action === 'down' && idx < mergeFiles.length - 1) {
        [mergeFiles[idx], mergeFiles[idx + 1]] = [mergeFiles[idx + 1], mergeFiles[idx]];
      } else if (action === 'del') {
        mergeFiles.splice(idx, 1);
      }
      renderMergeList();
    });
  });

  mergeActions.style.display = mergeFiles.length >= 2 ? '' : 'none';
}

mergeBtn.addEventListener('click', async () => {
  if (mergeFiles.length < 2) return;
  mergeBtn.disabled = true;
  setStatus('merge-status', 'loading', '⏳ 結合中...');
  try {
    const merged = await PDFDocument.create();
    for (const { file, name } of mergeFiles) {
      let bytes;
      try {
        bytes = await readFileAsArrayBuffer(file);
      } catch {
        throw new Error(`「${name}」の読み込みに失敗しました`);
      }
      let srcPdf;
      try {
        srcPdf = await PDFDocument.load(bytes);
      } catch {
        throw new Error(`「${name}」は有効なPDFではありません`);
      }
      const copied = await merged.copyPages(srcPdf, srcPdf.getPageIndices());
      copied.forEach(p => merged.addPage(p));
    }
    const out = await merged.save();
    const filename = document.getElementById('merge-filename').value.trim() || 'merged.pdf';
    const safeFilename = filename.endsWith('.pdf') ? filename : filename + '.pdf';
    downloadBytes(out, safeFilename);
    setStatus('merge-status', 'success', `✅ ${mergeFiles.length}ファイルを結合しました。ダウンロードを確認してください。`);
  } catch (e) {
    setStatus('merge-status', 'error', '❌ ' + e.message);
  } finally {
    mergeBtn.disabled = false;
  }
});

// ══════════════════════════════════════════════════
//  ページ抽出
// ══════════════════════════════════════════════════

const extractInput  = document.getElementById('extract-input');
const extractForm   = document.getElementById('extract-form');
const extractInfo   = document.getElementById('extract-info');
const extractPages  = document.getElementById('extract-pages');
const extractBtn    = document.getElementById('extract-btn');

let extractFile = null;
let extractTotal = 0;

extractInput.addEventListener('change', async () => {
  extractFile = extractInput.files[0] || null;
  extractInput.value = '';
  clearStatus('extract-status');
  extractForm.style.display = 'none';
  if (!extractFile) return;

  setStatus('extract-status', 'loading', '⏳ ファイルを読み込んでいます...');
  try {
    const bytes = await readFileAsArrayBuffer(extractFile);
    const pdf = await PDFDocument.load(bytes);
    extractTotal = pdf.getPageCount();
    extractInfo.textContent = `📄 ${extractFile.name}（全${extractTotal}ページ）`;
    extractPages.value = '';
    extractForm.style.display = '';
    clearStatus('extract-status');
  } catch {
    setStatus('extract-status', 'error', '❌ 有効なPDFファイルではありません');
    extractFile = null;
  }
});

extractBtn.addEventListener('click', async () => {
  if (!extractFile) return;
  extractBtn.disabled = true;
  setStatus('extract-status', 'loading', '⏳ 抽出中...');
  try {
    let pageNums;
    try {
      pageNums = parsePageNumbers(extractPages.value, extractTotal);
    } catch (e) {
      throw e;
    }

    const bytes = await readFileAsArrayBuffer(extractFile);
    const src = await PDFDocument.load(bytes);
    const out = await PDFDocument.create();
    const indices = pageNums.map(n => n - 1);
    const copied = await out.copyPages(src, indices);
    copied.forEach(p => out.addPage(p));

    const outBytes = await out.save();
    downloadBytes(outBytes, 'extracted.pdf');
    setStatus('extract-status', 'success', `✅ ${pageNums.length}ページを抽出しました: ${pageNums.join(', ')}`);
  } catch (e) {
    setStatus('extract-status', 'error', '❌ ' + e.message);
  } finally {
    extractBtn.disabled = false;
  }
});

// ══════════════════════════════════════════════════
//  ページ並べ替え
// ══════════════════════════════════════════════════

const reorderInput  = document.getElementById('reorder-input');
const reorderForm   = document.getElementById('reorder-form');
const reorderInfo   = document.getElementById('reorder-info');
const pageGrid      = document.getElementById('page-grid');
const reorderBtn    = document.getElementById('reorder-btn');

let reorderFile  = null;
let reorderOrder = []; // 1始まりのページ番号（並べ替え後の順）

reorderInput.addEventListener('change', async () => {
  reorderFile = reorderInput.files[0] || null;
  reorderInput.value = '';
  clearStatus('reorder-status');
  reorderForm.style.display = 'none';
  if (!reorderFile) return;

  setStatus('reorder-status', 'loading', '⏳ ファイルを読み込んでいます...');
  try {
    const bytes = await readFileAsArrayBuffer(reorderFile);
    const pdf = await PDFDocument.load(bytes);
    const total = pdf.getPageCount();
    reorderOrder = Array.from({ length: total }, (_, i) => i + 1);
    reorderInfo.textContent = `📄 ${reorderFile.name}（全${total}ページ）`;
    renderPageGrid();
    reorderForm.style.display = '';
    clearStatus('reorder-status');
  } catch {
    setStatus('reorder-status', 'error', '❌ 有効なPDFファイルではありません');
    reorderFile = null;
  }
});

function renderPageGrid() {
  pageGrid.innerHTML = '';
  reorderOrder.forEach((pageNum, i) => {
    const card = document.createElement('div');
    card.className = 'page-card';
    card.draggable = true;
    card.dataset.index = i;
    card.innerHTML = `<span class="page-icon">📄</span><span class="page-num">${pageNum}</span><span style="font-size:0.72rem;color:#94a3b8">ページ</span>`;
    attachDragEvents(card);
    pageGrid.appendChild(card);
  });
}

let dragSrcIndex = null;

function attachDragEvents(card) {
  card.addEventListener('dragstart', e => {
    dragSrcIndex = Number(card.dataset.index);
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    pageGrid.querySelectorAll('.page-card').forEach(c => c.classList.remove('drag-over'));
  });
  card.addEventListener('dragover', e => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    pageGrid.querySelectorAll('.page-card').forEach(c => c.classList.remove('drag-over'));
    card.classList.add('drag-over');
  });
  card.addEventListener('drop', e => {
    e.preventDefault();
    const destIndex = Number(card.dataset.index);
    if (dragSrcIndex === null || dragSrcIndex === destIndex) return;
    const moved = reorderOrder.splice(dragSrcIndex, 1)[0];
    reorderOrder.splice(destIndex, 0, moved);
    renderPageGrid();
  });
}

// タッチ対応：シンプルな上下移動ボタンは不要なためスキップ（ドラッグのみ）

reorderBtn.addEventListener('click', async () => {
  if (!reorderFile) return;
  reorderBtn.disabled = true;
  setStatus('reorder-status', 'loading', '⏳ 保存中...');
  try {
    const bytes = await readFileAsArrayBuffer(reorderFile);
    const src = await PDFDocument.load(bytes);
    const out = await PDFDocument.create();
    const indices = reorderOrder.map(n => n - 1);
    const copied = await out.copyPages(src, indices);
    copied.forEach(p => out.addPage(p));
    const outBytes = await out.save();
    downloadBytes(outBytes, 'reordered.pdf');
    setStatus('reorder-status', 'success', '✅ 並べ替えたPDFをダウンロードしました。');
  } catch (e) {
    setStatus('reorder-status', 'error', '❌ ' + e.message);
  } finally {
    reorderBtn.disabled = false;
  }
});
