export async function exportPlayerBoxscorePdf({
  team,
  selection,
  headers,
  players,
  totals,
}: {
  team: string;
  selection: string;
  headers: string[];
  players: string[][];
  totals: string[] | undefined;
}) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", format: "a3" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const rowHeight = 7;
  const nameWidth = 62;
  const startsWidth = 23;
  const timeWidth = 20;
  const remainingWidth = pageWidth - margin * 2 - nameWidth - startsWidth - timeWidth;
  const columnWidth = remainingWidth / (headers.length - 3);
  const widths = headers.map((header, index) =>
    index === 0 ? nameWidth : header === "Cinq de départ" ? startsWidth : header === "MIN" ? timeWidth : columnWidth,
  );
  let y = 0;

  function drawRow(cells: string[], kind: "header" | "player" | "alternate" | "totals") {
    const header = kind === "header";
    doc.setFillColor(header ? "#6B1A2C" : kind === "totals" ? "#EEE4DE" : kind === "alternate" ? "#F7F5F5" : "#FFFFFF");
    doc.rect(margin, y, pageWidth - margin * 2, rowHeight, "F");
    doc.setTextColor(header ? "#FFFFFF" : "#23181D");
    doc.setFont("helvetica", header || kind === "totals" ? "bold" : "normal");
    let x = margin;
    cells.forEach((value, index) => {
      doc.setFontSize(8);
      const width = widths[index];
      const lines = doc.splitTextToSize(value.trim().replace(/\u202f/g, " ").replace(/−/g, "-"), width - 2) as string[];
      doc.text(lines.slice(0, 2), index ? x + width / 2 : x + 1, y + (lines.length > 1 ? 2.8 : 4.7), {
        align: index ? "center" : "left",
        lineHeightFactor: 1.05,
      });
      x += width;
    });
    y += rowHeight;
  }

  function beginPage() {
    doc.setFont("helvetica", "bold");
    doc.setTextColor("#6B1A2C");
    doc.setFontSize(19);
    doc.text(`Box-score joueurs · ${team}`, margin, 17, { maxWidth: pageWidth - margin * 2 });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(selection, margin, 24);
    y = 31;
    drawRow(headers, "header");
  }

  function ensureSpace() {
    if (y + rowHeight <= pageHeight - 15) return;
    doc.addPage();
    beginPage();
  }

  beginPage();
  players.forEach((row, i) => {
    ensureSpace();
    drawRow(row, i % 2 ? "alternate" : "player");
  });
  if (totals) {
    ensureSpace();
    drawRow(totals, "totals");
  }

  for (let page = 1; page <= doc.getNumberOfPages(); page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor("#66575E");
    doc.text(`MyBasket · ${page}/${doc.getNumberOfPages()}`, pageWidth - margin, pageHeight - 8, { align: "right" });
  }

  const teamSlug = team.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  doc.save(`boxscore-joueurs-${teamSlug || "equipe"}.pdf`);
}
