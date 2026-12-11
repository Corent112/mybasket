"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import ScoutingRosterImport, { type ScoutingImportCandidate } from "./ScoutingRosterImport";
import { normalizeScoutingText } from "@/lib/scouting-roster-import";
import ScoutingGroupPicker from "./ScoutingGroupPicker";
import ScoutingShare from "./ScoutingShare";
import styles from "./PlayerScouting.module.css";

const groups = [
  ["ath", "Évaluation athlétique", ["Vitesse / Explosivité (premier pas)", "Agilité / Coordination / Appuis", "Détente / Puissance au contact"]],
  ["tech", "Profil technique", ["Tir extérieur (3 pts)", "Tir mi-distance / Floater", "Dribble / Création 1c1", "Finition au cercle (main faible / contact)", "Vision du jeu / Qualité de passe", "Jeu sans ballon (coupes, démarquage)", "Rebond (offensif / défensif)", "Défense sur l’homme (pression balle)", "Polyvalence défensive"]],
  ["mental", "Mental et attitude", ["Intensité / Combativité", "Langage corporel / Réaction à l’erreur", "QI Basket (choix de tirs, lecture)"]],
] as const;
const positions = ["1", "2", "3", "4", "5"];
const positionNames = ["Meneur", "Arrière", "Ailier", "Ailier fort", "Pivot"];
const identity = [
  ["nom", "Nom"], ["prenom", "Prénom"], ["naissance", "Date de naissance"], ["club", "Club actuel"],
  ["maillot", "Numéro de maillot"], ["taille", "Taille (cm)"], ["poids", "Poids (kg)"], ["envergure", "Envergure (cm)"],
] as const;
const morphology = [
  ["morphotype", "Morphotype", ["Longiligne / Fin", "Athlétique / Équilibré", "Massif / Puissant"]],
  ["stade", "Stade pubertaire estimé", ["Pré-pubère", "En cours de pic de croissance", "Post-pubère"]],
  ["croissance", "Projection de croissance", ["Forte marge attendue", "Marge modérée", "Proche de la taille adulte"]],
] as const;
type Fields = Record<string, string>;
type Player = { id: string; fields: Fields; positions: string[]; primaryPosition?: string; photo?: string };
type Panel = "questionnaire" | "joueurs" | "ranking";
type PlayerGroup = { id: string; name: string; color: string };
type ReceivedPlayer = { sender_id: string; player: Player; can_edit: boolean; revision: number };
type CopyOffer = { id: string; prenom: string | null; nom: string | null; sender_email: string | null };
type IncomingCards = { shares: ReceivedPlayer[]; offers: CopyOffer[] };

function GroupLabel({ group, count }: { group: PlayerGroup; count: number }) {
  return <span className={styles.groupLabel}>
    <span aria-hidden="true" style={{ backgroundColor: group.color }} />{group.name} ({count})
  </span>;
}
const blank: Player = { id: "", fields: {}, positions: [] };

function ratingValue(value: string | undefined) {
  const number = Number(value);
  return number >= 1 && number <= 5 ? number : null;
}

