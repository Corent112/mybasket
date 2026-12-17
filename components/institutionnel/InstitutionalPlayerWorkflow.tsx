"use client";
import ClubNameInput from "./ClubNameInput";
import {clubDirectory} from "@/lib/institutionnel/club-names";

import {categoryMatches,playerAgeCategory,currentInstitutionSeason} from "@/lib/institutionnel/player-category";
import InstitutionalDayResources from "./InstitutionalDayResources";
import InstitutionalDetectionWorkspace from "./InstitutionalDetectionWorkspace";
import InstitutionalDayRosterImport from "./InstitutionalDayRosterImport";
import InstitutionalPreparationHub from "./InstitutionalPreparationHub";
import InstitutionalSelectionsManager from "@/components/institutionnel/InstitutionalSelectionsManager";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import InstitutionalSelectionPicker, { type DaySelection } from "@/components/institutionnel/InstitutionalSelectionPicker";
import InstitutionalResources from "@/components/institutionnel/InstitutionalResources";
import InstitutionalPlayerPerformance from "@/components/institutionnel/InstitutionalPlayerPerformance";
import InstitutionalPlayerSheet from "@/components/institutionnel/InstitutionalPlayerSheet";
import InstitutionalSelectionDocuments from "@/components/institutionnel/InstitutionalSelectionDocuments";
import InstitutionalReferralPoster from "@/components/institutionnel/InstitutionalReferralPoster";
import InstitutionalPlayerImport from "@/components/institutionnel/InstitutionalPlayerImport";

type WorkflowStatus = "reviewing" | "validated" | "archived";
type Tab = "base" | "referrals" | "detections" | "selections" | "transfers";

type Player = {
  id: string;
  structure_id: string;
  first_name: string;
  last_name: string;
  birthdate: string | null;
  club_name: string | null;
  category: string | null;
  photo_url: string | null;
  email: string | null;
  phone: string | null;
  sex: string | null;
  height_cm: number | null;
  weight_kg?: number | null;
  wingspan_cm?: number | null;
  father_height_cm?: number | null;
  mother_height_cm?: number | null;
  school?: string | null;
  class_name?: string | null;
  position_primary?: string | null;
  position_secondary?: string | null;
  dominant_hand?: string | null;
  license_number?: string | null;
  tutor1_phone?: string | null;
  tutor1_email?: string | null;
  tutor2_phone?: string | null;
  tutor2_email?: string | null;
  status: string | null;
  archived: boolean;
  profile_data: any;
  workflow_status: WorkflowStatus;
};

type Referral = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  birthdate: string | null;
  club_name: string | null;
  category: string | null;
  reporter_role: string | null;
  reporter_name: string | null;
  reporter_email: string;
  reporter_phone?: string | null;
  venue: string | null;
  home_team: string | null;
  away_team: string | null;
  jersey_color: string | null;
  jersey_number: string | null;
  reason: string | null;
  status: string;
  created_at: string;
  converted_player_id?: string | null;
};

type Event = {
  id: string;
  title: string;
  event_type: string;
  event_date: string;
  start_time: string | null;
  location: string | null;
};

type Participant = { id: string; event_id: string; player_id: string; status: string };
type Transfer = { id: string; target_email: string; target_label: string | null; access_level: string; status: string; created_at: string };
type Season = { id: string; season_label: string };
type Share = { id: string; player_id: string; source_structure_id: string; access_level: string; institutional_players?: Player | null };

const EVENT_LABELS: Record<string, string> = {
  detection: "Détection",
  training: "Entraînement",
  camp: "Stage",
  selection: "Sélection",
  tournament: "Tournoi intercomités",
  pole_test: "Tests Pôle",
  other: "Autre",
};

const STATUS_LABELS: Record<string, string> = {
  invited: "Invité",
  confirmed: "Confirmé",
  present: "Présent",
  absent: "Absent",
  excused: "Excusé",

};

const fmtDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString("fr-FR") : "—";

const safeProfile = (player?: Player | null) => player?.profile_data || {};

