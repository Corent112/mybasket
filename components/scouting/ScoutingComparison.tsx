"use client";

import { useState } from "react";
import {
  formatRating, groups, playerName, positionLabel, primaryPosition, radarPoint, ratingValue,
  scoutingRadar, secondaryPositions, type Player,
} from "@/lib/scouting-player";
import styles from "./PlayerScouting.module.css";

const colors = ["#6b1a2c", "#086b70"] as const;

export default function ScoutingComparison({ cards }: { cards: { key: string; player: Player }[] }) {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const choices = [...cards].sort((a, b) => playerName(a.player).localeCompare(playerName(b.player), "fr"));
  const selected = [cards.find(card => card.key === first), cards.find(card => card.key === second)];
  const axes = selected.map(card => card ? scoutingRadar(card.player.fields) : []);
  const labels = scoutingRadar({}).map(axis => axis.label);

  function scoreRow(label: string, a: number | null, b: number | null, key: string) {
    return <tr key={key}><th scope="row">{label}</th>
      {[a, b].map((score, index) => <td key={index} data-leads={a !== null && b !== null && a !== b && score === Math.max(a, b)}
        style={{color: colors[index]}}>{score === null ? <span className={styles.help}>Non évalué</span> : formatRating(score)}</td>)}
    </tr>;
  }

  function positionRow(label: string, value: (player: Player) => string) {
    return <tr><th scope="row">{label}</th>
      {selected.map((card, index) => {
        const post = card ? value(card.player) : "";
        return <td key={index} style={{ color: colors[index] }}>{post || <span className={styles.help}>Non renseigné</span>}</td>;
      })}
    </tr>;
  }

  return <section className={styles.comparison}>
    <h3>Comparer deux joueurs</h3>
    <div className={styles.grid}>{[first, second].map((value, index) => {
      const current = selected[index]?.player;
      return <div key={index} className={styles.compareChoice} style={{ borderInlineStartColor: colors[index] }}>
        <label>Joueur {index + 1}<select value={selected[index] ? value : ""} onChange={event => {
          (index === 0 ? setFirst : setSecond)(event.target.value);
        }}>
          <option value="">Sélectionner un joueur</option>
          {choices.map(({ key, player }) => <option key={key} value={key} disabled={key === (index === 0 ? second : first)}>
            {[playerName(player), player.fields.naissance?.slice(0, 4), player.fields.club].filter(Boolean).join(" · ")}
          </option>)}
        </select></label>
        {current && <div className={styles.compareIdentity}>
          {current.photo && <img src={current.photo} alt="" />}
          <div><strong>{playerName(current)}</strong>
            <p>{[positionLabel(primaryPosition(current)), current.fields.naissance?.slice(0, 4), current.fields.club].filter(Boolean).join(" · ")}</p>
          </div>
        </div>}
      </div>;
    })}</div>
    {!selected[0] || !selected[1] ? <p className={styles.help}>
      {cards.length < 2 ? "Il faut au moins deux fiches joueurs pour lancer une comparaison." : "Sélectionne deux joueurs pour afficher la comparaison."}
    </p> : <>
      <table className={styles.compareScores}>
        <caption>Niveau, potentiel et postes</caption>
        <thead><tr><th scope="col">Critère</th>{selected.map((card, index) =>
          <th key={index} scope="col" style={{color: colors[index]}}>{card && playerName(card.player)}</th>)}</tr></thead>
        <tbody>
          {scoreRow("Niveau actuel / 5", ratingValue(selected[0].player.fields.niveau), ratingValue(selected[1].player.fields.niveau), "current")}
          {scoreRow("Potentiel à long terme (2–3 ans) / 5", ratingValue(selected[0].player.fields.potentiel),
            ratingValue(selected[1].player.fields.potentiel), "potential")}
          {positionRow("Poste principal", player => positionLabel(primaryPosition(player)))}
          {positionRow("Postes secondaires", player => secondaryPositions(player).map(positionLabel).filter(Boolean).join(" · "))}
        </tbody>
      </table>
      <div className={styles.compareChart}>
        <h4>Radars superposés</h4>
        {!axes.some(series => series.some(axis => axis.score !== null)) && <p className={styles.help}>Aucune note renseignée pour ces deux joueurs.</p>}
        <svg viewBox="0 0 350 220" className={styles.radarChart} role="img" aria-label="Radar comparatif sur cinq. Les valeurs sont détaillées dans le tableau.">
          {[1, 2, 3, 4, 5].map(level => <polygon key={level} fill="none" stroke="#dacfd2"
            points={labels.map((_, index) => {const p = radarPoint(index, level);return `${p.x},${p.y}`;}).join(" ")}/>)}
          {labels.map((label, index) => {
            const edge = radarPoint(index, 5);
            const caption = radarPoint(index, 5.7);
            return <g key={label}>
              <line x1={175} y1={112} x2={edge.x} y2={edge.y} stroke="#dacfd2"/>
              <text x={caption.x} y={caption.y} textAnchor="middle" dominantBaseline="middle">{label}</text>
            </g>;
          })}
          {[1,2,3,4,5].map(level => <text key={level} x={180} y={radarPoint(0, level).y + 3} className={styles.radarTick}>{level}</text>)}
          {axes.map((series, index) => {
            const points = series.map(({ score }, i) => score === null ? null : radarPoint(i, score));
            const color = colors[index];
            const dash = index ? "5 3" : undefined;
            return <g key={index}>
              {points.every(Boolean) ? <polygon points={points.map(p => p && `${p.x},${p.y}`).join(" ")}
                fill={color} fillOpacity=".12" stroke={color} strokeDasharray={dash} strokeWidth="2"/>
                : points.map((point, i) => {
                  const next = points[(i + 1) % points.length];
                  return point && next ? <line key={i} x1={point.x} y1={point.y} x2={next.x} y2={next.y}
                    stroke={color} strokeWidth="2" strokeDasharray={dash}/> : null;
                })}
              {points.map((point, i) => point && <circle key={i} cx={point.x} cy={point.y} r={index ? 3 : 4} fill={color} stroke="#fff"/>)}
            </g>;
          })}
        </svg>
        <div className={styles.compareLegend}>{selected.map((card, index) => <span key={index} style={{color: colors[index]}}>
          <i data-dashed={index === 1} aria-hidden="true"/>{card && playerName(card.player)}
        </span>)}</div>
      </div>
      <table className={styles.compareScores}>
        <caption>Comparaison des notes sur 5</caption>
        <thead><tr><th scope="col">Critère</th>{selected.map((card, index) => <th key={index} scope="col" style={{color: colors[index]}}>{card && playerName(card.player)}</th>)}</tr></thead>
        <tbody>
          <tr className={styles.compareGroup}><th scope="rowgroup" colSpan={3}>Moyennes par catégorie</th></tr>
          {labels.slice(0, groups.length).map((label, index) => scoreRow(label, axes[0][index].score, axes[1][index].score, label))}
        </tbody>
        {groups.map(([group, title, labels]) => <tbody key={group}>
          <tr className={styles.compareGroup}><th scope="rowgroup" colSpan={3}>{title}</th></tr>
          {labels.map((label, index) => scoreRow(label,
            ratingValue(selected[0]?.player.fields[group + index]), ratingValue(selected[1]?.player.fields[group + index]), group + index))}
        </tbody>)}
      </table>
    </>}
  </section>;
}
