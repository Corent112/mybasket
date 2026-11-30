"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { resolveSystemDrawingPreview } from "@/lib/system-drawing-preview";
import type { ScoutingDrawing, ScoutingDrawingInput } from "@/lib/scouting-drawing-transfer";
import ScoutingDefenseOverlay from "./ScoutingDefenseOverlay";
import { closeOutColors, nextCloseOut, type CloseOutColor, type ScoutingDefense } from "@/lib/scouting-defense";
import { Crown } from "lucide-react";
import type { PlayerCompetitionRank } from "@/lib/lnb-competition-rankings";
import { createClient } from "@/lib/supabase/client";
import {
  loadMatchAnalysis,
  loadOfficialTeamMatches,
} from "@/lib/analytics/load-matches";
import {
  numeric,
  type DataRow,
} from "@/lib/analytics/matches";
import { fillLnbIdentity } from "@/lib/lnb-statistics-model";
import { useLnbTeamStatistics } from "@/lib/lnb-statistics-client";
import { SCOUTING_SHOT_COURT, scoutingPlayerShotZones, scoutingShotsByPlayer, scoutingShotPercentage, scoutingShotZoneColors, type ScoutingShotZoneColor } from "@/lib/scouting-player-shots";
import { COURT_H, COURT_W } from "@/lib/shot-chart-zones";
import { compactPlayerMetrics, shotSplit, codedPlayerStats, officialPlayerStats, scoutingTeamStats, scoutingTeamForm, teamMetrics } from "@/lib/scouting-report-stats";
import { loadScoutingComparison, scoutingComparisonStats, scoutingComparisonValue, scoutingLeagueBenchmark, scoutingReportMetrics, type ScoutPeriod } from "@/lib/scouting-comparison";
import { scoutingColors } from "@/lib/scouting-colors";
import { SCOUTING_COURTS_PER_ROW, scoutingCourtsPerRow, type ScoutingCourtsPerRow } from "@/lib/pdf-court-diagrams";
import type { CSSProperties } from "react";
import { scoutingHighlights, highlightColors, type ScoutingSide } from "@/lib/scouting-highlights";
import { scoutingProfiles, scoutingProfileIcon, scoutingProfileLabel } from "@/lib/scouting-profiles";
import styles from "./GamePlanScoutingBoard.module.css";

type P = {
  id: string;
  firstName?: string;
  lastName?: string;
  num?: string | number;
  poste?: string;
  posteSecondaire?: string;
  photo?: string;
  taille?: string;
  mainDominante?: string;
  metadata?: Record<string, unknown>;
};
type T = {
  id: string;
  name?: string;
  logo?: string;
  players?: P[];
  competitionSource?: string;
  couleurs?: string[];
};
export type ScoutCard = {
  playerId: string;
  profile: string;
  profile2?: string;
  notes: string;
  defend?: string;
  strengths?: string;
  weaknesses?: string;
  keys?: string;
  photo?: string;
  taille?: string;
  mainDominante?: string;
  statColors?: Record<string, "green" | "red" | undefined>;
  liveStats?: Record<string, number | null>;
  hiddenPdfStats?: string[];
  hidePdfShotChart?: boolean;
  printShotMap?: boolean;
  shotMapImage?: string;
  closeOut?: CloseOutColor;
  shotZoneColors?: Record<string, ScoutingShotZoneColor>;
};
export const scoutingPlayerNoteFields = [
  { key: "strengths", label: "Points forts", legacy: "notes" },
  { key: "weaknesses", label: "Points faibles", legacy: null },
  { key: "keys", label: "Clés", legacy: "defend" },
] as const;

export type ScoutEmphasis = "green" | "red" | "neutral";
export function nextScoutEmphasis(color?: ScoutEmphasis): ScoutEmphasis {
  return color === "green" ? "red" : color === "red" ? "neutral" : "green";
}

export type ScoutStat = { id: string; metric: string; limit: number };
export type ScoutBoardValue = {
  scoutTeamId?: string;
  identity?: string;
  offense?: string;
  defense?: string;
  offensiveKeys?: string;
  defensiveKeys?: string;
  teamStats?: Record<string, number | null>;
  summaryColors?: Record<string, ScoutEmphasis>;
  teamStatColors?: ScoutCard["statColors"];
  printCompetitionRanks?: boolean;
  printLeagueAverage?: boolean;
  printLeagueGap?: boolean;
  compareOwnTeam?: boolean;
  comparisonTeamId?: string;
  comparisonPeriod?: ScoutPeriod;
  hiddenPdfTeamStats?: string[];
  printPossessionReport?: boolean;
  hiddenPdfTeamSections?: string[];
  depthChart?: Record<string, string[]>;
  importantStats?: ScoutStat[];
  playerCards?: ScoutCard[];
  printPlayerIds?: string[];
  playNotes?: Record<string, string>;
  defenseBySystem?: ScoutingDefense;
  editedPlayDrawings?: Record<string, Record<number, ScoutingDrawing>>;
  approvedAiNotes?: string[];
  topPlaysCourtsPerRow?: ScoutingCourtsPerRow;
  highlightSide?: ScoutingSide;
  highlightMatchIds?: string[];
  highlightNotes?: string;
};
function ShotPie({ two, three }: { two: unknown; three: unknown }) {
  const split = shotSplit(two, three);
  if (!split) return null;
  return <div className={styles.shotPie}>
    <div aria-hidden="true" style={{ background: `conic-gradient(var(--scout-primary) ${split.share2 * 100}%, var(--scout-secondary) 0)` }} />
    <p><strong>Tirs tentés</strong><br />2 pts · {fmt(split.p2)} · {fmt(split.share2 * 100)} %<br />3 pts · {fmt(split.p3)} · {fmt((1 - split.share2) * 100)} %</p>
  </div>;
}

