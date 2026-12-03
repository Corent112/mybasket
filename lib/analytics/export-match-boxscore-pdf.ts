export type MatchBoxscoreRow = {
  cells: (string | number)[];
  summary?: "team" | "opponent";
};

export async function exportMatchBoxscorePdf({
  team, opponent, date, us, them, rows,
}: {
  team: string; opponent: string; date: string; us: number; them: number; rows: MatchBoxscoreRow[];
}) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const headers = ["Joueur", "Temps", "PTS", "2PTS", "3PTS", "LF", "RO", "RD", "RT", "PD", "INT", "CT", "BP", "FPRO", "FPER", "ÉVAL", "+/-"];
  const widths = [55, 17, 12, 16, 16, 16, 11, 11, 11, 11, 11, 11, 11, 14, 14, 13, 13];
  const margin = 12;
  const tableWidth = widths.reduce((sum, width) => sum + width, 0);
  let y = 33;

  function drawRow(cells: MatchBoxscoreRow["cells"], fill: string, header = false, bold = false) {
    pdf.setFillColor(fill);
    pdf.rect(margin, y, tableWidth, 7, "F");
    pdf.setTextColor(header ? "#ffffff" : "#261a1f");
    pdf.setFont("helvetica", header || bold ? "bold" : "normal");
    pdf.setFontSize(8.5);
    let x = margin;
    cells.forEach((value, index) => {
      const width = widths[index];
      const label = pdf.splitTextToSize(String(value), width - 3)[0] ?? "";
      pdf.text(label, x + (index ? width / 2 : 1.5), y + 4.7, { align: index ? "center" : "left" });
      x += width;
    });
    y += 7;
  }

  function drawHeading() {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(18);
    pdf.setTextColor("#6b1a2c");
    pdf.text("Box-score du match", margin, 17);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(11);
    pdf.text(`${team}  ${us} – ${them}  ${opponent}  ·  ${date}`, margin, 25);
    y = 33;
    drawRow(headers, "#6b1a2c", true);
  }

  drawHeading();
  rows.forEach(({ cells, summary }, index) => {
    const nextIsSummary = rows[index + 1]?.summary;
    if (y + (nextIsSummary ? 14 : 7) > 196) {
      pdf.addPage();
      drawHeading();
    }
    const fill = summary === "team" ? "#f2e7dc" : summary === "opponent" ? "#f3e4ea" : index % 2 ? "#f7f5f5" : "#ffffff";
    drawRow(cells, fill, false, Boolean(summary));
  });
  const filename = opponent.replace(/[^a-z0-9-]+/gi, "-");
  pdf.save(`boxscore-${filename}-${date}.pdf`);
}
