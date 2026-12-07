"use client";

import { useState } from "react";
import { createCommunicationCampaign, sendCommunicationCampaign, type ResolvedRecipient } from "@/lib/club-communication-pro";
import type { ClubEvent } from "@/lib/club-engine";

export default function ClubMatchMessage({ event, team, canShare, recipients }: { event: ClubEvent; team: string; canShare: boolean; recipients: ResolvedRecipient[] }) {
  const [template,setTemplate] = useState("convocation");
  const [leadMinutes,setLeadMinutes] = useState(30);
  const [meeting, setMeeting] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [sending,setSending] = useState(false);
  const [feedback,setFeedback] = useState("");
  const [copied, setCopied] = useState(false);
  const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" })
    .format(new Date(event.eventDate + "T12:00:00Z"));
  const time = event.startMin == null ? "" :
    `${Math.floor(event.startMin / 60)} h ${String(event.startMin % 60).padStart(2, "0")}`;
  const rendezVous = event.startMin == null
    ? ""
    : new Intl.DateTimeFormat("fr-FR", {dateStyle:"long",timeStyle:"short",timeZone:"UTC"})
        .format(new Date(new Date(event.eventDate + "T00:00:00Z").getTime() + (event.startMin - leadMinutes) * 60000));
  const message = draft ?? [
    "Bonjour,", "",
    template === "rappel" ? `Petit rappel concernant le match de l’équipe ${team}.` : `Votre enfant est convoqué pour le match de l’équipe ${team}.`,
    `${event.title} · ${date}${time ? ` à ${time}` : ""}.`,
    ...(event.location ? [`Le match se jouera à l’adresse suivante : ${event.location}.`] : []),
    ...(rendezVous || meeting ? [`Rendez-vous ${[rendezVous,meeting].filter(Boolean).join(" · ")}.`] : []),
    "", "Merci de nous confirmer la disponibilité de votre enfant.", "",
    "Merci d’avance et bonne fin de journée.", "", "Le staff",
  ].join("\n");

  async function sendEmail() {
    if (!recipients.length || sending || !window.confirm(`Envoyer la convocation à ${recipients.length} adresse(s) parent ?`)) return;
    setSending(true);
    setFeedback("");
    try {
      const subject = `${template === "rappel" ? "Rappel" : "Convocation"} · ${team} · ${event.title}`;
      const campaign = await createCommunicationCampaign({
        clubId:event.clubId,title:subject,subject,body:message,
        filters:{target:"parents",teamId:event.teamId},recipients,
      });
      await sendCommunicationCampaign(campaign.id);
      setFeedback("Envoi traité. Les résultats sont disponibles dans Communication.");
    } catch (issue) {setFeedback(issue instanceof Error ? issue.message : "Envoi impossible.");}
    finally {setSending(false);}
  }

  return <section aria-label="Message de convocation" style={{ display: "grid", gap: 8, margin: "16px 0" }}>
    <label>Modèle de message <select value={template} onChange={event => {setTemplate(event.target.value);setDraft(null);setCopied(false);}}>
      <option value="convocation">Convocation de match</option><option value="rappel">Rappel de match</option>
    </select></label>
    <label>Délai avant le coup d’envoi <select value={leadMinutes} disabled={event.startMin == null} onChange={event => setLeadMinutes(Number(event.target.value))}>
      {[0,15,20,30,45,60,75,90,120].map(minutes=><option key={minutes} value={minutes}>{minutes} min avant le match</option>)}
    </select></label>
    {rendezVous && <small>Rendez-vous calculé : {rendezVous}</small>}
    <label htmlFor="club-match-meeting">{event.startMin == null ? "Heure et lieu de rendez-vous" : "Lieu du rendez-vous (facultatif)"}</label>
    <input id="club-match-meeting" value={meeting} onChange={(e) => setMeeting(e.target.value)} />
    <label htmlFor="club-match-message">Message de convocation</label>
    <textarea id="club-match-message" rows={8} value={message} onChange={(e) => {
      setDraft(e.target.value);
      setCopied(false);
    }} />
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
      {canShare ? <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">Ouvrir WhatsApp</a> : <span>Sélectionne les joueurs pour ouvrir WhatsApp.</span>}
      <button type="button" disabled={sending || !recipients.length || !message.trim()} onClick={() => void sendEmail()}>
        {sending ? "Envoi…" : `Envoyer par e-mail (${recipients.length})`}
      </button>
      {feedback && <span role="status">{feedback}</span>}
      <button type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(message);
          setCopied(true);
        } catch {
          document.getElementById("club-match-message")?.focus();
        }
      }}>Copier le message</button>
      {draft !== null && <button type="button" onClick={() => { setDraft(null); setCopied(false); }}>Rétablir le modèle</button>}
      {copied && <span role="status">Message copié</span>}
    </div>
  </section>;
}
