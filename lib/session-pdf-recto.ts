import { PDFDocument, PageSizes } from "pdf-lib";

/** Fit an existing session document on one printable A4 face. */
export async function fitSessionPdfToRecto(bytes: Uint8Array): Promise<Uint8Array> {
  const source = await PDFDocument.load(bytes);
  const pages = source.getPages();
  if (pages.length <= 1) return bytes;

  const output = await PDFDocument.create();
  const sheet = output.addPage(PageSizes.A4);
  const margin = 12;
  const gap = 6;
  const availableWidth = sheet.getWidth() - 2 * margin;
  const availableHeight = sheet.getHeight() - 2 * margin;
  let best = { columns: 1, rows: pages.length, scale: 0 };
  const maxWidth = Math.max(...pages.map(page => page.getWidth()));
  const maxHeight = Math.max(...pages.map(page => page.getHeight()));
  for (let columns = 1; columns <= pages.length; columns++) {
    const rows = Math.ceil(pages.length / columns);
    const scale = Math.min(
      (availableWidth - (columns - 1) * gap) / (columns * maxWidth),
      (availableHeight - (rows - 1) * gap) / (rows * maxHeight),
    );
    if (scale > best.scale) best = { columns, rows, scale };
  }

  const slotWidth = availableWidth / best.columns;
  const slotHeight = availableHeight / best.rows;
  for (const [index, page] of pages.entries()) {
    if (!page.node.Contents()) continue;
    const embedded = await output.embedPage(page);
    const width = embedded.width * best.scale;
    const height = embedded.height * best.scale;
    const column = index % best.columns;
    const row = Math.floor(index / best.columns);
    sheet.drawPage(embedded, {
      x: margin + column * slotWidth + (slotWidth - width) / 2,
      y: sheet.getHeight() - margin - row * slotHeight - height,
      width, height,
    });
  }
  return output.save();
}