function categoryAverage(fields: Fields, key: string, count: number) {
  const values = Array.from({ length: count }, (_, index) => ratingValue(fields[key + index]))
    .filter((value): value is number => value !== null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function formatRating(value: number | null) {
  return value === null ? "" : value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}

function average(fields: Fields, key: string, count: number) {
  return formatRating(categoryAverage(fields, key, count));
}

function scoutingRadar(fields: Fields) {
  const categories = ["Athlétique", "Technique", "Mental"];
  return [
    ...groups.map(([key, , criteria], index) => ({
      label: categories[index], score: categoryAverage(fields, key, criteria.length),
    })),
    { label: "Niveau immédiat", score: ratingValue(fields.niveau) },
    { label: "Potentiel à 2–3 ans", score: ratingValue(fields.potentiel) },
  ];
}

const radarPoint = (index: number, score: number) => {
  const angle = 2 * Math.PI * index / 5 - Math.PI / 2;
  const radius = 86 * score / 5;
  return { x: 175 + Math.cos(angle) * radius, y: 112 + Math.sin(angle) * radius };
};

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

function playerName(player: Player) {
  return [player.fields.prenom, player.fields.nom].filter(Boolean).join(" ");
}

function primaryPosition(player: Player) {
  return player.primaryPosition ?? player.positions[0] ?? "";
}

function secondaryPositions(player: Player) {
  return player.positions.filter(post => post !== primaryPosition(player));
}

function positionLabel(post: string) {
  return positionNames[Number(post) - 1] || "";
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

function PlayerReport({ player }: { player: Player }) {
  const source = useRef<HTMLElement>(null);
  const f = player.fields;
  const month = Number(f.naissance?.slice(5, 7));
  const birth = month ? f.naissance.split("-").reverse().join("/") + " · T" + Math.ceil(month / 3) : "";
  function preview() {
    if (!source.current) return;
    const popup = window.open("", "_blank");
    if (!popup) return window.alert("Autorise les fenêtres contextuelles pour ouvrir le rapport.");
    popup.opener = null;
    const doc = popup.document;
    doc.title = "Scouting - " + playerName(player);
    doc.documentElement.lang = "fr";
    const viewport = doc.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    const css = doc.createElement("style");
    css.textContent = `
      @page {size:A4; margin:12mm}
      body{margin:0 auto;padding:16px;max-width:740px;font:14px/1.35 Arial,sans-serif;color:#301f24;overflow-wrap:anywhere}
      button{background:#6b1a2c;color:white;border:0;border-radius:8px;padding:12px;cursor:pointer;margin-bottom:16px}
      header{display:flex;align-items:center;gap:16px;border-bottom:3px solid #d4a24c;padding-bottom:8px}
      img{width:90px;height:100px;object-fit:cover;border-radius:8px}
      h1,h2,b,dd{color:#6b1a2c;margin:0}
      h1{font-size:1.6em}
      h2{font-size:1.14em;border-bottom:1px solid #dacacf;margin:10px 0 4px;break-after:avoid}
      p{white-space:pre-wrap;margin:4px 0;orphans:3;widows:3}
      aside{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:8px}
      aside b{display:block;font-size:.95em}
      article > div{display:flex;align-items:center;gap:12px;break-inside:avoid}
      svg{width:49%;overflow:visible}text{font:600 11px Arial;fill:#6b1a2c}svg>text{font-size:8px}
      dl{flex:1;margin:0}
      dl div,section div,h2{display:flex;justify-content:space-between;gap:6px;break-inside:avoid}
      dl div,section div{border-bottom:1px solid #eee;padding:2px 0}
      dd,section b{white-space:nowrap;font-weight:bold}
      header,aside,section{break-inside:avoid}
      @media screen and (max-width:560px){aside{grid-template-columns:1fr 1fr} article > div{display:block} svg{width:100%}}
      @media print{body{padding:0;font-size:10pt}button{display:none}}
    `;
    doc.head.append(viewport, css);
    const print = doc.createElement("button");
    print.textContent = "Imprimer / Enregistrer en PDF";
    print.onclick = () => popup.print();
    doc.body.append(print, doc.importNode(source.current, true));
  }
  return <>
    <button type="button" className={styles.primary} onClick={preview}>Rapport PDF</button>
    <div hidden>
      <article ref={source}>
        <header>
          {player.photo && <img src={player.photo} alt=""/>}
          <div><b>MYBASKET · RAPPORT DE SCOUTING</b>
            <h1>{playerName(player)}</h1>
            {f.club || "Club non renseigné"} · N° {f.maillot || "—"} · {birth || "Naissance non renseignée"}
            <p>Poste principal · {positionLabel(primaryPosition(player)) || "—"}<br/>
              Postes secondaires · {secondaryPositions(player).map(positionLabel).join(", ") || "—"} · Main forte · {f.main || "—"}</p>
          </div>
        </header>
        <aside>{[...identity.slice(5), ...morphology].map(([key,label]) =>
          <div key={key}><b>{label}</b>{f[key] || "—"}</div>)}</aside>
        {f.morphoComment && <p>{f.morphoComment}</p>}
        {scoutingRadar(f).some(axis => axis.score !== null) && <ScoutingRadar fields={f}/>}
        {groups.map(([key,title,criteria]) => {
          const mean = average(f,key,criteria.length);
          return <section key={key}>
            <h2>{title}<span>{mean ? mean + " / 5" : "Non évalué"}</span></h2>
            {criteria.map((label,i) => <div key={label}>{label}<b>{ratingValue(f[key+i]) ? f[key+i] + " / 5" : "Non évalué"}</b></div>)}
            {f[key+"Comment"] && <p>{f[key+"Comment"]}</p>}
          </section>;
        })}
        <h2>Conclusion · {f.verdict || "Verdict en attente"}</h2>
        <p>Niveau immédiat · {f.niveau ? f.niveau+" / 5" : "Non évalué"}　 Potentiel à 2–3 ans · {f.potentiel ? f.potentiel+" / 5" : "Non évalué"}</p>
        <p>{f.synthese || "Synthèse non renseignée"}</p>
      </article>
    </div>
  </>;
}

export default function PlayerScouting({ ownerId }: { ownerId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [players, setPlayers] = useState<Player[]>([]);
  const [playerGroups, setPlayerGroups] = useState<PlayerGroup[]>([]);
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
  const [showImport, setShowImport] = useState(false);
  const [notice, setNotice] = useState("");
  const [year, setYear] = useState<string | null>(null);
  const [showFullRanking, setShowFullRanking] = useState(false);
  const [dragTarget, setDragTarget] = useState("");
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
    if (panel !== "joueurs" && !(panel === "questionnaire" && editingShare)) return;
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

  const years = [...new Set(players.flatMap(player => {
    const value = player.fields.naissance?.slice(0, 4);
    return value ? [value] : [];
  }))].sort().reverse();
  const selectedYear = year === "" ? "" : year && years.includes(year) ? year : years[0] ?? "";
  const visible = players.filter(player => !selectedYear || player.fields.naissance?.startsWith(selectedYear + "-"));
  const rankingRows = showFullRanking ? visible : visible.slice(0, 10);
  const positionColumns = positions.map(post => visible.filter(player => player.positions.includes(post)));
  const tableRows = Math.max(10, ...positionColumns.map(column => column.length));
  const month = Number(draft.fields.naissance?.slice(5, 7));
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
    const destination = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-scout-rank]")?.dataset.scoutRank;
    if (destination) {
      drag.current.last = destination;
      setDragTarget(destination);
    }
  }
  function endDrag(commit: boolean) {
    const state = drag.current;
    drag.current = null;
    setDragTarget("");
    if (commit && state) void move(state.id, state.last);
  }
  function startDrag(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (busy || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, last: id };
    setDragTarget(id);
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

  const playerCards = panel === "joueurs" ? [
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

  return <div className={styles.workspace}>
    <div className={styles.nav} role="group" aria-label="Scouting">
      {([["questionnaire", "Questionnaire"], ["joueurs", "Joueurs"], ["ranking", "Ranking"]] as const).map(([id, label]) =>
        <button type="button" key={id} aria-pressed={panel === id} disabled={photoBusy} onClick={() => {setPanel(id);setNotice("");if (id !== "joueurs") setIncoming(null);}}>{label}</button>)}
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
          <PlayerReport player={draft}/>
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
        {identity.slice(0, 5).map(([key, label]) => <label key={key}>{label}<input required={key === "nom" || key === "prenom"} maxLength={key === "nom" || key === "prenom" || key === "club" ? 150 : undefined}
          type={key === "naissance" ? "date" : key === "maillot" ? "number" : "text"} min={key === "maillot" ? 0 : undefined}
          max={key === "maillot" ? 99 : undefined} value={draft.fields[key] || ""} onChange={e => change(key, e.target.value)}/>
          {key === "naissance" && quarter && <output>Trimestre {quarter}</output>}</label>)}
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
        <label>Synthèse libre<textarea rows={4} maxLength={3000} value={draft.fields.synthese || ""} onChange={e => change("synthese", e.target.value)}/></label>
      </section>
      <section><h3>Profil du joueur</h3><ScoutingRadar fields={draft.fields}/></section>
      </fieldset>
      <div className={styles.actions}>
        <button type="button" onClick={exportFile}>Exporter CSV</button>
        {!viewOnly && <button type="submit" className={styles.primary} disabled={busy || photoBusy}>Enregistrer</button>}
      </div>
      </form>
    </>}
    {ready && panel === "joueurs" && <section>
      <div className={styles.heading}><h3>Fiches joueurs</h3><div className={styles.actions}>
        <label>Année de naissance<select value={yearFilter} onChange={event => {
          setBirthYearFilter(event.target.value);
        }}>
          <option value="">Toutes les années</option>
          {availableYears.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <label>Groupe<select value={groupFilter} onChange={event => setGroupFilter(event.target.value)}>
          <option value="">Tous les groupes</option>
          {playerGroups.map(group => <option key={group.id} value={group.id}>{group.name} ({groupCounts.get(group.id) ?? 0})</option>)}
        </select></label>
        <button type="button" disabled={busy} onClick={() => setShowImport(true)}>Importer un fichier</button>
        <button type="button" disabled={busy} onClick={() => {setEditingShare(null);setViewOnly(false);setDraft(blank);setPanel("questionnaire");}}>+ Nouvelle fiche</button>
      </div></div>
      <details>
        <summary>Groupes</summary>
        <div className={styles.actions}>{playerGroups.map(group => <div key={group.id} className={styles.actions}>
          <GroupLabel group={group} count={groupCounts.get(group.id) ?? 0}/>
          <button type="button" disabled={busy} aria-label={`Supprimer le groupe ${group.name}`}
            onClick={() => void removeGroup(group)}>Supprimer</button>
        </div>)}</div>
        <form className={styles.actions} onSubmit={addGroup}>
          <label>Nom du groupe<input required maxLength={48} placeholder="Groupe 1" value={newGroupName}
            onChange={event => setNewGroupName(event.target.value)}/></label>
          <label>Couleur du rond<input type="color" value={newGroupColor}
            onChange={event => setNewGroupColor(event.target.value)}/></label>
          <button type="submit" disabled={busy}>Créer le groupe</button>
        </form>
      </details>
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
      <ul className={styles.playerCards}>{visibleCards.map(({ player, key, share }) => {
        const shared = share !== null;
        return <li key={key}>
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
    {ready && panel === "ranking" && <div className={styles.rankingLayout}>
      <section>
        <div className={styles.heading}>
          <h3>{showFullRanking ? "Classement complet" : "Top 10"}{selectedYear ? ` · Génération ${selectedYear}` : " · Toutes générations"}</h3>
          <label>Génération<select value={selectedYear} onChange={event => {
            setYear(event.target.value);
            setShowFullRanking(false);
          }}><option value="">Toutes les générations</option>
            {years.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        </div>
        {!visible.length && <p>Aucun joueur pour cette sélection.</p>}
        {visible.length > 1 && <p className={styles.help}>Fais glisser la poignée pour déplacer un joueur.</p>}
        <ol className={styles.list}>{rankingRows.map((player, index) => <li key={player.id} data-scout-rank={player.id} data-target={dragTarget === player.id}>
        <div className={styles.identity}><span className={styles.rank}>{index + 1}</span><div><strong>{playerName(player)}</strong>
          <p>{[player.fields.naissance?.slice(0, 4), [primaryPosition(player), ...secondaryPositions(player)].filter(Boolean).map(positionLabel).join(" / "), player.fields.club].filter(Boolean).join(" · ")}</p></div></div>
        <div className={styles.actions}>
          <button type="button" className={styles.grip} disabled={busy || rankingRows.length < 2}
            aria-label={`Glisser ${playerName(player)}`} onPointerDown={e => startDrag(e, player.id)}
            onPointerMove={pointerMove} onPointerUp={() => endDrag(true)} onPointerCancel={() => endDrag(false)} onLostPointerCapture={() => endDrag(false)}>⠿</button>
          <button type="button" disabled={busy || index === 0} aria-label={`Monter ${playerName(player)}`}
            onClick={() => void move(player.id, visible[index - 1].id)}>↑</button>
          <button type="button" disabled={busy || index === rankingRows.length - 1} aria-label={`Descendre ${playerName(player)}`}
            onClick={() => void move(player.id, visible[index + 1].id)}>↓</button>
        </div>
      </li>)}</ol>
      {visible.length > 10 && <button type="button" disabled={busy} onClick={() => setShowFullRanking(current => !current)}>
        {showFullRanking ? "Afficher le Top 10" : `Afficher les ${visible.length} joueurs`}
      </button>}
      </section>
      {selectedYear && <section>
        <h3>Classement par poste · {selectedYear}</h3>
        <div className={styles.positionTableScroll} tabIndex={0} role="region" aria-label={`Classement par poste de la génération ${selectedYear}`}>
          <table className={styles.positionTable} aria-label={`Classement par poste · ${selectedYear}`}>
            <thead><tr><th scope="col">Rang</th>{positions.map(post =>
              <th scope="col" key={post}>Poste {post}<small>{positionLabel(post)}</small></th>)}</tr></thead>
            <tbody>{Array.from({ length: tableRows }, (_, rank) => <tr key={rank}>
              <th scope="row">{rank + 1}</th>
              {positionColumns.map((column, index) => {
                const player = column[rank];
                const secondary = player && primaryPosition(player) !== positions[index];
                return <td key={positions[index]} data-secondary={Boolean(secondary)}>
                  {player ? <>{playerName(player)}{secondary && <small>Secondaire</small>}</> : <span className={styles.emptyCell}>—</span>}
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
    </div>}
  </div>;
}
