"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { ChevronDown, Images, Layers3, NotebookPen, Pencil, Plus, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import ScoutingRosterImport, { type ScoutingImportCandidate } from "./ScoutingRosterImport";
import { normalizeScoutingText } from "@/lib/scouting-roster-import";
import ScoutingGroupPicker from "./ScoutingGroupPicker";
import ScoutingPlayerComments from "./ScoutingPlayerComments";
import ScoutingComparison from "./ScoutingComparison";
import ScoutingShare from "./ScoutingShare";
import styles from "./PlayerScouting.module.css";

import ScoutingNotesImport, { type NoteAssignment } from "./ScoutingNotesImport";
import { mergeScoutingNotes, noteFieldLabels, noteKey, readScoutingNotes, recapScoutingNotes } from "@/lib/scouting-notes";
import PlayerReport from "./PlayerReport";
import {
  groups, positions, identity, morphology, average, formatRating, scoutingRadar, radarPoint,
  playerName, primaryPosition, secondaryPositions, positionLabel, type Fields, type Player,
} from "@/lib/scouting-player";

type Panel = "questionnaire" | "joueurs" | "ranking" | "comparison";
type PlayerGroup = { id: string; name: string; color: string };
type ReceivedPlayer = { sender_id: string; player: Player; can_edit: boolean; revision: number };
type CopyOffer = { id: string; prenom: string | null; nom: string | null; sender_email: string | null };
type IncomingCards = { shares: ReceivedPlayer[]; offers: CopyOffer[] };

const blank: Player = { id: "", fields: {}, positions: [] };

function ScoutingRadar({ fields }: { fields: Fields }) {
  const axes = scoutingRadar(fields);
  const completed = axes.every(axis => axis.score !== null);
  const points = axes.map(({ score }, index) => score === null ? null : radarPoint(index, score));
  if (points.every(point => point === null)) return <p className={styles.help}>Renseigne une note pour afficher le profil.</p>;

  return <div className={styles.radar}>
    <svg viewBox="0 0 350 220" className={styles.radarChart} aria-hidden="true">
      {[1, 2, 3, 4, 5].map(level => <polygon key={level}
        points={axes.map((_, index) => {const { x, y } = radarPoint(index, level);return `${x},${y}`;}).join(" ")}
        fill="none" stroke="#e6d5d9" />)}
      {axes.map(({label}, index) => {
        const {x, y} = radarPoint(index, 5);
        const outer = radarPoint(index, 5.65);
        return <g key={label}>
          <line x1={175} y1={112} x2={x} y2={y} stroke="#e6d5d9"/>
          <text x={outer.x} y={outer.y} textAnchor="middle" dominantBaseline="middle">{label}</text>
        </g>;
      })}
      {[1, 2, 3, 4, 5].map(level => <text key={level} x={181} y={radarPoint(0, level).y + 3} className={styles.radarTick}>{level}</text>)}
      {completed && <polygon points={points.map(point => point ? `${point.x},${point.y}` : "").join(" ")}
        fill="#6b1a2c" fillOpacity=".15" stroke="#6b1a2c" strokeWidth="2" strokeLinejoin="round"/>}
      {!completed && points.map((point, index) => {
        const next = points[(index + 1) % points.length];
        return point && next ? <line key={axes[index].label} x1={point.x} y1={point.y} x2={next.x} y2={next.y}
          stroke="#6b1a2c" strokeWidth="2"/> : null;
      })}
      {points.map((point, index) => point && <circle key={axes[index].label} cx={point.x} cy={point.y}
        r="4" fill="#d4a24c" stroke="#6b1a2c" strokeWidth="1.5"/>)}
    </svg>
    <dl className={styles.radarScores} aria-label="Notes du profil sur 5">
      {axes.map(({label, score}) => <div key={label}><dt>{label}</dt>
        <dd>{score === null ? "Non évalué" : `${formatRating(score)} / 5`}</dd></div>)}
    </dl>
  </div>;
}

export function reorderVisible(players: Player[], visible: Player[], from: string, to: string) {
  const start = visible.findIndex(player => player.id === from);
  const end = visible.findIndex(player => player.id === to);
  if (start < 0 || end < 0 || start === end) return players;
  const reordered = [...visible];
  const [moved] = reordered.splice(start, 1);
  reordered.splice(end, 0, moved);
  const visibleIds = new Set(visible.map(player => player.id));
  let index = 0;
  return players.map(player => visibleIds.has(player.id) ? reordered[index++] : player);
}

function birthYear(player: Player) {
  const year = player.fields.naissance?.slice(0, 4) ?? "";
  return /^\d{4}$/.test(year) ? year : "";
}

function editablePlayer(player: Player): Player {
  if (player.fields.prenom !== undefined) return player;
  const [prenom, ...surname] = (player.fields.nom || "").trim().split(/\s+/);
  return { ...player, fields: { ...player.fields, prenom: surname.length ? prenom : "", nom: surname.length ? surname.join(" ") : prenom } };
}

function PlayerPhoto({ player }: { player: Player }) {
  const initials = playerName(player).trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
  return <div className={styles.playerPhoto} aria-hidden="true">
    {player.photo ? <img src={player.photo} alt="" loading="lazy" /> : <span>{initials || "–"}</span>}
  </div>;
}

