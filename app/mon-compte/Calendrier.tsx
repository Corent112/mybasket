"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { calendarOccurrenceDates } from "@/lib/calendar-occurrences";
import { downloadCoachCalendar } from "@/lib/coach-calendar-export";
import { getTeams } from "@/lib/equipes-store";
import { calendarCompetitionAge, calendarOpponent, calendarTeamAge, reconcileCalendarFixtures } from "@/lib/calendar-fixtures";

/* =====================================================================
 * MonCalendrier — transposition fidèle du calendrier de mybasket-app_24.html
 * (markup #accCalendrierSection, CSS .cal-grid/.cal-h/.cal-d/.ev,
 *  fonction renderCalendar, getEventColor, légende). Styles scopés .mb-cal.
 *
 * MODIF : l’« Équipe associée » et les événements proviennent désormais de Supabase.
 * ===================================================================== */

type EventType = "match" | "entrainement" | "tournoi" | "rendezvous" | "autre";
type Venue = "home" | "away" | "";

type Attachment = {
  name: string;
  type: string;
  dataUrl: string;
};

type CalEvent = {
  id: string;
  readOnly?: boolean;
  date: string;        // "YYYY-MM-DD"
  title: string;
  type: EventType;
  venue?: Venue;
  opponent?: string;
  time?: string;
  endTime?: string;
  eventCategory?: string | null;
  loc?: string;
  teamId?: string;
  assignedPlayers?: string[];
  notes?: string;
  attachment?: Attachment;
  sessionId?: string;
  seriesId?: string;
  recurrenceRule?: string;
  participantStatuses?: Record<string, "invited" | "present" | "absent" | "uncertain">;
};

type Player = { id: string; firstName: string };
type Team = { id: string; name: string; category?: string; players: Player[] };


const MONTHS = ["JANVIER", "FÉVRIER", "MARS", "AVRIL", "MAI", "JUIN", "JUILLET", "AOÛT", "SEPTEMBRE", "OCTOBRE", "NOVEMBRE", "DÉCEMBRE"];
const DAYS = ["L", "M", "M", "J", "V", "S", "D"];

const uid = () => Math.random().toString(36).slice(2, 9);
const pad = (n: number) => String(n).padStart(2, "0");
const isPdf = (a: Attachment) => a.type === "application/pdf" || a.name.toLowerCase().endsWith(".pdf");
const isImage = (a: Attachment) => a.type.startsWith("image/");

// ── Équipes réelles depuis Supabase (mapping souple des champs) ──
function normalizeTeamForCalendar(team: any): Team {
  return {
    id: String(team.id ?? ""),
    name: String(team.nom || team.name || team.teamName || "Équipe"),
    category: team.category || team.cat,
    players: (team.players || team.joueurs || team.effectif || team.roster || []).map((p: any) => ({
      id: String(p.id ?? p.playerId ?? uid()),
      firstName:
        p.prenom ||
        p.firstName ||
        (p.name ? String(p.name).split(/\s+/)[0] : "") ||
        p.nom ||
        p.lastName ||
        `#${p.num ?? p.numero ?? p.number ?? ""}`,
    })),
  };
}

function dbTypeToCalendarType(value: string | null | undefined): EventType {
  const type = String(value ?? "").toLowerCase();

  if (type === "health" || type === "appointment") return "rendezvous";
  if (type === "game" || type === "match") return "match";
  if (type === "training" || type === "entrainement" || type === "entraînement") return "entrainement";
  if (type === "formation" || type === "tournoi") return "tournoi";

  return "autre";
}

function calendarTypeToDbType(value: EventType): string {
  if (value === "rendezvous") return "other";
  if (value === "match") return "game";
  if (value === "entrainement") return "training";
  if (value === "tournoi") return "formation";

  return "other";
}

function normalizeCalendarRow(row: any): CalEvent {
  return {
    id: String(row.id ?? ""),
    readOnly: row.can_edit === false,
    date: String(row.event_date ?? ""),
    title: String(row.title ?? "Évènement"),
    type: dbTypeToCalendarType(row.event_category === "health" ? "health" : row.event_type),
    eventCategory: row.event_category,
    endTime: row.end_time ? String(row.end_time).slice(0, 5) : undefined,
    time: row.start_time ? String(row.start_time).slice(0, 5) : undefined,
    loc: row.location ?? undefined,
    notes: row.description ?? undefined,
    teamId: row.team_id ? String(row.team_id) : undefined,
    assignedPlayers: Array.isArray(row.assigned_player_ids) ? row.assigned_player_ids.map(String) : [],
    sessionId: row.session_id ? String(row.session_id) : undefined,
    seriesId: row.series_id ? String(row.series_id) : undefined,
    recurrenceRule: row.recurrence_rule ? String(row.recurrence_rule) : undefined,
    participantStatuses: row.participant_statuses && typeof row.participant_statuses === "object" ? row.participant_statuses : {},
    opponent:
      dbTypeToCalendarType(row.event_type) === "match"
        ? calendarOpponent(String(row.title ?? "")) || undefined
        : undefined,
    venue:
      dbTypeToCalendarType(row.event_type) === "match"
        ? (
            /extérieur/i.test(String(row.location ?? "") + " " + String(row.description ?? ""))
              ? "away"
              : /domicile/i.test(String(row.location ?? "") + " " + String(row.description ?? ""))
                ? "home"
                : ""
          )
        : "",
    attachment: row.attachment_url
      ? {
          name: "Pièce jointe",
          type: String(row.attachment_url).startsWith("data:application/pdf")
            ? "application/pdf"
            : String(row.attachment_url).startsWith("data:image/")
              ? "image/*"
              : "text/plain",
          dataUrl: row.attachment_url,
        }
      : undefined,
  };
}

