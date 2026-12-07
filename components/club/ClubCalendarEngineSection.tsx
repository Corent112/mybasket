"use client";

// components/club/ClubCalendarEngineSection.tsx
import { useEffect, useMemo, useState } from "react";
import { syncClubFfbbCalendar } from "@/lib/club-ffbb-calendar";
import {
  createClubEvent,
  listClubEventTargets,
  updateManualClubEvent,
  deleteClubEvent,
  listClubEvents,
  replaceEventRecipients,
  type ClubEvent,
  type EventRecipientInput,
} from "@/lib/club-engine";
import {
  listClubCoaches,
  listClubPlayers,
  listClubTeams,
  type ClubCoach,
  type ClubPlayer,
  type ClubTeam,
} from "@/lib/club-core";

const EVENT_TYPES = [
  { value: "training", label: "Entraînement" },
  { value: "match", label: "Match" },
  { value: "meeting", label: "Réunion" },
  { value: "stage", label: "Stage" },
  { value: "tournament", label: "Tournoi" },
  { value: "video", label: "Vidéo" },
  { value: "other", label: "Autre" },
];

function eventTypeLabel(value: string) {
  return EVENT_TYPES.find((item) => item.value === value)?.label || value;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function toTime(min?: number | null) {
  if (min === null || min === undefined) return "—";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function fromTime(value: string) {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

function calendarDateTime(date: string, minutes: number) {
  return `${date.replaceAll("-","")}T${toTime(minutes).replace(":","")}00`;
}

function googleCalendarUrl(event: ClubEvent) {
  const start = event.startMin ?? 0;
  const dates = `${calendarDateTime(event.eventDate,start)}/${calendarDateTime(event.eventDate,event.endMin ?? Math.min(1439,start + 60))}`;
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action:"TEMPLATE", text:event.title, dates, ctz:"Europe/Paris", location:event.location, details:event.description,
  })}`;
}

function downloadCalendarEvent(event: ClubEvent) {
  const escape = (value: string) => value.replace(/\\/g,"\\\\").replace(/\r?\n|\r/g,"\\n").replace(/[,;]/g,"\\$&");
  const start = event.startMin ?? 0;
  const content = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MyBasket//Calendrier Club//FR", "BEGIN:VEVENT",
    `UID:${event.id}@mybasket.fr`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g,"")}`,
    `DTSTART:${calendarDateTime(event.eventDate,start)}`,
    `DTEND:${calendarDateTime(event.eventDate,event.endMin ?? Math.min(1439,start + 60))}`,
    `SUMMARY:${escape(event.title)}`, `LOCATION:${escape(event.location)}`, `DESCRIPTION:${escape(event.description)}`,
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob([content],{type:"text/calendar;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url; link.download = "mybasket-evenement.ics"; link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export default function ClubCalendarEngineSection({ clubId }: { clubId: string }) {
  const [events, setEvents] = useState<ClubEvent[]>([]);
  const [teams, setTeams] = useState<ClubTeam[]>([]);
  const [coaches, setCoaches] = useState<ClubCoach[]>([]);
  const [players, setPlayers] = useState<ClubPlayer[]>([]);
  const [teamId, setTeamId] = useState("");
  const [coachId, setCoachId] = useState("");
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<ClubEvent | null>(null);
  const [repeatUntil, setRepeatUntil] = useState("");
  const [weekly, setWeekly] = useState(false);
  const [group, setGroup] = useState<"selection" | "team" | "coaches">("selection");
  const [eventType, setEventType] = useState("training");
  const [title, setTitle] = useState("");
  const [month, setMonth] = useState(() => today().slice(0,7));
  const [dayFilter, setDayFilter] = useState("");
  const [eventDate, setEventDate] = useState(today());
  const [start, setStart] = useState("18:00");
  const [end, setEnd] = useState("19:30");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [filterTeamId, setFilterTeamId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    setError("");
    try {
      const [eventRows, teamRows, coachRows, playerRows] = await Promise.all([
        listClubEvents({ clubId }),
        listClubTeams(clubId),
        listClubCoaches(clubId),
        listClubPlayers(clubId),
      ]);
      setEvents(eventRows);
      setTeams(teamRows);
      setCoaches(coachRows);
      setPlayers(playerRows);
    } catch (e: any) {
      setError(e?.message || "Calendrier impossible à charger.");
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId]);

  const teamPlayers = useMemo(() => {
    if (!teamId) return players;
    return players.filter((player) => player.teamId === teamId);
  }, [players, teamId]);

  const visibleEvents = useMemo(() => {
    return events.filter((event) => (!filterTeamId || event.teamId === filterTeamId) && event.eventDate.startsWith(month));
  }, [events, filterTeamId, month]);

  const grouped = useMemo(() => {
    const map = new Map<string, ClubEvent[]>();
    visibleEvents.forEach((event) => {
      const key = event.eventDate;
      map.set(key, [...(map.get(key) || []), event]);
    });
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [visibleEvents]);

  function buildRecipients(): EventRecipientInput[] {
    const rows: EventRecipientInput[] = [];

    if (group === "team" && teamId) rows.push({ recipientType: "team", teamId });
    if (group === "coaches") return coaches.filter(coach => coach.status === "active").map(coach => ({
      recipientType:"coach", coachId:coach.id, userId:coach.userId || null, email:coach.email || "",
    }));

    if (coachId) {
      const coach = coaches.find((item) => item.id === coachId);
      rows.push({
        recipientType: "coach",
        coachId,
        userId: coach?.userId || null,
        email: coach?.email || "",
      });
    }

    (group === "team" ? teamPlayers.map(player => player.id) : selectedPlayerIds).forEach((playerId) => {
      const player = players.find((item) => item.id === playerId);
      if (!player) return;

      rows.push({
        recipientType: "player",
        teamId: player.teamId,
        playerId: player.id,
        email: player.email || player.parentEmail || "",
      });
    });

    return rows;
  }

  async function syncFfbb() {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const result = await syncClubFfbbCalendar(clubId, teams);
      if (!result.connections) {
        setMessage("Relie d’abord une équipe du club à la FFBB depuis Mes équipes.");
        return;
      }
      await load();
      setMessage(`${result.matches} match(s) FFBB synchronisé(s).`);
      if (result.failed) setError(`${result.failed} calendrier(s) FFBB indisponible(s).`);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Synchronisation FFBB impossible.");
    } finally {
      setSaving(false);
    }
  }

  async function editEvent(event: ClubEvent) {
    setSaving(true);
    setError("");
    try {
      const targets = await listClubEventTargets(clubId,event.id);
      setEditing(event);
      setTitle(event.title);
      setEventType(event.eventType);
      setEventDate(event.eventDate);
      setStart(event.startMin == null ? "" : toTime(event.startMin));
      setEnd(event.endMin == null ? "" : toTime(event.endMin));
      setLocation(event.location);
      setDescription(event.description);
      setTeamId(event.teamId || "");
      setCoachId(event.coachId || "");
      setSelectedPlayerIds(targets.flatMap((row: {player_id:string|null})=>row.player_id ? [row.player_id] : []));
      setWeekly(false);
    } catch (issue) {setError(issue instanceof Error ? issue.message : "Impossible d’ouvrir cet événement.");}
    finally {setSaving(false);}
  }

  async function saveEvent() {
    setError("");
    setMessage("");

    if (!eventDate || !start || !end || fromTime(end) <= fromTime(start)) {
      setError("L’heure de fin doit être après l’heure de début.");
      return;
    }

    if (group === "team" && !teamId && !editing) {
      setError("Choisis l’équipe concernée.");
      return;
    }
    const dates = [eventDate];
    if (weekly && !editing) {
      if (!repeatUntil || repeatUntil < eventDate) {setError("Choisis une date de fin de récurrence valide.");return;}
      const next = new Date(`${eventDate}T12:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 7);
      while (next.toISOString().slice(0,10) <= repeatUntil && dates.length <= 60) {
        dates.push(next.toISOString().slice(0,10));
        next.setUTCDate(next.getUTCDate() + 7);
      }
      if (dates.length > 60) {setError("La série peut contenir jusqu’à 60 événements.");return;}
    }
    setSaving(true);
    let created = 0;
    try {
      const eventInput = {
        clubId,
        teamId: teamId || null,
        coachId: coachId || null,
        title: title || "Événement",
        description,
        eventType,
        eventDate,
        startMin: fromTime(start),
        endMin: fromTime(end),
        allDay: false,
        location,
        source: "manual",
        recipients: buildRecipients(),
      };
      if (editing) await updateManualClubEvent(editing.id,eventInput);
      else for (const date of dates) {
        await createClubEvent({...eventInput,eventDate:date});
        created++;
      }
      setMessage(editing ? "Événement modifié." : `${created} événement(s) créé(s).`);
      setEditing(null);
      setMonth(eventDate.slice(0,7));
      setDayFilter("");

      setTitle("");
      setDescription("");
      setLocation("");
      setSelectedPlayerIds([]);
      setWeekly(false);
      await load();
    } catch (e: any) {
      if (created) { await load(); setEventDate(dates[created] || eventDate); }
      setError(`${created ? `${created} événement(s) créé(s) avant interruption. ` : ""}${e?.message || "Enregistrement impossible."}`);
    } finally {
      setSaving(false);
    }
  }

  async function removeEvent(event: ClubEvent) {
    if (!confirm(`Supprimer "${event.title}" ?`)) return;

    setSaving(true);
    setError("");
    setMessage("");

    try {
      await deleteClubEvent(event.id, clubId);
      setMessage("Événement supprimé.");
      await load();
    } catch (e: any) {
      setError(e?.message || "Suppression impossible.");
    } finally {
      setSaving(false);
    }
  }

  async function regenerateRecipients(event: ClubEvent) {
    setSaving(true);
    setError("");
    setMessage("");

    try {
      const recipients: EventRecipientInput[] = [];

      if (event.teamId) {
        recipients.push({ recipientType: "team", teamId: event.teamId });
        players.filter((player) => player.teamId === event.teamId).forEach((player) => {
          recipients.push({
            recipientType: "player",
            teamId: player.teamId,
            playerId: player.id,
            email: player.email || player.parentEmail || "",
          });
        });
      }

      if (event.coachId) {
        const coach = coaches.find((item) => item.id === event.coachId);
        recipients.push({
          recipientType: "coach",
          coachId: event.coachId,
          userId: coach?.userId || null,
          email: coach?.email || "",
        });
      }

      await replaceEventRecipients({ clubId, eventId: event.id, recipients });
      setMessage("Destinataires régénérés.");
    } catch (e: any) {
      setError(e?.message || "Régénération impossible.");
    } finally {
      setSaving(false);
    }
  }

  function togglePlayer(playerId: string) {
    setSelectedPlayerIds((prev) =>
      prev.includes(playerId) ? prev.filter((id) => id !== playerId) : [...prev, playerId]
    );
  }

  return (
    <section className="engine">
      <div className="top">
        <div>
          <p>CALENDRIER CENTRAL</p>
          <h2>Moteur Club</h2>
          <span>Ce que tu crées ici est relié aux équipes, coachs et joueurs ciblés.</span>
        </div>
        <button type="button" disabled={saving} onClick={() => void syncFfbb()}>Synchroniser les matchs FFBB</button>
      </div>

      {error && <div className="alert error">{error}</div>}
      {message && <div className="alert ok">{message}</div>}

      <div className="layout">
        <aside className="form">
          <h3>{editing ? "Modifier l’événement" : "Nouvel événement"}</h3>
          <label>Type
            <select value={eventType} onChange={(e) => setEventType(e.target.value)}>
              {EVENT_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
          </label>
          <label>Titre<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="U15 - Match vs Versailles" /></label>
          <label>Date<input type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} /></label>
          {!editing && <>
            <label style={{display:"flex",alignItems:"center"}}><input type="checkbox" checked={weekly} onChange={event=>setWeekly(event.target.checked)} /> Répéter chaque semaine</label>
            {weekly && <label>Répéter jusqu’au<input type="date" min={eventDate} value={repeatUntil} onChange={event=>setRepeatUntil(event.target.value)} /></label>}
            <label>Groupe destinataire <select value={group} onChange={event=>setGroup(event.target.value as typeof group)}>
              <option value="selection">Sélection de joueurs</option><option value="team">Toute l’équipe</option><option value="coaches">Tous les coachs actifs</option>
            </select></label>
          </>}
          <div className="times">
            <label>Début<input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label>Fin<input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
          </div>
          <label>Lieu<input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Gymnase..." /></label>
          <label>Équipe
            <select value={teamId} onChange={(e) => { setTeamId(e.target.value); setSelectedPlayerIds([]); }}>
              <option value="">Aucune</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </label>
          <label>Coach
            <select value={coachId} onChange={(e) => setCoachId(e.target.value)}>
              <option value="">Aucun</option>
              {coaches.map((coach) => <option key={coach.id} value={coach.id}>{coach.name}</option>)}
            </select>
          </label>

          {!editing && group === "selection" && <div className="playersPick">
            <strong>Joueurs ciblés</strong>
            <div className="pickActions">
              <button type="button" className="ghost" onClick={() => setSelectedPlayerIds(teamPlayers.map((p) => p.id))}>Tous</button>
              <button type="button" className="ghost" onClick={() => setSelectedPlayerIds([])}>Aucun</button>
            </div>
            <div className="playersBox">
              {teamPlayers.map((player) => (
                <label key={player.id}>
                  <input type="checkbox" checked={selectedPlayerIds.includes(player.id)} onChange={() => togglePlayer(player.id)} />
                  {player.lastName} {player.firstName}
                </label>
              ))}
            </div>
          </div>}

          {editing && <p>Les destinataires déjà enregistrés restent associés à cet événement.</p>}
          <label>Description<textarea value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <button disabled={saving} onClick={saveEvent}>{saving ? "Enregistrement…" : editing ? "Enregistrer" : "Créer"}</button>
        </aside>

        <main className="calendar">
          <div className="calendarTools">
            <select value={filterTeamId} onChange={(e) => setFilterTeamId(e.target.value)}>
              <option value="">Toutes les équipes</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </div>

          <label>Mois affiché <input type="month" value={month} onChange={event => {
            if (event.target.value) {setMonth(event.target.value);setDayFilter("");}
          }} /></label>
          <div className="monthGrid">
            {["Lun.","Mar.","Mer.","Jeu.","Ven.","Sam.","Dim."].map(day=><b key={day}>{day}</b>)}
            {Array.from({length:(new Date(`${month}-01T12:00:00Z`).getUTCDay()+6)%7},(_,i)=><span key={`blank-${i}`} />)}
            {Array.from({length:new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate()},(_,i)=>{
              const date = `${month}-${String(i+1).padStart(2,"0")}`;
              const count = visibleEvents.filter(event=>event.eventDate===date).length;
              return <button type="button" className={dayFilter===date?"daySelected":""} key={date} aria-pressed={dayFilter===date}
                onClick={()=>setDayFilter(current=>current===date?"":date)}>{i+1}{count>0 && <small>{count}</small>}</button>;
            })}
          </div>
          {grouped.filter(([date])=>!dayFilter||date===dayFilter).map(([date, items]) => (
            <div className="day" key={date}>
              <h3>{date}</h3>
              {items.map((event) => (
                <article className="event" key={event.id}>
                  <div>
                    <strong>{event.title}</strong>
                    <span>{eventTypeLabel(event.eventType)} · {toTime(event.startMin)} → {toTime(event.endMin)} · {event.location || "Lieu non renseigné"}</span>
                    <small>{teams.find((team) => team.id === event.teamId)?.name || "—"} · {coaches.find((coach) => coach.id === event.coachId)?.name || "—"}</small>
                  </div>
                  <div className="eventActions">
                    {event.source === "manual" && <button className="ghost" disabled={saving} onClick={() => void editEvent(event)}>Modifier</button>}
                    <button className="ghost" onClick={() => regenerateRecipients(event)}>Cibler équipe</button>
                    <a href={googleCalendarUrl(event)} target="_blank" rel="noopener noreferrer">Google Agenda</a>
                    <button type="button" className="ghost" onClick={() => downloadCalendarEvent(event)}>Apple Calendrier (.ics)</button>
                    <button className="danger" onClick={() => removeEvent(event)}>Supprimer</button>
                  </div>
                </article>
              ))}
            </div>
          ))}

          {!grouped.length && <div className="empty">Aucun événement.</div>}
        </main>
      </div>

      <style jsx>{`
        .engine{border:1px solid #eadfd5;border-radius:28px;background:#fff;overflow:hidden;box-shadow:0 22px 70px rgba(0,0,0,.06);font-family:Roboto,system-ui,sans-serif}
        .top{padding:24px;background:linear-gradient(135deg,#fff,#fff5e8);border-bottom:1px solid #eadfd5}.top p{margin:0 0 6px;color:var(--club-secondary);font-size:.72rem;font-weight:900;letter-spacing:.12em}.top h2{margin:0;color:var(--club-primary);font-family:var(--font-roboto, Arial), sans-serif;font-weight:700}.top span{color:#6b7280;font-weight:700}
        .alert{margin:16px;padding:12px 14px;border-radius:14px;font-weight:900}.alert.error{background:#fff0f0;color:#b91c1c}.alert.ok{background:#f0fff4;color:#15803d}
        .layout{display:grid;grid-template-columns:360px 1fr;gap:18px;padding:18px}.form,.calendar{border:1px solid #eadfd5;border-radius:24px;padding:18px;background:#fff}.form{background:#fffdf8}.form h3,.day h3{margin:0 0 14px;color:var(--club-primary)}
        label{display:grid;gap:6px;margin-bottom:12px;color:#6b7280;font-weight:900;font-size:.78rem}input,select,textarea{border:1px solid #e5e7eb;border-radius:14px;padding:11px 12px;font:inherit}textarea{min-height:90px}.times{display:grid;grid-template-columns:1fr 1fr;gap:10px}
        button{border:1px solid #eadfd5;background:var(--club-primary);color:white;border-radius:999px;padding:10px 14px;font-weight:900;cursor:pointer}.ghost{background:#fffaf2;color:var(--club-primary)}.danger{background:#fff0f0;color:#b91c1c;border-color:#f1d3cf}.calendarTools{margin-bottom:18px}.pickActions{display:flex;gap:8px}
        .monthGrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;margin-bottom:16px;text-align:center}.monthGrid b{font-size:.72rem}.monthGrid button{min-width:0;padding:5px 2px;background:#fff;color:#6b1a2c;border-radius:8px}.monthGrid button.daySelected{background:#6b1a2c;color:white}.monthGrid small{display:block;font-weight:900}.eventActions a{color:#6b1a2c;font-weight:800;font-size:.8rem}
        .playersPick{display:grid;gap:8px;margin:14px 0}.playersPick strong{color:var(--club-primary)}.playersBox{max-height:170px;overflow:auto;border:1px solid #eadfd5;border-radius:16px;padding:10px;background:#fff}.playersBox label{display:flex;gap:8px;align-items:center;margin:0 0 7px}
        .day{margin-bottom:18px}.event{border:1px solid #eadfd5;border-radius:18px;padding:14px;margin-bottom:10px;display:flex;justify-content:space-between;gap:12px;align-items:center}.event strong{display:block;color:var(--club-primary)}.event span,.event small{display:block;color:#6b7280;font-weight:800;margin-top:4px}.eventActions{display:flex;gap:8px;flex-wrap:wrap}.empty{padding:30px;color:#6b7280;font-weight:900;text-align:center}
        @media(max-width:900px){.layout,.event{grid-template-columns:1fr;display:grid}.times{grid-template-columns:1fr}}
      `}</style>
    </section>
  );
}
