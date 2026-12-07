"use client";

import { useState } from "react";
import { createCommunicationCampaign, sendCommunicationCampaign, type ResolvedRecipient } from "@/lib/club-communication-pro";
import type { ClubEvent } from "@/lib/club-engine";

export default function ClubMatchMessage({ event, team, canShare, recipients }: { event: ClubEvent; team: string; canShare: boolean; recipients: ResolvedRecipient[] }) {
  const [template,setTemplate] = useState("convocation");
  const [leadMinutes,setLeadMinutes] = useState(30);
  const [meeting, setMeeting] = useState("");
  const [groupDeparture,setGroupDeparture] = useState(false);
  const [departureTime,setDepartureTime] = useState("");
  const [matchLocation,setMatchLocation] = useState(event.location);
  const [away,setAway] = useState(/\bextérieur\b/i.test(event.description) || /\s@\s/.test(event.title));
  const [directTravel,setDirectTravel] = useState(true);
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
    ...(matchLocation.trim() ? [`Lieu du match : ${matchLocation.trim()}`] : []),
    ...(rendezVous ? [`Rendez-vous sur place : ${rendezVous}.`] : []),
    ...(away && groupDeparture && meeting && departureTime ? [`Départ en groupe à ${departureTime.replace(":", " h ")} depuis ${meeting}.`] : []),
    "", "Merci de nous confirmer la disponibilité de votre enfant.",
    ...(away ? [
      "", (!groupDeparture || directTravel) ? "Vous pouvez vous rendre directement au lieu du match. Merci de nous prévenir si vous le faites." : "Le départ se fait avec le groupe depuis le lieu de rendez-vous indiqué ci-dessus.",
      "Pour organiser le déplacement, merci de nous préciser si vous pouvez emmener d’autres joueurs (et combien de places vous avez), ou si votre enfant a besoin d’être emmené.",
    ] : []), "",
    "Merci d’avance et bonne fin de journée.", "", "Le staff",
  ].join("\n");

  async function sendEmail() {
    if (!recipients.length || !matchLocation.trim() || (away && groupDeparture && (!meeting.trim() || !departureTime)) || sending || !window.confirm(`Envoyer la convocation à ${recipients.length} adresse(s) parent ?`)) return;
    setSending(true);
    setFeedback("");
    try {
      const subject = `${template === "rappel" ? "Rappel" : "Convocation"} · ${team} · ${event.title}`;
      const campaign = await createCommunicationCampaign({
        clubId:event.clubId,title:subject,subject,body:message,
        filters:{target:"parents",teamId:event.teamId,convocationEventId:event.id,askTransport:away,allowDirect:!groupDeparture || directTravel},recipients,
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
    <label>Lieu du match <input value={matchLocation} onChange={event => setMatchLocation(event.target.value)} placeholder="Nom du gymnase et adresse" required /></label>
    <label><input type="checkbox" checked={away} onChange={event => setAway(event.target.checked)} /> Match à l’extérieur</label>
    {away && <label><input type="checkbox" checked={groupDeparture} onChange={event => setGroupDeparture(event.target.checked)} /> Prévoir un départ en groupe</label>}
    {away && groupDeparture && <label><input type="checkbox" checked={directTravel} onChange={event => setDirectTravel(event.target.checked)} /> Les familles peuvent aller directement au gymnase</label>}
    <label>Délai avant le coup d’envoi <select value={leadMinutes} disabled={event.startMin == null} onChange={event => setLeadMinutes(Number(event.target.value))}>
      {[0,15,20,30,45,60,75,90,120].map(minutes=><option key={minutes} value={minutes}>{minutes} min avant le match</option>)}
    </select></label>
    {rendezVous && <small>Rendez-vous calculé : {rendezVous}</small>}
    {away && groupDeparture && <>
      <label>Lieu du départ <input value={meeting} onChange={event => setMeeting(event.target.value)} /></label>
      <label>Heure du départ <input type="time" value={departureTime} onChange={event => setDepartureTime(event.target.value)} /></label>
    </>}
    <label htmlFor="club-match-message">Message de convocation</label>
    <textarea id="club-match-message" rows={8} value={message} onChange={(e) => {
      setDraft(e.target.value);
      setCopied(false);
    }} />
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
      {canShare ? <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">Ouvrir WhatsApp</a> : <span>Sélectionne les joueurs pour ouvrir WhatsApp.</span>}
      <button type="button" disabled={sending || !recipients.length || !matchLocation.trim() || (away && groupDeparture && (!meeting.trim() || !departureTime)) || !message.trim()} onClick={() => void sendEmail()}>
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
