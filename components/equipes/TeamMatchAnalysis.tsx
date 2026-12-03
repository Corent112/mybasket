"use client";
import { useEffect, useMemo, useState } from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
} from "recharts";
import { createClient } from "@/lib/supabase/client";
import { loadMatchAnalysis } from "@/lib/analytics/load-matches";
import {
  boxOf,
  addBoxes,
  indicators,
  ratio,
  numeric,
  sumKnown,
  automaticInsights,
  opponentBoxOf,
  type DataRow,
  type Box,
} from "@/lib/analytics/matches";
import { playerMatchCategoryOf } from "@/lib/player-match-stats";
import ShotChart from "@/components/prise-stats-pro/ShotChart";
import MatchTrackers, { type TrackerMetric } from "./MatchTrackers";
import PostMatchSummary from "./PostMatchSummary";
import styles from "./TeamMatchAnalysis.module.css";

const fmt = (n: number | null, decimals = 1) =>
  n == null
    ? "—"
    : n.toLocaleString("fr-FR", { maximumFractionDigits: decimals });
const keyMetrics: TrackerMetric[] = [
  { key: "possessions", label: "Possessions" },
  { key: "ortg", label: "Rendement offensif" },
  { key: "orb", label: "% rebonds offensifs", unit: " %" },
  { key: "drtg", label: "Rendement défensif" },
  { key: "opponentOrb", label: "Rebonds offensifs adverses" },
  { key: "drb", label: "% rebonds défensifs", unit: " %" },
  { key: "assists", label: "% passes décisives", unit: " %" },
  { key: "tov", label: "% ballons perdus", unit: " %" },
  { key: "twoRate", label: "Part des tirs à 2 pts", unit: " %" },
  { key: "threeRate", label: "Part des tirs à 3 pts", unit: " %" },
  { key: "fastPoints", label: "Points en jeu rapide · attaque" },
  { key: "fastAgainst", label: "Points en jeu rapide · encaissés" },
];
const trackerMetrics = [...keyMetrics,
  { key: "foulsDrawn", label: "Fautes provoquées" },
  { key: "pts", label: "Points marqués" },
  { key: "against", label: "Points encaissés" },
  { key: "twoPct", label: "Réussite à 2 pts", unit: " %" },
  { key: "threePct", label: "Réussite à 3 pts", unit: " %" },
];

function rapidPoints(actions: DataRow[], context: "attaque" | "defense") {
  const relevant = actions.filter(a => a.context === context && a.temps_fort);
  if (!relevant.length) return null;
  return relevant.filter(a => ["jeu_rapide", "fast_break", "fast-break"].includes(a.temps_fort))
    .reduce((sum, a) => {
      const field = a.action_type === "tir" && a.shot_result === "made"
        ? a.shot_type === "3PTS" ? 3 : a.shot_type === "2PTS" ? 2 : 0
        : 0;
      const freeThrows = a.shot_type === "LF" || a.action_type === (context === "attaque" ? "faute-provoquee" : "faute-commise") || field > 0
        ? numeric(a.ft_made) ?? 0 : 0;
      return sum + field + freeThrows;
    }, 0);
}

