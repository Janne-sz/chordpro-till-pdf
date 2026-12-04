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

const accountBar = document.querySelector<HTMLElement>('#account')!;
const accountSignedOut = document.querySelector<HTMLElement>('#account-signed-out')!;
const accountSignedIn = document.querySelector<HTMLElement>('#account-signed-in')!;
const accountName = document.querySelector<HTMLElement>('#account-name')!;
const archiveActions = document.querySelector<HTMLElement>('#archive-actions')!;
const archiveHint = document.querySelector<HTMLElement>('#archive-hint')!;
const saveButton = document.querySelector<HTMLButtonElement>('#save-song')!;
const openArchiveButton = document.querySelector<HTMLButtonElement>('#open-archive')!;
const archiveDialog = document.querySelector<HTMLDialogElement>('#archive-dialog')!;
const archiveSearch = document.querySelector<HTMLInputElement>('#archive-search')!;
const archiveStatus = document.querySelector<HTMLElement>('#archive-status')!;
const archiveList = document.querySelector<HTMLUListElement>('#archive-list')!;
const archiveUser = document.querySelector<HTMLElement>('#archive-user')!;
const exportSongs = document.querySelector<HTMLAnchorElement>('#export-songs')!;
const closeArchiveButton = document.querySelector<HTMLButtonElement>('#close-archive')!;
const archivePitch = document.querySelector<HTMLElement>('#archive-pitch')!;
const archiveEditorHint = document.querySelector<HTMLElement>('#archive-editor-hint')!;
const archiveFootnote = document.querySelector<HTMLElement>('#archive-footnote')!;

type Account = { sub: string; name?: string; email?: string };
type SongSummary = { id: string; title: string; artist: string; createdAt: string; updatedAt: string };

/** ChordPro-texten som används i webbläsaren. Filen på datorn skrivs aldrig. */
let source = '';

/** Inloggad användare, eller null. */
let account: Account | null = null;
/** Sant när sidan serveras av arbetsytan med arkiv-API:t. */
let archiveAvailable = false;
/** Låten som Spara uppdaterar; null betyder att nästa sparande skapar en ny. */
let currentSongId: string | null = null;
/** Sant när texten går att spara (giltig ChordPro). */
let sourceValid = false;
let savedSongs: SongSummary[] = [];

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

function updateArchiveControls(): void {
  accountBar.hidden = !archiveAvailable;
  archiveActions.hidden = !archiveAvailable;
  archiveHint.hidden = !archiveAvailable;
  archivePitch.hidden = !archiveAvailable;
  archiveEditorHint.hidden = !archiveAvailable;
  archiveFootnote.hidden = !archiveAvailable;
  accountSignedOut.hidden = Boolean(account);
  accountSignedIn.hidden = !account;
  accountName.textContent = account ? (account.name ?? account.email ?? 'Inloggad') : '';
  archiveUser.textContent = account
    ? `Inloggad som ${account.name ?? account.email ?? 'Freebuff-användare'}`
    : '';
  exportSongs.hidden = !account;
  saveButton.disabled = !sourceValid;
  openArchiveButton.disabled = !archiveAvailable;
}

/** Tolkar texten och ritar förhandsvisningen. Returnerar true när texten är giltig. */
function refreshPreview(): boolean {
  sourceValid = false;

  if (!source.trim()) {
    showErrors([]);
    showPreviewMessage('Välj en fil eller klistra in ChordPro för att se hur PDF:en blir.');
    summary.textContent = 'Ingen ChordPro inläst ännu.';
    updateArchiveControls();
    return false;
  }

  const parsed = parseChordPro(source);
  if (!parsed.song) {
    showErrors(parsed.errors);
    showPreviewMessage('Ingen giltig låt – rätta felen ovan.');
    summary.textContent = `${lineCount()} rader · inget ackordblad skapas förrän texten är giltig.`;
    updateArchiveControls();
    return false;
  }

  showErrors([]);
  showPreview(parsed.song, planLayout(parsed.song));
  sourceValid = true;
  updateArchiveControls();
  return true;
}

/* ------------------------------------------------------------------ */
/* Konto                                                               */
/* ------------------------------------------------------------------ */

async function loadAccount(): Promise<void> {
  try {
    const response = await fetch('/auth/freebuff/session', {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
    });
    const type = response.headers.get('content-type') ?? '';
    if (!response.ok || !type.includes('application/json')) return;
    const data = (await response.json()) as { user: Account | null };
    archiveAvailable = true;
    account = data.user;
    updateArchiveControls();
  } catch {
    /* Ingen server (till exempel GitHub Pages): arkivet är inte tillgängligt. */
  }
}

/* ------------------------------------------------------------------ */
/* Arkiv                                                               */
/* ------------------------------------------------------------------ */

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
}