// Schéma de couleurs identique au HTML de référence (getEventColor)
function getEventColor(ev: CalEvent): { bg: string; fg: string } {
  if (ev.type === "match") {
    if (ev.venue === "away") return { bg: "#B91C38", fg: "#fff" };
    if (ev.venue === "home") return { bg: "#13733C", fg: "#fff" };
    return { bg: "#6B7280", fg: "#fff" };
  }
  if (ev.type === "entrainement") return { bg: "#2563EB", fg: "#fff" };
  if (ev.type === "tournoi") return { bg: "#F59E0B", fg: "#241700" };
  return { bg: "#60A5FA", fg: "#10213D" };
}
function venueLabel(ev: CalEvent): string {
  if (ev.type === "match") return ev.venue === "home" ? "🏠 " : ev.venue === "away" ? "🚌 " : "🏀 ";
  if (ev.type === "entrainement") return "🏋 ";
  if (ev.type === "tournoi") return "🏆 ";
  return "📌 ";
}

function calendarEventLabel(ev: CalEvent, teams: Team[]): string {
  if (ev.type !== "match") return ev.title;

  const team = teams.find((item) => item.id === ev.teamId);
  const category = calendarCompetitionAge(ev.notes) ?? calendarTeamAge(team) ?? String(team?.category || "").trim();
  const opponent = String(
    ev.opponent ||
    ev.title.replace(/^Match\s+(?:vs\s+|@\s*)?/i, "")
  ).trim();

  const prefix = category ? `${category} ` : "";
  if (ev.venue === "away") return `${prefix}@ ${opponent}`.trim();
  if (ev.venue === "home") return `${prefix}vs ${opponent}`.trim();
  return `${prefix}${opponent}`.trim();
}

