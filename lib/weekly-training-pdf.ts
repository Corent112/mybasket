type Column = {
  heading: string;
  details: string[];
  blocks: Array<{ title: string; note: string }>;
};

export async function exportWeeklyTrainingPdf(weekKey: string, weekLabel: string, columns: Column[]) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", format: "a4", unit: "mm" });
  const margin = 10;
  const top = 26;
  const pageWidth = pdf.internal.pageSize.getWidth() - 2 * margin;
  const availableHeight = pdf.internal.pageSize.getHeight() - top - margin;
  const rows: Column[][] = [];
  for (let offset = 0; offset < columns.length; offset += 7) {
    rows.push(columns.slice(offset, offset + 7));
  }

  pdf.setProperties({ title: "Plan d’entraînement – " + weekLabel });
  pdf.setTextColor("#6B1A2C").setFont("helvetica", "bold").setFontSize(16);
  pdf.text("Plan d’entraînement", margin, 15);
  pdf.setFont("helvetica", "normal").setFontSize(10);
  pdf.text(weekLabel, margin, 21);

  function measure(fontSize: number) {
    const padding = fontSize * 0.3;
    const lineHeight = fontSize * 0.46;
    pdf.setFontSize(fontSize);
    const layout = rows.map(row => {
      const width = pageWidth / row.length;
      const wrap = (text: string): string[] => pdf.splitTextToSize(text, width - 2 * padding);
      pdf.setFont("helvetica", "bold");
      const headings = row.map(column => wrap(column.heading));
      pdf.setFont("helvetica", "normal");
      const contents = row.map(column => [
        ...column.details.flatMap(wrap),
        ...column.blocks.flatMap(block => ["", ...wrap(block.title), ...(block.note ? wrap(block.note) : [])]),
      ]);
      const headingHeight = 2 * padding + lineHeight * Math.max(...headings.map(lines => lines.length));
      const height = headingHeight + 2 * padding + lineHeight * Math.max(...contents.map(lines => lines.length));
      return { width, headings, contents, headingHeight, height };
    });
    const height = layout.reduce((sum, row) => sum + row.height + padding, 0);
    return { layout, height, padding, lineHeight, fontSize };
  }

  let fitted = measure(9);
  if (fitted.height > availableHeight) {
    let lower = 0;
    let upper = 9;
    for (let index = 0; index < 24; index++) {
      const candidate = measure((lower + upper) / 2);
      if (candidate.height <= availableHeight) {
        fitted = candidate;
        lower = candidate.fontSize;
      } else {
        upper = candidate.fontSize;
      }
    }
  }

  const { layout, padding, lineHeight, fontSize } = fitted;
  let y = top;
  pdf.setFontSize(fontSize);
  for (const row of layout) {
    row.headings.forEach((lines, index) => {
      const x = margin + index * row.width;
      pdf.setDrawColor("#DED2CC").rect(x, y, row.width, row.height);
      pdf.setFillColor("#6B1A2C").rect(x, y, row.width, row.headingHeight, "F");
      pdf.setTextColor("#FFFFFF").setFont("helvetica", "bold");
      lines.forEach((line, i) => pdf.text(line, x + padding, y + padding + (i + 1) * lineHeight));
      pdf.setTextColor("#241D1A").setFont("helvetica", "normal");
      row.contents[index].forEach((line, i) => pdf.text(line, x + padding, y + row.headingHeight + padding + (i + 1) * lineHeight));
    });
    y += row.height + padding;
  }
  pdf.save("entrainement-" + weekKey + ".pdf");
}