function trackedValues(box: Box, opponent: Box, rows: DataRow[], actions: DataRow[]) {
  const values = indicators(box, opponent);
  const opponentOrbRate = indicators(opponent, box).orb;
  return {
    ...values, opponentOrb: opponent.off_reb, drb: opponentOrbRate == null ? null : 100 - opponentOrbRate,
    twoRate: ratio(box.p2a, values.fga, 100),
    fastPoints: rapidPoints(actions, "attaque"), fastAgainst: rapidPoints(actions, "defense"),
    foulsDrawn: sumKnown(rows.filter(row => row.present !== false), "fpf"),
    pts: box.pts, against: opponent.pts,
    twoPct: ratio(box.p2m, box.p2a, 100), threePct: ratio(box.p3m, box.p3a, 100),
  };
}
type AnalysisProps = { teamId: string; teamName?: string; overviewOnly?: boolean };
export default function TeamMatchAnalysis(props: AnalysisProps) {
  return <MatchAnalysis key={props.teamId} {...props} />;
}
function MatchAnalysis({ teamId, teamName = "Équipe", overviewOnly = false }: AnalysisProps) {
  const [data, setData] = useState<{
    matches: DataRow[];
    rows: DataRow[];
    actions: DataRow[];
  }>({ matches: [], rows: [], actions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("all");
  const [matchId, setMatchId] = useState("all");
  const [metric, setMetric] = useState("net");
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    let live = true;
    loadMatchAnalysis(createClient(), teamId)
      .then((result) => {
        if (live) setData(result);
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [teamId]);
  const selected = useMemo(
    () =>
      data.matches.filter(
        (m) =>
          (category === "all" || playerMatchCategoryOf(m) === category) &&
          (matchId === "all" || m.id === matchId),
      ),
    [data.matches, category, matchId],
  );
  const selectedIds = new Set(selected.map((m) => m.id));
  const rows = data.rows.filter((r) => selectedIds.has(r.match_id));
  const eligible = rows.filter((r) => r.present !== false);
  const populated = new Set(eligible.map((r) => r.match_id));
  const covered = selected.filter((m) => populated.has(m.id));
  const totals = {
    ...boxOf(rows),
    pts: sumKnown(covered, "us_score") ?? boxOf(rows).pts,
  };
  const opponents = addBoxes(
    covered.map((m) => opponentBoxOf(m, data.actions)),
  );
  const selectedActions = data.actions.filter(a => selectedIds.has(a.match_id));
  const values = trackedValues(totals, opponents, rows, selectedActions);
  const primaryValues: Record<string, number | null> = { ...values };
  for (const key of ["possessions", "opponentOrb", "fastPoints", "fastAgainst"] as const) {
    const sampled = selected.map(match => {
      const matchRows = rows.filter(row => row.match_id === match.id);
      const matchActions = selectedActions.filter(action => action.match_id === match.id);
      return trackedValues(boxOf(matchRows), opponentBoxOf(match, matchActions), matchRows, matchActions)[key];
    }).filter((value): value is number => value != null);
    primaryValues[key] = sampled.length ? sampled.reduce((sum, value) => sum + value, 0) / sampled.length : null;
  }
  const trackerMatches = data.matches
    .filter(match => category === "all" || playerMatchCategoryOf(match) === category)
    .map(match => {
      const matchRows = data.rows.filter(row => row.match_id === match.id);
      const matchActions = data.actions.filter(action => action.match_id === match.id);
      const opponent = { ...opponentBoxOf(match, matchActions), pts: numeric(match.them_score) };
      return { id: String(match.id), label: `${match.opponent || "Match"} · ${match.match_date || ""}`,
        values: trackedValues({ ...boxOf(matchRows), pts: numeric(match.us_score) }, opponent, matchRows, matchActions) };
    });
  const defense = indicators(opponents, totals);
  const periods = [1, 2, 3, 4].map((q) => {
    const scores = selected
      .map((m) => m.per_q?.[q])
      .filter((p) => numeric(p?.us) != null && numeric(p?.them) != null);
    return {
      name: `Q${q}`,
      Écart: scores.length
        ? scores.reduce((s, p) => s + Number(p.us) - Number(p.them), 0) /
          scores.length
        : null,
      games: scores.length,
    };
  });
  const close = selected.filter(
    (m) =>
      numeric(m.us_score) != null &&
      numeric(m.them_score) != null &&
      Math.abs(Number(m.us_score) - Number(m.them_score)) <= 5,
  );
  const closeWins = close.filter(
    (m) => Number(m.us_score) > Number(m.them_score),
  ).length;
  const scored = selected.filter(
    (m) => numeric(m.us_score) != null && numeric(m.them_score) != null,
  );
  const wins = scored.filter(
    (m) => Number(m.us_score) > Number(m.them_score),
  ).length;
  const evolution = selected.map((m) => {
    const b = boxOf(data.rows.filter((r) => r.match_id === m.id));
    const metrics = indicators(
      { ...b, pts: numeric(m.us_score) ?? b.pts },
      opponentBoxOf(m, data.actions),
    );
    return { name: m.opponent || m.match_date, ...metrics };
  });
  const shots = data.actions
    .filter(
      (a) =>
        selectedIds.has(a.match_id) &&
        a.context !== "defense" &&
        a.action_type === "tir" &&
        a.shot_type !== "LF",
    )
    .map((a) => ({
      shotZoneId: a.shot_zone_id,
      shotResult: a.shot_result,
      shotType: a.shot_type,
      courtX: a.court_x,
      courtY: a.court_y,
    }));
  const coverage = populated.size;
  const factors = [
    ["Adresse effective · eFG %", values.efg, defense.efg, "%"],
    ["Ballons perdus · TOV %", values.tov, defense.tov, "%"],
    ["Rebond offensif · ORB %", values.orb, defense.orb, "%"],
    ["LF tentés / tir", values.ftr, defense.ftr, ""],
  ] as const;
  const points = [
    {
      label: "2 PTS",
      value: totals.p2m == null ? null : totals.p2m * 2,
      color: "#6b1a2c",
    },
    {
      label: "3 PTS",
      value: totals.p3m == null ? null : totals.p3m * 3,
      color: "#d4a24c",
    },
    { label: "LF", value: totals.ftm, color: "#b9a8ad" },
  ];
  const pointsTotal = points.every((p) => p.value != null)
    ? points.reduce((s, p) => s + p.value!, 0)
    : null;
  async function pdf(mode: "average" | "matches") {
    setExporting(true);
    try {
      const { exportMatchAnalysisPdf } =
        await import("@/lib/analytics/export-match-pdf");
      await exportMatchAnalysisPdf({
        name: teamName,
        matches: selected,
        rows,
        actions: data.actions,
        mode,
      });
    } catch {
      setError("Export PDF indisponible. Réessaie.");
    } finally {
      setExporting(false);
    }
  }

  const keyStats = (
    <div className={styles.kpis}>
            {keyMetrics.map(item => (
              <article key={item.key}>
                <b>{item.label}</b>
                <strong>{fmt(primaryValues[item.key])}{primaryValues[item.key] != null && item.unit}</strong>
              </article>
            ))}
          </div>
  );
  if (loading) return <p role="status">Chargement de l’analyse des matchs…</p>;
  if (error && !data.matches.length) return <p role="alert">{error}</p>;
  if (overviewOnly) return selected.length ? <section className={styles.root}><h2>Indicateurs clés · matchs codés</h2>{keyStats}</section> : null;
  return (
    <section className={styles.root}>
      <header className={styles.header}>
        <div>
          <small>ÉQUIPE · APRÈS-MATCH</small>
          <h2>Analyse des matchs</h2>
          <p>
            {scored.length} matchs · {wins} V – {scored.length - wins} D
          </p>
        </div>
        <div className={styles.controls}>
          <select
            aria-label="Compétition"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setMatchId("all");
            }}
          >
            <option value="all">Toutes les compétitions</option>
            <option value="championship">Championnat</option>
            <option value="cup">Coupe</option>
            <option value="friendly">Amical</option>
          </select>
          <select
            aria-label="Match à analyser"
            value={matchId}
            onChange={(e) => setMatchId(e.target.value)}
          >
            <option value="all">Moyennes · tous les matchs</option>
            {data.matches
              .filter(
                (m) =>
                  category === "all" || playerMatchCategoryOf(m) === category,
              )
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {String(m.match_date || "").slice(0, 10)} · {m.opponent}
                </option>
              ))}
          </select>
          <button
            disabled={exporting || !selected.length}
            onClick={() => void pdf("average")}
          >
            PDF moyennes
          </button>
          <button
            disabled={exporting || !selected.length}
            onClick={() => void pdf("matches")}
          >
            PDF par match
          </button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      {!selected.length ? (
        <p>Aucun match terminé dans cette sélection.</p>
      ) : (
        <>
          <p className={styles.note}>
            {coverage}/{selected.length} matchs avec statistiques joueurs. Les
            possessions sont estimées. Les indicateurs défensifs sont calculés
            lorsque les points des actions codées correspondent au score
            adverse.
          </p>
          {keyStats}
          <MatchTrackers teamId={teamId} matchId={matchId} metrics={trackerMetrics} matches={trackerMatches} />
          <article className={styles.card}>
            <h3>Statistiques match par match</h3>
            <div className={styles.scroll}>
              <table>
                <thead>
                  <tr>
                    {[
                      "Date",
                      "Adversaire",
                      "Score",
                      "2R/T",
                      "3R/T",
                      "LFR/T",
                      "RO",
                      "RD",
                      "PD",
                      "BP",
                      "eFG %",
                      "TS %",
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {selected.map((m) => {
                    const b = boxOf(
                      data.rows.filter((r) => r.match_id === m.id),
                    );
                    const v = indicators(b);
                    return (
                      <tr key={m.id}>
                        <td>{String(m.match_date || "").slice(0, 10)}</td>
                        <td>
                          <button onClick={() => setMatchId(m.id)}>
                            {m.opponent}
                          </button>
                        </td>
                        <td>
                          {fmt(numeric(m.us_score), 0)}–
                          {fmt(numeric(m.them_score), 0)}
                        </td>
                        <td>
                          {fmt(b.p2m)}/{fmt(b.p2a)}
                        </td>
                        <td>
                          {fmt(b.p3m)}/{fmt(b.p3a)}
                        </td>
                        <td>
                          {fmt(b.ftm)}/{fmt(b.fta)}
                        </td>
                        {[
                          b.off_reb,
                          b.def_reb,
                          b.ast,
                          b.turnovers,
                          v.efg,
                          v.ts,
                        ].map((value, i) => (
                          <td key={i}>{fmt(value)}</td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </article>
          <div className={styles.grid}>
            <article className={styles.card}>
              <h3>Les quatre facteurs</h3>
              <table>
                <thead>
                  <tr>
                    <th>Indicateur</th>
                    <th>Attaque</th>
                    <th>Défense</th>
                  </tr>
                </thead>
                <tbody>
                  {factors.map(([label, value, opp, unit]) => (
                    <tr key={label}>
                      <td>{label}</td>
                      <td>
                        {fmt(value)}
                        {value != null ? unit : ""}
                        <meter
                          min={0}
                          max={unit === "%" ? 100 : 1}
                          value={value ?? 0}
                        />
                      </td>
                      <td>
                        {fmt(opp)}
                        {opp != null ? unit : ""}
                        <meter
                          min={0}
                          max={unit === "%" ? 100 : 1}
                          value={opp ?? 0}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </article>
            <article className={styles.card}>
              <h3>Profil de jeu</h3>
              <div className={styles.distribution}>
                {points.map((p) => (
                  <div
                    key={p.label}
                    style={{
                      background: p.color,
                      flex: p.value && pointsTotal ? p.value / pointsTotal : 1,
                    }}
                  >
                    {p.label} · {fmt(ratio(p.value, pointsTotal, 100), 0)} %
                  </div>
                ))}
              </div>
              <dl>
                {[
                  ["Tirs à 3 points", values.threeRate, "%"],
                  ["Paniers assistés", values.assists, "%"],
                  ["PD / BP", values.astTo, ""],
                  ["Points / tir", values.pointsPerShot, ""],
                  [
                    "Matchs serrés (≤ 5 pts)",
                    close.length ? closeWins : null,
                    close.length ? ` V / ${close.length} matchs` : "",
                  ],
                ].map(([l, v, u]) => (
                  <div key={String(l)}>
                    <dt>{l}</dt>
                    <dd>
                      {fmt(v as number | null)}
                      {v != null ? u : ""}
                    </dd>
                  </div>
                ))}
              </dl>
            </article>
            <article className={styles.card}>
              <h3>Évolution match par match</h3>
              <select
                value={metric}
                aria-label="Indicateur de la courbe"
                onChange={(e) => setMetric(e.target.value)}
              >
                {[
                  ["net", "Net rating"],
                  ["ortg", "Off. rating"],
                  ["drtg", "Déf. rating"],
                  ["possessions", "Rythme"],
                  ["ts", "TS %"],
                ].map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <div className={styles.chart}>
                <ResponsiveContainer>
                  <LineChart data={evolution}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Line
                      dataKey={metric}
                      stroke="#6b1a2c"
                      strokeWidth={3}
                      connectNulls={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </article>
            <article className={styles.card}>
              <h3>Écart moyen par période</h3>
              <div className={styles.chart}>
                <ResponsiveContainer>
                  <BarChart data={periods}>
                    <XAxis dataKey="name" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="Écart" fill="#6b1a2c" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className={styles.note}>
                Points marqués − encaissés. Seules les périodes renseignées sont
                incluses.
              </p>
            </article>
            <article className={styles.card}>
              <h3>Scores comparés</h3>
              <div className={styles.chart}>
                <ResponsiveContainer>
                  <BarChart
                    data={scored.map((m) => ({
                      name: m.opponent,
                      Marqués: Number(m.us_score),
                      Encaissés: Number(m.them_score),
                    }))}
                  >
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="Marqués" fill="#6b1a2c" />
                    <Bar dataKey="Encaissés" fill="#d4a24c" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>
            <article className={styles.card}>
              <h3>Adresse par zone</h3>
              {shots.length ? (
                <ShotChart shots={shots} mode="analysis" />
              ) : (
                <p>Les matchs sélectionnés n’ont pas de tirs localisés.</p>
              )}
            </article>
            <article className={styles.card}>
              <h3>Résumé après-match</h3>
              {selected.length === 1 ? (
                <PostMatchSummary matchId={selected[0].id} />
              ) : (
                <ul>
                  {automaticInsights(totals, opponents).map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              )}
            </article>
          </div>
        </>
      )}
    </section>
  );
}
