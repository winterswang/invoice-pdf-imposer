import './styles/main.css';
import { normalizeRotation } from './core/crop';
import { generateImposedPdf } from './core/impose';
import { buildSheetPlans } from './core/layout';
import { analyzePdfDocument, recomputeItemCropPadding } from './core/renderer';
import { createSampleInvoiceBatch } from './core/sampleInvoices';
import type {
  GridPreset,
  ImpositionSettings,
  InvoicePageItem,
  SheetOrientation,
  SourceDocument,
} from './core/types';
import { clearPreviewImageCache, renderSheetPreviewCanvas } from './ui/previewRenderer';

interface AppState {
  sources: Map<string, SourceDocument>;
  items: InvoicePageItem[];
  settings: ImpositionSettings;
  busy: boolean;
}

const state: AppState = {
  sources: new Map(),
  items: [],
  settings: {
    preset: '4up',
    orientation: 'landscape',
    marginMm: 8,
    gapMm: 6,
    cropPaddingMm: 3,
    autoCropEnabled: true,
    autoRotateToFit: true,
    showCutLines: true,
    showPageNumbers: false,
  },
  busy: false,
};

const el = {
  fileInput: document.getElementById('file-input') as HTMLInputElement,
  dropzone: document.getElementById('dropzone') as HTMLLabelElement,
  btnLoadSamples: document.getElementById('btn-load-samples') as HTMLButtonElement,
  btnPrint: document.getElementById('btn-print') as HTMLButtonElement,
  btnExport: document.getElementById('btn-export') as HTMLButtonElement,
  btnClearAll: document.getElementById('btn-clear-all') as HTMLButtonElement,
  btnEmptyUpload: document.getElementById('btn-empty-upload') as HTMLButtonElement,
  btnEmptySamples: document.getElementById('btn-empty-samples') as HTMLButtonElement,
  optAutoCrop: document.getElementById('opt-autocrop') as HTMLInputElement,
  optAutoRotate: document.getElementById('opt-autorotate') as HTMLInputElement,
  optCutLines: document.getElementById('opt-cutlines') as HTMLInputElement,
  optPageNums: document.getElementById('opt-pagenums') as HTMLInputElement,
  optMargin: document.getElementById('opt-margin') as HTMLInputElement,
  optGap: document.getElementById('opt-gap') as HTMLInputElement,
  optPadding: document.getElementById('opt-padding') as HTMLInputElement,
  valMargin: document.getElementById('val-margin') as HTMLOutputElement,
  valGap: document.getElementById('val-gap') as HTMLOutputElement,
  valPadding: document.getElementById('val-padding') as HTMLOutputElement,
  queueCount: document.getElementById('queue-count') as HTMLSpanElement,
  invoiceList: document.getElementById('invoice-list') as HTMLUListElement,
  statusBanner: document.getElementById('status-banner') as HTMLDivElement,
  summaryMetrics: document.getElementById('summary-metrics') as HTMLDivElement,
  previewContainer: document.getElementById('preview-container') as HTMLDivElement,
};

let renderSeq = 0;

function setStatus(message: string): void {
  el.statusBanner.textContent = message;
}

function setBusy(busy: boolean): void {
  state.busy = busy;
  const hasItems = state.items.length > 0;
  el.btnExport.disabled = busy || !hasItems;
  el.btnPrint.disabled = busy || !hasItems;
  el.btnClearAll.disabled = busy || !hasItems;
  el.btnLoadSamples.disabled = busy;
}