// Ouvre la pièce jointe dans une nouvelle fenêtre et lance l'impression
function printAttachment(att: Attachment) {
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) { window.alert("Autorise les pop-ups pour imprimer la pièce jointe."); return; }
  const safeName = att.name.replace(/[<>&"]/g, "");
  let content: string;
  if (isImage(att)) {
    content = `<img src="${att.dataUrl}" style="max-width:100%;display:block;margin:0 auto" />`;
  } else if (isPdf(att)) {
    content = `<iframe src="${att.dataUrl}" style="border:0;width:100%;height:100vh"></iframe>`;
  } else {
    content = `<p style="font-family:sans-serif">Fichier : ${safeName}</p>` +
      `<a href="${att.dataUrl}" download="${safeName}">Télécharger le fichier</a>`;
  }
  win.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${safeName}</title>` +
    `<style>html,body{margin:0;padding:0}</style></head>` +
    `<body onload="setTimeout(function(){try{window.focus();window.print();}catch(e){}},400)">${content}</body></html>`
  );
  win.document.close();
}

export default function MonCalendrier() {
  const supabase = createClient();

  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth()); // 0..11
  const [rows, setRows] = useState<Parameters<typeof reconcileCalendarFixtures>[0]>([]);
  const [loading, setLoading] = useState(true);

  // Équipes réelles (« Mes équipes »)
  const [teams, setTeams] = useState<Team[]>([]);
  const events = useMemo(() => reconcileCalendarFixtures(rows, teams).map(normalizeCalendarRow), [rows, teams]);

  // Modale événement (créer / éditer)
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fTitle, setFTitle] = useState("");
  const [fDate, setFDate] = useState("");
  const [fTime, setFTime] = useState("");
  const [fEndTime, setFEndTime] = useState("");
  const [fRepeat, setFRepeat] = useState<"none" | "weekly" | "biweekly" | "monthly">("none");
  const [fRepeatUntil, setFRepeatUntil] = useState("");
  const savingLock=useRef(false);
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState("");
  const [channels,setChannels]=useState<string[]>([]);
  const [available,setAvailable]=useState({email:false,push:false,sms:false});
  const [readOnlyEvent,setReadOnlyEvent]=useState<CalEvent|null>(null);
  useEffect(()=>{fetch("/api/calendar/notify").then(r=>r.ok?r.json():null).then(value=>{if(value)setAvailable(value)}).catch(()=>{})},[]);
  const [appointmentType,setAppointmentType] = useState("Médical");
  const [fType, setFType] = useState<EventType>("entrainement");
  const [fVenue, setFVenue] = useState<Venue>("home");
  const [fOpp, setFOpp] = useState("");
  const [fLoc, setFLoc] = useState("");
  const [fTeam, setFTeam] = useState<string>("");
  const [fPlayers, setFPlayers] = useState<string[]>([]);
  const [fNotes, setFNotes] = useState("");
  const [fAttach, setFAttach] = useState<Attachment | null>(null);
  const [fStatuses, setFStatuses] = useState<Record<string, "invited" | "present" | "absent" | "uncertain">>({});

  // Modale de prévisualisation de la pièce jointe
  const [preview, setPreview] = useState<Attachment | null>(null);

  const togglePlayer = (pid: string) =>
    setFPlayers((p) => (p.includes(pid) ? p.filter((x) => x !== pid) : [...p, pid]));
  const selectedTeam = teams.find((t) => t.id === fTeam) || null;

  // Upload → stocke name / type / dataUrl via FileReader
  const onAttach = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setFAttach({ name: file.name, type: file.type, dataUrl: String(reader.result || "") });
    reader.readAsDataURL(file);
  };

  /* Chargement Supabase au montage */
  useEffect(() => {
    initialize();
    const refresh = () => void loadEvents();
    window.addEventListener("mybasket:calendar-updated", refresh);
    return () => window.removeEventListener("mybasket:calendar-updated", refresh);
  }, []);

  async function initialize() {
    await Promise.all([loadTeams(), loadEvents()]);
  }

  async function loadTeams() {
    try {
      const loadedTeams = await getTeams();
      setTeams((loadedTeams ?? []).filter((team) => !team.isScoutTeam && !team.scout).map(normalizeTeamForCalendar).filter((t) => t.id));
    } catch (error) {
      console.error("Erreur chargement équipes calendrier:", error);
      setTeams([]);
    }
  }

  async function loadEvents() {
    setLoading(true);

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      setRows([]);
      setLoading(false);
      return;
    }

    const response = await fetch("/api/calendar/feed");
    const feed = await response.json().catch(()=>({}));
    const data = feed.events;
    const error = response.ok ? null : {message: feed.error || "Calendrier indisponible",code: response.status,details:null,hint:null};

    if (error) {
      console.error("Erreur chargement calendrier:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      setRows([]);
      setLoading(false);
      return;
    }

    setRows(data ?? []);
    setLoading(false);
  }

  /* Navigation mois (identique calPrev/calNext) */
  const prev = () => { if (month === 0) { setMonth(11); setYear((y) => y - 1); } else setMonth((m) => m - 1); };
  const next = () => { if (month === 11) { setMonth(0); setYear((y) => y + 1); } else setMonth((m) => m + 1); };

  /* Calcul grille (identique renderCalendar) */
  const startDay = (new Date(year, month, 1).getDay() + 6) % 7;
  const dim = new Date(year, month + 1, 0).getDate();
  const title = `${MONTHS[month][0]}${MONTHS[month].slice(1).toLowerCase()} ${year}`;

  /* Modale événement */
  const openCreate = (ds: string) => {
    setEditingId(null); setChannels([]); setAppointmentType("Médical");
    setFTitle(""); setFDate(ds); setFTime(""); setFEndTime(""); setFRepeat("none"); setFRepeatUntil(""); setFType("entrainement");
    setFVenue("home"); setFOpp(""); setFLoc("");
    setFTeam(""); setFPlayers([]); setFStatuses({}); setFNotes(""); setFAttach(null);
    setOpen(true);
  };
  const openEdit = (id: string) => {
    const e = events.find((x) => x.id === id); if (!e) return;
    if(e.readOnly){setReadOnlyEvent(e);return;}
    setEditingId(id);
    setFTitle(e.title); setFDate(e.date); setFTime(e.time || ""); setFEndTime(e.endTime || ""); setFRepeat("none"); setFRepeatUntil(""); setFType(e.type);
    setFVenue(e.venue || "home"); setFOpp(e.opponent || ""); setFLoc(e.loc || "");
    setFTeam(e.teamId || ""); setFPlayers(e.assignedPlayers || []); setFStatuses(e.participantStatuses || {});
    setAppointmentType(e.notes?.match(/Type de rendez-vous : ([^•\n]+)/)?.[1]?.trim() || "Médical"); setFNotes((e.notes || "").replace(/Type de rendez-vous : [^•\n]+[•]?/g,"")); setFAttach(e.attachment || null);
    setOpen(true);
  };
  async function notifyEvent(eventId:string){
    if(!channels.length||!fPlayers.length)return;
    try {
    setNotice("Évènement enregistré · Envoi des notifications…");
    const response=await fetch("/api/calendar/notify",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json"},body:JSON.stringify({eventId,channels})});
    const result=await response.json().catch(()=>({}));
    setNotice(response.ok?`Évènement enregistré · ${result.sent||0} notification(s) transmise(s)${result.missing?` · ${result.missing} contact(s) ou appareil(s) non renseigné(s)`:""}${result.failed?` · ${result.failed} envoi(s) impossible(s)`:""}`:result.error||"Évènement enregistré ; notifications indisponibles.");
    } catch {setNotice("Évènement enregistré ; les notifications n’ont pas pu être transmises.")}
  }
  const saveEvent = async () => {
    if (!fDate || savingLock.current) return; // seule la date est requise (le titre est optionnel)

    if (!editingId && fRepeat !== "none" && (!fRepeatUntil || fRepeatUntil <= fDate)) {
      window.alert("Choisis une date de fin après le premier événement.");
      return;
    }
    savingLock.current = true;
    setSaving(true);
    setNotice("");
    try {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      window.alert("Connecte-toi pour enregistrer un événement.");
      return;
    }

    const existing = events.find((event) => event.id === editingId);
    const payload = {
      id: editingId || crypto.randomUUID(),
      user_id: user.id,
      owner_id: user.id,
      team_id: fTeam || null,
      title:
        fType === "match"
          ? (fTitle.trim() || `Match${fOpp.trim() ? ` vs ${fOpp.trim()}` : ""}`)
          : (fTitle.trim() || (fType === "rendezvous" ? `Rendez-vous · ${appointmentType}` : fType === "tournoi" ? "Tournoi" : fType === "autre" ? "Évènement" : "Entraînement")),
      description: [
        fType === "rendezvous" ? `Type de rendez-vous : ${appointmentType}` : "",
        fNotes.trim(),
        fType === "match" && fVenue === "home" ? "Domicile" : "",
        fType === "match" && fVenue === "away" ? "Extérieur" : "",
      ].filter(Boolean).join(" • ") || null,
      event_date: fDate,
      start_time: fTime || null,
      end_time: fEndTime || null,
      location:
        fType === "match" && !fLoc.trim()
          ? (fVenue === "home" ? "Domicile" : fVenue === "away" ? "Extérieur" : null)
          : (fLoc || null),
      event_type: calendarTypeToDbType(fType),
      event_category: fType === "rendezvous" ? "health" : (fType === existing?.type ? existing.eventCategory ?? null : null),
      session_id: existing?.sessionId || null,
      assigned_player_ids: fPlayers,
      participant_statuses: Object.fromEntries(fPlayers.map((id) => [id, fStatuses[id] || "invited"])),
      attachment_url: fAttach?.dataUrl || null,
      visibility: "private",
      updated_at: new Date().toISOString(),
    };

    if (!editingId && fRepeat !== "none") {
      const dates = calendarOccurrenceDates(fDate, fRepeatUntil, fRepeat);
      const seriesId = crypto.randomUUID();
      const recurringRows = dates.map((eventDate,index) => ({ ...payload, id:index===0?payload.id:crypto.randomUUID(), event_date: eventDate, series_id: seriesId, recurrence_rule: fRepeat }));
      const { error } = await supabase.from("calendar_events").insert(recurringRows);
      if (error) {
        console.error("Erreur création récurrence:", error);
        window.alert(`Impossible de créer la récurrence : ${error.message}`);
        return;
      }
      setYear(Number(fDate.slice(0, 4)));
      setMonth(Number(fDate.slice(5, 7)) - 1);
      window.dispatchEvent(new Event("mybasket:calendar-updated"));
      setNotice(`${dates.length} événements enregistrés.`);
      void notifyEvent(payload.id);
      setOpen(false);
      return;
    }

    if (editingId) {
      const { error } = await supabase
        .from("calendar_events")
        .update(payload)
        .eq("id", editingId)
        .or(`user_id.eq.${user.id},owner_id.eq.${user.id}`);

      if (error) {
        console.error("Erreur modification événement:", {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        window.alert(`Impossible de modifier l'événement : ${error.message}`);
        return;
      }
    } else {
      const { error } = await supabase.from("calendar_events").insert({ ...payload, series_id: null, recurrence_rule: null });

      if (error) {
        console.error("Erreur création événement:", {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        window.alert(`Impossible de créer l'événement : ${error.message}`);
        return;
      }
    }

    setYear(Number(fDate.slice(0, 4)));
    setMonth(Number(fDate.slice(5, 7)) - 1);
    window.dispatchEvent(new Event("mybasket:calendar-updated"));
    void notifyEvent(payload.id);
    setOpen(false);
    } catch(error){setNotice(error instanceof Error?error.message:"Enregistrement impossible.")} finally{savingLock.current=false;setSaving(false)}
  };

  const deleteEvent = async () => {
    if (!editingId) return;
    if (!window.confirm("Supprimer cet événement ?")) return;

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      window.alert("Connecte-toi pour supprimer un événement.");
      return;
    }

    const { error } = await supabase
      .from("calendar_events")
      .delete()
      .eq("id", editingId)
      .or(`user_id.eq.${user.id},owner_id.eq.${user.id}`);

    if (error) {
      console.error("Erreur suppression événement:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      window.alert(`Impossible de supprimer l'événement : ${error.message}`);
      return;
    }

    await loadEvents();
    setOpen(false);
  };

  if (loading) {
    return (
      <div className="mb-cal">
        <div className="cal-head">
          <h2 className="cal-title">{title}</h2>
        </div>
        <p style={{ color: "#6B6B6B", fontWeight: 700 }}>Chargement du calendrier...</p>
        <style jsx>{`
          .mb-cal{
            --bordeaux:#6B1A2C; --or:#D4A24C; --or-l:#E8C078;
            --noir:#0F0F12; --blanc:#FFFFFF;
            --gris-bg:#F5F5F5; --gris-med:#C8C8C8; --gris-text:#6B6B6B; --rouge:#B91C38;
            --varsity:var(--font-roboto, Arial), sans-serif;
            color:var(--noir);
          }
          .cal-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:.85rem;flex-wrap:wrap;gap:.5rem}
          .cal-title{font:750 clamp(1.35rem,3vw,1.8rem)/1.2 system-ui,sans-serif;margin:0}
        `}</style>
      </div>
    );
  }

  return (
    <div className="mb-cal">
      {notice&&<p role="status" style={{padding:12,background:"#faf5ee",borderRadius:12,color:"#6b1a2c"}}>{notice}</p>}
      {readOnlyEvent&&<div className="cal-overlay" onClick={()=>setReadOnlyEvent(null)}><section role="dialog" aria-modal="true" aria-label="Évènement partagé" className="cal-modal" onClick={e=>e.stopPropagation()}><h3>{readOnlyEvent.title}</h3><p>{readOnlyEvent.date} · {readOnlyEvent.time}</p><p>{readOnlyEvent.loc}</p><p style={{whiteSpace:"pre-wrap"}}>{readOnlyEvent.notes}</p><p>Évènement partagé par ton équipe.</p><button type="button" className="btn btn-outline" onClick={()=>setReadOnlyEvent(null)}>Fermer</button></section></div>}
      {/* En-tête : titre + navigation + ajout (markup d'origine) */}
      <div className="cal-head">
        <h2 className="cal-title">{title}</h2>
        <div className="cal-actions">
          <button className="btn btn-outline btn-small" onClick={prev}>‹</button>
          <button className="btn btn-outline btn-small" onClick={next}>›</button>
          <button type="button" className="btn btn-outline btn-small" title="Télécharger les matchs, entraînements et tournois pour Google Agenda ou Apple Calendrier" onClick={() => downloadCoachCalendar(events)}>Exporter l’agenda (.ics)</button>
          <button className="btn btn-black btn-small" onClick={() => openCreate(`${year}-${pad(month + 1)}-${pad(Math.min(today.getDate(), dim))}`)}>+ Événement</button>
        </div>
      </div>

      {/* Grille calendrier */}
      <div className="cal-grid">
        {DAYS.map((d, i) => <div key={"h" + i} className="cal-h">{d}</div>)}
        {Array.from({ length: startDay }).map((_, i) => <div key={"e" + i} className="cal-d empty" />)}
        {Array.from({ length: dim }).map((_, i) => {
          const d = i + 1;
          const ds = `${year}-${pad(month + 1)}-${pad(d)}`;
          const evs = events.filter((e) => e.date === ds);
          const isT = year === today.getFullYear() && month === today.getMonth() && d === today.getDate();
          return (
            <div key={"d" + d} className={"cal-d" + (isT ? " today" : "")} onClick={() => openCreate(ds)}>
              <div className="dn">{d}</div>
              {evs.map((e) => {
                const col = getEventColor(e);
                const label = calendarEventLabel(e, teams);
                const tip = `${label}${e.time ? " · " + e.time : ""}${e.venue === "home" ? " · 🏠 Domicile" : e.venue === "away" ? " · 🚌 Extérieur" : ""}${e.loc ? " · " + e.loc : ""}`;
                return (
                  <div
                    key={e.id}
                    className="ev"
                    style={{ background: col.bg, color: col.fg }}
                    title={tip}
                    onClick={(ev) => { ev.stopPropagation(); openEdit(e.id); }}
                  >
                    {venueLabel(e)}{label}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Légende (markup d'origine) */}
      <div className="cal-legend">
        <span className="leg-title">Légende :</span>
        <span className="leg-item"><span className="leg-sw" style={{ background: "#13733C" }} />🏠 Match domicile</span>
        <span className="leg-item"><span className="leg-sw" style={{ background: "#B91C38" }} />🚌 Match extérieur</span>
        <span className="leg-item"><span className="leg-sw" style={{ background: "#2563EB" }} />🏋 Entraînement</span>
        <span className="leg-item"><span className="leg-sw" style={{ background: "#F59E0B" }} />🏆 Tournoi</span>
        <span className="leg-item"><span className="leg-sw" style={{ background: "#60A5FA" }} />📌 Autre</span>
      </div>

      {/* Modale créer / éditer (enrichie) */}
      {open && (
        <div className="cal-overlay" onClick={() => setOpen(false)}>
          <div className="cal-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cal-modal-head">
              <b>{editingId ? "Modifier l'événement" : "Nouvel événement"}</b>
              {editingId && events.find((event) => event.id === editingId)?.sessionId && (
                <button type="button" className="session-sheet-link" onClick={() => { const sid=events.find((event) => event.id === editingId)?.sessionId; if(sid) window.location.href=`/seances/${sid}`; }}>🏀 Ouvrir la fiche séance</button>
              )}
              <button className="cal-x" onClick={() => setOpen(false)} aria-label="Fermer">✕</button>
            </div>

            <div className="cal-body">
              <div className="cal-row2">
                <div className="cal-fld">
                  <label>Date <span className="req">*</span></label>
                  <input type="date" value={fDate} onChange={(e) => setFDate(e.target.value)} />
                </div>
                <div className="cal-fld">
                  <label>Début</label>
                  <input type="time" value={fTime} onChange={(e) => setFTime(e.target.value)} />
                </div>
              </div>
              <div className="cal-row2">
                <div className="cal-fld">
                  <label>Fin</label>
                  <input type="time" value={fEndTime} onChange={(e) => setFEndTime(e.target.value)} />
                </div>
                <div className="cal-fld">
                  <label>Récurrence</label>
                  <select value={fRepeat} onChange={(e) => setFRepeat(e.target.value as typeof fRepeat)} disabled={Boolean(editingId)}>
                    <option value="none">Ne se répète pas</option>
                    <option value="weekly">Toutes les semaines</option>
                    <option value="biweekly">Toutes les 2 semaines</option>
                    <option value="monthly">Tous les mois</option>
                  </select>
                </div>
              </div>

              {fRepeat !== "none" && !editingId && (
                <div className="cal-fld">
                  <label>Répéter jusqu'au</label>
                  <input type="date" min={fDate} value={fRepeatUntil} onChange={(e) => setFRepeatUntil(e.target.value)} />
                  <p className="cal-help">MyBasket créera les occurrences et les affichera automatiquement dans le calendrier des joueurs conviés.</p>
                </div>
              )}

              <div className="cal-fld">
                <label>Type</label>
                <select value={fType} onChange={(e) => setFType(e.target.value as EventType)}>
                  <option value="match">Match</option>
                  <option value="entrainement">Entraînement</option>
                  <option value="tournoi">Tournoi</option>
                  <option value="rendezvous">Rendez-vous</option>
                  <option value="autre">Autre</option>
                </select>
              </div>

              {fType === "rendezvous" && <div className="cal-fld"><label>Type de rendez-vous</label><select value={appointmentType} onChange={e=>setAppointmentType(e.target.value)}>{["Médical","Kinésithérapie","Préparation physique","Scolaire","Entretien individuel","Administratif","Autre"].map(type=><option key={type}>{type}</option>)}</select></div>}

              {fType === "match" && (
                <div className="cal-fld">
                  <label>Domicile / extérieur</label>
                  <select value={fVenue} onChange={(e) => setFVenue(e.target.value as Venue)}>
                    <option value="home">🏠 Domicile</option>
                    <option value="away">🚌 Extérieur</option>
                  </select>
                </div>
              )}

              <div className="cal-fld">
                <label>Équipe associée</label>
                <select value={fTeam} onChange={(e) => { setFTeam(e.target.value); setFPlayers([]); }}>
                  <option value="">Aucune</option>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                {teams.length === 0 ? (
                  <p className="cal-help">Aucune équipe trouvée — crée d'abord une équipe dans « Mes équipes ».</p>
                ) : (
                  <p className="cal-help">
                    {"Pour les entraînements, ça permet de gérer la présence et l'historique dans la gestion d'équipe."}
                  </p>
                )}
              </div>

              <div className="cal-fld">
                <label>Titre (optionnel)</label>
                <input type="text" value={fTitle} onChange={(e) => setFTitle(e.target.value)} placeholder="Entraînement" />
              </div>

              {fType === "match" && <div className="cal-fld">
                <label>Adversaire</label>
                <input type="text" value={fOpp} onChange={(e) => setFOpp(e.target.value)} placeholder="Ex : Massy" />
              </div>}

              <div className="cal-fld">
                <label>Lieu (salle / gymnase)</label>
                <input type="text" value={fLoc} onChange={(e) => setFLoc(e.target.value)} placeholder="Ex : Gymnase municipal" />
              </div>

              <div className="cal-fld">
                <label>Joueurs assignés</label>
                {selectedTeam ? (
                  selectedTeam.players.length ? (
                    <>
                    <div className="cal-player-actions">
                      <button type="button" onClick={() => setFPlayers(selectedTeam.players.map((p) => p.id))}>✓ Toute l'équipe</button>
                      <button type="button" onClick={() => setFPlayers([])}>Aucun</button>
                    </div>
                    <div className="cal-players">
                      {selectedTeam.players.map((p) => (
                        <button type="button" key={p.id}
                          className={"cal-pchip" + (fPlayers.includes(p.id) ? " on" : "")}
                          onClick={() => togglePlayer(p.id)}>
                          {fPlayers.includes(p.id) ? "✓ " : ""}{p.firstName}
                        </button>
                      ))}
                    </div>
                    </>
                  ) : (
                    <span className="cal-pempty">Cette équipe n'a pas encore de joueurs.</span>
                  )
                ) : (
                  <span className="cal-pempty">Sélectionne une équipe pour assigner des joueurs.</span>
                )}
              </div>

              {!!fPlayers.length&&<div className="cal-fld"><label>Informer les joueurs</label><div style={{display:"flex",gap:12,flexWrap:"wrap"}}>{([['email','E-mail'],['push','Notification'],['sms','SMS']] as const).map(([id,label])=><label key={id} style={{display:"flex",alignItems:"center",gap:6,fontSize:12}}><input type="checkbox" disabled={!available[id]} checked={channels.includes(id)} onChange={e=>setChannels(old=>e.target.checked?[...old,id]:old.filter(c=>c!==id))}/>{label}{!available[id]?" · à configurer":""}</label>)}</div></div>}
              {editingId && fPlayers.length > 0 && (
                <div className="cal-fld">
                  <label>Convocations / présences</label>
                  <div className="cal-status-list">
                    {fPlayers.map((playerId) => {
                      const player = selectedTeam?.players.find((item) => item.id === playerId);
                      const current = fStatuses[playerId] || "invited";
                      return <div className="cal-status-row" key={playerId}>
                        <strong>{player?.firstName || "Joueur"}</strong>
                        <select value={current} onChange={(e) => setFStatuses((prev) => ({ ...prev, [playerId]: e.target.value as "invited" | "present" | "absent" | "uncertain" }))}>
                          <option value="invited">Convoqué</option>
                          <option value="present">Présent</option>
                          <option value="absent">Absent</option>
                          <option value="uncertain">Incertain</option>
                        </select>
                      </div>;
                    })}
                  </div>
                </div>
              )}

              <div className="cal-fld">
                <label>Notes</label>
                <textarea value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Infos complémentaires…" />
              </div>

              <div className="cal-fld">
                <label>Pièce jointe (PDF, image, doc…)</label>
                <div className="cal-attach">
                  <label className="cal-attach-btn">
                    📎 Ajouter une pièce jointe
                    <input type="file" accept=".pdf,image/*,.doc,.docx,.txt" hidden
                      onChange={(e) => onAttach(e.target.files?.[0])} />
                  </label>
                  {fAttach && (
                    <span className="cal-attach-name">
                      <span className="cal-attach-fn" title={fAttach.name}>{fAttach.name}</span>
                      <button type="button" className="cal-attach-act" onClick={() => setPreview(fAttach)}>Consulter</button>
                      <button type="button" className="cal-attach-rm" onClick={() => setFAttach(null)} aria-label="Retirer">Retirer ✕</button>
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="cal-modal-actions">
              {editingId && <button type="button" className="cal-del" onClick={deleteEvent}>Supprimer</button>}
              <span className="spacer" />
              <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>Annuler</button>
              <button type="button" className="btn btn-black" disabled={saving} onClick={saveEvent}>{saving?"Enregistrement…":"💾 Sauvegarder"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modale de prévisualisation de la pièce jointe */}
      {preview && (
        <div className="cal-overlay cal-overlay-top" onClick={() => setPreview(null)}>
          <div className="cal-preview" onClick={(e) => e.stopPropagation()}>
            <div className="cal-modal-head">
              <b>{preview.name}</b>
              <button className="cal-x" onClick={() => setPreview(null)} aria-label="Fermer">✕</button>
            </div>
            <div className="cal-preview-body">
              {isImage(preview) ? (
                <img src={preview.dataUrl} alt={preview.name} />
              ) : isPdf(preview) ? (
                <iframe src={preview.dataUrl} title={preview.name} />
              ) : (
                <div className="cal-preview-other">
                  <p>Aperçu non disponible pour ce type de fichier.</p>
                  <a className="btn btn-outline btn-small" href={preview.dataUrl} download={preview.name}>Ouvrir le fichier</a>
                </div>
              )}
            </div>
            <div className="cal-modal-actions">
              <span className="spacer" />
              <button type="button" className="btn btn-outline" onClick={() => setPreview(null)}>Fermer</button>
              <button type="button" className="btn btn-black" onClick={() => printAttachment(preview)}>🖨 Imprimer</button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .mb-cal{
          --bordeaux:#6B1A2C; --or:#D4A24C; --or-l:#E8C078;
          --noir:#0F0F12; --blanc:#FFFFFF;
          --gris-bg:#F5F5F5; --gris-med:#C8C8C8; --gris-text:#6B6B6B; --rouge:#B91C38;
          --varsity:var(--font-roboto, Arial), sans-serif;
          color:var(--noir);
        }
        /* En-tête (reprend les styles inline du HTML) */
        .cal-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:.85rem;flex-wrap:wrap;gap:.5rem}
        .cal-title{font:750 clamp(1.35rem,3vw,1.8rem)/1.2 system-ui,sans-serif;margin:0}
        .cal-actions{display:flex;gap:.4rem}

        /* Boutons (repris à l'identique de la référence) */
        .btn{display:inline-flex;align-items:center;justify-content:center;gap:.45rem;padding:.6rem 1.25rem;border-radius:999px;font-weight:500;font-size:.92rem;transition:.15s;cursor:pointer;border:none;background:none;color:inherit;font-family:inherit}
        .btn-small{padding:.35rem .85rem;font-size:.82rem}
        .btn-black{background:var(--noir);color:var(--blanc)}
        .btn-black:hover{background:var(--bordeaux);transform:translateY(-1px)}
        .btn-outline{background:transparent;border:1.5px solid var(--noir);color:var(--noir)}
        .btn-outline:hover{background:var(--noir);color:var(--blanc)}
        .btn-red{background:var(--rouge);color:var(--blanc)}
        .btn-red:hover{background:#B91C2C}

        /* Grille calendrier — valeurs EXACTES du HTML de référence */
        .cal-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:1px;background:var(--gris-med);border:1px solid var(--gris-med);border-radius:6px;overflow:hidden}
        .cal-h{background:var(--noir);color:var(--blanc);padding:.45rem;text-align:center;font-weight:700;font-size:.8rem}
        .cal-d{background:var(--blanc);min-width:0;min-height:72px;padding:.35rem;cursor:pointer;font-size:.82rem;position:relative}
        .cal-d:hover{background:var(--gris-bg)}
        .cal-d.empty{background:var(--gris-bg);cursor:default;opacity:.5}
        .cal-d.today{background:rgba(212,162,76,.15)}
        .cal-d .dn{font-weight:700}
        .cal-d .ev{display:block;max-width:100%;font:650 .83rem/1.3 system-ui,sans-serif;padding:4px 5px;border-radius:4px;margin-top:3px;overflow-wrap:anywhere;cursor:pointer}

        /* Légende (styles inline d'origine) */
        .cal-legend{display:flex;gap:.6rem;flex-wrap:wrap;margin-top:.85rem;padding:.6rem .85rem;background:#FAF7F0;border-radius:6px;font-size:.82rem;align-items:center}
        .leg-title{font-weight:600;color:var(--bordeaux)}
        .leg-item{display:inline-flex;align-items:center;gap:.25rem}
        .leg-sw{width:14px;height:14px;border-radius:3px;display:inline-block}

        /* Modale enrichie */
        .cal-overlay{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:1000;padding:1rem}
        .cal-overlay-top{z-index:1100;background:rgba(0,0,0,.65)}
        .cal-modal{width:520px;max-width:96vw;max-height:90vh;overflow-y:auto;background:#fff;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.4)}
        .cal-modal-head{display:flex;align-items:center;justify-content:space-between;padding:1.1rem 1.4rem;border-bottom:1px solid var(--gris-med)}
        .cal-modal-head b{font:700 1.25rem/1.3 system-ui,sans-serif;color:var(--noir)}
        .cal-x{cursor:pointer;color:var(--gris-text);font-size:1.2rem;line-height:1;border:none;background:none;padding:.2rem}
        .cal-x:hover{color:var(--noir)}

        .cal-body{padding:1rem 1.4rem;display:flex;flex-direction:column;gap:.9rem}
        .cal-fld{display:flex;flex-direction:column;gap:.35rem}
        .cal-fld label{font-size:.72rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--gris-text)}
        .cal-fld .req{color:var(--rouge)}
        .cal-fld input,.cal-fld select,.cal-fld textarea{padding:.6rem .8rem;border:1px solid var(--gris-med);border-radius:10px;font-size:.9rem;font-family:inherit;background:var(--gris-bg);color:var(--noir);transition:.15s}
        .cal-fld input:focus,.cal-fld select:focus,.cal-fld textarea:focus{outline:none;border-color:var(--or);background:#fff;box-shadow:0 0 0 3px rgba(212,162,76,.18)}
        .cal-fld textarea{resize:vertical;min-height:72px}
        .cal-row2{display:grid;grid-template-columns:1fr 1fr;gap:.8rem}
        .cal-help{font-size:.74rem;color:var(--gris-text);line-height:1.4;margin:.1rem 0 0}

        .cal-player-actions{display:flex;gap:.4rem;margin-bottom:.45rem}.cal-player-actions button{border:1px solid var(--gris-med);background:#fff;border-radius:999px;padding:.35rem .65rem;font-size:.72rem;font-weight:700;cursor:pointer}.cal-player-actions button:hover{border-color:var(--bordeaux);color:var(--bordeaux)}.cal-players{display:flex;flex-wrap:wrap;gap:.4rem}.cal-status-list{display:grid;gap:.4rem}.cal-status-row{display:grid;grid-template-columns:1fr 150px;gap:.6rem;align-items:center;padding:.45rem .55rem;background:var(--gris-bg);border-radius:9px}.cal-status-row strong{font-size:.8rem}
        .cal-pchip{display:inline-flex;align-items:center;gap:.2rem;padding:.4rem .75rem;border:1.5px solid var(--gris-med);border-radius:999px;font-size:.8rem;font-weight:600;cursor:pointer;background:#fff;color:var(--noir);transition:.13s}
        .cal-pchip:hover{border-color:var(--noir)}
        .cal-pchip.on{background:var(--bordeaux);border-color:var(--bordeaux);color:#fff}
        .cal-pempty{font-size:.78rem;color:var(--gris-text)}

        .cal-attach{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}
        .cal-attach-btn{display:inline-flex;align-items:center;gap:.4rem;padding:.55rem .9rem;border:1.5px dashed var(--gris-med);border-radius:10px;font-size:.82rem;font-weight:600;cursor:pointer;color:var(--noir);background:#fff;transition:.13s}
        .cal-attach-btn:hover{border-color:var(--or)}
        .cal-attach-name{display:inline-flex;align-items:center;gap:.5rem;font-size:.8rem;color:var(--noir);background:var(--gris-bg);padding:.4rem .6rem;border-radius:8px;max-width:100%}
        .cal-attach-fn{max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .cal-attach-act{border:1.5px solid var(--noir);background:#fff;color:var(--noir);border-radius:999px;padding:.25rem .7rem;font-size:.74rem;font-weight:700;cursor:pointer;transition:.13s}
        .cal-attach-act:hover{background:var(--noir);color:#fff}
        .cal-attach-rm{border:none;background:none;color:var(--rouge);font-size:.74rem;font-weight:700;cursor:pointer;white-space:nowrap}
        .cal-attach-rm:hover{text-decoration:underline}

        .cal-modal-actions{display:flex;align-items:center;gap:.6rem;padding:1rem 1.4rem 1.4rem}
        .cal-modal-actions .spacer{flex:1}
        .cal-del{border:none;background:none;color:var(--rouge);font-weight:600;font-size:.82rem;cursor:pointer;padding:.3rem .2rem}
        .cal-del:hover{text-decoration:underline}

        /* Modale de prévisualisation */
        .cal-preview{width:760px;max-width:96vw;max-height:92vh;display:flex;flex-direction:column;background:#fff;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.45);overflow:hidden}
        .cal-preview-body{flex:1;min-height:0;overflow:auto;background:#f2f2f2;display:flex;align-items:center;justify-content:center;padding:1rem}
        .cal-preview-body img{max-width:100%;max-height:74vh;object-fit:contain;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.2)}
        .cal-preview-body iframe{width:100%;height:74vh;border:0;background:#fff;border-radius:6px}
        .cal-preview-other{display:flex;flex-direction:column;align-items:center;gap:.85rem;color:var(--gris-text);font-size:.9rem;text-align:center}

        @media (max-width:600px){
          .cal-d{min-height:60px;padding:.25rem}
          .cal-d .ev{font-size:.75rem;padding:3px}
          .cal-h{font-size:.72rem;padding:.35rem}
          .cal-row2{grid-template-columns:1fr}
          .cal-preview-body iframe{height:60vh}
        }
      `}</style>
    </div>
  );
}