async function scoutingPhoto(file: File, maxDimension = 360) {
  if (file.size > 15 * 1024 * 1024) throw new Error("Image trop volumineuse");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image inaccessible");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const label = (p: P) =>
  [p.firstName, p.lastName].filter(Boolean).join(" ") || "Joueur";
const fmt = (n: unknown) =>
  numeric(n) == null
    ? "—"
    : Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
type ScoutingProps = {
  value: ScoutBoardValue;
  onChange: (v: Partial<ScoutBoardValue>) => void;
  scoutTeams: T[];
  myTeam?: T;
  myTeams: T[];
  date?: string;
  systems: DataRow[];
  onAddSystem: () => void;
  onRemoveSystem: (id: string) => void;
  onInsertDrawing: (id: string, index: number, drawing: ScoutingDrawing) => boolean;
};
export default function ScoutingBoard(props: ScoutingProps) {
  return <ScoutingContent key={props.value.scoutTeamId || "none"} {...props} />;
}
function ScoutingContent({
  value,
  onChange,
  scoutTeams,
  myTeam,
  myTeams,
  date,
  systems,
  onAddSystem,
  onRemoveSystem,
  onInsertDrawing,
}: ScoutingProps) {
  const [drawingNotice, setDrawingNotice] = useState("");
  const drawingWindows = useRef(new Map<string, { popup: Window; input: ScoutingDrawingInput; playId: string; phase: number }>());
  const insertDrawingRef = useRef(onInsertDrawing);
  insertDrawingRef.current = onInsertDrawing;
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const transfer = drawingWindows.current.get(event.data?.id);
      if (!transfer || event.source !== transfer.popup) return;
      if (event.data.type === "mybasket:scouting-drawing:ready") {
        transfer.popup.postMessage({ type: "mybasket:scouting-drawing:input", id: event.data.id, input: transfer.input }, window.location.origin);
      } else if (event.data.type === "mybasket:scouting-drawing:result") {
        const result = event.data.result as ScoutingDrawing;
        if (!result?.image || !Array.isArray(result.schema?.phases)) return;
        const accepted = insertDrawingRef.current(transfer.playId, transfer.phase, result);
        setDrawingNotice(accepted ? "Schéma inséré dans le scouting." : "Ce play a été retiré du scouting.");
        transfer.popup.postMessage({ type: "mybasket:scouting-drawing:ack", id: event.data.id, accepted }, window.location.origin);
        if (accepted) drawingWindows.current.delete(event.data.id);
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);

  function openScoutingDrawing(system: DataRow, index: number, image: string) {
    for (const [id, entry] of drawingWindows.current) {
      if (entry.popup.closed) drawingWindows.current.delete(id);
    }
    const result = value.editedPlayDrawings?.[system.id]?.[index];
    const source = resolveSystemDrawingPreview(system as Parameters<typeof resolveSystemDrawingPreview>[0], index).schema;
    const phaseIndex = source?.phases?.length === 1 ? 0 : index;
    const input = { title: `${system.title} · phase ${index + 1}`, image,
      schema: result?.schema ?? (source?.phases?.[phaseIndex] ? { ...source, current: phaseIndex } : undefined),
      background: result?.background };
    const id = crypto.randomUUID();
    const popup = window.open(`/plaquette?type=systeme&scoutingEditor=${id}`, `scouting-${id}`, "popup,width=1350,height=900");
    if (!popup) { setDrawingNotice("Autorise les fenêtres contextuelles pour ouvrir l’outil Dessin."); return; }
    drawingWindows.current.set(id, { popup, input, playId: system.id, phase: index });
    setDrawingNotice("");
  }

  const team = scoutTeams.find((t) => t.id === value.scoutTeamId);
  const [profilePicker, setProfilePicker] = useState<{ id: string; slot: "profile" | "profile2" } | null>(null);
  const [shotMapError, setShotMapError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [importedCount, setImportedCount] = useState(0);
  const [tab, setTab] = useState<"team" | "players" | "plays">("team");
  const [data, setData] = useState<{ matches: DataRow[]; rows: DataRow[]; actions: DataRow[] }>({
    matches: [],
    rows: [],
    actions: [],
  });
  const shotsByPlayer = useMemo(() => scoutingShotsByPlayer(data.actions), [data.actions]);
  const { data: official, loading: officialLoading, error: officialError } =
    useLnbTeamStatistics(team?.id || "", team?.competitionSource === "lnb", 0, true);
  const [fixtures, setFixtures] = useState<DataRow[]>([]);
  const [loading, setLoading] = useState(Boolean(team));
  const [errors, setErrors] = useState<string[]>([]);
  const players = team?.players || [];
  const cards = value.playerCards || [];
  const printIds = value.printPlayerIds ?? players.map(player => player.id);
  useEffect(() => {
    let live = true;
    if (!team) return;
    const db = createClient();
    const coded = loadMatchAnalysis(db, team.id)
      .then((r) => {
        if (live) setData(r);
      })
      .catch(() => {
        if (live)
          setErrors((e) => [
            ...e,
            "Les statistiques codées ne sont pas disponibles.",
          ]);
      });
    const synced = loadOfficialTeamMatches(db, team.id)
      .then((rows) => {
        if (live) setFixtures(rows);
      })
      .catch(() => {
        if (live)
          setErrors((e) => [
            ...e,
            "Les résultats officiels ne sont pas disponibles.",
          ]);
      });
    Promise.allSettled([coded, synced]).finally(() => {
      if (live) setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [team]);
  const { officialRows, autoStats, uniqueMatches } = scoutingTeamStats(data, fixtures, official);
  const { splits, recent } = scoutingTeamForm(uniqueMatches);
  const period = value.comparisonPeriod ?? "season";
  const comparisonTeam = value.compareOwnTeam ? myTeams.find(item => item.id === value.comparisonTeamId) : undefined;
  const comparisonId = comparisonTeam?.id;
  const comparisonSource = comparisonTeam?.competitionSource;
  const [comparison, setComparison] = useState<{ id: string; source: Awaited<ReturnType<typeof loadScoutingComparison>> } | null>(null);
  useEffect(() => {
    if (!comparisonId) return;
    let active = true;
    void loadScoutingComparison(createClient(), { id: comparisonId, competitionSource: comparisonSource })
      .then(source => { if (active) setComparison({ id: comparisonId, source }); });
    return () => { active = false; };
  }, [comparisonId, comparisonSource]);
  const opponentReport = scoutingComparisonStats(data, uniqueMatches, period, date, autoStats, official);
  const comparisonData = comparison && comparison.id === comparisonId ? comparison.source : null;
  const ownStats = comparisonData && scoutingTeamStats(comparisonData.data, comparisonData.fixtures, comparisonData.official);
  const ownReport = comparisonData && ownStats ? scoutingComparisonStats(comparisonData.data,
    ownStats.uniqueMatches, period, date, ownStats.autoStats, comparisonData.official) : null;
  const showLeagueAverage = Boolean(value.printLeagueAverage);
  const showLeagueGap = Boolean(value.printLeagueGap);
  const showRanks = Boolean(value.printCompetitionRanks);
  const liveStats = useMemo(() => codedPlayerStats(data), [data]);
  const importCount = players.filter(player => liveStats.has(player.id)).length;

  function importLiveStats() {
    const next = new Map(cards.map(card => [card.playerId, card]));
    for (const { id } of players) {
      const stats = liveStats.get(id);
      if (!stats) continue;
      next.set(id, { playerId: id, profile: "", notes: "", ...next.get(id), liveStats: stats });
    }
    onChange({ playerCards: [...next.values()] });
    setImportedCount(importCount);
  }

  function patchCard(id: string, patch: Partial<ScoutCard>) {
    const existing = cards.find((c) => c.playerId === id);
    onChange({
      playerCards: existing
        ? cards.map((c) => (c.playerId === id ? { ...c, ...patch } : c))
        : [...cards, { playerId: id, profile: "", notes: "", ...patch }],
    });
  }
  const teamStat = (key: string) => Object.prototype.hasOwnProperty.call(value.teamStats || {}, key)
    ? value.teamStats?.[key] : autoStats[key];
  const playerTopFive: PlayerCompetitionRank[] = official?.playerTopFive ?? [];
  const toggleHidden = (hidden: string[] | undefined, key: string, shown: boolean) =>
    shown ? (hidden || []).filter(item => item !== key) : [...new Set([...(hidden || []), key])];
  const statCheckbox = (key: string, title: string) => <input type="checkbox" aria-label={`Inclure ${title} dans le PDF`}
    checked={!value.hiddenPdfTeamStats?.includes(key)}
    onChange={event => onChange({ hiddenPdfTeamStats: toggleHidden(value.hiddenPdfTeamStats, key, event.target.checked) })} />;
  const summaryMark = (key: string, label: string, text: string) => {
    const color = value.summaryColors?.[key];
    return <button type="button" className={styles.statMark} data-color={color}
      aria-label={`${label} · ${text} · ${color === "green" ? "vert" : color === "red" ? "rouge" : "sans couleur"}`}
      title="Cliquer pour alterner vert, rouge et sans couleur"
      onClick={() => onChange({ summaryColors: { ...value.summaryColors, [key]: nextScoutEmphasis(color) } })}>{text}</button>;
  };
  const statField = (key: string, title: string) => (
    <div className={styles.teamStatField} key={key}>
      <div className={styles.rankedStatLabel}>
        <span className={styles.statLabelChoice}>{statCheckbox(key, title)}<label htmlFor={`scout-stat-${key}`}>{title}</label></span>
        {official?.teamRanks?.[key] && <span className={styles.rankBadge} title="Rang sur les statistiques officielles LNB">
          {official.teamRanks[key] === 1 && <Crown size={12} aria-hidden="true" />}
          {official.teamRanks[key]}{official.teamRanks[key] === 1 ? "er" : "e"}
        </span>}
      </div>
      <span className={styles.teamStatControl}>
      <input
        id={`scout-stat-${key}`}
        data-color={value.teamStatColors?.[key]}
        type="number"
        min={0}
        step="0.1"
        placeholder="—"
        value={
          Object.prototype.hasOwnProperty.call(value.teamStats || {}, key)
            ? (value.teamStats?.[key] ?? "")
            : (autoStats[key] == null ? "" : Number(autoStats[key].toFixed(1)))
        }
        onChange={(e) =>
          onChange({
            teamStats: {
              ...value.teamStats,
              [key]: e.target.value === "" ? null : Number(e.target.value),
            },
          })
        }
      />
      <button type="button" className={styles.statMark} data-color={value.teamStatColors?.[key]}
        title="Passer de neutre à vert, puis rouge"
        aria-label={`Couleur · ${title} · ${value.teamStatColors?.[key] === "green" ? "verte" : value.teamStatColors?.[key] === "red" ? "rouge" : "neutre"}`}
        onClick={() => onChange({ teamStatColors: { ...value.teamStatColors,
          [key]: !value.teamStatColors?.[key] ? "green" : value.teamStatColors[key] === "green" ? "red" : undefined,
        } })}>◉</button>
      </span>
    </div>
  );
  const palette = scoutingColors(myTeam?.couleurs);
  const highlightSide = value.highlightSide ?? "attaque";
  const codedMatchIds = new Set(data.actions.map(action => String(action.match_id)));
  const highlightMatches = data.matches.filter(match => codedMatchIds.has(String(match.id)));
  const highlights = scoutingHighlights(data.actions, highlightSide, value.highlightMatchIds);
  const colors = [palette.primary, palette.secondary, ...highlightColors.slice(2)];
  let offset = 0;
  const slices = highlights.map((row, index) => {
    const start = offset;
    offset += row.share * 100;
    return `${colors[index % colors.length]} ${start}% ${Math.min(100, offset)}%`;
  });
  return (
    <div className={styles.root} style={{
      "--scout-primary": palette.primary, "--scout-secondary": palette.secondary,
      "--scout-on-primary": palette.onPrimary, "--scout-ink": palette.ink,
    } as CSSProperties}>
      <header className={styles.header}>
        <div>
          {team?.logo && <img src={team.logo} alt="" />}
          <h3>{team?.name || "Scouting adverse"}</h3>
        </div>
        <small>
          {myTeam?.name} · {date || "Prochain match"}
        </small>
      </header>
      <label className={styles.team}>
        Équipe scoutée
        <select
          value={value.scoutTeamId || ""}
          onChange={(e) =>
            onChange({
              scoutTeamId: e.target.value,
              depthChart: {},
              playerCards: [],
              printPlayerIds: undefined,
              playNotes: {},
              defenseBySystem: {},
              editedPlayDrawings: {},
              approvedAiNotes: [],
              highlightSide: undefined,
              highlightMatchIds: undefined,
              highlightNotes: "",
              teamStats: {},
              teamStatColors: {},
              summaryColors: {},
              hiddenPdfTeamStats: [],
              hiddenPdfTeamSections: [],
              printPossessionReport: false,
            })
          }
        >
          <option value="">Choisir l’adversaire…</option>
          {scoutTeams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <nav className={styles.tabs} aria-label="Sections du scouting">
        {(
          [
            ["team", "1 · Équipe"],
            ["players", "2 · Joueurs"],
            ["plays", "3 · Formes de jeu adverses"],
          ] as const
        ).map(([id, title]) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {title}
          </button>
        ))}
      </nav>
      {(loading || officialLoading) && <p role="status">Préremplissage depuis les données liées…</p>}
      {(errors.length > 0 || officialError) && (
        <p role="status" className={styles.note}>
          {[...errors, officialError].filter(Boolean).join(" ")}
        </p>
      )}
      {!team ? (
        <p>
          Choisis une équipe scoutée pour retrouver son effectif et ses données.
        </p>
      ) : (
        <>
          {tab === "team" && (
            <>
              <div>
                <section className={styles.card}>
                  <div className={styles.header}>
                    <h3>Statistiques de l’équipe</h3>
                  </div>
                  <div className={styles.comparisonControls}>
                    <label>Période <select value={period} onChange={event => onChange({ comparisonPeriod: event.target.value as ScoutPeriod })}>
                      <option value="season">Saison</option><option value="last5">5 derniers matchs</option>
                    </select></label>
                    <label><input type="checkbox" checked={value.compareOwnTeam ?? false}
                      onChange={event => onChange({ compareOwnTeam: event.target.checked, comparisonTeamId: value.comparisonTeamId ?? myTeam?.id })} /> Comparer avec mon équipe</label>
                    {value.compareOwnTeam && <label>Mon équipe <select value={comparisonId ?? ""} onChange={event => onChange({ comparisonTeamId: event.target.value })}>
                      <option value="">Choisir mon équipe</option>
                      {myTeams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select></label>}
                      <label><input type="checkbox" checked={showLeagueAverage} onChange={event => onChange({ printLeagueAverage: event.target.checked })} /> Moyenne du championnat</label>
                      <label><input type="checkbox" checked={showLeagueGap} onChange={event => onChange({ printLeagueGap: event.target.checked })} /> Écart au championnat</label>
                      <label><input type="checkbox" checked={showRanks} onChange={event => onChange({ printCompetitionRanks: event.target.checked })} /> Rang championnat</label>
                  </div>
                  <div className={`${styles.scroll} ${styles.reportTable}`}><table>
                    <thead><tr><th scope="col" className={styles.includeStatCol}>PDF</th><th>Indicateur</th><th>{team.name || "Adversaire"}</th>{showLeagueAverage && <th>Moy. LNB · saison</th>}{showLeagueGap && <th>Écart LNB · saison</th>}{showRanks && <th>Rang LNB · saison</th>}{comparisonTeam && <th>{comparisonTeam.name || "Mon équipe"}</th>}{comparisonTeam && showRanks && <th>Rang LNB · saison</th>}</tr></thead>
                    <tbody>{scoutingReportMetrics.map(([key, title, advanced]) => {
                      const rank = official?.teamRanks?.[key];
                      const benchmark = scoutingLeagueBenchmark(official, key);
                      return <tr key={key} className={advanced ? styles.advancedRow : undefined}><td className={styles.includeStatCol}>{statCheckbox(key, title)}</td><th scope="row">{title}</th>
                        <td>{summaryMark(`compare:${period}:opponent:${key}`, title, scoutingComparisonValue(opponentReport.values[key], key))}</td>
                        {showLeagueAverage && <td>{benchmark.average}</td>}
                        {showLeagueGap && <td>{benchmark.gap}</td>}
                        {showRanks && <td>{rank === 1 ? <> <Crown size={12} aria-hidden="true" /> 1er</> : rank ? `${rank}e` : "—"}</td>}
                        {comparisonTeam && <td>{summaryMark(`compare:${period}:${comparisonId}:${key}`, title, scoutingComparisonValue(ownReport?.values[key], key))}</td>}
                        {comparisonTeam && showRanks && <td>{comparisonData?.official?.teamRanks?.[key] === 1
                          ? <><Crown size={12} aria-hidden="true" /> 1er</>
                          : comparisonData?.official?.teamRanks?.[key] ? `${comparisonData.official.teamRanks[key]}e` : "—"}</td>}
                      </tr>;
                    })}</tbody>
                  </table></div>
                  <p className={styles.note}>{team.name} · {opponentReport.games} matchs · {opponentReport.possessionGames} avec possessions estimées ({opponentReport.extrapolated} extrapolés) · {opponentReport.reboundGames} pour %OR
                    {comparisonTeam && <><br />{comparisonTeam.name} · {ownReport ? `${ownReport.games} matchs · ${ownReport.possessionGames} avec possessions estimées (${ownReport.extrapolated} extrapolés) · ${ownReport.reboundGames} pour %OR` : "Chargement des données…"}</>}
                  </p>
                  {(showLeagueAverage || showLeagueGap) && <p className={styles.note}>Référence LNB de saison. L’écart utilise la valeur officielle de saison de l’adversaire et la moyenne des équipes du même championnat.</p>}
                  <details className={styles.reportOptions}>
                    <summary>Autres sections du PDF</summary>
                    <div className={styles.pdfStatsChoices}>
                      {([["ranking", "Classement général"], ["shotChart", "Répartition des tirs"], ["points", "Points par match"], ["form", "Forme du moment"], ["highlights", "Chiffres des temps forts"]] as const).map(([key, title]) => <label key={key}><input type="checkbox"
                        checked={!value.hiddenPdfTeamSections?.includes(key)}
                        onChange={event => onChange({ hiddenPdfTeamSections: toggleHidden(value.hiddenPdfTeamSections, key, event.target.checked) })} /> {title}</label>)}
                    </div>
                  </details>
                  <details className={styles.reportOptions}>
                    <summary>Rapport des possessions match par match</summary>
                    <label className={styles.possessionExport}><input type="checkbox" checked={value.printPossessionReport ?? false}
                      onChange={event => onChange({ printPossessionReport: event.target.checked })} /> Inclure ce rapport dans le PDF</label>
                    {[{ name: team.name, report: opponentReport }, ...(comparisonTeam && ownReport ? [{ name: comparisonTeam.name, report: ownReport }] : [])].map(({ name, report }) => (
                      <div key={name} className={`${styles.scroll} ${styles.reportTable}`}>
                        <h4>{name}</h4>
                        <table><thead><tr>{["Date", "Adversaire", "Score", "Possessions", "Source", "ORtg", "DRtg"].map(label => <th key={label}>{label}</th>)}</tr></thead>
                          <tbody>{report.gameReport.map((game, index) => <tr key={index}>
                            <td>{game.date.split("-").reverse().join("/")}</td><th>{game.opponent || "—"}</th><td>{game.us}–{game.them}</td>
                            <td>{fmt(game.possessions)}</td><td>{game.possessions == null ? "Données insuffisantes" : game.extrapolated ? "Moyenne saison" : "Feuille de match"}</td>
                            <td>{fmt(game.ortg)}</td><td>{fmt(game.drtg)}</td>
                          </tr>)}</tbody></table>
                      </div>
                    ))}
                    <p className={styles.note}>Possessions estimées = tirs tentés + ballons perdus + 0,44 × lancers francs tentés − rebonds offensifs.</p>
                  </details>
                  <details className={styles.reportOptions}><summary>Statistiques détaillées</summary>
                  {official?.ranking && <p><strong>{official.ranking}e</strong> · {official.competition}</p>}
                  <ShotPie two={teamStat("p2a")} three={teamStat("p3a")} />
                  <div className={styles.stats}>
                    {teamMetrics.map(([key, title]) => statField(key, title))}
                  </div>
                  <p className={styles.note}>
                    {officialRows.length
                      ? "Statistiques LNB liées"
                      : "Statistiques MyBasket"}{" "}
                    · moyennes par match. Les champs restent modifiables.
                  </p>
                  </details>
                </section>
              </div>
              <section className={styles.card}>
                <h3>Assistant IA · Ce qui change en victoire</h3>
                <p className={styles.note}>Écarts récurrents sur les matchs renseignés. Les possessions extrapolées à partir de la saison sont exclues de cette analyse.</p>
                {Boolean(value.approvedAiNotes?.length) && <details><summary>Propositions validées ({value.approvedAiNotes!.length})</summary>
                  <ul>{value.approvedAiNotes!.map(note => <li key={note}>{note} <button type="button" onClick={() => onChange({
                    approvedAiNotes: value.approvedAiNotes?.filter(item => item !== note),
                  })}>Retirer</button></li>)}</ul>
                </details>}
                <div className={styles.trendGrid}>
                  {[{ name: team.name, report: opponentReport }, ...(comparisonTeam && ownReport ? [{ name: comparisonTeam.name, report: ownReport }] : [])].map(({ name, report }) => {
                    const signals = report.insights.filter(signal => signal.verified);
                    const third = signals[2];
                    const showThird = third && third.strength >= signals[0].strength * .80 && third.wins + third.losses >= 8;
                    const highlights = (signals.length ? signals : report.insights).slice(0, showThird ? 3 : 2);
                    const combination = report.combinations[0];
                    return <div key={name} className={styles.trendGroup}>
                      <strong>{name}</strong>
                      <p className={styles.note}>{report.winLoss.wins} V · {report.winLoss.losses} D</p>
                      {highlights.map(signal => {
                        const scale = Math.max(signal.wonValue, signal.lostValue, 1);
                        const proposal = `${name} · ${signal.label} : ${signal.won} en victoire (${signal.wins} matchs) et ${signal.lost} en défaite (${signal.losses} matchs).${signal.context.length ? ` Repères en victoire puis en défaite : ${signal.context.join(" · ")}.` : ""}`;
                        const approved = value.approvedAiNotes?.includes(proposal);
                        return <figure key={signal.key} className={styles.signalFigure}>
                          <figcaption><strong>{signal.label}</strong><span>{signal.delta}{signal.deltaUnit}</span></figcaption>
                          {([["Victoires", signal.won, signal.wonValue, signal.wins], ["Défaites", signal.lost, signal.lostValue, signal.losses]] as const).map(([label, value, amount, games]) => (
                            <div key={label} className={styles.signalBar} title={`${games} matchs détaillés ou résultats disponibles`}>
                              <small>{label} <span>({games})</span></small>
                              <span className={styles.signalTrack}><span data-win={label === "Victoires"} style={{ width: `${100 * amount / scale}%` }} /></span>
                              <b>{value}</b>
                            </div>
                          ))}
                          {signal.context.length > 0 && <p className={styles.note}>Victoires / défaites · {signal.context.join(" · ")}</p>}
                          {signal.verified && <p className={styles.note}>
                            {signal.higherInWins ? "Au-dessus" : "En dessous"} de {signal.pivot} dans {signal.winsRecurring}/{signal.wins} victoires · tendance inverse dans {signal.lossesRecurring}/{signal.losses} défaites.
                          </p>}
                          <button type="button" onClick={() => onChange({ approvedAiNotes: approved
                            ? value.approvedAiNotes?.filter(note => note !== proposal) : [...(value.approvedAiNotes ?? []), proposal] })}>
                            {approved ? "Retirer du rapport" : "Valider pour le rapport"}
                          </button>
                        </figure>;
                      })}
                      {!highlights.length && <p className={styles.note}>Aucun écart net sur les matchs disponibles.</p>}
                      {!signals.length && highlights.length > 0 && <p className={styles.note}>Le score ressort. Les feuilles disponibles donnent peu d’indices sur les facteurs de jeu.</p>}
                      {combination && <p className={styles.note}><strong>Souvent ensemble</strong> · {combination.first.label} {combination.first.higherInWins ? "au-dessus" : "sous"} {combination.first.pivot} et {combination.second.label} {combination.second.higherInWins ? "au-dessus" : "sous"} {combination.second.pivot} dans {combination.bothWins}/{combination.wins} victoires et {combination.bothLosses}/{combination.losses} défaites.</p>}
                    </div>;
                  })}
                </div>
              </section>
              <div className={styles.grid}>
                {[
                  [
                    "identity",
                    "Identité de jeu",
                    "Style, rythme, joueurs moteurs…",
                  ],
                  [
                    "offense",
                    "Intentions offensives",
                    "Transition, pick and roll, spacing…",
                  ],
                  [
                    "defensiveKeys",
                    "Nos clés défensives",
                    "Ce que nous voulons empêcher…",
                  ],
                  [
                    "defense",
                    "Intentions défensives",
                    "Couvertures, aides, pression, zone…",
                  ],
                  [
                    "offensiveKeys",
                    "Nos clés offensives",
                    "Ce que nous voulons attaquer…",
                  ],
                ].map(([key, title, placeholder]) => (
                  <label className={key === "identity" ? `${styles.card} ${styles.fullWidth}` : styles.card} key={key}>
                    <h3>{title}</h3>
                    <textarea
                      value={String(value[key as keyof ScoutBoardValue] || "")}
                      onChange={(e) => onChange({ [key]: e.target.value })}
                      placeholder={placeholder}
                    />
                  </label>
                ))}
              </div>
              <div className={styles.grid}>
                <section className={styles.card}>
                  <h3>Points par match</h3>
                  <div className={styles.scroll}><table>
                    <thead><tr><th>Situation</th><th>MJ</th><th>Marqués</th><th>Encaissés</th></tr></thead>
                    <tbody>{splits.map(row => <tr key={row.label}><th>{row.label}</th><td>{row.games}</td><td>{summaryMark(`points:${row.label}:for`, "Points marqués", fmt(row.forPoints))}</td><td>{summaryMark(`points:${row.label}:against`, "Points encaissés", fmt(row.against))}</td></tr>)}</tbody>
                  </table></div>
                </section>
                <section className={styles.card}>
                  <h3>Forme du moment</h3>
                  {recent.length ? <div className={styles.scroll}><table>
                    <thead><tr><th>Date</th><th>Adversaire</th><th>Lieu</th><th>Score</th><th>Résultat</th></tr></thead>
                    <tbody>{recent.map((match, index) => <tr key={`${match.id}-${index}`}>
                      <td>{match.date.split("-").reverse().join("/")}</td><th>{match.opponent}</th><td>{match.venue}</td>
                      <td>{match.forPoints}–{match.against}</td>
                      <td>{summaryMark(`form:${match.id}:result`, match.opponent, match.outcome === "V" ? "Victoire" : match.outcome === "D" ? "Défaite" : "Nul")}</td>
                    </tr>)}</tbody>
                  </table></div> : <p>Aucun résultat daté disponible.</p>}
                </section>
              </div>
              <section className={styles.card}>
                <h3>Temps forts des matchs scoutés</h3>
                <div className={styles.tabs}>
                  <button type="button" aria-pressed={highlightSide === "attaque"} onClick={() => onChange({ highlightSide: "attaque" })}>Attaque</button>
                  <button type="button" aria-pressed={highlightSide === "defense"} onClick={() => onChange({ highlightSide: "defense" })}>Défense</button>
                </div>
                {!!highlightMatches.length && <details>
                  <summary>Matchs à analyser</summary>
                  <button type="button" onClick={() => onChange({ highlightMatchIds: undefined })}>Tous les matchs</button>
                  {highlightMatches.map(match => {
                    const id = String(match.id);
                    const ids = value.highlightMatchIds ?? highlightMatches.map(item => String(item.id));
                    return <label key={id}><span>
                      <input type="checkbox" checked={ids.includes(id)} onChange={event => onChange({
                        highlightMatchIds: event.target.checked ? [...ids, id] : ids.filter(item => item !== id),
                      })} /> {match.match_date} · {match.opponent || match.opponent_name || "Match scouté"}
                    </span></label>;
                  })}
                </details>}
                {highlights.length ? <>
                  <div className={styles.shotPie}>
                    <div role="img" aria-label="Répartition des possessions par temps fort" style={{ background: `conic-gradient(${slices.length === 1 ? `${colors[0]} 0% 100%` : slices.join(",")})` }} />
                    <p>Part des possessions codées avec un temps fort.</p>
                  </div>
                  <div className={styles.scroll}><table>
                    <thead><tr><th>Temps fort</th><th>Poss.</th><th>Part</th><th>{highlightSide === "attaque" ? "Pts" : "Pts encaissés"}</th><th>Pts / poss.</th></tr></thead>
                    <tbody>{highlights.map((row, index) => <tr key={row.label}>
                      <th><span aria-hidden="true" style={{ color: colors[index % colors.length] }}>● </span>{row.label}</th>
                      <td>{row.possessions}</td><td>{fmt(row.share * 100)} %</td><td>{row.points}</td>
                      <td>{row.ppp.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}</td>
                    </tr>)}</tbody>
                  </table></div>
                </> : <p>Aucune possession avec un temps fort pour cette sélection.</p>}
                <label>Ce qu’on retient
                  <textarea value={value.highlightNotes || ""} onChange={event => onChange({ highlightNotes: event.target.value })} />
                </label>
              </section>
              <section className={styles.card}>
                <h3>Répartition par poste</h3>
                <div className={styles.stats}>
                  {["1", "2", "3", "4", "5"].map((pos) => (
                    <label key={pos}>
                      Poste {pos}
                      {[...new Set(value.depthChart?.[pos] || [])].map((id) => (
                        <button className={styles.depthPlayer}
                          key={id}
                          type="button"
                          onClick={() =>
                            onChange({
                              depthChart: {
                                ...value.depthChart,
                                [pos]: (value.depthChart?.[pos] || []).filter(
                                  (p) => p !== id,
                                ),
                              },
                            })
                          }
                        >
                          {(() => {
                            const photo = cards.find(card => card.playerId === id)?.photo || players.find(player => player.id === id)?.photo;
                            return photo ? <img src={photo} alt="" /> : null;
                          })()}
                          {players.find((p) => p.id === id)
                            ? label(players.find((p) => p.id === id)!)
                            : "Joueur"}{" "}
                          ×
                        </button>
                      ))}
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value)
                            onChange({
                              depthChart: {
                                ...value.depthChart,
                                [pos]: [
                                  ...(value.depthChart?.[pos] || []),
                                  e.target.value,
                                ],
                              },
                            });
                        }}
                      >
                        <option value="">Ajouter un joueur</option>
                        {players
                          .filter(
                            (p) =>
                              !Object.values(value.depthChart || {})
                                .flat()
                                .includes(p.id),
                          )
                          .map((p) => (
                            <option value={p.id} key={p.id}>
                              {label(p)}
                            </option>
                          ))}
                      </select>
                    </label>
                  ))}
                </div>
              </section>
            </>
          )}
          {tab === "players" && (
            <div className={styles.players}>
              {official?.playerRankingsAvailable && <section className={styles.card}>
                <h3>Joueurs dans le Top 5 du championnat</h3>
                {playerTopFive.length ? (
                  <ul className={styles.playerRankList}>
                    {playerTopFive.map(entry => (
                      <li key={`${entry.id}-${entry.metric}`}>
                        <strong>{entry.name}</strong>
                        <span>{entry.rank}{entry.rank === 1 ? "er" : "e"} · {entry.metric} · {fmt(entry.value)} {entry.unit}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p>Aucun joueur de l’équipe dans le Top 5 des statistiques suivies.</p>}
              </section>}
              <section className={styles.card}>
                <p>{printIds.length} joueur(s) sélectionné(s) pour le PDF</p>
                <button type="button" onClick={() => onChange({ printPlayerIds: players.map(player => player.id) })}>Tout sélectionner</button>{" "}
                <button type="button" onClick={() => onChange({ printPlayerIds: [] })}>Tout désélectionner</button>{" "}
                <button type="button" disabled={loading || !importCount} onClick={importLiveStats}>
                  Importer les stats LiveStats
                </button>
                <p role="status">{loading ? "Chargement des matchs scoutés…" : importCount
                  ? `${importCount} joueur(s) avec des statistiques sur les matchs scoutés terminés.`
                  : "Aucune statistique joueur à importer depuis les matchs scoutés."}</p>
                {importedCount > 0 && <p role="status">Statistiques importées pour {importedCount} joueur(s).</p>}
              </section>
              <details className={styles.card}>
                <summary>Bibliothèque d’icônes de profil</summary>
                <div className={styles.iconGrid}>{scoutingProfiles.map(profile => <figure key={profile}>
                  <img src={scoutingProfileIcon(profile)!} alt="" loading="lazy" /><figcaption>{profile}</figcaption>
                </figure>)}</div>
              </details>
              {players.map((player) => {
                const published = official?.players?.find(
                  (row: DataRow) => row.playerId === player.id,
                );
                const p = published
                  ? fillLnbIdentity(player, published)
                  : player;
                const card = cards.find((c) => c.playerId === p.id);
                const officialStats = officialPlayerStats(published);
                const stats = card?.liveStats ?? officialStats ?? liveStats.get(p.id);
                const activeSlot = profilePicker && profilePicker.id === p.id ? profilePicker.slot : null;
                const shotZones = scoutingPlayerShotZones(shotsByPlayer, p);
                const columns = compactPlayerMetrics.map(title => [title, stats?.[title] ?? null] as const);
                return (
                  <article className={`${styles.card} ${styles.playerCard}`} key={p.id}>
                    <header className={styles.playerHeader}>
                    <div className={styles.identity}>
                      {(card?.photo || p.photo) ? (
                        <img src={card?.photo || p.photo} alt="" />
                      ) : (
                        <span>#{p.num || "—"}</span>
                      )}
                      <div>
                        <h3>
                          #{p.num || "—"} {label(p)}
                        </h3>
                        <p>
                          {(card?.taille || p.taille) ? `${card?.taille || p.taille} cm · ` : ""}
                          {p.poste ||
                            p.postePrincipal ||
                            "Poste à renseigner"}{" "}
                          · {card?.mainDominante || p.mainDominante || "Main forte à renseigner"}
                        </p>
                      </div>
                    </div>
                    <button type="button" className={styles.closeOut}
                      aria-label={`Close out de ${label(p)} · ${closeOutColors[card?.closeOut ?? "white"].label}`}
                      onClick={() => patchCard(p.id, { closeOut: nextCloseOut(card?.closeOut) })}>
                      CLOSE OUT
                      <span aria-hidden="true" style={{ background: closeOutColors[card?.closeOut ?? "white"].fill }} />
                    </button>
                    <label className={styles.pdfToggle}>
                      <input type="checkbox" aria-label={`Inclure ${label(p)} dans le PDF`} style={{ width: 16, height: 16 }} checked={printIds.includes(p.id)} onChange={event => onChange({
                        printPlayerIds: event.target.checked ? [...printIds, p.id] : printIds.filter(id => id !== p.id),
                      })} /> <span>Inclure dans le PDF</span>
                    </label>
                    </header>
                    <div className={styles.playerFields}>
                      <div className={styles.photoField}><label className={styles.photoButton}>Modifier la photo
                        <input type="file" accept="image/*" onChange={async event => {
                          const input = event.currentTarget;
                          const file = input.files?.[0];
                          input.value = "";
                          if (!file) return;
                          try {
                            const photo = await scoutingPhoto(file);
                            patchCard(p.id, { photo });
                          } catch {
                            setPhotoError(p.id);
                          }
                        }} />
                      </label>
                        {photoError === p.id && <small role="alert">Impossible de lire cette image.</small>}
                        {card?.photo && <button type="button" onClick={() => patchCard(p.id, { photo: undefined })}>Retirer la photo ajoutée</button>}
                      </div>
                      <label>Taille (cm)
                        <input type="number" min={90} max={260} value={card?.taille ?? p.taille ?? ""} onChange={event => patchCard(p.id, { taille: event.target.value })} />
                      </label>
                      <label>Main forte
                        <select value={card?.mainDominante ?? p.mainDominante ?? ""} onChange={event => patchCard(p.id, { mainDominante: event.target.value })}>
                          <option value="">À renseigner</option><option>Droite</option><option>Gauche</option><option>Ambidextre</option>
                        </select>
                      </label>
                    </div>
                    <details>
                      <summary>Choisir les statistiques de ce joueur dans le PDF</summary>
                      <div className={styles.pdfStatsChoices}>
                        {compactPlayerMetrics.map(key => <label key={key}><input type="checkbox" checked={!card?.hiddenPdfStats?.includes(key)}
                          onChange={event => patchCard(p.id, { hiddenPdfStats: toggleHidden(card?.hiddenPdfStats, key, event.target.checked) })} /> {key}</label>)}
                        <label><input type="checkbox" checked={!card?.hidePdfShotChart}
                          onChange={event => patchCard(p.id, { hidePdfShotChart: !event.target.checked })} /> Répartition des tirs</label>
                      </div>
                    </details>
                    <details>
                      <summary>Carte de tirs (shot chart)</summary>
                      <div className={styles.pdfStatsChoices}>
                        <label><input type="checkbox" checked={card?.printShotMap === true}
                          onChange={event => patchCard(p.id, { printShotMap: event.target.checked })} /> Inclure la carte de tirs dans le PDF</label>
                        <label className={styles.photoButton}>Ajouter une carte externe
                          <input type="file" accept="image/*" onChange={async event => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (!file) return;
                            setShotMapError("");
                            try {
                              const image = await scoutingPhoto(file, 1000);
                              patchCard(p.id, { shotMapImage: image, printShotMap: true });
                            } catch { setShotMapError(p.id); }
                          }} />
                        </label>
                        {card?.shotMapImage && <button type="button" onClick={() => patchCard(p.id, { shotMapImage: undefined })}>Retirer la carte externe</button>}
                      </div>
                      {shotMapError === p.id && <p role="alert">Impossible de charger cette image.</p>}
                      {card?.shotMapImage ? <img className={styles.shotMapPreview} src={card.shotMapImage} alt={`Carte de tirs de ${label(p)} · source externe`} />
                      : shotZones.length ? <>
                        <svg className={styles.shotMapPreview} viewBox={`0 0 ${COURT_W} ${COURT_H}`} role="group" aria-label={`Carte de tirs de ${label(p)}`}>
                          <image href={SCOUTING_SHOT_COURT} width={COURT_W} height={COURT_H} />
                          {shotZones.map(({ zone, made, attempts }) => {
                            const color = card?.shotZoneColors?.[zone.id];
                            const percent = scoutingShotPercentage(made, attempts);
                            const changeColor = () => {
                              const colors = { ...card?.shotZoneColors };
                              const next = nextScoutEmphasis(color);
                              if (next === "neutral") delete colors[zone.id];
                              else colors[zone.id] = next;
                              patchCard(p.id, { shotZoneColors: colors });
                            };
                            return <g key={zone.id} role="button" tabIndex={0} style={{ cursor: "pointer" }}
                              aria-label={`${zone.label} · ${percent} · ${color === "green" ? "vert" : color === "red" ? "rouge" : "sans couleur"}`}
                              onClick={changeColor} onKeyDown={event => {
                                if (event.key === "Enter" || event.key === " ") { event.preventDefault(); changeColor(); }
                              }}>
                              <path d={zone.d} fill={color ? scoutingShotZoneColors[color] : "transparent"} fillOpacity={color ? .24 : 1} />
                              <title>{zone.label} · {made}/{attempts} · {percent}</title>
                              <rect x={zone.px - 60} y={zone.py - 25} width={120} height={50} rx={16} fill={color ? scoutingShotZoneColors[color] : "#fff"} />
                              <text x={zone.px} y={zone.py + 12} textAnchor="middle" fill={color ? "white" : "#28191d"} fontSize={35} fontWeight={700}>{percent}</text>
                            </g>;
                          })}
                        </svg>
                        <div className={styles.pdfStatsChoices}>
                          {shotZones.map(({ zone, made, attempts }) => <label key={zone.id}>
                            {zone.label} · {scoutingShotPercentage(made, attempts)} ({made}/{attempts})
                            <select aria-label={`Couleur · ${zone.label}`} value={card?.shotZoneColors?.[zone.id] ?? ""}
                              onChange={event => {
                                const colors = { ...card?.shotZoneColors };
                                const color = event.target.value;
                                if (color === "green" || color === "red") colors[zone.id] = color;
                                else delete colors[zone.id];
                                patchCard(p.id, { shotZoneColors: colors });
                              }}>
                              <option value="">Sans couleur</option><option value="green">Vert</option><option value="red">Rouge</option>
                            </select>
                          </label>)}
                        </div>
                      </> : <p className={styles.note}>Aucun tir localisé disponible. Tu peux ajouter une carte provenant d’une source externe.</p>}
                    </details>
                    <ShotPie two={stats?.["2T"]} three={stats?.["3T"]} />
                    {stats && <p className={styles.note}>{card?.liveStats ? "LiveStats · stats importées" : officialStats ? "LNB · saison" : "LiveStats · matchs scoutés"}</p>}
                    <div className={styles.scroll}>
                      <table>
                        <thead>
                          <tr>
                            {columns.map(([title]) => (
                              <th key={String(title)}>{title}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            {columns.map(([title, n]) => (
                              <td key={title}>
                                <button type="button" className={styles.statMark} data-color={card?.statColors?.[title]}
                                  aria-label={`${title} ${fmt(n)} · couleur ${card?.statColors?.[title] === "green" ? "verte" : card?.statColors?.[title] === "red" ? "rouge" : "neutre"}`}
                                  title="Cliquer pour passer de neutre à vert, puis rouge"
                                  onClick={() => patchCard(p.id, { statColors: { ...card?.statColors,
                                    [title]: !card?.statColors?.[title] ? "green" : card.statColors[title] === "green" ? "red" : undefined,
                                  } })}>{fmt(n)}</button>
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <div className={styles.grid}>
                      <div className={styles.profilePanel}>
                        <strong>Profils du joueur</strong>
                        <div className={styles.profileSlots}>
                          {(["profile", "profile2"] as const).map((slot, index) => {
                            const profile = scoutingProfileLabel(card?.[slot]);
                            const icon = scoutingProfileIcon(profile);
                            const opened = activeSlot === slot;
                            return <button key={slot} type="button" aria-expanded={opened}
                              onClick={() => setProfilePicker(opened ? null : { id: p.id, slot })}>
                              {icon && <img src={icon} alt="" />}
                              {profile || (index === 0 ? "Choisir le profil" : "Ajouter un second profil")}
                            </button>;
                          })}
                        </div>
                        {activeSlot && <fieldset className={styles.profileLibrary}>
                          <legend>{activeSlot === "profile" ? "Icônes · profil principal" : "Icônes · second profil"}</legend>
                          <div className={styles.iconGrid}>
                            {scoutingProfiles.map(profile => <button key={profile} type="button"
                              aria-pressed={scoutingProfileLabel(card?.[activeSlot]) === profile}
                              disabled={scoutingProfileLabel(card?.[activeSlot === "profile" ? "profile2" : "profile"]) === profile}
                              onClick={() => { patchCard(p.id, { [activeSlot]: profile }); setProfilePicker(null); }}>
                              <img src={scoutingProfileIcon(profile)!} alt="" loading="lazy" /><span>{profile}</span>
                            </button>)}
                          </div>
                          <button type="button" onClick={() => { patchCard(p.id, { [activeSlot]: "" }); setProfilePicker(null); }}>Retirer ce profil</button>
                        </fieldset>}
                      </div>
                    </div>
                    <div className={styles.playerNotesGrid}>
                      {scoutingPlayerNoteFields.map(({ key, label, legacy }) => (
                        <label key={key}>{label}
                          <textarea rows={3} value={card?.[key] ?? (legacy ? card?.[legacy] : "") ?? ""}
                            onChange={event => patchCard(p.id, { [key]: event.target.value })} />
                        </label>
                      ))}
                    </div>
                  </article>
                );
              })}
              {!players.length && (
                <p>
                  L’effectif de cette équipe est vide. Ajoute ou importe ses
                  joueurs dans la fiche équipe.
                </p>
              )}
            </div>
          )}
          {tab === "plays" && (
            <section className={styles.card}>
              <div className={styles.header}>
                <h3>Formes de jeu adverses</h3>
                <button onClick={onAddSystem}>
                  ＋ Ajouter ou dessiner un système
                </button>
              </div>
              <label>
                Terrains par ligne dans le PDF
                <select
                  value={scoutingCourtsPerRow(value.topPlaysCourtsPerRow)}
                  onChange={event => onChange({ topPlaysCourtsPerRow: scoutingCourtsPerRow(Number(event.target.value)) })}
                >
                  {SCOUTING_COURTS_PER_ROW.map(count => <option key={count} value={count}>{count}</option>)}
                </select>
              </label>
              {drawingNotice && <p role="status">{drawingNotice}</p>}
              <div className={styles.plays}>
                {systems.map((s) => (
                  <article key={s.id}>
                    <div className={styles.header}><h4>{s.title}</h4>
                      <button type="button" onClick={() => {
                        if (window.confirm(`Retirer « ${s.title} » de ce scouting ?`)) onRemoveSystem(s.id);
                      }}>Retirer ce play</button>
                    </div>
                    <label>Notre réponse à ce système
                      <textarea value={value.playNotes?.[s.id] || ""} onChange={event => onChange({
                        playNotes: { ...value.playNotes, [s.id]: event.target.value },
                      })} />
                    </label>
                    {(s.schemaImages?.length ? s.schemaImages : [s.schemaImage])
                      .filter(Boolean)
                      .map((src: string, i: number) => {
                        const drawing = value.editedPlayDrawings?.[s.id]?.[i];
                        return <div key={i}>
                          <ScoutingDefenseOverlay src={drawing?.image || src} title={`${s.title} · phase ${i + 1}`}
                            previewOnly value={value.defenseBySystem?.[s.id]?.[i]}
                            onChange={phase => onChange({
                              defenseBySystem: { ...value.defenseBySystem, [s.id]: { ...value.defenseBySystem?.[s.id], [i]: phase } },
                            })} />
                          {drawing && <label className={styles.possessionExport}><input type="checkbox" checked={drawing.includeInPdf !== false}
                            onChange={event => onInsertDrawing(s.id, i, { ...drawing, includeInPdf: event.target.checked })} /> Inclure ce dessin dans le PDF</label>}
                          <button type="button" onClick={() => openScoutingDrawing(s, i, src)}>Ouvrir dans Dessin ↗</button>
                        </div>;
                      })}
                  </article>
                ))}
              </div>
              {!systems.length && (
                <p>
                  Ajoute les systèmes depuis ton playbook, la bibliothèque ou
                  l’outil dessin.
                </p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
