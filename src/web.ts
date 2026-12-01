import './style.css';
import { compileChordPro, parseChordPro, pdfFileName, planLayout, type Layout, type Song } from './engine.js';
import { renderPreview } from './preview.js';

const fileInput = document.querySelector<HTMLInputElement>('#file-input')!;
const makePdf = document.querySelector<HTMLButtonElement>('#make-pdf')!;
const editSource = document.querySelector<HTMLButtonElement>('#edit-source')!;
const status = document.querySelector<HTMLElement>('#status')!;
const errorsEl = document.querySelector<HTMLUListElement>('#errors')!;
const previewPages = document.querySelector<HTMLElement>('#preview-pages')!;
const previewMeta = document.querySelector<HTMLElement>('#preview-meta')!;
const summary = document.querySelector<HTMLElement>('#source-summary')!;
const dialog = document.querySelector<HTMLDialogElement>('#source-dialog')!;
const editor = document.querySelector<HTMLTextAreaElement>('#source-editor')!;
const applySource = document.querySelector<HTMLButtonElement>('#apply-source')!;
const cancelSource = document.querySelector<HTMLButtonElement>('#cancel-source')!;
const closeSource = document.querySelector<HTMLButtonElement>('#close-source')!;

/** ChordPro-texten som används i webbläsaren. Filen på datorn skrivs aldrig. */
let source = '';

function showErrors(errors: { line: number; message: string }[]): void {
  errorsEl.replaceChildren();
  for (const error of errors) {
    const item = document.createElement('li');
    item.textContent = `Rad ${error.line}: ${error.message}`;
    errorsEl.append(item);
  }
}

function showPreviewMessage(message: string): void {
  const paragraph = document.createElement('p');
  paragraph.className = 'preview-empty';
  paragraph.textContent = message;
  previewPages.replaceChildren(paragraph);
  previewMeta.textContent = '';
}

function errorCount(): number {
  return errorsEl.querySelectorAll('li').length;
}

function lineCount(): number {
  if (!source.trim()) return 0;
  return source.replace(/\r\n?/g, '\n').split('\n').length;
}

function showPreview(song: Song, layout: Layout): void {
  renderPreview(previewPages, song, layout);
  const pages = layout.pages.length;
  previewMeta.textContent = `${pages} ${pages === 1 ? 'sida' : 'sidor'} · ${
    layout.columnCount === 1 ? 'en kolumn' : 'två kolumner'
  }`;
  summary.textContent = `${song.title} · ${lineCount()} rader`;
}

/** Tolkar texten och ritar förhandsvisningen. Returnerar true när texten är giltig. */
function refreshPreview(): boolean {
  if (!source.trim()) {
    showErrors([]);
    showPreviewMessage('Välj en fil eller klistra in ChordPro för att se hur PDF:en blir.');
    summary.textContent = 'Ingen ChordPro inläst ännu.';
    return false;
  }

  const parsed = parseChordPro(source);
  if (!parsed.song) {
    showErrors(parsed.errors);
    showPreviewMessage('Ingen giltig låt – rätta felen ovan.');
    summary.textContent = `${lineCount()} rader · inget ackordblad skapas förrän texten är giltig.`;
    return false;
  }

  showErrors([]);
  showPreview(parsed.song, planLayout(parsed.song));
  return true;
}

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  try {
    source = await file.text();
    refreshPreview();
    const count = errorCount();
    status.textContent = count ? `Inläst: ${file.name}. ${count} fel hittades.` : `Inläst: ${file.name}.`;
  } catch {
    status.textContent = `Kunde inte läsa ${file.name}.`;
  }
});

/** Kastar redigerarens ändringar när fönstret stängs med Avbryt. */
let discardEditorChanges = false;

/** Tar över texten från redigeraren och ritar om förhandsvisningen. */
function applyEditor(): void {
  if (editor.value === source) return;
  source = editor.value;
  const valid = refreshPreview();
  const count = errorCount();
  status.textContent = valid
    ? 'ChordPro uppdaterad.'
    : count
      ? `ChordPro uppdaterad. ${count} fel hittades.`
      : 'Ingen ChordPro inläst.';
}

editSource.addEventListener('click', () => {
  discardEditorChanges = false;
  editor.value = source;
  dialog.showModal();
  editor.focus();
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
});

// Stängning med Använd, krysset eller Esc tar över texten; Avbryt kastar den.
dialog.addEventListener('close', () => {
  if (discardEditorChanges) {
    discardEditorChanges = false;
    return;
  }
  applyEditor();
});

applySource.addEventListener('click', () => dialog.close());

cancelSource.addEventListener('click', () => {
  discardEditorChanges = true;
  dialog.close();
});
closeSource.addEventListener('click', () => dialog.close());

makePdf.addEventListener('click', async () => {
  if (!source.trim()) {
    status.textContent = 'Välj en fil eller klistra in ChordPro först.';
    editSource.focus();
    return;
  }

  makePdf.disabled = true;
  status.textContent = 'Kontrollerar och skapar PDF…';

  try {
    const result = await compileChordPro(source);

    if (!result.ok) {
      showErrors(result.errors);
      showPreviewMessage('Ingen giltig låt – rätta felen ovan.');
      status.textContent = `${result.errors.length} fel hittades. Ingen PDF skapades.`;
      return;
    }

    showErrors([]);
    showPreview(result.song, result.layout);

    const url = URL.createObjectURL(new Blob([result.pdf], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = pdfFileName(result.song.title);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);

    const columns = result.columnCount === 2 ? 'två kolumner' : 'en kolumn';
    status.textContent = `PDF skapad: ${result.pageCount} ${result.pageCount === 1 ? 'sida' : 'sidor'}, ${columns}.`;
  } catch (error) {
    status.textContent = `Kunde inte skapa PDF: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    makePdf.disabled = false;
  }
});

refreshPreview();
