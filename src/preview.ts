import {
  CHORD_SIZE,
  CONTENT_WIDTH,
  FOOTER_BASELINE,
  META_SIZE,
  PAGE_HEIGHT,
  PAGE_MARGIN,
  PAGE_NUMBER_SIZE,
  PAGE_WIDTH,
  RUNNING_BASELINE_OFFSET,
  RUNNING_SIZE,
  SECTION_LABEL_BASELINE,
  SECTION_LABEL_SIZE,
  TEXT_SIZE,
  measureCourierBold,
  measureHelvetica,
  measureHelveticaBold,
  normalizeChars,
  planHeader,
  type Layout,
  type LayoutColumn,
  type MeasureText,
  type PlacedItem,
  type Song,
} from './engine.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SANS = 'Helvetica, Arial, sans-serif';
const MONO = "'Courier New', Courier, monospace";
const META_GREY = '#6b6b6b';

function createSvg<K extends keyof SVGElementTagNameMap>(name: K): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, name) as SVGElementTagNameMap[K];
}

function fit(measure: MeasureText, text: string, size: number, maxWidth: number): string {
  if (measure(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && measure(`${cut}...`, size) > maxWidth) cut = cut.slice(0, -1);
  return `${cut}...`;
}

/** Skriver text på en PDF-baslinje (PDF-koordinater har origo nere till vänster). */
function addText(
  parent: SVGElement,
  text: string,
  x: number,
  baseline: number,
  size: number,
  font: 'sans' | 'mono',
  weight: 'normal' | 'bold' = 'normal',
  color = '#000000',
): void {
  if (!text) return;
  const node = createSvg('text');
  node.setAttribute('x', x.toFixed(2));
  node.setAttribute('y', (PAGE_HEIGHT - baseline).toFixed(2));
  node.setAttribute('font-family', font === 'mono' ? MONO : SANS);
  node.setAttribute('font-size', String(size));
  node.setAttribute('font-weight', weight);
  node.setAttribute('fill', color);
  node.setAttribute('xml:space', 'preserve');
  node.textContent = text;
  parent.append(node);
}

function drawItem(svg: SVGSVGElement, column: LayoutColumn, placed: PlacedItem): void {
  const { item, y } = placed;

  if (item.kind === 'section') {
    const label = fit(
      measureHelveticaBold,
      normalizeChars(item.label).toLocaleUpperCase('sv-SE'),
      SECTION_LABEL_SIZE,
      column.width,
    );
    addText(svg, label, column.x, y - SECTION_LABEL_BASELINE, SECTION_LABEL_SIZE, 'sans', 'bold');
    return;
  }

  if (item.kind !== 'line') return;

  let rowTop = y;
  for (const row of item.rows) {
    if (row.text) {
      addText(svg, row.text, column.x, rowTop - row.textBaseline, TEXT_SIZE, 'sans');
    }
    for (const chord of row.chords) {
      const value = fit(measureCourierBold, chord.value, CHORD_SIZE, column.width);
      addText(svg, value, column.x + chord.x, rowTop - row.chordBaseline, CHORD_SIZE, 'mono', 'bold');
    }
    rowTop -= row.height;
  }
}

/**
 * Ritar samma sidor och kolumner som PDF-renderaren utgår från. Layouten är redan
 * beräknad, så förhandsvisningen visar exakt samma sidbrytningar och ackordpositioner.
 */
export function renderPreview(container: HTMLElement, song: Song, layout: Layout): void {
  container.replaceChildren();

  const header = planHeader(song);
  const total = layout.pages.length;
  const running = fit(
    measureHelvetica,
    normalizeChars([song.title, song.artist].filter(Boolean).join(' · ')),
    RUNNING_SIZE,
    CONTENT_WIDTH,
  );

  for (const pageLayout of layout.pages) {
    const figure = document.createElement('figure');
    figure.className = 'page';

    const svg = createSvg('svg');
    svg.setAttribute('viewBox', `0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Sida ${pageLayout.page} av ${total}`);

    const background = createSvg('rect');
    background.setAttribute('width', String(PAGE_WIDTH));
    background.setAttribute('height', String(PAGE_HEIGHT));
    background.setAttribute('fill', '#ffffff');
    svg.append(background);

    if (pageLayout.page === 1) {
      addText(svg, header.titleText, PAGE_MARGIN, header.baseline, header.titleSize, 'sans', 'bold');
      if (header.metaText) {
        addText(
          svg,
          header.metaText,
          PAGE_WIDTH - PAGE_MARGIN - header.metaWidth,
          header.baseline,
          META_SIZE,
          'sans',
          'normal',
          META_GREY,
        );
      }
    } else {
      addText(svg, running, PAGE_MARGIN, PAGE_HEIGHT - PAGE_MARGIN - RUNNING_BASELINE_OFFSET, RUNNING_SIZE, 'sans');
    }

    if (total > 1) {
      const label = `${pageLayout.page} / ${total}`;
      addText(
        svg,
        label,
        (PAGE_WIDTH - measureHelvetica(label, PAGE_NUMBER_SIZE)) / 2,
        FOOTER_BASELINE,
        PAGE_NUMBER_SIZE,
        'sans',
      );
    }

    for (const column of pageLayout.columns) {
      for (const placed of column.items) drawItem(svg, column, placed);
    }

    const caption = document.createElement('figcaption');
    caption.textContent = `Sida ${pageLayout.page} av ${total}`;
    figure.append(svg, caption);
    container.append(figure);
  }
}
