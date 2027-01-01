type Column = {
  heading: string;
  details: string[];
  blocks: Array<{ title: string; note: string }>;
};

export async function exportWeeklyTrainingPdf(weekKey: string, weekLabel: string, columns: Column[]) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", format: "a4", unit: "mm" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 12;
  const top = 29;
  const lineHeight = 4;
  pdf.setProperties({ title: "Plan d’entraînement – " + weekLabel });

  for (let offset = 0; offset < columns.length; offset += 5) {
    const group = columns.slice(offset, offset + 5);
    const width = (pageWidth - 2 * margin) / group.length;
    pdf.setFontSize(9);
    const wrap = (text: string): string[] => pdf.splitTextToSize(text, width - 8);
    const headings = group.map(column => wrap(column.heading));
    const repeatedHeadings = headings.map(lines => lines.slice(0, 3));
    const contents = group.map((column, index) => [
      ...headings[index].slice(3),
      ...column.details.flatMap(wrap),
      ...column.blocks.flatMap(block => ["", ...wrap(block.title), ...(block.note ? wrap(block.note) : [])]),
    ]);
    const headingHeight = 7 + lineHeight * Math.max(...repeatedHeadings.map(lines => lines.length));
    const maxLines = Math.floor((pageHeight - margin - top - headingHeight - 8) / lineHeight);
    const pages = Math.ceil(Math.max(1, ...contents.map(lines => lines.length)) / maxLines);
    for (let page = 0; page < pages; page++) {
      if (offset > 0 || page > 0) pdf.addPage();
      pdf.setTextColor("#6B1A2C").setFont("helvetica", "bold").setFontSize(17);
      pdf.text("Plan d’entraînement", margin, 15);
      pdf.setFont("helvetica", "normal").setFontSize(10);
      pdf.text(weekLabel, margin, 22);
      pdf.setFontSize(9);
      group.forEach((_, index) => {
        const x = margin + index * width;
        pdf.setDrawColor("#DED2CC").rect(x, top, width, pageHeight - margin - top);
        pdf.setFillColor("#6B1A2C").rect(x, top, width, headingHeight, "F");
        pdf.setTextColor("#FFFFFF").text(repeatedHeadings[index], x + 4, top + 5, { lineHeightFactor: 1.2 });
        const lines = contents[index].slice(page * maxLines, (page + 1) * maxLines);
        pdf.setTextColor("#241D1A");
        lines.forEach((line, lineIndex) => pdf.text(line, x + 4, top + headingHeight + 5 + lineIndex * lineHeight));
      });
    }
  }
  pdf.save("entrainement-" + weekKey + ".pdf");
}