function renderArchive(): void {
  archiveList.replaceChildren();

  if (!archiveAvailable) {
    archiveStatus.textContent = 'Arkivet är bara tillgängligt på den publicerade sajten.';
    return;
  }

  if (!account) {
    archiveStatus.textContent = 'Logga in med Freebuff för att se dina sparade låtar.';
    return;
  }

  if (!savedSongs.length) {
    archiveStatus.textContent = 'Arkivet är tomt. Välj Spara i arkivet när låten ser bra ut.';
    return;
  }

  const query = archiveSearch.value.trim().toLocaleLowerCase('sv');
  const visible = query
    ? savedSongs.filter((song) => `${song.title} ${song.artist}`.toLocaleLowerCase('sv').includes(query))
    : savedSongs;

  if (!visible.length) {
    archiveStatus.textContent = `Ingen låt matchar "${archiveSearch.value.trim()}".`;
    return;
  }

  archiveStatus.textContent = query
    ? `${visible.length} av ${savedSongs.length} låtar matchar.`
    : `${savedSongs.length} sparade ${savedSongs.length === 1 ? 'låt' : 'låtar'}.`;

  for (const song of visible) {
    const item = document.createElement('li');
    item.className = 'archive-item';

    const text = document.createElement('div');
    text.className = 'archive-item-text';
    const title = document.createElement('p');
    title.className = 'archive-item-title';
    title.textContent = song.title;
    const meta = document.createElement('p');
    meta.className = 'archive-item-meta';
    meta.textContent = [song.artist, formatDate(song.updatedAt)].filter(Boolean).join(' · ');
    text.append(title, meta);

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'secondary';
    open.textContent = 'Öppna';
    open.addEventListener('click', () => void openSavedSong(song));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = 'Radera';
    remove.addEventListener('click', () => void deleteSavedSong(song));

    item.append(text, open, remove);
    archiveList.append(item);
  }
}

async function loadSavedSongs(): Promise<void> {
  if (!account) {
    renderArchive();
    return;
  }

  archiveStatus.textContent = 'Hämtar sparade låtar…';
  try {
    const response = await fetch('/api/songs', { headers: { accept: 'application/json' } });
    if (response.status === 401) {
      account = null;
      updateArchiveControls();
      archiveStatus.textContent = 'Sessionen har gått ut. Ladda om sidan och logga in igen.';
      return;
    }
    if (!response.ok) {
      archiveStatus.textContent = 'Kunde inte hämta arkivet. Försök igen.';
      return;
    }
    const data = (await response.json()) as { songs: SongSummary[] };
    savedSongs = data.songs;
    renderArchive();
  } catch {
    archiveStatus.textContent = 'Kunde inte nå arkivet. Kontrollera anslutningen.';
  }
}

async function openSavedSong(song: SongSummary): Promise<void> {
  archiveStatus.textContent = 'Öppnar…';
  try {
    const response = await fetch(`/api/songs/${song.id}`, { headers: { accept: 'application/json' } });
    if (!response.ok) {
      archiveStatus.textContent = 'Kunde inte öppna låten.';
      return;
    }
    const data = (await response.json()) as { song: { source: string; title: string } };
    source = data.song.source;
    currentSongId = song.id;
    refreshPreview();
    archiveDialog.close();
    status.textContent = `Öppnad från arkivet: ${data.song.title}.`;
  } catch {
    archiveStatus.textContent = 'Kunde inte nå arkivet. Kontrollera anslutningen.';
  }
}

async function deleteSavedSong(song: SongSummary): Promise<void> {
  if (!confirm(`Radera "${song.title}" från arkivet? Det går inte att ångra.`)) return;

  archiveStatus.textContent = 'Raderar…';
  try {
    const response = await fetch(`/api/songs/${song.id}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
      archiveStatus.textContent = 'Kunde inte radera låten.';
      return;
    }
    savedSongs = savedSongs.filter((row) => row.id !== song.id);
    if (currentSongId === song.id) currentSongId = null;
    renderArchive();
  } catch {
    archiveStatus.textContent = 'Kunde inte nå arkivet. Kontrollera anslutningen.';
  }
}

async function saveCurrentSong(): Promise<void> {
  if (!sourceValid) return;

  if (!archiveAvailable) {
    status.textContent = 'Arkivet är bara tillgängligt på den publicerade sajten.';
    return;
  }

  if (!account) {
    status.textContent = 'Logga in med Freebuff för att spara i arkivet.';
    accountBar.scrollIntoView({ block: 'center' });
    return;
  }

  const id = currentSongId ?? crypto.randomUUID();
  saveButton.disabled = true;
  status.textContent = 'Sparar i arkivet…';

  try {
    const response = await fetch(`/api/songs/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ source }),
    });
    const data = (await response.json().catch(() => null)) as
      | { song?: SongSummary; error?: string }
      | null;

    if (response.status === 401) {
      account = null;
      updateArchiveControls();
      status.textContent = 'Sessionen har gått ut. Ladda om sidan och logga in igen.';
      return;
    }

    if (!response.ok) {
      status.textContent = data?.error ?? 'Kunde inte spara låten.';
      return;
    }

    const title = data?.song?.title ?? 'låten';
    currentSongId = id;
    status.textContent =
      response.status === 201 ? `Sparad i arkivet: ${title}.` : `Uppdaterad i arkivet: ${title}.`;
  } catch {
    status.textContent = 'Kunde inte nå arkivet. Kontrollera anslutningen.';
  } finally {
    updateArchiveControls();
  }
}

/* ------------------------------------------------------------------ */
/* Händelser                                                           */
/* ------------------------------------------------------------------ */

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  try {
    source = await file.text();
    currentSongId = null;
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

saveButton.addEventListener('click', () => void saveCurrentSong());

openArchiveButton.addEventListener('click', () => {
  archiveSearch.value = '';
  renderArchive();
  archiveDialog.showModal();
  archiveSearch.focus();
  if (account) void loadSavedSongs();
});

archiveSearch.addEventListener('input', renderArchive);
closeArchiveButton.addEventListener('click', () => archiveDialog.close());

refreshPreview();
void loadAccount();