async function importPdfBuffers(files: Array<{ name: string; bytes: Uint8Array }>): Promise<void> {
  if (files.length === 0) return;
  setBusy(true);
  let importedPages = 0;
  const errors: string[] = [];

  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      setStatus(`正在本地解析并检测白边 (${i + 1}/${files.length})：${f.name} ...`);
      try {
        const analyzed = await analyzePdfDocument(f.name, f.bytes, {
          cropPaddingMm: state.settings.cropPaddingMm,
        });
        state.sources.set(analyzed.sourceDoc.id, analyzed.sourceDoc);
        state.items.push(...analyzed.pages);
        importedPages += analyzed.pages.length;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${f.name}（${msg}）`);
      }
    }

    if (errors.length > 0) {
      setStatus(`已导入 ${importedPages} 页；${errors.length} 个文件解析失败：${errors.join('；')}`);
    } else {
      setStatus(`已在本地导入 ${importedPages} 张发票页面，自动裁白边与 A4 拼版就绪。`);
    }
  } finally {
    setBusy(false);
    renderAll();
  }
}

async function handleFileList(fileList: FileList | null): Promise<void> {
  if (!fileList || fileList.length === 0) return;
  const buffers: Array<{ name: string; bytes: Uint8Array }> = [];

  for (const file of Array.from(fileList)) {
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) continue;
    const arrayBuffer = await file.arrayBuffer();
    buffers.push({ name: file.name, bytes: new Uint8Array(arrayBuffer) });
  }

  if (buffers.length === 0) {
    setStatus('未检测到 PDF 文件，请拖入或选择 .pdf 电子发票。');
    return;
  }

  await importPdfBuffers(buffers);
}

async function loadSampleInvoices(): Promise<void> {
  setBusy(true);
  setStatus('正在浏览器本地生成 4 张模拟电子发票 PDF...');
  try {
    const samples = await createSampleInvoiceBatch();
    await importPdfBuffers(samples);
  } finally {
    setBusy(false);
  }
}

function renderQueueList(): void {
  el.queueCount.textContent = String(state.items.length);
  el.invoiceList.replaceChildren();

  if (state.items.length === 0) {
    const li = document.createElement('li');
    li.className = 'status-text';
    li.textContent = '暂无发票，拖入 PDF 后可调整顺序、单张旋转或开关裁边。';
    el.invoiceList.appendChild(li);
    return;
  }

  state.items.forEach((item, index) => {
    const li = document.createElement('li');
    li.className = 'invoice-card';

    const thumb = document.createElement('img');
    thumb.className = 'invoice-thumb';
    thumb.src = item.previewDataUrl;
    thumb.alt = `${item.docName} 第 ${item.pageIndex + 1} 页缩略图`;
    thumb.width = 54;
    thumb.height = 64;

    const meta = document.createElement('div');
    meta.className = 'invoice-meta';

    const title = document.createElement('div');
    title.className = 'invoice-name';
    title.title = item.docName;
    title.textContent =
      item.pageCount > 1
        ? `${index + 1}. ${item.docName} (P${item.pageIndex + 1})`
        : `${index + 1}. ${item.docName}`;

    const tags = document.createElement('div');
    tags.className = 'invoice-tags';

    const cropTag = document.createElement('span');
    cropTag.className =
      state.settings.autoCropEnabled && item.autoCrop && item.savedAreaPercent > 0
        ? 'mini-tag is-saved'
        : 'mini-tag';
    cropTag.textContent =
      state.settings.autoCropEnabled && item.autoCrop
        ? `裁去白边 ${item.savedAreaPercent}%`
        : '保持原幅';
    tags.appendChild(cropTag);

    if (item.userRotationCW !== 0) {
      const rotTag = document.createElement('span');
      rotTag.className = 'mini-tag';
      rotTag.textContent = `旋转 ${item.userRotationCW}°`;
      tags.appendChild(rotTag);
    }

    const actions = document.createElement('div');
    actions.className = 'invoice-actions';

    const btnUp = createSmallButton('上移', '上移一张', index === 0, () => moveItem(index, -1));
    const btnDown = createSmallButton(
      '下移',
      '下移一张',
      index === state.items.length - 1,
      () => moveItem(index, 1),
    );
    const btnRotate = createSmallButton('旋转', '顺时针旋转 90 度', false, () => {
      item.userRotationCW = normalizeRotation(item.userRotationCW + 90);
      renderAll();
    });
    const btnCrop = createSmallButton(
      item.autoCrop ? '裁边:开' : '裁边:关',
      '切换该发票自动裁白边',
      false,
      () => {
        item.autoCrop = !item.autoCrop;
        renderAll();
      },
      item.autoCrop && state.settings.autoCropEnabled ? 'is-active' : '',
    );
    const btnDel = createSmallButton('删除', '移除此页发票', false, () => removeItem(index), 'is-danger');

    actions.append(btnUp, btnDown, btnRotate, btnCrop, btnDel);
    meta.append(title, tags, actions);
    li.append(thumb, meta);
    el.invoiceList.appendChild(li);
  });
}

function createSmallButton(
  label: string,
  ariaLabel: string,
  disabled: boolean,
  onClick: () => void,
  extraClass = '',
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = extraClass ? `icon-btn ${extraClass}` : 'icon-btn';
  btn.textContent = label;
  btn.setAttribute('aria-label', ariaLabel);
  btn.disabled = disabled;
  btn.addEventListener('click', onClick);
  return btn;
}

function moveItem(index: number, delta: number): void {
  const next = index + delta;
  if (next < 0 || next >= state.items.length) return;
  const [moved] = state.items.splice(index, 1);
  state.items.splice(next, 0, moved);
  renderAll();
}

function removeItem(index: number): void {
  const [removed] = state.items.splice(index, 1);
  if (removed) {
    clearPreviewImageCache([removed.id]);
    const stillUsed = state.items.some((it) => it.docId === removed.docId);
    if (!stillUsed) {
      state.sources.delete(removed.docId);
    }
  }
  renderAll();
}

function clearAll(): void {
  state.items = [];
  state.sources.clear();
  clearPreviewImageCache();
  setStatus('已清空所有发票。');
  renderAll();
}

function renderSummaryMetrics(sheetCount: number): void {
  el.summaryMetrics.replaceChildren();
  if (state.items.length === 0) return;

  const avgSaved = Math.round(
    state.items.reduce(
      (acc, it) => acc + (state.settings.autoCropEnabled && it.autoCrop ? it.savedAreaPercent : 0),
      0,
    ) / state.items.length,
  );

  const chips = [
    `共 ${state.items.length} 张发票`,
    `输出 ${sheetCount} 页 A4`,
    state.settings.autoCropEnabled ? `平均裁白边 ${avgSaved}%` : '原幅模式',
  ];

  for (const text of chips) {
    const span = document.createElement('span');
    span.className = 'metric-chip';
    span.textContent = text;
    el.summaryMetrics.appendChild(span);
  }
}

function renderPreviewSheets(): void {
  const currentSeq = ++renderSeq;
  const plans = buildSheetPlans(state.items, state.settings);
  renderSummaryMetrics(plans.length);

  if (plans.length === 0) {
    el.previewContainer.innerHTML = `
      <div class="empty-state">
        <div class="empty-paper" aria-hidden="true">
          <div class="empty-grid">
            <span>发票 1</span>
            <span>发票 2</span>
            <span>发票 3</span>
            <span>发票 4</span>
          </div>
        </div>
        <h2>把零散电子发票拼成整齐 A4 打印稿</h2>
        <p>拖入任意数量电子发票 PDF，自动去除多余白边，保持原始矢量文字与二维码锐利不糊，一键导出或直接打印。</p>
        <div class="empty-actions">
          <button type="button" id="btn-empty-upload" class="btn btn-primary">选择 PDF 发票</button>
          <button type="button" id="btn-empty-samples" class="btn btn-secondary">用示例发票试试看</button>
        </div>
      </div>
    `;
    document
      .getElementById('btn-empty-upload')
      ?.addEventListener('click', () => el.fileInput.click());
    document
      .getElementById('btn-empty-samples')
      ?.addEventListener('click', () => void loadSampleInvoices());
    return;
  }

  el.previewContainer.replaceChildren();
  const isLandscape = state.settings.orientation === 'landscape';

  for (const plan of plans) {
    const wrapper = document.createElement('figure');
    wrapper.className = 'sheet-wrapper';
    wrapper.style.setProperty('--sheet-max-width', isLandscape ? '860px' : '640px');

    const caption = document.createElement('figcaption');
    caption.className = 'sheet-caption';
    caption.innerHTML = `<span>A4 第 ${plan.sheetIndex + 1} / ${plans.length} 页（${
      isLandscape ? '横向 297×210mm' : '纵向 210×297mm'
    }）</span><span>本页 ${plan.placements.length} 张发票</span>`;

    const canvas = document.createElement('canvas');
    canvas.className = 'sheet-canvas';
    canvas.style.setProperty('--sheet-aspect', isLandscape ? '297 / 210' : '210 / 297');
    canvas.setAttribute(
      'aria-label',
      `A4 拼版预览第 ${plan.sheetIndex + 1} 页，共 ${plan.placements.length} 张发票`,
    );

    wrapper.append(caption, canvas);
    el.previewContainer.appendChild(wrapper);

    void renderSheetPreviewCanvas(canvas, plan, plans.length, state.settings).then(() => {
      if (currentSeq !== renderSeq) return;
    });
  }
}

function renderAll(): void {
  const hasItems = state.items.length > 0;
  el.btnExport.disabled = state.busy || !hasItems;
  el.btnPrint.disabled = state.busy || !hasItems;
  el.btnClearAll.disabled = state.busy || !hasItems;

  renderQueueList();
  renderPreviewSheets();
}

function formatExportFilename(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `invoices-A4-${state.settings.preset}-${y}${m}${d}.pdf`;
}

async function exportPdf(): Promise<void> {
  if (state.items.length === 0) return;
  setBusy(true);
  setStatus('正在本地合成矢量 A4 PDF...');

  try {
    const result = await generateImposedPdf(state.items, state.sources, state.settings);
    const pdfCopy = new Uint8Array(result.pdfBytes);
    const blob = new Blob([pdfCopy.buffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = formatExportFilename();
    document.body.appendChild(a);
    a.click();
    a.remove();

    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus(`已导出 ${result.sheetCount} 页矢量 A4 PDF（${Math.round(blob.size / 1024)} KB）。`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setStatus(`导出失败：${msg}`);
  } finally {
    setBusy(false);
  }
}

async function printPdfDirectly(): Promise<void> {
  if (state.items.length === 0) return;
  setBusy(true);
  setStatus('正在生成矢量打印稿并唤起系统打印...');

  try {
    const result = await generateImposedPdf(state.items, state.sources, state.settings);
    const pdfCopy = new Uint8Array(result.pdfBytes);
    const blob = new Blob([pdfCopy.buffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.insetInlineEnd = '0';
    iframe.style.insetBlockEnd = '0';
    iframe.style.inlineSize = '0';
    iframe.style.blockSize = '0';
    iframe.style.border = '0';
    iframe.src = url;

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setStatus(`已唤起打印对话框（共 ${result.sheetCount} 页 A4，请在打印设置选择 100% 实际大小）。`);
      } catch {
        window.open(url, '_blank', 'noopener');
        setStatus('已在新标签页打开 A4 打印 PDF，请按 Cmd/Ctrl + P 打印。');
      } finally {
        setTimeout(() => {
          iframe.remove();
          URL.revokeObjectURL(url);
        }, 60_000);
      }
    };

    document.body.appendChild(iframe);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setStatus(`打印准备失败：${msg}`);
  } finally {
    setBusy(false);
  }
}

let paddingTimer: number | undefined;
function schedulePaddingRecalc(nextPaddingMm: number): void {
  state.settings.cropPaddingMm = nextPaddingMm;
  el.valPadding.textContent = `${nextPaddingMm} mm`;

  if (paddingTimer !== undefined) {
    window.clearTimeout(paddingTimer);
  }
  paddingTimer = window.setTimeout(async () => {
    if (state.items.length === 0) return;
    const updated = await Promise.all(
      state.items.map((item) => recomputeItemCropPadding(item, nextPaddingMm)),
    );
    state.items = updated;
    renderAll();
  }, 140);
}

function syncOrientationRadio(orientation: SheetOrientation): void {
  const input = document.querySelector<HTMLInputElement>(
    `input[name="orientation"][value="${orientation}"]`,
  );
  if (input) input.checked = true;
}

function bindEvents(): void {
  el.fileInput.addEventListener('change', () => {
    void handleFileList(el.fileInput.files).finally(() => {
      el.fileInput.value = '';
    });
  });

  el.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.fileInput.click();
    }
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    el.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropzone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    el.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropzone.classList.remove('is-dragover');
    });
  });

  el.dropzone.addEventListener('drop', (e) => {
    const dt = (e as DragEvent).dataTransfer;
    if (dt?.files) {
      void handleFileList(dt.files);
    }
  });

  // Also allow dropping PDFs anywhere on the preview stage
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.target && el.dropzone.contains(e.target as Node)) return;
    if (e.dataTransfer?.files?.length) {
      void handleFileList(e.dataTransfer.files);
    }
  });

  el.btnLoadSamples.addEventListener('click', () => void loadSampleInvoices());
  el.btnEmptySamples.addEventListener('click', () => void loadSampleInvoices());
  el.btnEmptyUpload.addEventListener('click', () => el.fileInput.click());
  el.btnExport.addEventListener('click', () => void exportPdf());
  el.btnPrint.addEventListener('click', () => void printPdfDirectly());
  el.btnClearAll.addEventListener('click', () => clearAll());

  document.querySelectorAll<HTMLInputElement>('input[name="preset"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const preset = radio.value as GridPreset;
      state.settings.preset = preset;
      // Smart orientation default: 2-up works best on portrait A4, 4-up best on landscape A4
      if (preset === '2up') {
        state.settings.orientation = 'portrait';
        syncOrientationRadio('portrait');
      } else if (preset === '4up') {
        state.settings.orientation = 'landscape';
        syncOrientationRadio('landscape');
      }
      renderAll();
    });
  });

  document.querySelectorAll<HTMLInputElement>('input[name="orientation"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      state.settings.orientation = radio.value as SheetOrientation;
      renderAll();
    });
  });

  el.optAutoCrop.addEventListener('change', () => {
    state.settings.autoCropEnabled = el.optAutoCrop.checked;
    renderAll();
  });

  el.optAutoRotate.addEventListener('change', () => {
    state.settings.autoRotateToFit = el.optAutoRotate.checked;
    renderAll();
  });

  el.optCutLines.addEventListener('change', () => {
    state.settings.showCutLines = el.optCutLines.checked;
    renderAll();
  });

  el.optPageNums.addEventListener('change', () => {
    state.settings.showPageNumbers = el.optPageNums.checked;
    renderAll();
  });

  el.optMargin.addEventListener('input', () => {
    const v = Number(el.optMargin.value);
    state.settings.marginMm = v;
    el.valMargin.textContent = `${v} mm`;
    renderAll();
  });

  el.optGap.addEventListener('input', () => {
    const v = Number(el.optGap.value);
    state.settings.gapMm = v;
    el.valGap.textContent = `${v} mm`;
    renderAll();
  });

  el.optPadding.addEventListener('input', () => {
    schedulePaddingRecalc(Number(el.optPadding.value));
  });
}

bindEvents();
renderAll();
