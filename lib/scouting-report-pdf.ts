import { plainCommentText } from "./scouting-comment-format";
import { jsPDF } from "jspdf";
import {
  average, formatRating, groups, identity, morphology, playerName, positionLabel, primaryPosition,
  radarPoint, ratingValue, scoutingRadar, secondaryPositions, type Player,
} from "./scouting-player";

export function buildScoutingReport(player: Player) {
  const pdf = new jsPDF({ format: "a4", compress: true });
  const f = player.fields;
  const name = playerName(player) || "Joueur";
  const accent = "#6b1a2c";
  const gold = "#d4a24c";
  const left = 14;
  const right = 196;
  let y = 16;

  function ensureSpace(height: number) {
    if (y + height > 282) {
      pdf.addPage();
      y = 16;
    }
  }

  function text(value: string, width = right - left, size = 10) {
    pdf.setFont("helvetica", "normal").setFontSize(size).setTextColor("#33252a");
    const lines: string[] = pdf.splitTextToSize(value, width);
    const lineHeight = size * 0.43;
    for (const line of lines) {
      ensureSpace(lineHeight);
      pdf.text(line, left, y);
      y += lineHeight;
    }
    y += 1.5;
  }

  function heading(title: string, score?: string) {
    ensureSpace(20);
    y += 4;
    pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(accent);
    pdf.text(title, left, y);
    if (score) pdf.text(score, right, y, { align: "right" });
    pdf.setDrawColor(gold).setLineWidth(0.35).line(left, y + 2, right, y + 2);
    y += 9;
  }

  function rating(value?: string) {
    return ratingValue(value) === null ? "Non évalué" : formatRating(ratingValue(value)) + " / 5";
  }

  pdf.setProperties({ title: "Rapport de scouting - " + name });
  pdf.setFont("helvetica", "bold").setFontSize(10).setTextColor(accent);
  pdf.text("MYBASKET · RAPPORT DE SCOUTING", left, y);
  y += 10;
  text(name, 140, 21);

  let photoAdded = false;
  if (player.photo && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(player.photo)) {
    try {
      const photo = pdf.getImageProperties(player.photo);
      const scale = Math.min(37 / photo.width, 38 / photo.height);
      pdf.addImage(player.photo, photo.fileType, right - photo.width * scale, 16, photo.width * scale, photo.height * scale);
      photoAdded = true;
    } catch {
      // A damaged legacy portrait should not prevent the report from being exported.
    }
  }
  const month = Number(f.naissance?.slice(5, 7));
  const birth = month ? f.naissance.split("-").reverse().join("/") + " · T" + Math.ceil(month / 3) : /^\d{4}$/.test(f.naissance || "") ? f.naissance : "Non renseignée";
  text(`Club : ${f.club || "—"} · Maillot : ${f.maillot || "—"}`, 140);
  text(`Naissance : ${birth}`, 140);
  text(`Poste principal : ${positionLabel(primaryPosition(player)) || "—"}`, 140);
  text(`Postes secondaires : ${secondaryPositions(player).map(positionLabel).filter(Boolean).join(", ") || "—"} · Main forte : ${f.main || "—"}`, 140);
  if (photoAdded) y = Math.max(y, 58);

  heading("Morphologie et croissance");
  for (const [key, label] of [...identity.slice(5), ...morphology]) text(`${label} : ${f[key] || "—"}`);
  if (f.morphoComment) text(f.morphoComment);

  const axes = scoutingRadar(f);
  if (axes.some(axis => axis.score !== null)) {
    ensureSpace(65);
    heading("Toile d’araignée");
    const center = { x: 49, y: y + 22 };
    const point = (index: number, score: number) => {
      const p = radarPoint(index, score);
      return { x: center.x + (p.x - 175) * 0.24, y: center.y + (p.y - 112) * 0.24 };
    };
    pdf.setDrawColor("#d8c6cc").setLineWidth(0.25);
    for (let level = 1; level <= 5; level++) {
      axes.forEach((_, i) => {
        const a = point(i, level);
        const b = point((i + 1) % axes.length, level);
        pdf.line(a.x, a.y, b.x, b.y);
        if (level === 5) pdf.line(center.x, center.y, a.x, a.y);
      });
    }
    for (const [i, axis] of axes.entries()) {
      pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(accent);
      const score = axis.score === null ? "Non évalué" : formatRating(axis.score) + " / 5";
      pdf.text(axis.label + " · " + score, 83, y + 9 + i * 7);
      if (axis.score === null) continue;
      const a = point(i, axis.score);
      const next = axes[(i + 1) % axes.length].score;
      pdf.setDrawColor(accent).setLineWidth(0.5).setFillColor(gold);
      if (next !== null) {
        const b = point((i + 1) % axes.length, next);
        pdf.line(a.x, a.y, b.x, b.y);
      }
      pdf.circle(a.x, a.y, 0.95, "FD");
    }
    y += 49;
  }

  for (const [key, title, criteria] of groups) {
    const score = average(f, key, criteria.length);
    heading(title, score ? score + " / 5" : "Non évalué");
    criteria.forEach((label, index) => text(`${label} · ${rating(f[key + index])}`));
    if (f[key + "Comment"]) text(f[key + "Comment"]);
  }
  heading("Conclusion");
  text(`Niveau immédiat · ${rating(f.niveau)}`);
  text(`Potentiel à 2–3 ans · ${rating(f.potentiel)}`);
  text(`Verdict : ${f.verdict || "En attente"}`);
  text(plainCommentText(f.synthese || "Synthèse non renseignée"));
  const observations = f.scoutingNotesEditedSummary ?? f.scoutingNotesSummary;
  if (observations?.trim()) {
    heading(f.scoutingNotesEditedSummary === undefined && f.scoutingNotesSummaryMode === "recap"
      ? "Récapitulatif des observations" : "Bilan des observations");
    text(plainCommentText(observations));
  }
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page).setFont("helvetica", "normal").setFontSize(8).setTextColor("#6b555e");
    pdf.text(`MyBasket · Scouting · ${page}/${pages}`, right, 289, { align: "right" });
  }
  const safeName = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9-]+/g, "-").slice(0, 130);
  return { bytes: pdf.output("arraybuffer"), filename: `MyBasket-Scouting-${safeName || "joueur"}.pdf` };
}