export default function PlayerScouting({ ownerId }: { ownerId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [players, setPlayers] = useState<Player[]>([]);
  const [playerGroups, setPlayerGroups] = useState<PlayerGroup[]>([]);
  const [renamingGroup, setRenamingGroup] = useState<{ id: string; name: string } | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupColor, setNewGroupColor] = useState("#dc2626");
  const [birthYearFilter, setBirthYearFilter] = useState("");
  const [incoming, setIncoming] = useState<IncomingCards | null>(null);
  const [editingShare, setEditingShare] = useState<ReceivedPlayer | null>(null);
  const [workspaceRefresh, setWorkspaceRefresh] = useState(0);
  const [incomingRefresh, setIncomingRefresh] = useState(0);
  const [panel, setPanel] = useState<Panel>("questionnaire");
  const [groupFilter, setGroupFilter] = useState("");
  const [viewOnly, setViewOnly] = useState(false);
  const questionnaireHeading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<Player>(blank);
  const [revision, setRevision] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [selectPortraits, setSelectPortraits] = useState(false);
  const [portraitKeys, setPortraitKeys] = useState<Set<string>>(() => new Set());
  const [portraitBusy, setPortraitBusy] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showNotesImport, setShowNotesImport] = useState(false);
  const [notice, setNotice] = useState("");
  const [rankingYears, setRankingYears] = useState<string[] | null>(null);
  const yearMenu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function closeOutside(event: globalThis.PointerEvent) {
      const menu = yearMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  const [showFullRanking, setShowFullRanking] = useState(false);
  const [dragTarget, setDragTarget] = useState("");
  const [draggedPlayerId, setDraggedPlayerId] = useState("");
  const drag = useRef<{ id: string; last: string } | null>(null);
  const writing = useRef(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const { data, error } = await supabase.from("player_scouting_workspaces")
        .select("players, groups, revision").eq("owner_id", ownerId).maybeSingle();
      if (!active) return;
      if (error) { setNotice("Impossible de charger les fiches de scouting."); return; }
      setPlayers((data?.players ?? []) as Player[]);
      setPlayerGroups((data?.groups ?? []) as PlayerGroup[]);
      setRevision(data?.revision ?? null);
      setReady(true);
    };
    void load();
    return () => { active = false; };
  }, [supabase, ownerId, workspaceRefresh]);

  useEffect(() => {
    if (panel !== "joueurs" && panel !== "comparison" && !(panel === "questionnaire" && editingShare)) return;
    let active = true;
    let loading = false;
    async function loadReceived() {
      if (loading) return;
      loading = true;
      try {
        const { data, error } = await supabase.rpc("incoming_scouting_cards");
        if (!active) return;
        if (error) {
          setIncoming(null);
          setNotice("Impossible de charger les fiches reçues.");
        } else {
          const cards = data as IncomingCards;
          setIncoming(cards);
          if (panel === "questionnaire" && editingShare) {
            const current = cards.shares.find(share => share.sender_id === editingShare.sender_id && share.player.id === editingShare.player.id);
            if (!current) {
              setEditingShare(null);
              setDraft(blank);
              setViewOnly(false);
              setPanel("joueurs");
              setNotice("Ton accès à cette fiche a été retiré.");
            } else if (viewOnly || !current.can_edit) {
              setViewOnly(true);
              setDraft(editablePlayer(current.player));
              if (editingShare.revision !== current.revision || editingShare.can_edit !== current.can_edit) {
                setEditingShare(current);
              }
            }
          }
        }
      } finally { loading = false; }
    }
    void loadReceived();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadReceived();
    }, 15000);
    window.addEventListener("focus", loadReceived);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", loadReceived);
    };
  }, [panel, supabase, incomingRefresh, editingShare, viewOnly]);

  useEffect(() => {
    if (panel === "questionnaire" && draft.id) questionnaireHeading.current?.focus();
  }, [panel, draft.id]);

  function openQuestionnaire(player: Player, share: ReceivedPlayer | null, readOnly: boolean) {
    setNotice("");
    setEditingShare(share);
    setViewOnly(readOnly);
    setDraft(editablePlayer(player));
    setPanel("questionnaire");
  }

  function closeQuestionnaire() {
    setEditingShare(null);
    setViewOnly(false);
    setDraft(blank);
    setPanel("joueurs");
  }

  async function answerCopy(id: string, accept: boolean) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("answer_scouting_copy", { p_offer_id: id, p_accept: accept });
      if (error) {
        setNotice("Impossible de répondre à cette invitation.");
        return;
      }
      setIncoming(current => current && { ...current, offers: current.offers.filter(offer => offer.id !== id) });
      setIncomingRefresh(current => current + 1);
      if (data && accept) {
        setReady(false);
        setWorkspaceRefresh(current => current + 1);
      }
      setNotice(!data ? "Cette invitation n’est plus disponible." : accept ? "Copie ajoutée à tes fiches." : "Copie refusée.");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function saveSharedCard(share: ReceivedPlayer, player: Player) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("edit_shared_scouting_card", {
        p_owner: share.sender_id, p_player_id: share.player.id, p_revision: share.revision, p_card: player,
      });
      if (error || data === "invalid") {
        setNotice("Impossible d’enregistrer la fiche partagée.");
      } else if (data === "conflict") {
        setNotice("La fiche a été mise à jour. Copie tes ajouts avant d’annuler, puis rouvre la version la plus récente.");
      } else {
        setEditingShare(null);
        setDraft(blank);
        setIncoming(null);
        setPanel("joueurs");
        setNotice(data === "saved" ? "Fiche partagée mise à jour." : "Ton accès en modification a été retiré.");
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function addGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newGroupName.trim();
    if (!name) return;
    if (playerGroups.some(group => group.name.toLowerCase() === name.toLowerCase())) {
      setNotice("Ce groupe existe déjà.");
      return;
    }
    const group = { id: crypto.randomUUID(), name, color: newGroupColor };
    if (await persist(players, [...playerGroups, group])) {
      setNewGroupName("");
      setNewGroupColor("#16a34a");
      setNotice("Groupe créé.");
    }
  }

  async function renameGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renamingGroup || busy) return;
    const { id } = renamingGroup;
    const name = renamingGroup.name.trim();
    const group = playerGroups.find(row => row.id === id);
    if (!group || !name) return;
    if (group.name === name) { setRenamingGroup(null); return; }
    if (playerGroups.some(row => row.id !== id && row.name.toLowerCase() === name.toLowerCase())) {
      setNotice("Ce nom de groupe est déjà utilisé.");
      return;
    }
    if (await persist(players, playerGroups.map(row => row.id === id ? { ...row, name } : row))) {
      setRenamingGroup(null);
      setNotice("Groupe renommé.");
    }
  }

  async function removeGroup(group: PlayerGroup) {
    if (busy || !window.confirm(`Supprimer « ${group.name} » et le retirer des fiches associées ?`)) return;
    function clearGroup(player: Player): Player {
      return player.fields.scoutingGroup === group.id
        ? { ...player, fields: { ...player.fields, scoutingGroup: "" } }
        : player;
    }
    if (await persist(players.map(clearGroup), playerGroups.filter(row => row.id !== group.id))) {
      setDraft(clearGroup);
      setGroupFilter(current => current === group.id ? "" : current);
      setRenamingGroup(current => current?.id === group.id ? null : current);
      setNotice("Groupe supprimé.");
    }
  }

  async function assignGroup(playerId: string, scoutingGroup: string) {
    if (await persist(players.map(player => player.id === playerId
      ? { ...player, fields: { ...player.fields, scoutingGroup } }
      : player))) {
      setDraft(current => current.id === playerId
        ? { ...current, fields: { ...current.fields, scoutingGroup } }
        : current);
    }
  }

  function change(field: string, value: string) {
    setDraft(current => ({ ...current, fields: { ...current.fields, [field]: value } }));
  }

  async function persist(next: Player[], nextGroups = playerGroups) {
    if (!ready || writing.current) return false;
    writing.current = true;
    setBusy(true);
    setNotice("");
    try {
      const nextRevision = (revision ?? 0) + 1;
      const table = supabase.from("player_scouting_workspaces");
      const result = await (revision === null
        ? table.insert({ owner_id: ownerId, players: next, groups: nextGroups, revision: nextRevision })
        : table.update({ players: next, groups: nextGroups, revision: nextRevision }).eq("owner_id", ownerId).eq("revision", revision))
        .select("revision").maybeSingle();
      if (result.error || !result.data) {
        setNotice(result.error && result.error.code !== "23505"
          ? "Enregistrement impossible. Réessaie."
          : "La liste a changé dans un autre onglet. Recharge la page avant d’enregistrer.");
        return false;
      }
      setPlayers(next);
      setPlayerGroups(nextGroups);
      setRevision(nextRevision);
      return true;
    } catch {
      setNotice("Enregistrement impossible. Réessaie.");
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function selectPhoto(file: File) {
    if (!file.type.startsWith("image/") || file.size > 12 * 1024 * 1024) {
      setNotice("Choisis une image de 12 Mo maximum.");
      return;
    }
    setPhotoBusy(true);
    setNotice("");
    try {
      const image = await createImageBitmap(file);
      try {
        const scale = Math.min(1, 320 / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image indisponible");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const photo = canvas.toDataURL("image/jpeg", 0.8);
        setDraft(current => ({ ...current, photo }));
      } finally {
        image.close();
      }
    } catch {
      setNotice("Photo illisible. Essaie une image JPEG ou PNG.");
    } finally {
      setPhotoBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (photoBusy || viewOnly) return;
    const nom = draft.fields.nom?.trim();
    const prenom = draft.fields.prenom?.trim();
    if (!nom || !prenom) { setNotice("Saisis le nom et le prénom du joueur."); return; }
    const player = { ...draft, id: draft.id || crypto.randomUUID(), fields: { ...draft.fields, nom, prenom } };
    if (editingShare) {
      await saveSharedCard(editingShare, player);
      return;
    }
    const next = draft.id ? players.map(row => row.id === draft.id ? player : row) : [...players, player];
    if (await persist(next)) {
      setDraft(blank);
      setPanel("joueurs");
      setNotice("Fiche enregistrée.");
    }
  }

  async function importPlayers(rows: ScoutingImportCandidate[]) {
    const next = [...players];
    let created = 0;
    const updated = new Set<string>();
    const added = new Set<string>();
    for (const { prenom, nom, naissance, club, maillot, taille, poste, photo } of rows) {
      const key = normalizeScoutingText(`${prenom} ${nom}`);
      const reverse = normalizeScoutingText(`${nom} ${prenom}`);
      const sameName = next.filter(player => {
        const name = normalizeScoutingText(playerName(player));
        return name === key || name === reverse;
      });
      const matches = sameName.length > 1 && naissance
        ? sameName.filter(player => player.fields.naissance === naissance)
        : sameName;
      if (sameName.length > 1 && matches.length !== 1) {
        setNotice("Impossible de distinguer les fiches de " + prenom + " " + nom + ". Vérifie la date de naissance ou décoche la ligne.");
        return;
      }
      const fields = { prenom, nom, naissance, club, maillot, taille };
      const existing = matches[0];
      if (!existing) {
        const id = crypto.randomUUID();
        next.push({ id, fields, primaryPosition: poste, positions: poste ? [poste] : [], photo });
        added.add(id);
        created++;
        continue;
      }
      const current = editablePlayer(existing);
      const mergedFields = { ...current.fields };
      for (const [field, value] of Object.entries(fields)) if (!mergedFields[field] && value) mergedFields[field] = value;
      const primary = primaryPosition(current) || poste;
      next[next.indexOf(existing)] = { ...current, fields: mergedFields, primaryPosition: primary,
        positions: [...new Set([primary, ...current.positions].filter(Boolean))], photo: current.photo || photo };
      if (!added.has(existing.id)) updated.add(existing.id);
    }
    if (await persist(next)) {
      setShowImport(false);
      if (draft.id && updated.has(draft.id)) setDraft(next.find(player => player.id === draft.id) ?? blank);
      setNotice(`${created} fiche(s) créée(s), ${updated.size} fiche(s) existante(s) associée(s).`);
    }
  }

  async function importNotes(rows: NoteAssignment[]) {
    const next = new Map(players.map(player => [player.id, player]));
    const created = new Map<string, string>();
    const touched = new Set<string>();
    const needsSummary = new Set<string>();
    const date = new Date().toISOString();
    let added = 0;
    for (const row of rows) {
      let id = row.target;
      if (row.target === "new") {
        const prenom = row.prenom.trim();
        const nom = row.nom.trim();
        const key = normalizeScoutingText(prenom) + "\n" + normalizeScoutingText(nom);
        id = created.get(key) || crypto.randomUUID();
        if (!created.has(key)) {
          created.set(key, id);
          next.set(id, { id, fields: { prenom, nom }, positions: [] });
        }
      }
      const player = next.get(id);
      if (!player) {
        setNotice("Une fiche sélectionnée est introuvable. Vérifie les associations.");
        return false;
      }
      const fields = { ...player.fields };
      let changed = false;
      const conflictingValues: string[] = [];
      for (const [key, value] of Object.entries(row.fields)) {
        if (!fields[key]?.trim()) {
          fields[key] = value;
          changed = true;
        } else if (noteKey(fields[key]) !== noteKey(value)) {
          conflictingValues.push(`${noteFieldLabels[key]} indiqué dans le document : ${value}`);
        }
      }
      const main = primaryPosition(player) || row.poste;
      const secondary = secondaryPositions(player);
      const posts = [...new Set([main, ...(secondary.length ? secondary : row.secondary)].filter(Boolean))];
      if (main !== primaryPosition(player) || posts.some(post => !player.positions.includes(post))) changed = true;

      if (row.poste && row.poste !== main) conflictingValues.push(`Poste principal indiqué dans le document : ${positionLabel(row.poste)}`);
      const merged = mergeScoutingNotes(readScoutingNotes(fields), [row.note, ...conflictingValues], date);
      if (merged.added || merged.removed) {
        fields.scoutingNotes = JSON.stringify(merged.notes);
        needsSummary.add(id);
        added += merged.added;
        changed = true;
      }
      if (!changed) continue;
      next.set(id, { ...player, fields, primaryPosition: main, positions: posts });
      touched.add(id);
    }
    if (!touched.size) {
      setNotice("Les fiches sélectionnées contiennent déjà ces observations ou ces données.");
      return true;
    }

    setNotice("");
    const reports = [...needsSummary].map(id => {
      const fields = next.get(id)!.fields;
      return {
        id,
        notes: readScoutingNotes(fields).map(note => note.text),
        contexte: [fields.synthese, fields.athComment, fields.techComment, fields.mentalComment, fields.morphoComment].filter(Boolean),
      };
    });
    let recaps = 0;
    for (let offset = 0; offset < reports.length; offset += 6) {
      const batch = reports.slice(offset, offset + 6);
      let summaries = new Map<string, string>();
      try {
        const body = new FormData();
        body.set("mode", "summary");
        body.set("text", JSON.stringify(batch));
        const response = await fetch("/api/scouting/notes", { method: "POST", body, signal: AbortSignal.timeout(15000) });
        const data = await response.json();
        if (response.ok && Array.isArray(data.bilans)) {
          summaries = new Map(data.bilans.map((row: {id:string;bilan:string}) => [row.id, row.bilan]));
        }
      } catch {
        // Si la synthèse est indisponible, les observations restent enregistrables.
      }
      for (const { id, notes } of batch) {
        const bilan = summaries.get(id)?.trim();
        if (!bilan) recaps++;
        const player = next.get(id)!;
        next.set(id, { ...player, fields: {
          ...player.fields,
          scoutingNotesSummary: bilan || recapScoutingNotes(notes),
          scoutingNotesSummaryMode: bilan ? "summary" : "recap",
        } });
      }
    }
    if (!await persist([...next.values()])) return false;
    setDraft(current => {
      if (editingShare || !touched.has(current.id)) return current;
      const updated = next.get(current.id)!;
      const fields = { ...updated.fields };
      const previous = players.find(player => player.id === current.id);
      for (const [key, value] of Object.entries(current.fields)) {
        if (value !== previous?.fields[key]) fields[key] = value;
      }
      return { ...updated, fields };
    });
    setNotice(`${touched.size} fiche(s) alimentée(s) · ${added} observation(s) ajoutée(s).` + (recaps ? " Un récapitulatif est affiché lorsque la synthèse automatique est indisponible." : ""));
    return true;
  }

  async function remove(player: Player) {
    if (!window.confirm(`Supprimer la fiche de ${playerName(player)} ?`)) return;
    if (await persist(players.filter(row => row.id !== player.id))) {
      if (draft.id === player.id) setDraft(blank);
      setNotice("Fiche supprimée.");
    }
  }

  function exportFile() {
    const row: [string, string][] = identity.map(([key, label]) => [label, draft.fields[key] || ""]);
    row.push(["Trimestre", quarter], ["Poste principal", positionLabel(primaryPosition(draft))], ["Postes secondaires", secondaryPositions(draft).map(positionLabel).join(", ")], ["Main forte", draft.fields.main || ""]);
    morphology.forEach(([key, label]) => row.push([label, draft.fields[key] || ""]));
    row.push(["Commentaire morphologie", draft.fields.morphoComment || ""]);
    for (const [key, label, criteria] of groups) {
      criteria.forEach((criterion, index) => row.push([criterion, draft.fields[key + index] || ""]));
      row.push([`Moyenne · ${label}`, average(draft.fields, key, criteria.length)], [`Commentaire · ${label}`, draft.fields[key + "Comment"] || ""]);
    }
    for (const [key, label] of [["niveau", "Niveau immédiat"], ["potentiel", "Potentiel à 2–3 ans"], ["verdict", "Verdict"], ["synthese", "Synthèse"]]) {
      row.push([label, draft.fields[key] || ""]);
    }
    const csv = [["Champ", "Valeur"], ...row].map(parts => parts.map(value => {
      const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
      return `"${safe.replaceAll('"', '""')}"`;
    }).join(";")).join("\r\n");
    const uri = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = uri;
    link.download = "Fiche-scouting-MyBasket.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(uri), 2000);
  }

  const years = [...new Set(players.map(birthYear).filter(Boolean))].sort().reverse();
  const selectedYears = rankingYears === null ? years.slice(0, 1) : years.filter(year => rankingYears.includes(year));
  const rankingScope = selectedYears.length ? selectedYears.join(" + ") : "Toutes générations";
  const visible = selectedYears.length ? players.filter(player => selectedYears.includes(birthYear(player))) : players;
  const rankingRows = showFullRanking ? visible : visible.slice(0, 10);
  const draggedPlayerIndex = rankingRows.findIndex(row => row.id === draggedPlayerId);
  const positionColumns = positions.map(post => visible.filter(player => player.positions.includes(post)));
  const tableRows = Math.max(10, ...positionColumns.map(column => column.length));
  const birth = draft.fields.naissance || "";
  const birthDate = /^\d{4}-\d{2}-\d{2}$/.test(birth) ? birth : "";
  const month = Number(birthDate.slice(5, 7));
  const quarter = month ? `T${Math.ceil(month / 3)}` : "";

  async function move(from: string, to: string) {
    const next = reorderVisible(players, visible, from, to);
    if (next !== players && await persist(next)) setNotice("Classement enregistré.");
  }
  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (!drag.current) return;
    if (event.pointerType === "touch") {
      if (event.clientY < 70) window.scrollBy(0, -18);
      if (event.clientY > window.innerHeight - 70) window.scrollBy(0, 18);
    }
    const list = event.currentTarget.closest("ol");
    if (!list) return;
    const bounds = list.getBoundingClientRect();
    let destination = "";
    if (event.clientX >= bounds.left && event.clientX <= bounds.right &&
      event.clientY >= bounds.top && event.clientY <= bounds.bottom) {
      let nearest = Infinity;
      for (const row of list.querySelectorAll<HTMLElement>("[data-scout-rank]")) {
        const rect = row.getBoundingClientRect();
        const distance = Math.abs(event.clientY - (rect.top + rect.height / 2));
        if (distance < nearest) {
          destination = row.dataset.scoutRank || "";
          nearest = distance;
        }
      }
    }
    drag.current.last = destination;
    setDragTarget(destination);
  }

  function endDrag(commit: boolean) {
    const state = drag.current;
    drag.current = null;
    setDragTarget("");
    setDraggedPlayerId("");
    if (commit && state?.last) void move(state.id, state.last);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (busy || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, last: id };
    setDragTarget(id);
    setDraggedPlayerId(id);
  }

  function stars(key: string, label: string) {
    const value = Number(draft.fields[key]);
    return <fieldset className={styles.rating} key={key}><legend>{label}</legend><div className={styles.stars}>
      {[1, 2, 3, 4, 5].map(score => <label key={score}><input type="radio" name={key} value={score}
        aria-label={`${score} sur 5`} checked={value === score} onChange={() => change(key, String(score))}/>
        <span aria-hidden="true" data-active={score <= value}>{score <= value ? "★" : "☆"}</span>
      </label>)}
    </div></fieldset>;
  }

  function choices(key: string, title: string, options: readonly string[]) {
    return <fieldset><legend>{title}</legend><div className={styles.choices}>{options.map(option =>
      <label key={option}><input type="radio" name={key} checked={draft.fields[key] === option} onChange={() => change(key, option)}/>
        <span>{option}</span></label>)}</div></fieldset>;
  }

  function note(key: string, label: string) {
    return <details className={styles.note} key={draft.id + key} open={draft.fields[key] ? true : undefined}><summary>{label} (optionnel)</summary>
      <textarea aria-label={label} maxLength={280} rows={2} value={draft.fields[key] || ""} onChange={event => change(key, event.target.value)}/>
    </details>;
  }

  const playerCards = panel === "joueurs" || panel === "comparison" ? [
    ...players.map(player => ({ player, key: player.id, share: null })),
    ...(incoming?.shares ?? []).map(share => ({ player: share.player, key: share.sender_id + ":" + share.player.id, share })),
  ] : [];
  const availableYears = [...new Set(playerCards.map(({ player }) => birthYear(player)).filter(Boolean))].sort();
  const yearFilter = availableYears.includes(birthYearFilter) ? birthYearFilter : "";
  const groupCounts = new Map<string, number>();
  for (const player of players) {
    const groupId = player.fields.scoutingGroup;
    if (groupId) groupCounts.set(groupId, (groupCounts.get(groupId) ?? 0) + 1);
  }
  const visibleCards = playerCards.filter(({ player, share }) =>
    (!yearFilter || birthYear(player) === yearFilter) &&
    (!groupFilter || (!share && player.fields.scoutingGroup === groupFilter)));

  const selectedPortraits = playerCards.filter(({ key }) => portraitKeys.has(key));
  const allVisibleSelected = visibleCards.length > 0 && visibleCards.every(({ key }) => portraitKeys.has(key));

  async function exportTrombinoscope() {
    if (portraitBusy || !selectedPortraits.length) return;
    setPortraitBusy(true);
    setNotice("");
    try {
      const { createTrombinoscopePdf } = await import("@/lib/institutionnel/trombinoscope-pdf");
      const pdf = await createTrombinoscopePdf(selectedPortraits.map(({ player }) => ({
        first_name: player.fields.prenom,
        last_name: player.fields.nom,
        club_name: player.fields.club,
        category: birthYear(player),
        photo_url: player.photo,
        jersey_number: player.fields.maillot,
        position_primary: positionLabel(primaryPosition(player)),
      })), { name: "MyBasket · Scouting" }, {
        includePosition: true, includeCategory: true, jerseyMode: "edit",
      });
      pdf.save("MyBasket-Trombinoscope-Scouting.pdf");
    } catch {
      setNotice("Impossible de générer le trombinoscope. Réessaie.");
    } finally { setPortraitBusy(false); }
  }

  return <div className={styles.workspace}>
    <div className={styles.nav} role="group" aria-label="Scouting">
      {([["questionnaire", "Questionnaire"], ["joueurs", "Joueurs"], ["ranking", "Ranking"], ["comparison", "Comparaison"]] as const).map(([id, label]) =>
        <button type="button" key={id} aria-pressed={panel === id} disabled={photoBusy} onClick={() => {setPanel(id);setNotice("");if (id !== "joueurs" && id !== "comparison") setIncoming(null);}}>{label}</button>)}
    </div>
    {notice && <p className={styles.status} role="status">{notice}</p>}
    {!ready && !notice && <p>Chargement des fiches…</p>}
    {ready && panel === "questionnaire" && <>
      {draft.id && <section className={styles.profileToolbar}>
        <h3 ref={questionnaireHeading} tabIndex={-1}>{playerName(draft)}</h3>
        <div className={styles.actions}>
          <button type="button" disabled={busy || photoBusy} onClick={closeQuestionnaire}>Retour aux joueurs</button>
          {viewOnly && (!editingShare || editingShare.can_edit) && <button type="button" disabled={busy}
            onClick={() => openQuestionnaire(draft, editingShare, false)}>Modifier</button>}
          <PlayerReport key={draft.id} playerId={draft.id} filename={playerName(draft)} senderId={editingShare?.sender_id}/>
        </div>
        {!editingShare && <ScoutingShare key={draft.id} ownerId={ownerId} playerId={draft.id}/>}
      </section>}
      <form onSubmit={save} className={styles.form}>
      <fieldset disabled={viewOnly} className={styles.questionnaireFields}>
      <section><h3>Identité</h3>
      <div className={styles.photoField}>
        <PlayerPhoto player={draft} />
        {!viewOnly && <><label>Photo du joueur<input type="file" accept="image/*" disabled={busy || photoBusy} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void selectPhoto(file);
        }}/></label>
        {draft.photo && <button type="button" disabled={busy || photoBusy} onClick={() => setDraft(current => ({ ...current, photo: undefined }))}>Retirer la photo</button>}</>}
      </div>
      <div className={styles.grid}>
        {identity.slice(0, 5).map(([key, label]) => key === "naissance" ? <Fragment key={key}>
          <label>Année de naissance<input type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4}
            placeholder="AAAA" value={birth.slice(0, 4)} onChange={event => {
              const year = event.target.value.replace(/[^0-9]/g, "");
              if (year !== birth.slice(0, 4)) change(key, year);
            }}/></label>
          <label>Date complète (facultative)<input type="date" value={birthDate}
            onChange={event => change(key, event.target.value || birth.slice(0, 4))}/>
            {quarter && <output>Trimestre {quarter}</output>}</label>
        </Fragment> : <label key={key}>{label}<input required={key === "nom" || key === "prenom"}
          maxLength={key === "maillot" ? undefined : 150} type={key === "maillot" ? "number" : "text"}
          min={key === "maillot" ? 0 : undefined} max={key === "maillot" ? 99 : undefined}
          value={draft.fields[key] || ""} onChange={event => change(key, event.target.value)}/></label>)}
      </div>
      {!editingShare && <label>Groupe<select value={draft.fields.scoutingGroup || ""} onChange={event => change("scoutingGroup", event.target.value)}>
        <option value="">Aucun groupe</option>
        {playerGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
      </select></label>}
      <fieldset><legend>Poste principal</legend><div className={styles.choices}>{positions.map(post =>
        <label key={post}><input type="radio" name="scouting-primary-position" checked={primaryPosition(draft) === post} onChange={() =>
          setDraft(current => ({ ...current, primaryPosition: post, positions: [...new Set([post, ...secondaryPositions(current)])] }))
        }/><span>{positionLabel(post)}</span></label>)}</div></fieldset>
      <fieldset><legend>Postes secondaires</legend><div className={styles.choices}>{positions.map(post =>
        <label key={post}><input type="checkbox" disabled={primaryPosition(draft) === post} checked={secondaryPositions(draft).includes(post)} onChange={event => {
          const checked = event.target.checked;
          setDraft(current => ({ ...current, primaryPosition: primaryPosition(current), positions: checked
            ? [...new Set([...current.positions, post])] : current.positions.filter(value => value !== post) }));
        }}/><span>{positionLabel(post)}</span></label>)}</div></fieldset>
      {choices("main", "Main forte", ["Droitier", "Gaucher", "Ambidextre"])}</section>
      <section><h3>Profil morphologique et croissance</h3><div className={styles.grid}>
        {identity.slice(5).map(([key, label]) => <label key={key}>{label}<input type="number" min="1" step="0.1" inputMode="decimal"
          value={draft.fields[key] || ""} onChange={event => change(key, event.target.value)}/></label>)}
        {morphology.map(([key, label, options]) => <label key={key}>{label}<select value={draft.fields[key] || ""} onChange={e => change(key, e.target.value)}>
          <option value="">Choisir</option>{options.map(option => <option key={option}>{option}</option>)}</select></label>)}
      </div>{note("morphoComment", "Commentaire morphologie")}</section>
      {groups.map(([key, title, criteria]) => <section key={key}>
        <div className={styles.heading}><h3>{title}</h3><output>{average(draft.fields, key, criteria.length) ? `Moyenne ${average(draft.fields, key, criteria.length)} / 5` : "À évaluer"}</output></div>
        {criteria.map((criterion, index) => stars(key + index, criterion))}
        {note(key + "Comment", "Commentaire")}
      </section>)}
      <section><h3>Conclusion et verdict</h3>{stars("niveau", "Niveau immédiat")}{stars("potentiel", "Potentiel à 2–3 ans")}
        {choices("verdict", "Verdict", ["À revoir", "À recruter", "Ne correspond pas"])}
      </section>
      </fieldset>
      <ScoutingPlayerComments fields={draft.fields} readOnly={viewOnly} onChange={change}
        onEdit={draft.id && (!editingShare || editingShare.can_edit) ? () => setViewOnly(false) : undefined}/>
      <section><h3>Profil du joueur</h3><ScoutingRadar fields={draft.fields}/></section>
      <div className={styles.actions}>
        <button type="button" onClick={exportFile}>Exporter CSV</button>
        {!viewOnly && <button type="submit" className={styles.primary} disabled={busy || photoBusy}>Enregistrer</button>}
      </div>
      </form>
    </>}
    {ready && panel === "joueurs" && <section>
      <header className={styles.playersHeader}>
        <div className={styles.playersTitle}>
          <h3>Fiches joueurs</h3>
          <span className={styles.playersCount} aria-live="polite">
            {visibleCards.length}{visibleCards.length !== playerCards.length ? ` / ${playerCards.length}` : ""} fiches
          </span>
        </div>
        <div className={styles.playersCommands}>
          <button type="button" disabled={portraitBusy} aria-pressed={selectPortraits} onClick={() => setSelectPortraits(current => !current)}>
            <Images size={15} aria-hidden="true"/> Trombinoscope
          </button>
          <button type="button" disabled={busy} onClick={() => {setShowImport(true);setShowNotesImport(false);}}>
            <Upload size={15} aria-hidden="true"/> Importer un fichier
          </button>
          <button type="button" disabled={busy} onClick={() => {setShowImport(false);setShowNotesImport(true);}}>
            <NotebookPen size={15} aria-hidden="true"/> Importer des notes
          </button>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => {
            setEditingShare(null);setViewOnly(false);setDraft(blank);setPanel("questionnaire");
          }}><Plus size={16} aria-hidden="true"/> Nouvelle fiche</button>
        </div>
      </header>
      <div className={styles.playersFilters} role="group" aria-label="Filtres des fiches joueurs">
        <span className={styles.filterHeading}><SlidersHorizontal size={16} aria-hidden="true"/> Filtres</span>
        <label>Année de naissance<select value={yearFilter} onChange={event => setBirthYearFilter(event.target.value)}>
          <option value="">Toutes les années</option>
          {availableYears.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <label>Groupe<select value={groupFilter} onChange={event => setGroupFilter(event.target.value)}>
          <option value="">Tous les groupes</option>
          {playerGroups.map(group => <option key={group.id} value={group.id}>{group.name} ({groupCounts.get(group.id) ?? 0})</option>)}
        </select></label>
        {(yearFilter || groupFilter) && <button type="button" className={styles.resetFilters} onClick={() => {
          setBirthYearFilter("");setGroupFilter("");
        }}>Réinitialiser</button>}
      </div>
      <details className={styles.groupManager}>
        <summary>
          <Layers3 size={17} aria-hidden="true"/>
          <span>Gérer les groupes</span>
          <span className={styles.groupTotal}>{playerGroups.length}</span>
          <ChevronDown size={16} className={styles.groupChevron} aria-hidden="true"/>
        </summary>
        <div className={styles.groupManagerBody}>
          {playerGroups.length > 0 && <ul className={styles.groupTiles}>{playerGroups.map(group => <li key={group.id}>
            <span className={styles.groupSwatch} style={{ backgroundColor: group.color }} aria-hidden="true"/>
            <span className={styles.groupTitle}>{group.name}</span>
            <span className={styles.groupTotal}>{groupCounts.get(group.id) ?? 0} fiches</span>
            <button type="button" className={styles.groupDelete} disabled={busy} aria-label={`Renommer le groupe ${group.name}`}
              title="Renommer le groupe" onClick={() => setRenamingGroup({ id: group.id, name: group.name })}>
              <Pencil size={15} aria-hidden="true"/>
            </button>
            <button type="button" className={styles.groupDelete} disabled={busy} aria-label={`Supprimer le groupe ${group.name}`}
              title="Supprimer le groupe" onClick={() => void removeGroup(group)}><Trash2 size={16} aria-hidden="true"/></button>
          </li>)}</ul>}
          {renamingGroup && <form className={styles.groupCreate} onSubmit={renameGroup}>
            <label>Nouveau nom du groupe<input required maxLength={48} autoFocus key={renamingGroup.id}
              value={renamingGroup.name} onChange={event => {
                const name = event.target.value;
                setRenamingGroup(current => current && { ...current, name });
              }}/></label>
            <button type="submit" className={styles.primary} disabled={busy || !renamingGroup.name.trim()}>Enregistrer</button>
            <button type="button" disabled={busy} onClick={() => setRenamingGroup(null)}>Annuler</button>
          </form>}
          {!renamingGroup && <form className={styles.groupCreate} onSubmit={addGroup}>
            <label>Nom du groupe<input required maxLength={48} placeholder="Ex. Groupe 1" value={newGroupName}
              onChange={event => setNewGroupName(event.target.value)}/></label>
            <label>Couleur<input type="color" value={newGroupColor}
              onChange={event => setNewGroupColor(event.target.value)}/></label>
            <button type="submit" className={styles.primary} disabled={busy || !newGroupName.trim()}>
              <Plus size={16} aria-hidden="true"/> Créer le groupe
            </button>
          </form>}
        </div>
      </details>
      {showNotesImport && <ScoutingNotesImport players={players} busy={busy} onImport={importNotes} onClose={() => setShowNotesImport(false)}/>}
      {showImport && <ScoutingRosterImport busy={busy} onImport={importPlayers} onClose={() => setShowImport(false)} />}
      {!!incoming?.offers.length && <section>
        <h3>Copies à accepter</h3>
        {incoming.offers.map(offer => <div key={offer.id} className={styles.actions}>
          <strong>{[offer.prenom, offer.nom].filter(Boolean).join(" ") || "Fiche joueur"}</strong>
          {offer.sender_email && <span>Envoyée par {offer.sender_email}</span>}
          <button type="button" disabled={busy} onClick={() => void answerCopy(offer.id, true)}>Accepter</button>
          <button type="button" disabled={busy} onClick={() => void answerCopy(offer.id, false)}>Refuser</button>
        </div>)}
      </section>}
      {(incoming || playerCards.length > 0) && !visibleCards.length && <p>{groupFilter || yearFilter ? "Aucune fiche pour ces filtres." : "Aucune fiche joueur."}</p>}
      {selectPortraits && <div className={styles.noteImportBar} role="group" aria-label="Sélection du trombinoscope">
        <p role="status">{selectedPortraits.length} joueur{selectedPortraits.length === 1 ? "" : "s"} sélectionné{selectedPortraits.length === 1 ? "" : "s"}</p>
        <div className={styles.actions}>
          <button type="button" disabled={portraitBusy || !visibleCards.length} onClick={() => setPortraitKeys(current => {
            const next = new Set(current);
            for (const { key } of visibleCards) {
              if (allVisibleSelected) next.delete(key);
              else next.add(key);
            }
            return next;
          })}>{allVisibleSelected ? "Décocher les fiches affichées" : "Sélectionner les fiches affichées"}</button>
          <button type="button" disabled={portraitBusy || !selectedPortraits.length} onClick={() => setPortraitKeys(new Set())}>Vider la sélection</button>
          <button type="button" className={styles.primary} disabled={portraitBusy || !selectedPortraits.length}
            onClick={() => void exportTrombinoscope()}>{portraitBusy ? "Préparation du PDF…" : "Télécharger le trombinoscope"}</button>
        </div>
      </div>}
      <ul className={styles.playerCards}>{visibleCards.map(({ player, key, share }) => {
        const shared = share !== null;
        return <li key={key} data-portrait-selected={selectPortraits && portraitKeys.has(key)}>
        {selectPortraits && <label className={styles.portraitCheckbox}>
          <input type="checkbox" checked={portraitKeys.has(key)} disabled={portraitBusy}
            aria-label={`Sélectionner ${playerName(player)} pour le trombinoscope`}
            onChange={event => {
              const checked = event.target.checked;
              setPortraitKeys(current => {
                const next = new Set(current);
                if (checked) next.add(key);
                else next.delete(key);
                return next;
              });
            }}/> Inclure dans le PDF
        </label>}
        <div className={styles.cardIdentity}>
          <PlayerPhoto player={player} />
          <div>
            <div className={styles.cardName}>
              <strong>{playerName(player)}</strong>
              {!shared && <ScoutingGroupPicker groups={playerGroups} value={player.fields.scoutingGroup || ""}
                playerName={playerName(player)} disabled={busy} onChange={groupId => void assignGroup(player.id, groupId)}/>}
            </div>
            {share && <p>Fiche partagée · {share.can_edit ? "Collaboration" : "Lecture seule"}</p>}
            <p>{player.fields.naissance?.slice(0, 4) || "Année non renseignée"}</p>
            <p>{positionLabel(primaryPosition(player)) || "Poste principal non renseigné"}</p>
            {secondaryPositions(player).length > 0 && <p>Secondaires · {secondaryPositions(player).map(positionLabel).join(" / ")}</p>}
            {player.fields.club && <p>{player.fields.club}</p>}
          </div>
        </div>
        <div className={styles.cardFooter}>
          {player.fields.verdict && <span>{player.fields.verdict}</span>}
          <div className={styles.actions}>
            <button type="button" onClick={() => openQuestionnaire(player, share, true)}>Profil</button>
            {(!share || share.can_edit) && <button type="button" disabled={busy}
              onClick={() => openQuestionnaire(player, share, false)}>Modifier</button>}
            {!shared && <button type="button" disabled={busy} onClick={() => void remove(player)}>Supprimer</button>}</div>
        </div>
      </li>;
      })}</ul>
    </section>}
    {ready && panel === "comparison" && <ScoutingComparison cards={playerCards}/>}
    {ready && panel === "ranking" && <div className={styles.rankingLayout}>
      <section>
        <div className={styles.heading}>
          <h3>{showFullRanking ? "Classement complet" : "Top 10"} · {rankingScope}</h3>
          {years.length > 0 && <details ref={yearMenu} className={styles.rankingYears} onKeyDown={event => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.stopPropagation();
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}>
            <summary>
              <span><small>Années de naissance</small>
                <strong>{selectedYears.length ? selectedYears.join(", ") : "Toutes les générations"}</strong>
              </span>
              <span className={styles.yearChevron} aria-hidden="true"/>
            </summary>
            <fieldset className={styles.yearOptions} aria-label="Années de naissance">
              <label className={styles.allYears}>
                <input type="checkbox" checked={!selectedYears.length} onChange={() => {
                  setRankingYears([]);
                  setShowFullRanking(false);
                  endDrag(false);
                }}/>
                <span>Toutes les générations</span>
              </label>
              {years.map(year => <label key={year}>
                <input type="checkbox" checked={selectedYears.includes(year)} onChange={event => {
                  setRankingYears(event.target.checked ? [...selectedYears, year] : selectedYears.filter(value => value !== year));
                  setShowFullRanking(false);
                  endDrag(false);
                }}/><span>{year}</span>
              </label>)}
            </fieldset>
          </details>}
        </div>
        {!visible.length && <p>Aucun joueur pour cette sélection.</p>}
        {visible.length > 1 && <p className={styles.help}>
          Maintiens « Glisser », déplace le joueur jusqu’au trait, puis relâche. Les flèches ↑ et ↓ déplacent d’une place.
        </p>}
        <ol className={styles.list}>{rankingRows.map((player, index) => {
          const target = player.id === dragTarget && draggedPlayerIndex !== index && draggedPlayerIndex >= 0;
          return <li key={player.id} data-scout-rank={player.id} data-dragging={player.id === draggedPlayerId}
            data-insert={target ? (index < draggedPlayerIndex ? "before" : "after") : undefined}>
        <div className={styles.identity}><div className={styles.rankingPortrait}>
          <PlayerPhoto player={player}/>
          <span className={styles.rankBadge} aria-label={`Rang ${index + 1}`}>{index + 1}</span>
        </div><div><strong>{playerName(player)}</strong>
          <p>{[player.fields.naissance?.slice(0, 4), [primaryPosition(player), ...secondaryPositions(player)].filter(Boolean).map(positionLabel).join(" / "), player.fields.club].filter(Boolean).join(" · ")}</p></div></div>
        <div className={styles.actions}>
          <button type="button" className={styles.grip} disabled={busy || rankingRows.length < 2}
            aria-label={`Glisser ${playerName(player)}`} onPointerDown={e => startDrag(e, player.id)}
            onPointerMove={pointerMove} onPointerUp={event => {pointerMove(event);endDrag(true);}}
            onPointerCancel={() => endDrag(false)} onLostPointerCapture={() => endDrag(false)}
            onKeyDown={event => {if (event.key === "Escape") endDrag(false);}}>
            <span aria-hidden="true">⠿</span> Glisser
          </button>
          <button type="button" disabled={busy || index === 0} aria-label={`Monter ${playerName(player)}`}
            onClick={() => void move(player.id, visible[index - 1].id)}>↑</button>
          <button type="button" disabled={busy || index === rankingRows.length - 1} aria-label={`Descendre ${playerName(player)}`}
            onClick={() => void move(player.id, visible[index + 1].id)}>↓</button>
        </div>
      </li>;
        })}</ol>
      {visible.length > 10 && <button type="button" disabled={busy} onClick={() => setShowFullRanking(current => !current)}>
        {showFullRanking ? "Afficher le Top 10" : `Afficher les ${visible.length} joueurs`}
      </button>}
      </section>
      {visible.length > 0 && <section>
        <h3>Classement par poste · {rankingScope}</h3>
        <div className={styles.positionTableScroll} tabIndex={0} role="region" aria-label={`Classement par poste · ${rankingScope}`}>
          <table className={styles.positionTable} aria-label={`Classement par poste · ${rankingScope}`}>
            <thead><tr><th scope="col">Rang</th>{positions.map(post =>
              <th scope="col" key={post}>Poste {post}<small>{positionLabel(post)}</small></th>)}</tr></thead>
            <tbody>{Array.from({ length: tableRows }, (_, rank) => <tr key={rank}>
              <th scope="row">{rank + 1}</th>
              {positionColumns.map((column, index) => {
                const player = column[rank];
                const secondary = player && primaryPosition(player) !== positions[index];
                return <td key={positions[index]} data-secondary={Boolean(secondary)}>
                  {player ? <>{playerName(player)}{selectedYears.length !== 1 && birthYear(player) && <small>{birthYear(player)}</small>}{secondary && <small>Secondaire</small>}</> : <span className={styles.emptyCell}>—</span>}
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
    </div>}
  </div>;
}