export default function InstitutionalPlayerWorkflow({ structureId, structureType = "committee" }: { structureId: string; structureType?: "committee" | "league" | "federation" | "pole" }) {
  const sb = useMemo(() => createClient(), []);
  const [dayPanel,setDayPanel]=useState<"roster"|"documents">("roster");
  useEffect(()=>{const day=new URLSearchParams(window.location.search).get("preparationDay");if(day){setActiveEvent(day);setDayPanel("documents");setTab("detections");}},[]);
  const [preparationTargetId,setPreparationTargetId]=useState("");
  const [focusedSelectionId,setFocusedSelectionId]=useState("");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get("institutionView");
    if (view === "selections" || view === "detections" || view === "referrals") setTab(view);
    setFocusedSelectionId(params.get("institutionSelection") || "");
  }, [structureId]);
  const [tab, setTab] = useState<Tab>("base");
  const [players, setPlayers] = useState<Player[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [parts, setParts] = useState<Participant[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [shares, setShares] = useState<Share[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [referralToken, setReferralToken] = useState("");
  const [referralUrl, setReferralUrl] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [playerPicker, setPlayerPicker] = useState(false);
  const [pickerIds, setPickerIds] = useState<string[]>([]);
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerCategory,setPickerCategory]=useState("");
  const [pickerSex,setPickerSex]=useState("");
  const [activeEvent, setActiveEvent] = useState("");
  const [draftDayPlayerIds,setDraftDayPlayerIds]=useState<string[]>([]);
  const [daySelectionId, setDaySelectionId] = useState("");
  const [dayLinks, setDayLinks] = useState<Array<{id:string;selection_id:string|null;event_type?:string}>>([]);
  const [reportBusy, setReportBusy] = useState(false);
  useEffect(() => { setDaySelectionId(dayLinks.find((link) => link.id === activeEvent)?.selection_id || ""); }, [activeEvent, dayLinks]);
  const [busy, setBusy] = useState("");
  const [showDocs, setShowDocs] = useState(false);
  const [showReferralPoster, setShowReferralPoster] = useState(false);
  const selectedPlayers = useMemo(() => players.filter((p) => selected.includes(p.id) && !p.archived), [players, selected]);
  const [openedReferral, setOpenedReferral] = useState<string | null>(null);
  const [referralView, setReferralView] = useState<"review" | "validated" | "rejected">("review");
  const [openedPlayerId, setOpenedPlayerId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [clubFilter, setClubFilter] = useState("");
  const [clubNormalizationMessage,setClubNormalizationMessage]=useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sexFilter, setSexFilter] = useState<"all" | "boys" | "girls">("all");
  const [showArchived, setShowArchived] = useState(false);
  const [seasonLabel, setSeasonLabel] = useState(currentInstitutionSeason());
  const [eform, setEform] = useState({
    title: "Journée de détection",
    event_type: "detection",
    event_date: new Date().toISOString().slice(0, 10),
    start_time: "09:00",
    location: "",
  });
  const [tform, setTform] = useState({ target_email: "", target_label: "", access_level: "editor", message: "" });
  const [showCreatePlayer, setShowCreatePlayer] = useState(false);
  const [showPlayerImport, setShowPlayerImport] = useState(false);
  const emptyPlayerForm = () => ({
    first_name: "", last_name: "", birthdate: "", club_name: "", category: "", sex: "",
    height_cm: "", position: "", jersey_number: "", license_number: "", nationality: "",
    email: "", phone: "", guardian1_name: "", guardian1_phone: "", guardian1_email: "",
    guardian2_name: "", guardian2_phone: "", guardian2_email: "",
  });
  const [createPlayerForm, setCreatePlayerForm] = useState(emptyPlayerForm);

  const openedPlayer = players.find((p) => p.id === openedPlayerId) || null;

  async function loadPlayersAndReferrals(preferPlayer?: string) {
    const r = await fetch(`/api/institutionnel/players?structureId=${encodeURIComponent(structureId)}`, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return alert(j.error || "Lecture des joueurs impossible");
    const directory=clubDirectory((j.players||[]).map((p:Player)=>p.club_name));
    setPlayers((j.players || []).map((p:Player)=>({...p,club_name:p.club_name?directory.resolve(p.club_name):p.club_name})) as Player[]);
    if(j.seasonLabel)setSeasonLabel(j.seasonLabel);
    setReferrals((j.referrals || []) as Referral[]);
    if (preferPlayer) setOpenedPlayerId(preferPlayer);
  }

  async function loadSupportingData() {
    const linksResponse = await fetch(`/api/institutionnel/detection-days?structureId=${encodeURIComponent(structureId)}`, {cache:"no-store"});
    const linksJson = await linksResponse.json().catch(() => ({}));
    if (linksResponse.ok) setDayLinks(linksJson.links || []);
    const [e, pa, t, sh, st, ss] = await Promise.all([
      sb.from("institutional_detection_events").select("*").eq("structure_id", structureId).eq("archived", false).order("event_date", { ascending: false }),
      sb.from("institutional_detection_participants").select("*"),
      sb.from("institutional_player_transfers").select("id,target_email,target_label,access_level,status,created_at").eq("source_structure_id", structureId).order("created_at", { ascending: false }),
      sb.from("institutional_player_shares").select("id,player_id,source_structure_id,access_level,institutional_players(id,structure_id,first_name,last_name,birthdate,club_name,category,photo_url,email,phone,sex,height_cm,status,archived,profile_data)").eq("target_structure_id", structureId).is("revoked_at", null).order("granted_at", { ascending: false }),
      sb.from("institutional_structures").select("player_referral_token").eq("id", structureId).maybeSingle(),
      sb.from("institutional_player_tracking_seasons").select("id,season_label").eq("structure_id", structureId).eq("archived", false).order("season_label", { ascending: false }),
    ]);
    setEvents((e.data || []) as Event[]);
    const eventIds = new Set((e.data || []).map((x: any) => x.id));
    setParts(((pa.data || []) as Participant[]).filter((x) => eventIds.has(x.event_id)));
    setTransfers((t.data || []) as Transfer[]);
    setShares(((sh.data || []) as unknown) as Share[]);
    setReferralToken(String(st.data?.player_referral_token || ""));
    setSeasons((ss.data || []) as Season[]);

  }

  async function ensureReferralLink() {
    const r = await fetch("/api/institutionnel/referral-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ structureId }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      setReferralToken(String(j.token || ""));
      setReferralUrl(String(j.url || ""));
    }
  }

  async function load() {
    await Promise.all([loadPlayersAndReferrals(), loadSupportingData(), ensureReferralLink()]);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureId]);

  async function playerAction(action: string, payload: Record<string, unknown> = {}) {
    setBusy(action);
    const r = await fetch("/api/institutionnel/players", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ structureId, action, ...payload }),
    });
    const j = await r.json().catch(() => ({}));
    setBusy("");
    if (!r.ok) {
      alert(j.error || "Action impossible");
      return null;
    }
    return j;
  }

  async function setReferralStatus(referralId: string, status: "reviewing" | "rejected") {
    const action = status === "reviewing" ? "mark_referral_reviewing" : "reject_referral";
    if (status === "rejected" && !confirm("Rejeter ce signalement ? Aucune fiche joueur ne sera créée.")) return;
    const j = await playerAction(action, { referralId });
    if (j) await loadPlayersAndReferrals();
  }

  async function validateReferral(referralId: string) {
    if (!confirm("Valider ce signalement et créer la fiche joueur dans la Base joueurs ?")) return;
    const j = await playerAction("validate_referral", { referralId });
    if (!j?.player?.id) return;
    await loadPlayersAndReferrals(String(j.player.id));
    setReferralView("validated");
    setTab("base");
  }

  async function restoreReferral(referralId: string) {
    const j = await playerAction("restore_referral", { referralId });
    if (!j) return;
    await loadPlayersAndReferrals();
    setReferralView("review");
  }

  async function createPlayer() {
    if (!createPlayerForm.first_name.trim() || !createPlayerForm.last_name.trim()) {
      return alert("Renseigne au minimum le prénom et le nom du joueur.");
    }
    const j = await playerAction("create_player", { player: createPlayerForm });
    if (!j?.player?.id) return;
    setCreatePlayerForm(emptyPlayerForm());
    setShowCreatePlayer(false);
    await loadPlayersAndReferrals(String(j.player.id));
  }

  async function savePlayer(data: PlayerEditData, validate = false) {
    if (!openedPlayer) return false;
    const action = validate ? "validate_player" : "save_player";
    const j = await playerAction(action, { playerId: openedPlayer.id, player: data });
    if (!j) return false;
    await loadPlayersAndReferrals(openedPlayer.id);
    if (validate) setTab("base");
    return true;
  }

  async function archivePlayer() {
    if (!openedPlayer) return;
    if (!confirm(`Archiver ${openedPlayer.first_name} ${openedPlayer.last_name} ?`)) return;
    const j = await playerAction("archive_player", { playerId: openedPlayer.id });
    if (!j) return;
    setOpenedPlayerId(null);
    await loadPlayersAndReferrals();
  }

  async function restorePlayer(playerId: string) {
    const j = await playerAction("restore_player", { playerId });
    if (j) await loadPlayersAndReferrals(playerId);
  }

  async function deletePlayer() {
    if (!openedPlayer) return;
    if (!confirm("Supprimer définitivement cette fiche joueur ?\n\nCette action est réservée aux erreurs, doublons ou fiches sans intérêt.")) return;
    const j = await playerAction("delete_player", { playerId: openedPlayer.id });
    if (!j) return;
    setOpenedPlayerId(null);
    setSelected((v) => v.filter((id) => id !== openedPlayer.id));
    await loadPlayersAndReferrals();
  }

  async function deletePlayerById(player: Player) {
    if (!confirm(`Supprimer définitivement la fiche de ${player.first_name} ${player.last_name} ?\n\nÀ utiliser pour une erreur ou un doublon.`)) return;
    const j = await playerAction("delete_player", { playerId: player.id });
    if (!j) return;
    setSelected((v) => v.filter((id) => id !== player.id));
    await loadPlayersAndReferrals();
  }

  const toggle = (id: string) => setSelected((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));

  async function saveDaySelection(existing = false, importRoster = false, sourceSelectionId = daySelectionId) {
    if (busy) return;

    if (existing && !activeEvent) return;
    setBusy("day");
    try {
      const response = await fetch("/api/institutionnel/detection-days", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({structureId,selectionId:sourceSelectionId,importRoster,...(existing?{eventId:activeEvent}:{...eform,playerIds:draftDayPlayerIds})})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Enregistrement impossible");
      await loadSupportingData();
      setActiveEvent(result.event.id);
      if(!existing)setDraftDayPlayerIds([]);
    } catch (error) { alert(error instanceof Error ? error.message : "Enregistrement impossible"); }
    finally { setBusy(""); }
  }
  async function createEvent(sourceSelectionId: string) { await saveDaySelection(false,false,sourceSelectionId); }

  async function exportDayReport() {
    const event = events.find((item) => item.id === activeEvent);
    if (!event || reportBusy) return;
    setReportBusy(true);
    try {
      const [institution, selectionResponse, resources] = await Promise.all([
        sb.from("institutional_structures").select("name,logo_url").eq("id",structureId).maybeSingle(),
        fetch(`/api/institutionnel/sport/selections?structureId=${encodeURIComponent(structureId)}`,{cache:"no-store"}),
        sb.from("institutional_event_resources").select("id,title,note,file_url").eq("structure_id",structureId).eq("event_id",event.id).order("created_at"),
      ]);
      if (institution.error || !institution.data) throw new Error("Institution indisponible");
      if(resources.error)throw new Error("Documents de la journée indisponibles : "+resources.error.message);
      const selectionJson = await selectionResponse.json();
      if (!selectionResponse.ok) throw new Error(selectionJson.error || "Sélections indisponibles");
      const linkedId = dayLinks.find((link) => link.id === event.id)?.selection_id;
      const linkedSelection = selectionJson.selections?.find((item:DaySelection) => item.id === linkedId);
      const selection = selectionJson.selections?.find((item:DaySelection)=>item.id===linkedSelection?.preparation_target_id)||linkedSelection;
      const {createDetectionReportPdf} = await import("@/lib/institutionnel/detection-report-pdf");
      const {downloadCombinedDayReport,reportAttachmentKind}=await import("@/lib/institutionnel/day-report-attachments");
      const doc = await createDetectionReportPdf({pageLabel:(resources.data||[]).some((resource:{title:string;file_url?:string|null})=>reportAttachmentKind(resource,window.location.origin))?"1":undefined,institution:institution.data,event,selection,resources:resources.data||[],eventUrl:`${window.location.origin}/institutionnel/${structureId}?tab=Mon%20calendrier&event=${encodeURIComponent(event.id)}`,participants:currentParts.map(item=>({ ...item, player:players.find(player=>player.id===item.player_id) }))});
      await downloadCombinedDayReport(doc,resources.data||[],`rapport-journee-${event.event_date}.pdf`);
    } catch (error) { alert(error instanceof Error ? error.message : "Export impossible"); }
    finally { setReportBusy(false); }
  }

  async function removeDetectionDay() {
    const event = events.find((item) => item.id === activeEvent);
    if (!event || busy) return;
    if (!window.confirm(`Supprimer la journée « ${event.title} » du ${fmtDate(event.event_date)} ?\n\nElle sera retirée de la liste. Les fiches des joueurs seront conservées.`)) return;
    try {
      const result = await playerAction("archive_detection_event", { eventId: event.id });
      if (!result) return;
      setEvents((current) => current.filter((item) => item.id !== event.id));
      setParts((current) => current.filter((item) => item.event_id !== event.id));
      setActiveEvent("");
    } catch {
      alert("Impossible de supprimer cette journée. Réessayez.");
    } finally {
      setBusy("");
    }
  }

  async function addToEvent(playerIds = selected) {
    if (!activeEvent || !playerIds.length) return alert("Sélectionne une journée et au moins un joueur validé.");
    const rows = playerIds.map((player_id) => ({ event_id: activeEvent, player_id, status: "invited" }));
    const q = await sb.from("institutional_detection_participants").upsert(rows, { onConflict: "event_id,player_id", ignoreDuplicates: true });
    if (q.error) return alert(q.error.message);
    await loadSupportingData();
    setPlayerPicker(false); setPickerIds([]);
  }

  async function removeEventParticipant(participant: Participant, player: Player) {
    if (busy) return;
    const event = events.find((item) => item.id === participant.event_id);
    if (!window.confirm(`Retirer ${player.first_name} ${player.last_name} de « ${event?.title || 'cet événement'} » ?\n\nSa fiche joueur sera conservée.`)) return;
    try {
      const result = await playerAction('remove_detection_participant', { eventId: participant.event_id, participantId: participant.id });
      if (result) setParts((current) => current.filter((item) => item.id !== participant.id));
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Impossible de retirer cette personne.');
    } finally {
      setBusy('');
    }
  }

  async function patchDecision(participant: Participant, decision: string) {
    if (busy) return;
    try {
      const result = await playerAction("set_detection_decision", { eventId: participant.event_id, playerId: participant.player_id, decision });
      if (result) {setPlayers((current) => current.map((player) => player.id === participant.player_id ? { ...player, profile_data: result.profileData } : player));await loadSupportingData();if(result.warning)alert(result.warning);}
      return !!result;
    } catch {
      alert("Impossible d’enregistrer la décision. Réessayez.");
    } finally { setBusy(""); }
  }

  async function patchStatus(id: string, status: string) {
    const participant = parts.find((item) => item.id === id);
    const player = players.find((item) => item.id === participant?.player_id);
    if (participant && ["selected", "waiting", "not_selected"].includes(participant.status) && player?.profile_data?.detectionDecisions?.[participant.event_id] === undefined) {
      if (!await patchDecision(participant, participant.status)) return;
    }
    if(!participant)return;
    try{const result=await playerAction("set_detection_attendance",{eventId:participant.event_id,playerId:participant.player_id,status});if(result)setPlayers(previous=>previous.map(player=>player.id===participant.player_id?{...player,profile_data:result.profileData}:player));}catch{alert("Impossible d’enregistrer la présence. Réessaie.");}finally{setBusy("");}
  }

  async function sendTransfer() {
    if (!selected.length) return alert("Sélectionne au moins un joueur dans Base joueurs.");
    if (!tform.target_email.trim()) return alert("Renseigne l'email de la structure destinataire.");
    setBusy("transfer");
    const r = await fetch("/api/institutionnel/player-transfers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ structureId, playerIds: selected, ...tform }) });
    const j = await r.json().catch(() => ({}));
    setBusy("");
    if (!r.ok) return alert(j.error || "Envoi impossible");
    setTform({ target_email: "", target_label: "", access_level: "editor", message: "" });
    await loadSupportingData();
    alert("Invitation envoyée.");
  }

  async function createSeason() {
    const label = seasonLabel.trim();
    if (!label) return alert("Renseigne le nom de la saison.");
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;
    if (seasons.some((x) => x.season_label.toLowerCase() === label.toLowerCase())) return alert("Cette saison existe déjà.");
    const q = await sb.from("institutional_player_tracking_seasons").insert({ structure_id: structureId, season_label: label, created_by: user.id }).select("id").single();
    if (q.error) return alert(q.error.message);
    await loadSupportingData();
  }

  function copyReferralLink() {
    const url = referralUrl || `${window.location.origin}/signalement-joueur/${referralToken}`;
    navigator.clipboard?.writeText(url).then(() => alert("Lien copié")).catch(() => prompt("Copiez ce lien", url));
  }

  const validatedPlayers = players.filter((p) => p.workflow_status === "validated" && !p.archived);
  const archivedPlayers = players.filter((p) => p.workflow_status === "archived" || p.archived);
  const pendingReferrals = referrals.filter((r) => r.status === "new" || r.status === "reviewing");
  const validatedReferrals = referrals.filter((r) => r.status === "validated" || r.status === "converted");
  const rejectedReferrals = referrals.filter((r) => r.status === "rejected" || r.status === "dismissed");
  const clubs = [...new Set(validatedPlayers.map((p) => p.club_name).filter(Boolean) as string[])].sort();
  const categories = [...new Set(validatedPlayers.map((p) => p.category).filter(Boolean) as string[])].sort();
  const basePool = showArchived ? [...validatedPlayers, ...archivedPlayers] : validatedPlayers;
  const normalizedSex = (value?: string | null) => String(value || "").trim().toLowerCase();
  const isBoy = (p: Player) => ["m", "male", "masculin", "garçon", "garcon", "boy", "homme"].includes(normalizedSex(p.sex));
  const isGirl = (p: Player) => ["f", "female", "féminin", "feminin", "fille", "girl", "femme"].includes(normalizedSex(p.sex));
  const boysCount = validatedPlayers.filter(isBoy).length;
  const girlsCount = validatedPlayers.filter(isGirl).length;
  const filteredPlayers = basePool.filter((p) => {
    const haystack = `${p.first_name} ${p.last_name} ${p.club_name || ""} ${p.category || ""}`.toLowerCase();
    const sexOk = sexFilter === "all" || (sexFilter === "boys" ? isBoy(p) : isGirl(p));
    return sexOk && (!search.trim() || haystack.includes(search.trim().toLowerCase())) && (!clubFilter || p.club_name === clubFilter) && categoryMatches(p.category,categoryFilter);
  });
  const selectablePlayers = filteredPlayers.filter((player) => !player.archived);
  const allVisibleSelected = selectablePlayers.length > 0 && selectablePlayers.every((player) => selected.includes(player.id));
  const toggleVisiblePlayers = () => setSelected(allVisibleSelected ? [] : selectablePlayers.map((player) => player.id));
  const selectablePlayerIds = selectablePlayers.map((player) => player.id).join(",");
  useEffect(() => {
    const visibleIds = new Set(selectablePlayerIds.split(",").filter(Boolean));
    setSelected((previous) => {
      const next = previous.filter((id) => visibleIds.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [selectablePlayerIds]);
  const currentParts = parts.filter((x) => x.event_id === activeEvent).map(item=>({...item,status:players.find(player=>player.id===item.player_id)?.profile_data?.detectionAttendance?.[item.event_id]||item.status}));
  const attendanceCounts = {
    present: currentParts.filter((item) => item.status === "present").length,
    absent: currentParts.filter((item) => item.status === "absent").length,
    excused:currentParts.filter(item=>item.status==="excused").length,
    pending: currentParts.filter((item) => !["present","absent","excused"].includes(item.status)).length,
  };
  const pickerPlayers=validatedPlayers.filter(p=>!p.archived && categoryMatches(p.category,pickerCategory) && (!pickerSex || (pickerSex==="M"?["m","male","masculin","garçon","garcon","homme"]:["f","female","féminin","feminin","fille","femme"]).includes((p.sex||"").toLowerCase())) && `${p.first_name} ${p.last_name} ${p.club_name||""} ${p.category||""}`.toLocaleLowerCase().includes(pickerSearch.toLocaleLowerCase()));
  const addablePickerIds=pickerPlayers.filter(player=>tab!=="detections"||!currentParts.some(part=>part.player_id===player.id)).map(player=>player.id);
  const allPickerChecked=addablePickerIds.length>0&&addablePickerIds.every(id=>pickerIds.includes(id));
  const pMap = new Map<string, Player>(validatedPlayers.map((p) => [p.id, p]));

  if (openedPlayer) {
    return (
      <div className="wf playerMode">
        <InstitutionalPlayerSheet
          structureId={structureId}
          player={openedPlayer}
          referral={referrals.find((r) => r.id === safeProfile(openedPlayer).sourceReferralId) || null}
          busy={busy}
          onClose={() => setOpenedPlayerId(null)}
          onSave={(data) => savePlayer(data as PlayerEditData, false)}
          onArchive={archivePlayer}
          onRestore={() => restorePlayer(openedPlayer.id)}
          onDelete={deletePlayer}
          players={validatedPlayers}
          referralUrl={referralUrl}
          onOpenPlayer={(playerId) => setOpenedPlayerId(playerId)}
          onCopyReferralLink={copyReferralLink}
        />
        <style jsx>{css}</style>
      </div>
    );
  }

  return (
    <div className="wf">
      <div className={`hero ${tab==="detections"||tab==="selections"?"workspaceHidden":""}`}>
        <div className="heroIdentityBlock">
          <div className="heroIcon" aria-hidden="true">♟</div>
          <div>
            <p>INSTITUTION · JOUEURS</p>
            <h2>{tab === "base" ? "Base de joueurs" : tab === "referrals" ? "Signalements" : tab === "detections" ? "Détections" : tab === "selections" ? "Sélections et entraînements" : "Passations"}</h2>
            <span>{tab === "base" ? "Tous les joueurs identifiés, détectés ou suivis par l'Institution." : "Le parcours joueur reste centralisé dans une seule fiche, sans doublon."}</span>
          </div>
        </div>
        {tab === "base" && referralUrl ? <div className="heroReferral">
          <img src={`https://api.qrserver.com/v1/create-qr-code/?size=110x110&margin=0&data=${encodeURIComponent(referralUrl)}`} alt="QR code signalement joueur" />
          <div><b>Signaler un joueur</b><span>Scanne le QR code ou partage le lien</span><div><code>{referralUrl.replace(/^https?:\/\//, "")}</code><button onClick={copyReferralLink}>Copier</button><button className="posterBtn" onClick={()=>setShowReferralPoster(true)}>Générer l’affiche</button></div></div>
        </div> : <div className="heroStats">
          <b>{validatedPlayers.length}<small>Joueurs</small></b>
          <b>{pendingReferrals.length}<small>À vérifier</small></b>
        </div>}
      </div>

      {showReferralPoster && referralUrl && <InstitutionalReferralPoster structureId={structureId} referralUrl={referralUrl} onClose={()=>setShowReferralPoster(false)} />}


      {playerPicker && <section className="rosterPicker" role="dialog" aria-modal="true" aria-label="Choisir dans la base joueurs"><div className="rosterPickerBody"><div className="sectionHead"><div><h3>Choisir dans la base joueurs</h3><p>{tab === "detections" ? "Les joueurs déjà ajoutés sont grisés et conservent leur présence." : "Sélectionne les fiches à transmettre."}</p></div><button type="button" className="ghost" onClick={()=>setPlayerPicker(false)} aria-label="Fermer">×</button></div><input value={pickerSearch} onChange={e=>setPickerSearch(e.target.value)} placeholder="Nom, club, catégorie…"/><div className="line"><select aria-label="Catégorie des joueurs à ajouter" value={pickerCategory} onChange={e=>setPickerCategory(e.target.value)}><option value="">Tous les âges</option><option value="group:u13">Groupe U13 — U12 + U13</option>{categories.map(category=><option key={category}>{category}</option>)}</select><select aria-label="Sexe des joueurs à ajouter" value={pickerSex} onChange={e=>setPickerSex(e.target.value)}><option value="">Tous</option><option value="M">Garçons</option><option value="F">Filles</option></select></div><div className="line"><button type="button" className="ghost" disabled={!!busy||!addablePickerIds.length} onClick={()=>setPickerIds(previous=>allPickerChecked?previous.filter(id=>!addablePickerIds.includes(id)):[...new Set([...previous,...addablePickerIds])])}>{allPickerChecked?"Décocher cette liste":`Tout sélectionner (${addablePickerIds.length})`}</button><button type="button" className="ghost" disabled={!!busy} onClick={()=>setPickerIds([])}>Tout décocher</button></div><div className="rosterPickerGrid">{pickerPlayers.map(p=>{const already=tab === "detections" && currentParts.some(x=>x.player_id===p.id);const checked=already || pickerIds.includes(p.id);return <label className={`rosterChoice ${already ? "already" : checked ? "chosen" : ""}`} key={p.id}><input type="checkbox" disabled={already || !!busy} checked={checked} onChange={()=>setPickerIds(prev=>prev.includes(p.id)?prev.filter(id=>id!==p.id):[...prev,p.id])}/><span><b>{p.first_name} {p.last_name}</b><small>{p.category} · {p.club_name}{already ? " · Déjà ajouté" : ""}</small></span></label>;})}</div><footer><span>{pickerIds.length} joueur(s) à ajouter</span><button disabled={!pickerIds.length || !!busy} onClick={()=>{if(tab==="detections")void addToEvent(pickerIds);else{setSelected(pickerIds);setPlayerPicker(false);}}}>{tab==="detections" ? "Ajouter à la détection" : "Valider les joueurs de la passation"}</button></footer></div></section>}
      <nav className="tabs">
        <button className={tab === "base" ? "on" : ""} onClick={() => setTab("base")}>Base de joueurs <em>{validatedPlayers.length}</em></button>
        <button className={tab === "referrals" ? "on" : ""} onClick={() => setTab("referrals")}>Signalements <em>{pendingReferrals.length}</em></button>
        <button className={tab === "detections" ? "on" : ""} onClick={() => setTab("detections")}>Préparation</button>
        <button className={tab === "selections" ? "on" : ""} onClick={() => setTab("selections")}>Sélections</button>
        <button className={tab === "transfers" ? "on" : ""} onClick={() => setTab("transfers")}>Passation</button>
      </nav>

      {tab === "selections" && <InstitutionalSelectionsManager initialSelectionId={focusedSelectionId} onPrepareSelection={id=>{setPreparationTargetId(id);setActiveEvent("");setTab("detections");}} onOpenDetection={eventId=>{setActiveEvent(eventId||"");setDayPanel("roster");setTab("detections");}} structureId={structureId} structureType={structureType} onOpenBase={()=>setTab("base")} onCreateDetection={ids=>{setDraftDayPlayerIds(ids);setActiveEvent("");setDaySelectionId("");setTab("detections");}}/>}

      {tab === "base" && (
        <>
          <p className="hint">Catégories d’âge calculées pour la saison {seasonLabel} · Groupe U13 = U12 + U13.</p><section className="baseIntro">
            <div className="genderTabs">
              <button className={sexFilter === "all" ? "on" : ""} onClick={() => setSexFilter("all")}>Tous <span>{validatedPlayers.length}</span></button>
              <button className={sexFilter === "boys" ? "on" : ""} onClick={() => setSexFilter("boys")}>Garçons <span>{boysCount}</span></button>
              <button className={sexFilter === "girls" ? "on" : ""} onClick={() => setSexFilter("girls")}>Filles <span>{girlsCount}</span></button>
            </div>
            <div className="baseActions"><button type="button" className="ghost" disabled={!selectablePlayers.length} aria-pressed={allVisibleSelected} onClick={toggleVisiblePlayers}>{allVisibleSelected ? "Tout désélectionner" : `Tout sélectionner (${selectablePlayers.length})`}</button><span className="viewHint">Clique sur un joueur pour ouvrir sa fiche complète.</span><button type="button" className="ghost" onClick={() => setShowPlayerImport(true)}>⇧ Importer des joueurs</button><button type="button" onClick={() => setShowCreatePlayer(true)}>+ Ajouter un joueur</button></div>
          </section>

          <section className="toolbar cleanToolbar">
            <div className="searchBox">⌕<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un joueur, un club, une catégorie…" /></div>
            <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}><option value="">Tous les âges</option><option value="group:u13">Groupe U13 — U12 + U13</option>{categories.map((x) => <option key={x}>{x}</option>)}</select>
            <select value={clubFilter} onChange={(e) => setClubFilter(e.target.value)}><option value="">Club</option>{clubs.map((x) => <option key={x}>{x}</option>)}</select><button type="button" className="ghost" disabled={!!busy} onClick={async()=>{try{const result=await playerAction("normalize_clubs");if(result){await loadPlayersAndReferrals();setClubNormalizationMessage(`${result.updated} fiche(s) harmonisée(s). Les clubs ambigus restent séparés.`);}}catch(error){alert(error instanceof Error?error.message:"Harmonisation impossible.");}finally{setBusy("");}}}>Harmoniser les clubs</button>{clubNormalizationMessage&&<span role="status">{clubNormalizationMessage}</span>}
            <label className="archiveToggle"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archivés</label>
          </section>

          <section className="playersPanel">
            <div className="playerGrid modernGrid">
              {filteredPlayers.map((p) => {
                const archived = p.workflow_status === "archived" || p.archived;
                const profile = safeProfile(p);
                const age = p.birthdate ? Math.max(0, new Date().getFullYear() - Number(p.birthdate.slice(0,4))) : null;
                const position = p.position_primary || profile.position || "Poste —";
                return <article className={`playerCard modernCard ${archived ? "archived" : ""}`} key={p.id} onClick={() => setOpenedPlayerId(p.id)}>
                  <label className="selectPlayer floatingSelect" onClick={(e) => e.stopPropagation()} title="Sélectionner pour une détection ou une passation"><input type="checkbox" disabled={archived} checked={selected.includes(p.id)} onChange={() => toggle(p.id)} /><span /></label>
                  <div className="cardPhoto">{p.photo_url ? <img src={p.photo_url} alt="" /> : `${p.first_name?.[0] || "?"}${p.last_name?.[0] || ""}`}</div>
                  <div className="cardBody">
                    <div className="cardName"><b>{p.first_name} {p.last_name}</b><span className={`sexMark ${isGirl(p) ? "girl" : "boy"}`}>{isGirl(p) ? "♀" : "♂"}</span></div>
                    <span className="metaLine">{p.category || "Catégorie —"}{age ? ` · ${age} ans` : ""}</span>
                    <span className="clubLine">{p.club_name || "Club non renseigné"}</span>
                    <span className="positionLine">{position}</span>
                    <div className="cardFooter"><b>{p.height_cm ? `${p.height_cm} cm` : "Taille —"}</b>{archived ? <em className="archivePill">Archivé</em> : profile?.selections?.length ? <em className="selectedPill">● Sélectionné</em> : <span />}</div>
                  </div>
                  <button className="cardDelete" type="button" title="Supprimer cette fiche / doublon" onClick={(e) => { e.stopPropagation(); void deletePlayerById(p); }}>×</button>
                  <span className="cardArrow">→</span>
                </article>;
              })}
              {!filteredPlayers.length && <div className="empty">Aucune fiche ne correspond aux filtres.</div>}
            </div>
          </section>

          {selected.length > 0 && <section className="bulk compactBulk"><div><b>{selected.length} joueur(s) sélectionné(s)</b><span>Choisis maintenant l’action à réaliser avec cette sélection.</span></div><div><button onClick={() => setShowDocs(true)}>Créer une action</button><button className="ghost" onClick={() => setTab("detections")}>Détection / sélection</button><button className="ghost" onClick={() => setTab("transfers")}>Passation</button></div></section>}
          {showDocs && selectedPlayers.length > 0 && <InstitutionalSelectionDocuments structureId={structureId} players={selectedPlayers} onClose={() => setShowDocs(false)} />}

          {shares.length > 0 && <section className="receivedStrip"><b>Fiches reçues</b><div className="sharedGrid">{shares.map((sh) => { const p: any = sh.institutional_players; return p ? <article key={sh.id}><div className="avatar small">{p.photo_url ? <img src={p.photo_url} alt="" /> : p.first_name?.[0] || "?"}</div><div><b>{p.first_name} {p.last_name}</b><span>{p.club_name || "Club —"} · droit {sh.access_level}</span></div></article> : null; })}</div></section>}
        </>
      )}

      {tab === "referrals" && (
        <>
          <section className="card referralAccess">
            <div className="sectionHead"><div><p>SIGNALEMENTS</p><h3>Examiner avant de créer une fiche joueur</h3></div><span>{pendingReferrals.length} à vérifier</span></div>
            <p className="hint">Un signalement n'est pas encore une fiche joueur. Tu le consultes, puis tu choisis : Validé, À vérifier ou Rejeté. La fiche joueur n'est créée que lorsque tu valides.</p>
            <div className="referralLink"><code>{referralUrl || "Création du lien…"}</code><button className="ghost" disabled={!referralToken} onClick={copyReferralLink}>Copier</button>{referralUrl && <button className="ghost" onClick={() => window.open(referralUrl, "_blank", "noopener,noreferrer")}>Ouvrir</button>}</div>
          </section>

          <nav className="refStatusTabs">
            <button className={referralView === "review" ? "on review" : ""} onClick={() => setReferralView("review")}>À vérifier <span>{pendingReferrals.length}</span></button>
            <button className={referralView === "validated" ? "on validated" : ""} onClick={() => setReferralView("validated")}>Validés <span>{validatedReferrals.length}</span></button>
            <button className={referralView === "rejected" ? "on rejected" : ""} onClick={() => setReferralView("rejected")}>Rejetés <span>{rejectedReferrals.length}</span></button>
          </nav>

          <section className="card">
            <div className="sectionHead"><div><p>{referralView === "review" ? "À VÉRIFIER" : referralView === "validated" ? "VALIDÉS" : "REJETÉS"}</p><h3>{referralView === "review" ? "Signalements en attente de décision" : referralView === "validated" ? "Signalements ayant créé une fiche joueur" : "Signalements refusés — aucune fiche créée"}</h3></div></div>
            <div className="refList">{(referralView === "review" ? pendingReferrals : referralView === "validated" ? validatedReferrals : rejectedReferrals).map((r) => {
              const open = openedReferral === r.id;
              const linkedPlayer = r.converted_player_id ? players.find((p) => p.id === r.converted_player_id) : null;
              return <article key={r.id} className={open ? "open" : ""}>
                <div className="refTop" onClick={() => setOpenedReferral(open ? null : r.id)}>
                  <div className={`refIcon ${referralView}`}>{referralView === "validated" ? "✓" : referralView === "rejected" ? "×" : "?"}</div>
                  <div><b>{[r.first_name, r.last_name].filter(Boolean).join(" ") || `Joueur #${r.jersey_number || "?"}`}</b><span>{r.club_name || [r.home_team, r.away_team].filter(Boolean).join(" / ") || "Club non identifié"} · {r.category || "Catégorie —"}</span><small>📍 {r.venue || "Lieu —"} · 👕 {r.jersey_color || "couleur —"} · #{r.jersey_number || "—"} · {fmtDate(r.created_at)}</small></div>
                  <button className="ghost">{open ? "Réduire" : "Consulter"}</button>
                </div>
                {open && <div className="refDetail">
                  <div className="decisionBanner"><b>{referralView === "review" ? "Décision à prendre" : referralView === "validated" ? "Signalement validé" : "Signalement rejeté"}</b><span>{referralView === "review" ? "Vérifie les informations reçues. Aucune fiche joueur n'existe encore." : referralView === "validated" ? "La fiche joueur a été créée avec ces informations préremplies." : "Ce signalement est conservé dans l'historique, sans fiche joueur."}</span></div>
                  <div className="infoGrid"><Info label="Prénom" value={r.first_name} /><Info label="Nom" value={r.last_name} /><Info label="Naissance" value={fmtDate(r.birthdate)} /><Info label="Club" value={r.club_name} /><Info label="Catégorie" value={r.category} /><Info label="Maillot" value={[r.jersey_color, r.jersey_number ? `#${r.jersey_number}` : ""].filter(Boolean).join(" ")} /><Info label="Match / équipes" value={[r.home_team, r.away_team].filter(Boolean).join(" — ")} /><Info label="Lieu" value={r.venue} /><Info label="Auteur" value={r.reporter_name || r.reporter_email} /><Info label="Fonction" value={r.reporter_role} /><Info label="Email" value={r.reporter_email} /><Info label="Téléphone" value={r.reporter_phone} /></div>
                  {r.reason && <div className="observation"><b>Observation reçue</b><p>{r.reason}</p></div>}
                  {referralView === "review" && <div className="refActions three"><button className="ghost" onClick={() => setReferralStatus(r.id, "reviewing")}>À vérifier</button><button className="dangerGhost" onClick={() => setReferralStatus(r.id, "rejected")}>Rejeter</button><button className="validateBtn" disabled={busy === "validate_referral"} onClick={() => validateReferral(r.id)}>✓ Valider et créer la fiche joueur</button></div>}
                  {referralView === "validated" && linkedPlayer && <div className="refActions"><button onClick={() => setOpenedPlayerId(linkedPlayer.id)}>Ouvrir la fiche joueur →</button></div>}
                  {referralView === "rejected" && <div className="refActions"><button className="ghost" onClick={() => restoreReferral(r.id)}>Remettre à vérifier</button></div>}
                </div>}
              </article>;
            })}{!(referralView === "review" ? pendingReferrals : referralView === "validated" ? validatedReferrals : rejectedReferrals).length && <div className="empty">Aucun signalement dans cet onglet.</div>}</div>
          </section>
        </>
      )}

      {tab === "detections" && <InstitutionalPreparationHub structureId={structureId} events={events} links={dayLinks} parts={parts.map(part=>({...part,decision:players.find(player=>player.id===part.player_id)?.profile_data?.detectionDecisions?.[part.event_id]}))} eventId={activeEvent} initialTargetId={preparationTargetId} onOpenDay={(id,panel)=>{setActiveEvent(id);setDayPanel(panel||"roster");}} onOpenSelection={id=>{setFocusedSelectionId(id);setTab("selections");}} onReload={loadSupportingData} onStartTraining={()=>setEform(form=>({...form,event_type:"training",title:"Entraînement"}))}>{context=><InstitutionalDetectionWorkspace initialTab={dayPanel} newDayMode={context.newDay} targetSelectionId={context.target?.id} targetSelectionName={context.target?.name}  structureId={structureId} events={context.days} eventId={activeEvent} onEventChange={setActiveEvent} parts={currentParts.map(part=>({...part,player:pMap.get(part.player_id)}))} busy={!!busy} draftCount={draftDayPlayerIds.length} onAdd={()=>{setPickerIds([]);setPickerSearch("");setPlayerPicker(true);}} onPresence={(id,status)=>void patchStatus(id,status)} onDecision={(part,decision)=>void patchDecision(part,decision)} onRemove={(part,player)=>void removeEventParticipant(part,player)} onReload={async()=>{await Promise.all([loadSupportingData(),loadPlayersAndReferrals()]);}} onReport={()=>void exportDayReport()} onDeleteDay={()=>void removeDetectionDay()} reportBusy={reportBusy} onOpenSelection={id=>{setFocusedSelectionId(id);setTab("selections");}}
      newDayForm={<div className="dayForm">
       {draftDayPlayerIds.length>0&&<div className="draftDayGroup"><b>{draftDayPlayerIds.length} joueurs prêts à être ajoutés</b><button type="button" className="ghost" onClick={()=>setDraftDayPlayerIds([])}>Annuler ce groupe</button></div>}
       <div className="grid"><label>Titre<input value={eform.title} onChange={e=>setEform({...eform,title:e.target.value})}/></label><label>Type<select value={eform.event_type} onChange={e=>setEform({...eform,event_type:e.target.value,title:["Journée de détection","Entraînement"].includes(eform.title)?e.target.value==="training"?"Entraînement":"Journée de détection":eform.title})}>{Object.entries(EVENT_LABELS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><label>Date<input type="date" value={eform.event_date} onChange={e=>setEform({...eform,event_date:e.target.value})}/></label><label>Début<input type="time" value={eform.start_time} onChange={e=>setEform({...eform,start_time:e.target.value})}/></label><label>Lieu<input value={eform.location} placeholder="Gymnase…" onChange={e=>setEform({...eform,location:e.target.value})}/></label></div>
       <div><b>Sélection cible : {context.target?.name}</b><p className="hint">{context.group?.name} · Effectif de préparation sans limite. Les présences et décisions restent propres à chaque journée.</p></div>
       <InstitutionalDayRosterImport key={context.group?.id||"new-day"} structureId={structureId} players={validatedPlayers} memberIds={draftDayPlayerIds} maxPlayers={null} busy={!!busy} onAdd={async ids=>{setDraftDayPlayerIds(previous=>[...new Set([...previous,...ids])]);return ids;}}/>
       <p className="hint">Les joueurs repris seront ajoutés lors de la création de la journée. Les anciennes présences restent conservées.</p>
       <button disabled={!!busy||!context.group} onClick={()=>void createEvent(context.group!.id)}>{busy==="day"?"Enregistrement…":draftDayPlayerIds.length?`Créer avec ${draftDayPlayerIds.length} joueurs`:"Créer la journée"}</button>
       <details><summary>Suivi des saisons</summary><div className="line"><input aria-label="Saison de suivi" value={seasonLabel} onChange={e=>setSeasonLabel(e.target.value)}/><button onClick={()=>void createSeason()}>Ajouter la saison</button></div></details>
      </div>}
      content={<InstitutionalDayResources key={activeEvent} structureId={structureId} eventId={activeEvent} selectionId={context.target?.id} eventTitle={events.find(event=>event.id===activeEvent)?.title||"Entraînement"}/>}
      settings={<><InstitutionalSelectionPicker structureId={structureId} value={daySelectionId} onChange={id=>setDaySelectionId(id)}/><div className="line"><button type="button" className="ghost" disabled={!activeEvent||!!busy} onClick={()=>void saveDaySelection(true)}>Enregistrer le rattachement</button><button type="button" className="ghost" disabled={!activeEvent||!daySelectionId||!!busy} onClick={()=>void saveDaySelection(true,true)}>Ajouter l’effectif source</button></div></>}/>}</InstitutionalPreparationHub>}

      {tab === "transfers" && (
        <>
          <section className="card"><div className="sectionHead"><div><p>PASSATIONS</p><h3>Partager les mêmes fiches, sans les dupliquer</h3></div><span>{selected.length} sélectionné(s)</span></div><button type="button" className="ghost" onClick={()=>{setPickerIds(selected);setPickerSearch("");setPlayerPicker(true);}}>Choisir les joueurs pour la passation</button><p className="hint">Choisis les joueurs ci-dessous. La fiche d'origine reste intacte et l'historique de transmission reste traçable.</p><div className="grid"><input type="email" placeholder="Email institution / club / fédé" value={tform.target_email} onChange={(e) => setTform({ ...tform, target_email: e.target.value })} /><input placeholder="Nom de la structure (facultatif)" value={tform.target_label} onChange={(e) => setTform({ ...tform, target_label: e.target.value })} /><select value={tform.access_level} onChange={(e) => setTform({ ...tform, access_level: e.target.value })}><option value="viewer">Lecture + PDF</option><option value="editor">Enrichir le suivi</option><option value="manager">Contrôle + retransmission</option></select><textarea placeholder="Message" value={tform.message} onChange={(e) => setTform({ ...tform, message: e.target.value })} /><button disabled={busy === "transfer"} onClick={sendTransfer}>{busy === "transfer" ? "Envoi…" : `Partager ${selected.length || ""} fiche(s)`}</button></div><div className="line"><button className="ghost" onClick={() => setTab("base")}>Choisir les joueurs dans la base</button><button className="ghost" onClick={() => setShowDocs((v) => !v)}>Préparer les documents</button></div><div className="history">{transfers.slice(0, 15).map((t) => <div key={t.id}><b>{t.target_label || t.target_email}</b><span>{t.status} · {t.access_level} · {fmtDate(t.created_at)}</span></div>)}</div></section>
          {showDocs && <section className="card"><div className="sectionHead"><div><p>DOCUMENTS</p><h3>Convocations, autorisations et modèles</h3></div><button className="ghost" onClick={() => setShowDocs(false)}>Fermer</button></div><InstitutionalResources structureId={structureId} compact categories={["Sélection / Stage", "Joueurs", "Administration", "Communication"]} /></section>}
        </>
      )}


      <InstitutionalPlayerImport open={showPlayerImport} structureId={structureId} existingPlayers={players} onClose={() => setShowPlayerImport(false)} onImported={async () => { setShowPlayerImport(false); await loadPlayersAndReferrals(); }} />

      {showCreatePlayer && <div className="createPlayerBack" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowCreatePlayer(false); }}>
        <section className="createPlayerModal" role="dialog" aria-modal="true" aria-label="Ajouter un joueur">
          <div className="createPlayerHead"><div><p>BASE JOUEURS</p><h3>Ajouter un joueur</h3><span>La validation crée directement sa fiche joueur complète.</span></div><button type="button" className="close" onClick={() => setShowCreatePlayer(false)}>×</button></div>
          <div className="createPlayerScroll">
            <div className="createSection"><b>Identité</b><div className="createGrid">
              <label>Prénom *<input value={createPlayerForm.first_name} onChange={(e) => setCreatePlayerForm(v => ({...v, first_name:e.target.value}))} /></label>
              <label>Nom *<input value={createPlayerForm.last_name} onChange={(e) => setCreatePlayerForm(v => ({...v, last_name:e.target.value}))} /></label>
              <label>Date de naissance<input type="date" value={createPlayerForm.birthdate} onChange={(e) => setCreatePlayerForm(v => ({...v, birthdate:e.target.value,category:playerAgeCategory(e.target.value,seasonLabel)||""}))} /></label>
              <label>Sexe<select value={createPlayerForm.sex} onChange={(e) => setCreatePlayerForm(v => ({...v, sex:e.target.value}))}><option value="">—</option><option value="M">Garçon</option><option value="F">Fille</option></select></label>
              <label>Nationalité<input value={createPlayerForm.nationality} onChange={(e) => setCreatePlayerForm(v => ({...v, nationality:e.target.value}))} /></label>
            </div></div>
            <div className="createSection"><b>Basket</b><div className="createGrid">
              <ClubNameInput label="Club" clubs={clubs} value={createPlayerForm.club_name} onChange={value=>setCreatePlayerForm(v=>({...v,club_name:value}))}/>
              <label>Catégorie d’âge — {seasonLabel}<input readOnly value={playerAgeCategory(createPlayerForm.birthdate,seasonLabel)||createPlayerForm.category} placeholder="Calculée à partir de la naissance"/></label>
              <label>Taille (cm)<input type="number" value={createPlayerForm.height_cm} onChange={(e) => setCreatePlayerForm(v => ({...v, height_cm:e.target.value}))} /></label>
              <label>Poste<input value={createPlayerForm.position} onChange={(e) => setCreatePlayerForm(v => ({...v, position:e.target.value}))} /></label>
              <label>N° maillot<input value={createPlayerForm.jersey_number} onChange={(e) => setCreatePlayerForm(v => ({...v, jersey_number:e.target.value}))} /></label>
              <label>N° licence<input value={createPlayerForm.license_number} onChange={(e) => setCreatePlayerForm(v => ({...v, license_number:e.target.value}))} /></label>
            </div></div>
            <div className="createSection"><b>Contact joueur</b><div className="createGrid">
              <label>Email<input type="email" value={createPlayerForm.email} onChange={(e) => setCreatePlayerForm(v => ({...v, email:e.target.value}))} /></label>
              <label>Téléphone<input value={createPlayerForm.phone} onChange={(e) => setCreatePlayerForm(v => ({...v, phone:e.target.value}))} /></label>
            </div></div>
            <div className="createSection"><b>Parents / responsables</b><div className="createGrid">
              <label>Responsable 1<input value={createPlayerForm.guardian1_name} onChange={(e) => setCreatePlayerForm(v => ({...v, guardian1_name:e.target.value}))} /></label>
              <label>Téléphone responsable 1<input value={createPlayerForm.guardian1_phone} onChange={(e) => setCreatePlayerForm(v => ({...v, guardian1_phone:e.target.value}))} /></label>
              <label>Email responsable 1<input type="email" value={createPlayerForm.guardian1_email} onChange={(e) => setCreatePlayerForm(v => ({...v, guardian1_email:e.target.value}))} /></label>
              <label>Responsable 2<input value={createPlayerForm.guardian2_name} onChange={(e) => setCreatePlayerForm(v => ({...v, guardian2_name:e.target.value}))} /></label>
              <label>Téléphone responsable 2<input value={createPlayerForm.guardian2_phone} onChange={(e) => setCreatePlayerForm(v => ({...v, guardian2_phone:e.target.value}))} /></label>
              <label>Email responsable 2<input type="email" value={createPlayerForm.guardian2_email} onChange={(e) => setCreatePlayerForm(v => ({...v, guardian2_email:e.target.value}))} /></label>
            </div></div>
          </div>
          <div className="createPlayerFoot"><button className="ghost" type="button" onClick={() => setShowCreatePlayer(false)}>Annuler</button><button type="button" disabled={busy === "create_player"} onClick={() => void createPlayer()}>{busy === "create_player" ? "Création…" : "Créer la fiche joueur"}</button></div>
        </section>
      </div>}
      <style jsx>{css}</style>
    </div>
  );
}

type PlayerEditData = {
  first_name: string; last_name: string; birthdate: string; club_name: string; category: string; email: string; phone: string; sex: string; photo_url: string;
  height_cm: string; position: string; secondary_position: string; jersey_number: string; jersey_color: string; license_number: string; nationality: string;
  school: string; class_name: string; weight: string; dominant_hand: string; guardian1_phone: string; guardian1_email: string; guardian2_phone: string; guardian2_email: string;
  observations: string; provenance: string;
  weight_kg?: string; wingspan_cm?: string; father_height_cm?: string; mother_height_cm?: string; tutor1_phone?: string; tutor1_email?: string; tutor2_phone?: string; tutor2_email?: string; bone_age?: string; sitting_height_cm?: string; profile_extra?: Record<string, unknown>;
};

function PlayerDrawer({ structureId, player, referral, busy, onClose, onSave, onArchive, onRestore, onDelete }: { structureId: string; player: Player; referral: Referral | null; busy: string; onClose: () => void; onSave: (data: PlayerEditData) => void; onArchive: () => void; onRestore: () => void; onDelete: () => void }) {
  const profile = safeProfile(player);
  const [tab, setTab] = useState<"overview" | "performance" | "development" | "attendance" | "media">("overview");
  const [editing, setEditing] = useState(false);
  const mkForm = (): PlayerEditData => ({
    first_name: player.first_name || "", last_name: player.last_name || "", birthdate: player.birthdate || "", club_name: player.club_name || "", category: player.category || "",
    email: player.email || "", phone: player.phone || "", sex: player.sex || "", photo_url: player.photo_url || "", height_cm: player.height_cm ? String(player.height_cm) : "",
    position: profile.position || "", secondary_position: profile.secondaryPosition || "", jersey_number: profile.jerseyNumber || "", jersey_color: profile.jerseyColor || "",
    license_number: profile.licenseNumber || "", nationality: profile.nationality || "", school: profile.school || "", class_name: profile.className || "", weight: profile.weight || "",
    dominant_hand: profile.dominantHand || "", guardian1_phone: profile.guardian1Phone || "", guardian1_email: profile.guardian1Email || "", guardian2_phone: profile.guardian2Phone || "", guardian2_email: profile.guardian2Email || "",
    observations: profile.observations || "", provenance: profile.provenance || (referral ? `Signalement du ${fmtDate(referral.created_at)} · ${referral.venue || "lieu non renseigné"}` : ""),
  });
  const [form, setForm] = useState<PlayerEditData>(mkForm);
  useEffect(() => { setForm(mkForm()); setTab("overview"); setEditing(false); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [player.id]);
  const archived = player.workflow_status === "archived" || player.archived;
  const patch = (key: keyof PlayerEditData, value: string) => setForm((v) => ({ ...v, [key]: value }));
  const initials = `${form.first_name?.[0] || "?"}${form.last_name?.[0] || ""}`.toUpperCase();
  const age = form.birthdate ? Math.max(0, Math.floor((Date.now() - new Date(form.birthdate).getTime()) / 31557600000)) : null;
  const save = () => { onSave(form); setEditing(false); };

  return <div className="drawerBack" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <aside className="drawer" role="dialog" aria-modal="true" aria-label="Fiche joueur institutionnelle">
      <header className="profileHero">
        <div className="heroIdentity"><div className="heroAvatar">{form.photo_url ? <img src={form.photo_url} alt="" /> : initials}</div><div className="heroText"><div className="heroTopLine"><span className={`status ${archived ? "gray" : "green"}`}>{archived ? "Archivé" : "Base joueurs · Validé"}</span><span className="sheetLabel">FICHE JOUEUR</span></div><h2>{form.first_name || "Joueur"} {form.last_name}</h2><p>{[form.club_name || "Club non renseigné", form.category || "Catégorie —", form.position || "Poste —"].join(" · ")}</p><div className="quickFacts"><span><b>{form.jersey_number ? `#${form.jersey_number}` : "—"}</b><small>Maillot</small></span><span><b>{form.height_cm ? `${form.height_cm} cm` : "—"}</b><small>Taille</small></span><span><b>{age !== null ? `${age} ans` : "—"}</b><small>Âge</small></span></div></div></div>
        <button className="close" onClick={onClose} aria-label="Fermer la fiche">×</button>
      </header>

      <nav className="profileTabs" aria-label="Navigation fiche joueur">
        <button className={tab === "overview" ? "on" : ""} onClick={() => setTab("overview")}>Aperçu</button>
        <button className={tab === "performance" ? "on" : ""} onClick={() => setTab("performance")}>Performance</button>
        <button className={tab === "development" ? "on" : ""} onClick={() => setTab("development")}>Développement</button>
        <button className={tab === "attendance" ? "on" : ""} onClick={() => setTab("attendance")}>Présences</button>
        <button className={tab === "media" ? "on" : ""} onClick={() => setTab("media")}>Médias</button>
      </nav>

      <div className="drawerScroll">
        {tab === "overview" && <div className="overviewLayout">
          <section className="profileCard identityCard"><div className="cardTitle"><div><p>IDENTITÉ</p><h3>Fiche joueur</h3><span>Même socle d'informations que lors de la création d'un joueur dans Mes équipes.</span></div><button className="softBtn" onClick={() => setEditing((v) => !v)}>{editing ? "Annuler" : "Modifier"}</button></div>
            {!editing ? <div className="identityGrid"><Info label="Nom complet" value={`${form.first_name} ${form.last_name}`.trim()} /><Info label="Date de naissance" value={fmtDate(form.birthdate)} /><Info label="Club" value={form.club_name} /><Info label="Catégorie" value={form.category} /><Info label="Poste principal" value={form.position} /><Info label="Poste secondaire" value={form.secondary_position} /><Info label="Taille" value={form.height_cm ? `${form.height_cm} cm` : null} /><Info label="Poids" value={form.weight} /><Info label="Main dominante" value={form.dominant_hand} /><Info label="N° maillot" value={form.jersey_number} /><Info label="N° licence" value={form.license_number} /><Info label="Nationalité" value={form.nationality} /></div> :
            <div className="teamPlayerForm"><div className="editLayout"><div className="photoColumn"><div className="editAvatar">{form.photo_url ? <img src={form.photo_url} alt="" /> : initials}</div><label>Photo / avatar<input value={form.photo_url} onChange={(e) => patch("photo_url", e.target.value)} placeholder="URL de la photo" /></label></div><div className="formGrid spacious">
              <label>Prénom *<input value={form.first_name} onChange={(e) => patch("first_name", e.target.value)} /></label><label>Nom<input value={form.last_name} onChange={(e) => patch("last_name", e.target.value)} /></label>
              <label>Numéro de maillot<input value={form.jersey_number} onChange={(e) => patch("jersey_number", e.target.value)} /></label><label>Numéro de licence<input value={form.license_number} onChange={(e) => patch("license_number", e.target.value)} /></label>
              <label>Date de naissance<input type="date" value={form.birthdate} onChange={(e) => patch("birthdate", e.target.value)} /></label><label>Catégorie<input value={form.category} onChange={(e) => patch("category", e.target.value)} /></label>
              <label>Nationalité<input value={form.nationality} onChange={(e) => patch("nationality", e.target.value)} /></label><label>Établissement<input value={form.school} onChange={(e) => patch("school", e.target.value)} /></label><label>Classe<input value={form.class_name} onChange={(e) => patch("class_name", e.target.value)} /></label><label>Club<input value={form.club_name} onChange={(e) => patch("club_name", e.target.value)} /></label>
              <label>Poste principal<select value={form.position} onChange={(e) => patch("position", e.target.value)}><option value="">—</option>{["Meneur","Arrière","Ailier","Ailier-fort","Pivot"].map(x=><option key={x}>{x}</option>)}</select></label><label>Poste secondaire<select value={form.secondary_position} onChange={(e) => patch("secondary_position", e.target.value)}><option value="">—</option>{["Meneur","Arrière","Ailier","Ailier-fort","Pivot"].map(x=><option key={x}>{x}</option>)}</select></label>
              <label>Taille (cm)<input value={form.height_cm} onChange={(e) => patch("height_cm", e.target.value)} /></label><label>Poids<input value={form.weight} onChange={(e) => patch("weight", e.target.value)} placeholder="72 kg" /></label><label>Main dominante<select value={form.dominant_hand} onChange={(e) => patch("dominant_hand", e.target.value)}><option value="">—</option><option>Droite</option><option>Gauche</option><option>Ambidextre</option></select></label><label>Couleur maillot<input value={form.jersey_color} onChange={(e) => patch("jersey_color", e.target.value)} /></label>
              <label>Email<input type="email" value={form.email} onChange={(e) => patch("email", e.target.value)} /></label><label>Téléphone<input value={form.phone} onChange={(e) => patch("phone", e.target.value)} /></label><label>Téléphone tuteur 1<input value={form.guardian1_phone} onChange={(e) => patch("guardian1_phone", e.target.value)} /></label><label>Email tuteur 1<input value={form.guardian1_email} onChange={(e) => patch("guardian1_email", e.target.value)} /></label><label>Téléphone tuteur 2<input value={form.guardian2_phone} onChange={(e) => patch("guardian2_phone", e.target.value)} /></label><label>Email tuteur 2<input value={form.guardian2_email} onChange={(e) => patch("guardian2_email", e.target.value)} /></label>
            </div></div><label className="bigField">Observations<textarea value={form.observations} onChange={(e) => patch("observations", e.target.value)} /></label><div className="inlineActions"><button onClick={save} disabled={!!busy}>{busy === "save_player" ? "Enregistrement…" : "Enregistrer les modifications"}</button></div></div>}
          </section>
          {referral && <section className="profileCard sourcePreview"><div className="cardTitle"><div><p>PROVENANCE</p><h3>Signalement validé</h3></div></div><div className="sourceSummary"><span className="sourceIcon">✓</span><div><b>{referral.reporter_name || referral.reporter_email}</b><span>{fmtDate(referral.created_at)} · {referral.venue || "Lieu non renseigné"}</span></div></div></section>}
        </div>}

        {tab === "performance" && <InstitutionalPlayerPerformance structureId={structureId} player={{ id: player.id, first_name: player.first_name, last_name: player.last_name, photo_url: player.photo_url }} />}
        {tab === "development" && <section className="profileCard tabPanel"><div className="cardTitle"><div><p>DÉVELOPPEMENT</p><h3>Profil & progression</h3></div></div><p className="observationText">{form.observations || "Aucune observation de développement pour le moment."}</p><div className="identityGrid"><Info label="Poste principal" value={form.position} /><Info label="Poste secondaire" value={form.secondary_position} /><Info label="Taille" value={form.height_cm ? `${form.height_cm} cm` : null} /><Info label="Poids" value={form.weight} /><Info label="Main dominante" value={form.dominant_hand} /><Info label="Établissement" value={form.school} /></div></section>}
        {tab === "attendance" && <section className="profileCard tabPanel"><div className="emptyState"><b>Présences</b><span>Les présences apparaîtront ici lorsqu'elles seront reliées aux séances et sélections de ce joueur.</span></div></section>}
        {tab === "media" && <div className="overviewLayout"><section className="profileCard"><div className="cardTitle"><div><p>MÉDIAS</p><h3>Photo & médias joueur</h3></div></div><div className="mediaAvatar">{form.photo_url ? <img src={form.photo_url} alt="" /> : initials}</div></section>{referral && <section className="profileCard"><div className="cardTitle"><div><p>SIGNALEMENT D'ORIGINE</p><h3>Historique conservé</h3></div></div><div className="sourceGridLarge"><Info label="Auteur" value={referral.reporter_name || referral.reporter_email} /><Info label="Rôle" value={referral.reporter_role} /><Info label="Lieu" value={referral.venue} /><Info label="Équipes" value={[referral.home_team, referral.away_team].filter(Boolean).join(" — ")} /><Info label="Maillot" value={[referral.jersey_color, referral.jersey_number].filter(Boolean).join(" #")} /><Info label="Observation" value={referral.reason} /></div></section>}</div>}
      </div>

      <footer className="drawerActions"><div className="dangerZone">{!archived && <button className="archive" disabled={!!busy} onClick={onArchive}>Archiver</button>}{archived && <button className="ghost" disabled={!!busy} onClick={onRestore}>Restaurer dans la base</button>}<button className="delete" disabled={!!busy} onClick={onDelete}>Supprimer la fiche</button></div><div className="mainActions"><button className="ghost" onClick={onClose}>Fermer</button>{editing && <button disabled={!!busy} onClick={save}>Enregistrer</button>}</div></footer>
      <style jsx>{drawerCss}</style>
    </aside>
  </div>;
}

function Info({ label, value }: { label: string; value?: string | null }) {
  return <div className="info"><small>{label}</small><b>{value || "—"}</b><style jsx>{`
.participantActions{display:flex;align-items:center;gap:8px}.removeParticipant{width:30px!important;height:30px!important;padding:0!important;border-radius:50%!important;border:1px solid #efcaca!important;background:#fff0f3!important;color:#a1243f!important;font-size:20px!important;line-height:1!important;display:grid;place-items:center;cursor:pointer}.removeParticipant:disabled{opacity:.5;cursor:wait}
.info{display:grid;gap:2px;min-width:0}.info small{font-size:.67rem;color:#8d7f78;text-transform:uppercase;letter-spacing:.06em}.info b{font-size:.8rem;color:#392d30;overflow-wrap:anywhere}`}</style></div>;
}

const css = `
.hero.workspaceHidden{display:none!important}

.dayForm{display:grid;gap:13px}.dayForm label{display:grid;gap:5px;font-size:.75rem;color:#896f65}.dayForm details summary{font-size:.75rem;cursor:pointer;color:#8e7165}.dayForm>button{justify-self:start}.dayForm .grid{margin:0}

.draftDayGroup{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#f5f1ed;border:1px solid #e6dbd2;border-radius:9px;padding:10px;margin-bottom:12px;font-size:.8rem}.draftDayGroup span{color:#7b6c65}

.rosterPicker{position:fixed;inset:0;background:#21121b88;z-index:1000;padding:24px;display:flex;align-items:center;justify-content:center}.rosterPickerBody{background:#fff;border-radius:18px;padding:22px;width:min(980px,100%);max-height:90dvh;display:flex;flex-direction:column;gap:16px;box-shadow:0 20px 80px #0003}.rosterPickerGrid{overflow:auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}.rosterChoice{border:1px solid #e6ddd8;border-radius:12px;padding:14px;display:flex;gap:10px;align-items:center;background:white;cursor:pointer}.rosterChoice.already{background:#e9e5e3;color:#746b67;cursor:default}.rosterChoice.chosen{border-color:#6b1a2c;background:#faf0f3}.rosterChoice span{display:grid;gap:5px}.rosterChoice small{font-size:11px}.rosterPicker footer{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}

.dayCounts{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.dayCounts span{padding:7px 10px;border-radius:8px;background:#f7f3f1;color:#6b1a2c;font-size:.78rem}.participantActions{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.participantActions select{max-width:180px;min-width:0;border:1px solid #ddd1ca;border-radius:8px;padding:6px;background:white;font:inherit;font-size:.78rem}.part{gap:12px;flex-wrap:wrap}.wf{display:grid;gap:22px}.hero{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;background:linear-gradient(135deg,#5c1324,#7d2439);color:#fff;padding:28px 30px;border-radius:24px;box-shadow:0 12px 30px rgba(70,18,31,.13)}.hero p,.sectionHead p{margin:0;color:#d4a24c;font-size:.67rem;font-weight:1000;letter-spacing:.13em}.hero h2{margin:4px 0 5px;font-size:1.35rem}.hero>div>span{font-size:.8rem;color:#f1dde2}.heroStats{display:flex;gap:9px}.heroStats b{min-width:94px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.14);border-radius:13px;padding:10px 12px;font-size:1.2rem}.heroStats small{display:block;font-size:.64rem;color:#f0dfe3;margin-top:2px}.tabs{display:flex;gap:7px;border-bottom:1px solid #e9ddd7;padding:2px 0 10px;overflow:auto}.tabs button{border:0;background:#f7f3f1;color:#6b1a2c;border-radius:999px;padding:9px 13px;font-weight:950;white-space:nowrap;cursor:pointer}.tabs button.on{background:#6b1a2c;color:#fff}.tabs em{font-style:normal;margin-left:5px;background:rgba(255,255,255,.18);border-radius:99px;padding:2px 6px;font-size:.68rem}.card{background:#fff;border:1px solid #eadfd8;border-radius:16px;padding:22px;box-shadow:0 8px 26px rgba(58,35,40,.025)}.sectionHead{display:flex;justify-content:space-between;gap:18px;align-items:flex-start;margin-bottom:18px}.sectionHead h3{margin:4px 0 0;color:#4d1420}.sectionHead>span,.hint{color:#81736d;font-size:.77rem}.toolbar{display:grid;grid-template-columns:minmax(280px,1fr) 190px 190px auto;gap:12px;align-items:center;margin-bottom:4px}.searchBox{display:flex;align-items:center;gap:7px;border:1px solid #ded1ca;border-radius:11px;padding:0 10px;background:#fbf9f8}.searchBox input{border:0!important;background:transparent!important;outline:0;width:100%}.toolbar select,.line input,.line select,.grid input,.grid select,.grid textarea{border:1px solid #ddd1ca;border-radius:9px;padding:9px;font:inherit;background:#fff;min-width:0}.archiveToggle{display:flex;gap:7px;align-items:center;font-size:.75rem;font-weight:850;color:#5b4d50;white-space:nowrap}.playerGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.playerCard{position:relative;display:grid;grid-template-columns:48px 1fr auto;gap:10px;align-items:center;border:1px solid #e8ddd7;border-radius:18px;padding:16px 16px 16px 18px;cursor:pointer;transition:.15s;background:#fff}.playerCard:hover{border-color:#cfaeb7;box-shadow:0 7px 20px rgba(75,25,38,.08);transform:translateY(-1px)}.playerCard.archived{opacity:.68;background:#f8f6f5}.selectPlayer{position:absolute;left:7px;top:7px;z-index:2}.selectPlayer input{display:none}.selectPlayer span{display:block;width:16px;height:16px;border:1.5px solid #c8b7b0;border-radius:5px;background:#fff}.selectPlayer input:checked+span{background:#6b1a2c;border-color:#6b1a2c;box-shadow:inset 0 0 0 3px #fff}.avatar{width:58px;height:58px;border-radius:18px;background:linear-gradient(135deg,#f1e7e3,#fbf8f6);display:grid;place-items:center;color:#6b1a2c;font-weight:1000;overflow:hidden}.avatar.small{width:36px;height:36px}.avatar img{width:100%;height:100%;object-fit:cover}.playerMain{display:grid;gap:3px;min-width:0}.nameLine{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.playerMain>span,.playerMain small,.sharedGrid span,.reviewGrid span,.reviewGrid small{color:#7f7169;font-size:.73rem}.badge{border-radius:999px;padding:3px 6px;font-size:.61rem;font-weight:950}.badge.green{background:#eaf6ed;color:#2d7440}.badge.gray{background:#eeeae8;color:#756965}.openBtn{background:transparent!important;color:#6b1a2c!important;padding:6px!important}.selectionCount{background:#fff4dc;color:#79520d!important;border-radius:999px;padding:6px 9px}.bulk{display:flex;justify-content:space-between;gap:12px;align-items:center;background:#fff8ea;border-color:#efd7a2}.bulk>div:first-child{display:grid;gap:2px}.bulk span{color:#806f65;font-size:.75rem}.bulk>div:last-child{display:flex;gap:6px;flex-wrap:wrap}.sharedGrid,.reviewGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.sharedGrid article,.reviewGrid article{display:flex;gap:9px;align-items:center;border:1px solid #eee4df;border-radius:12px;padding:9px}.sharedGrid article>div:last-child,.reviewGrid article>div:nth-child(2){display:grid;gap:2px;flex:1}.reviewGrid article{cursor:pointer;background:#fffbf0;border-color:#efdbac}.reviewGrid article button{white-space:nowrap}.refStatusTabs{display:flex;gap:10px;flex-wrap:wrap}.refStatusTabs button{background:#f6f1ef!important;color:#6b1a2c!important;border:1px solid #e4d7d1!important;padding:10px 14px}.refStatusTabs button span{margin-left:6px;background:#fff;border-radius:99px;padding:2px 7px}.refStatusTabs button.on.review{background:#fff7e8!important;border-color:#e5bf68!important}.refStatusTabs button.on.validated{background:#eaf6ed!important;color:#236638!important;border-color:#b9ddc3!important}.refStatusTabs button.on.rejected{background:#fff0f0!important;color:#9d2929!important;border-color:#edc4c4!important}.decisionBanner{display:grid;gap:3px;padding:12px 14px;margin-bottom:14px;border-radius:12px;background:#f8f4f2}.decisionBanner span{font-size:.75rem;color:#756965}.refActions.three{align-items:center}.validateBtn{background:#2f7a43!important}.refIcon.validated{background:#eaf6ed;color:#2c7540}.refIcon.rejected{background:#fff0f0;color:#a02d2d}.referralLink{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:7px}.referralLink code{background:#f7f3f1;border:1px solid #e6d9d3;border-radius:10px;padding:10px;overflow:auto;color:#5a2732}.refList{display:grid;gap:8px}.refList>article{border:1px solid #e8ddd7;border-radius:13px;overflow:hidden}.refList>article.open{border-color:#d1aebb;box-shadow:0 6px 20px rgba(74,21,35,.055)}.refTop{display:grid;grid-template-columns:36px 1fr auto;gap:9px;align-items:center;padding:10px;cursor:pointer}.refIcon{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;background:#fff0d2;color:#9a680c;font-weight:1000}.refTop>div:nth-child(2){display:grid;gap:2px}.refTop span,.refTop small{font-size:.73rem;color:#7e716a}.refDetail{border-top:1px solid #eee4df;padding:12px;background:#fcfaf9}.infoGrid,.sourceGrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.observation{margin-top:12px;background:#fff7e7;border-left:4px solid #d4a24c;padding:10px;border-radius:8px}.observation p{margin:4px 0 0;font-size:.8rem;white-space:pre-wrap}.refActions{display:flex;justify-content:flex-end;gap:7px;margin-top:12px}.historyRefs summary{cursor:pointer;font-weight:900;color:#6b1a2c}.historyRefs>div{display:grid;gap:4px;margin-top:8px}.historyRefs span{font-size:.72rem;color:#7d7069}.line{display:flex;gap:7px;flex-wrap:wrap;align-items:center}.line select{flex:1}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}.grid textarea{grid-column:1/-1;min-height:72px}.partList,.history{display:grid;gap:6px;margin-top:10px}.part,.history>div{display:flex;justify-content:space-between;gap:8px;align-items:center;border-top:1px solid #eee;padding-top:7px}.history span{color:#7f7169;font-size:.75rem}.empty{grid-column:1/-1;text-align:center;border:1.5px dashed #ddcec7;border-radius:12px;padding:28px;color:#8e8079;background:#fcfaf9}.wf button{border:0;border-radius:9px;padding:9px 11px;background:#6b1a2c;color:#fff;font-weight:900;cursor:pointer}.wf button:disabled{opacity:.5;cursor:not-allowed}.wf .ghost{background:#fff!important;color:#6b1a2c!important;border:1px solid #d8c8c1!important}.baseActions{display:flex;align-items:center;gap:12px}.baseActions button{white-space:nowrap}.createPlayerBack{position:fixed;inset:0;z-index:1200;background:rgba(25,18,20,.52);display:grid;place-items:center;padding:24px}.createPlayerModal{width:min(920px,96vw);max-height:92vh;background:#fff;border-radius:18px;box-shadow:0 28px 80px rgba(30,15,20,.28);display:flex;flex-direction:column;overflow:hidden}.createPlayerHead{display:flex;justify-content:space-between;gap:18px;align-items:flex-start;padding:20px 22px 16px;border-bottom:1px solid #eadfd8}.createPlayerHead p{margin:0;color:#a16b16;font-size:.68rem;font-weight:1000;letter-spacing:.12em}.createPlayerHead h3{margin:4px 0;color:#4d1420;font-size:1.3rem}.createPlayerHead span{color:#81736d;font-size:.78rem}.createPlayerScroll{overflow:auto;padding:18px 22px;display:grid;gap:18px}.createSection{display:grid;gap:10px}.createSection>b{color:#4d1420}.createGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:11px}.createGrid label{display:grid;gap:5px;font-size:.72rem;font-weight:900;color:#66565a}.createGrid input,.createGrid select{border:1px solid #ddd1ca;border-radius:9px;padding:10px;font:inherit;background:#fff;min-width:0}.createPlayerFoot{display:flex;justify-content:flex-end;gap:8px;padding:14px 22px;border-top:1px solid #eadfd8;background:#fcfaf9}@media(max-width:760px){.baseActions{align-items:flex-end;flex-direction:column}.createGrid{grid-template-columns:1fr}.createPlayerBack{padding:10px}}.dangerGhost{background:#fff!important;color:#aa2929!important;border:1px solid #edcaca!important}@media(max-width:1000px){.toolbar{grid-template-columns:1fr 1fr}.archiveToggle{grid-column:1/-1}.infoGrid{grid-template-columns:1fr 1fr}}@media(max-width:760px){.hero{align-items:flex-start;flex-direction:column}.playerGrid,.sharedGrid,.reviewGrid{grid-template-columns:1fr}.toolbar,.grid{grid-template-columns:1fr}.grid textarea{grid-column:auto}.referralLink{grid-template-columns:1fr}.refTop{grid-template-columns:32px 1fr}.refTop>button{grid-column:2}.bulk{align-items:flex-start;flex-direction:column}.infoGrid{grid-template-columns:1fr 1fr}}
.playerMode{gap:0}.baseIntro{display:flex;justify-content:space-between;gap:14px;align-items:center}.genderTabs{display:flex;gap:8px;flex-wrap:wrap}.genderTabs button{background:#f1f4f8!important;color:#52637e!important;border:1px solid transparent!important;border-radius:999px!important;padding:10px 16px!important}.genderTabs button:nth-child(2){color:#2c67c8!important;background:#eef4ff!important}.genderTabs button:nth-child(3){color:#b72d69!important;background:#fff0f5!important}.genderTabs button span{margin-left:5px;font-weight:900}.genderTabs button.on{background:linear-gradient(135deg,#a20d42,#5b154e)!important;color:#fff!important;box-shadow:0 5px 14px rgba(107,26,44,.16)!important}.viewHint{color:#8a97aa;font-size:.75rem}.cleanToolbar{background:transparent!important;border:0!important;box-shadow:none!important;padding:0!important;grid-template-columns:minmax(260px,1.5fr) 170px 170px auto!important}.cleanToolbar .searchBox{background:#fff;border:1px solid #e2e8f0;border-radius:10px}.cleanToolbar select{background:#fff;border:1px solid #e2e8f0;border-radius:10px}.playersPanel{background:transparent}.modernGrid{grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.modernCard{position:relative;display:grid!important;grid-template-columns:82px 1fr 18px;gap:12px;align-items:start;background:#fff!important;border:1px solid #e5eaf1!important;border-radius:13px!important;padding:11px!important;min-height:138px;box-shadow:0 2px 10px rgba(30,64,175,.035)!important;transition:.16s ease}.modernCard:hover{transform:translateY(-2px);border-color:#cbd8ea!important;box-shadow:0 10px 24px rgba(30,64,175,.08)!important}.cardPhoto{width:82px;height:104px;border-radius:10px;background:linear-gradient(145deg,#eef2f7,#dfe6ef);display:grid;place-items:center;overflow:hidden;font-weight:900;color:#34517f}.cardPhoto img{width:100%;height:100%;object-fit:cover}.cardBody{min-width:0;padding-top:2px}.cardName{display:flex;align-items:center;justify-content:space-between;gap:8px}.cardName b{font-size:.82rem;color:#1d2d4b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sexMark{font-size:.82rem;font-weight:900}.sexMark.boy{color:#2d72e6}.sexMark.girl{color:#ef5aa1}.metaLine,.clubLine,.positionLine{display:block;font-size:.69rem;margin-top:5px;color:#62728c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.clubLine{color:#315787;font-weight:700}.positionLine{color:#61708a}.cardFooter{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:9px}.cardFooter>b{font-size:.7rem;color:#2e4166}.selectedPill,.archivePill{font-style:normal;font-size:.58rem;font-weight:750}.selectedPill{color:#16945a}.archivePill{color:#8b7b74}.cardDelete{position:absolute;right:34px;top:10px;width:26px;height:26px;padding:0!important;border-radius:50%!important;background:#fff0f0!important;color:#a1242f!important;border:1px solid #efcaca!important}.cardArrow{align-self:end;color:#2a73e8;font-size:1rem;padding-bottom:4px}.floatingSelect{position:absolute;left:8px;top:8px;z-index:2;opacity:0;transition:.15s}.modernCard:hover .floatingSelect,.floatingSelect:has(input:checked){opacity:1}.compactBulk{border-radius:12px!important;padding:12px 14px!important}.receivedStrip{background:#fff;border:1px solid #e5eaf1;border-radius:12px;padding:14px}.receivedStrip>b{display:block;margin-bottom:10px;color:#243756}.hero{background:#fff!important;border:1px solid #e4eaf2!important;box-shadow:0 8px 24px rgba(30,64,175,.05)!important;padding:18px 20px!important;border-radius:18px!important;align-items:center!important}.heroIdentityBlock{display:flex;align-items:center;gap:18px;min-width:0}.heroIcon{width:72px;height:72px;flex:0 0 72px;border-radius:14px;background:linear-gradient(145deg,#f8e9ee,#f3dfe6);display:grid;place-items:center;color:#8c1439;font-size:2rem;font-weight:1000}.hero p{color:#1765e5!important}.hero h2{color:#172341!important;font-size:1.55rem!important}.heroIdentityBlock>div:last-child>span{color:#7a879b!important}.heroReferral{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #e4eaf2;border-radius:12px;padding:8px 10px;box-shadow:0 2px 10px rgba(30,64,175,.035);max-width:410px}.heroReferral>img{width:58px;height:58px;border-radius:6px;background:#fff}.heroReferral>div{min-width:0}.heroReferral b,.heroReferral span{display:block}.heroReferral b{font-size:.74rem;color:#20375f}.heroReferral span{font-size:.61rem;color:#8190a8;margin-top:2px}.heroReferral>div>div{display:flex;align-items:center;gap:6px;margin-top:5px}.heroReferral code{display:block;max-width:230px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:#f2f5f9;color:#536684;border-radius:6px;padding:4px 6px;font-size:.57rem}.heroReferral button{border:0;background:transparent;color:#1765e5;font-size:.59rem;font-weight:800;cursor:pointer}.heroReferral .posterBtn{background:#172b54!important;color:#fff!important;border-radius:7px!important;padding:5px 8px!important;white-space:nowrap}.heroStats{display:none!important}.tabs{background:#fff;border:1px solid #e5eaf1;border-radius:12px;padding:5px;gap:4px;box-shadow:0 2px 10px rgba(30,64,175,.025)}.tabs button{background:transparent!important;color:#53627b!important;border:0!important;border-radius:9px!important;padding:11px 16px!important;position:relative}.tabs button.on{background:linear-gradient(135deg,#a20d42,#5b154e)!important;color:#fff!important;box-shadow:0 5px 14px rgba(107,26,44,.16)!important}.tabs button.on:after{display:none!important}.tabs em{background:#eef2f7!important;color:#61708a!important}.tabs button.on em{background:#fff!important;color:#7b1740!important}.wf{gap:16px!important}
@media(max-width:1200px){.modernGrid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:950px){.heroReferral{width:100%;max-width:none}.modernGrid{grid-template-columns:repeat(2,minmax(0,1fr))}.cleanToolbar{grid-template-columns:1fr 1fr!important}.baseIntro{align-items:flex-start;flex-direction:column}}@media(max-width:620px){.modernGrid{grid-template-columns:1fr}.cleanToolbar{grid-template-columns:1fr!important}.viewHint{display:none}}

`;

const drawerCss = `
.drawerBack{position:fixed;inset:0;background:rgba(25,12,17,.62);backdrop-filter:blur(5px);z-index:160;display:grid;place-items:center;padding:26px}.drawer{width:min(1180px,96vw);height:min(900px,94vh);background:#f8f6f4;border:1px solid rgba(255,255,255,.55);border-radius:26px;overflow:hidden;display:grid;grid-template-rows:auto auto 1fr auto;box-shadow:0 35px 110px rgba(29,9,16,.3)}
.profileHero{position:relative;display:flex;justify-content:space-between;gap:22px;padding:26px 30px;background:linear-gradient(135deg,#4b0f1e 0%,#6b1a2c 52%,#822c40 100%);color:#fff}.heroIdentity{display:flex;gap:20px;align-items:center;min-width:0}.heroAvatar{width:104px;height:124px;border-radius:22px;background:linear-gradient(145deg,#f4e7df,#fff);border:3px solid rgba(255,255,255,.35);display:grid;place-items:center;color:#6b1a2c;font-size:1.8rem;font-weight:1000;overflow:hidden;box-shadow:0 15px 35px rgba(0,0,0,.18);flex:0 0 auto}.heroAvatar img,.editAvatar img{width:100%;height:100%;object-fit:cover}.heroText{min-width:0}.heroTopLine{display:flex;gap:9px;align-items:center;flex-wrap:wrap}.sheetLabel{font-size:.66rem;letter-spacing:.14em;font-weight:1000;color:#e9c46e}.profileHero h2{margin:9px 0 3px;font-size:2rem;line-height:1.05}.profileHero p{margin:0;color:#f2dfe4;font-weight:750}.status{display:inline-flex;border-radius:999px;padding:6px 9px;font-size:.66rem;font-weight:1000}.status.amber{background:#ffe5a3;color:#6b4700}.status.green{background:#dff3e5;color:#1f6633}.status.gray{background:#e9e4e1;color:#5e5350}.quickFacts{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.quickFacts span{min-width:82px;padding:8px 11px;border-radius:12px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.14)}.quickFacts b,.quickFacts small{display:block}.quickFacts b{font-size:.92rem}.quickFacts small{font-size:.62rem;color:#ead7dc;margin-top:2px}.close{width:44px;height:44px;flex:0 0 auto;border:1px solid rgba(255,255,255,.25)!important;background:rgba(255,255,255,.1)!important;color:#fff!important;font-size:1.55rem;padding:0!important;border-radius:50%!important;cursor:pointer}.close:hover{background:#fff!important;color:#6b1a2c!important}
.profileTabs{display:flex;gap:8px;padding:12px 24px;border-bottom:1px solid #e6dad4;background:#fff;overflow:auto}.profileTabs button{border:0;border-radius:999px;padding:10px 15px;background:#f6f1ef;color:#6b1a2c;font-weight:950;white-space:nowrap;cursor:pointer}.profileTabs button.on{background:#6b1a2c;color:#fff;box-shadow:0 6px 16px rgba(107,26,44,.18)}
.drawerScroll{overflow:auto;padding:24px 28px 32px}.overviewLayout{display:grid;grid-template-columns:1.2fr .8fr;gap:18px}.profileCard{background:#fff;border:1px solid #e7dad4;border-radius:22px;padding:20px;box-shadow:0 9px 28px rgba(55,25,33,.035)}.identityCard{grid-row:span 2}.cardTitle{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:18px}.cardTitle p{margin:0;color:#d4a24c;font-size:.67rem;font-weight:1000;letter-spacing:.13em}.cardTitle h3{margin:5px 0 0;color:#4c1420;font-size:1.03rem}.cardTitle span{display:block;margin-top:4px;color:#85756f;font-size:.75rem}.softBtn{background:#fff8ed!important;color:#6b1a2c!important;border:1px solid #ecd9b4!important;border-radius:999px!important;padding:8px 11px!important;font-weight:900!important}.identityGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 22px}.observationText{margin:0;white-space:pre-wrap;line-height:1.6;color:#44373a}.emptyState{display:grid;place-items:start;gap:5px;padding:28px;border:1.5px dashed #decfc8;border-radius:16px;background:#fcfaf9;color:#756661}.emptyState b{color:#4e3038}.sourceSummary{display:flex;gap:12px;align-items:center;padding:13px;border-radius:15px;background:#fff9ef;border:1px solid #efdcb3}.sourceIcon{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:#6b1a2c;color:#fff;font-weight:1000}.sourceSummary div{display:grid;gap:2px}.sourceSummary span{color:#86736c;font-size:.75rem}.journey{display:grid;gap:10px}.journey>div{display:flex;gap:10px;align-items:center;position:relative}.journey i{width:29px;height:29px;border-radius:50%;display:grid;place-items:center;background:#f0e7e4;color:#6b1a2c;font-style:normal;font-weight:1000;flex:0 0 auto}.journey .done i{background:#e4f2e7;color:#2f7242}.journey .current i{background:#6b1a2c;color:#fff;box-shadow:0 0 0 5px #f6e9ed}.journey .muted{opacity:.48}.journey span{display:grid}.journey small{color:#8a7a74;margin-top:1px}
.editCard,.followupCard,.sourceBoxLarge{max-width:1060px;margin:0 auto}.editLayout{display:grid;grid-template-columns:190px 1fr;gap:24px;align-items:start}.photoColumn{display:grid;gap:12px}.editAvatar{width:170px;height:205px;border-radius:20px;background:linear-gradient(145deg,#efe4e1,#faf7f5);display:grid;place-items:center;color:#6b1a2c;font-size:2rem;font-weight:1000;overflow:hidden}.photoColumn label,.formGrid label,.bigField{display:grid;gap:6px;color:#5b2935;font-size:.72rem;font-weight:900}.formGrid{display:grid;grid-template-columns:1fr 1fr;gap:15px}.formGrid.spacious{gap:16px 18px}.photoColumn input,.formGrid input,.formGrid select,.bigField input,.bigField textarea{border:1px solid #d9cbc5;border-radius:12px;padding:11px 12px;font:inherit;background:#fff;min-width:0;outline:none}.photoColumn input:focus,.formGrid input:focus,.formGrid select:focus,.bigField input:focus,.bigField textarea:focus{border-color:#b77987;box-shadow:0 0 0 3px rgba(107,26,44,.08)}.followupCard{display:grid;gap:18px}.bigField textarea{min-height:240px;resize:vertical;line-height:1.55}.sourceTab{max-width:1060px;margin:0 auto}.inlineActions{display:flex;justify-content:flex-end;margin-top:14px}.tabPanel{max-width:1060px;margin:0 auto}.mediaAvatar{width:180px;height:220px;border-radius:20px;background:#f2e9e6;display:grid;place-items:center;overflow:hidden;font-size:2rem;font-weight:1000;color:#6b1a2c}.mediaAvatar img{width:100%;height:100%;object-fit:cover}.sourceGridLarge{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px 22px}.referralNote{margin-top:22px;padding:16px 18px;border-radius:16px;background:#fff8e9;border-left:4px solid #d4a24c}.referralNote small{color:#9d6c14;font-weight:1000;letter-spacing:.08em}.referralNote p{margin:6px 0 0;white-space:pre-wrap;line-height:1.55;color:#493c3c}
.drawerActions{display:flex;justify-content:space-between;gap:14px;padding:15px 24px;border-top:1px solid #e4d8d2;background:#fff}.dangerZone,.mainActions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.drawer button{border:0;border-radius:11px;padding:10px 14px;background:#6b1a2c;color:#fff;font-weight:950;cursor:pointer}.drawer button:disabled{opacity:.5;cursor:not-allowed}.drawer .ghost{background:#fff!important;color:#6b1a2c!important;border:1px solid #d8c8c1!important}.drawer .gold{background:#d4a24c!important;color:#27170b!important}.archive{background:#fff4dd!important;color:#7a5208!important;border:1px solid #e6c574!important}.delete{background:#fff!important;color:#a92323!important;border:1px solid #e9bebe!important}.delete:hover{background:#a92323!important;color:#fff!important}
@media(max-width:900px){.drawerBack{padding:8px}.drawer{width:100%;height:98vh;border-radius:18px}.overviewLayout{grid-template-columns:1fr}.identityCard{grid-row:auto}.editLayout{grid-template-columns:1fr}.photoColumn{grid-template-columns:100px 1fr;align-items:center}.editAvatar{width:100px;height:120px}.sourceGridLarge{grid-template-columns:1fr 1fr}.drawerActions{align-items:flex-start;flex-direction:column}.mainActions{width:100%;justify-content:flex-end}}@media(max-width:620px){.profileHero{padding:18px}.heroAvatar{width:76px;height:92px;border-radius:16px}.profileHero h2{font-size:1.45rem}.quickFacts{display:none}.drawerScroll{padding:16px}.identityGrid,.formGrid,.sourceGridLarge{grid-template-columns:1fr}.photoColumn{grid-template-columns:1fr}.profileTabs{padding:10px 14px}.drawerActions{padding:12px}.dangerZone,.mainActions{width:100%}.mainActions button{flex:1}.delete{margin-right:auto}}

.rosterPickerBody{padding:16px;gap:10px}.rosterPickerBody h3{font-size:1rem;margin:0}.rosterPickerBody p{font-size:.75rem}.rosterPickerGrid{grid-template-columns:1fr;gap:0}.rosterChoice{border:0;border-bottom:1px solid #e8e2de;border-radius:0;padding:7px 10px;min-height:36px}.rosterChoice span{display:grid;grid-template-columns:minmax(150px,1fr) minmax(150px,1fr);width:100%;gap:12px;align-items:center}.rosterChoice b{font-size:.8rem;font-weight:650}.rosterChoice small{font-size:.72rem}.rosterPickerBody footer{padding-top:10px;border-top:1px solid #eee}.rosterPickerBody input[type=checkbox]{width:16px;height:16px;accent-color:#6b1a2c}@media(max-width:600px){.rosterChoice span{grid-template-columns:1fr;gap:2px}}
`;
