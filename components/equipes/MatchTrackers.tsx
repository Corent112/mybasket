"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type TrackerMetric = { key: string; label: string; unit?: string };
type TrackerMatch = { id: string; label: string; values: Record<string, number | null> };
type Rule = { metric: string; operator: "gte" | "lte"; target: number };

const format = (value: number) => value.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

export default function MatchTrackers({ teamId, matchId, metrics, matches }: {
  teamId: string; matchId: string; metrics: TrackerMetric[]; matches: TrackerMatch[];
}) {
  const [storageKey, setStorageKey] = useState("");
  const [rules, setRules] = useState<Record<string, Rule[]>>({});
  const [metric, setMetric] = useState(metrics[0]?.key ?? "");
  const [operator, setOperator] = useState<Rule["operator"]>("gte");
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function loadRules() {
      const { data } = await createClient().auth.getUser();
      if (!active || !data.user) return;
      const key = `mybasket:trackers:${data.user.id}:${teamId}`;
      try {
        setRules(JSON.parse(localStorage.getItem(key) || "{}"));
        setStorageKey(key);
      } catch {
        setError("Impossible de lire les trackers sur cet appareil.");
      }
    }
    void loadRules();
    return () => { active = false; };
  }, [teamId]);

  function update(match: string, next: Rule[]) {
    const updated = { ...rules, [match]: next };
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
      setRules(updated);
      setError("");
    } catch {
      setError("Impossible d’enregistrer les trackers sur cet appareil.");
    }
  }

  const current = matches.find(match => match.id === matchId);
  const columns = metrics.filter(m => matches.some(match => rules[match.id]?.some(rule => rule.metric === m.key)));

  function evaluate(match: TrackerMatch, rule: Rule) {
    const value = match.values[rule.metric];
    return typeof value === "number" && Number.isFinite(value)
      ? { value, reached: rule.operator === "gte" ? value >= rule.target : value <= rule.target }
      : null;
  }

  return <article className="trackers">
    <h3>Trackers par match</h3>
    {error && <p role="alert">{error}</p>}
    {current ? <>
      <form onSubmit={event => {
        event.preventDefault();
        if (!storageKey || target.trim() === "" || !Number.isFinite(Number(target))) return;
        update(current.id, [...(rules[current.id] || []).filter(rule => rule.metric !== metric), { metric, operator, target: Number(target) }]);
        setTarget("");
      }}>
        <label>Statistique<select value={metric} onChange={event => setMetric(event.target.value)}>{metrics.map(m => <option value={m.key} key={m.key}>{m.label}</option>)}</select></label>
        <label>Condition<select value={operator} onChange={event => setOperator(event.target.value === "lte" ? "lte" : "gte")}><option value="gte">Supérieur ou égal à</option><option value="lte">Inférieur ou égal à</option></select></label>
        <label>Valeur cible<input value={target} onChange={event => setTarget(event.target.value)} type="number" step="any" required /></label>
        <button disabled={!storageKey}>Enregistrer le seuil</button>
      </form>
      {(rules[current.id] || []).map(rule => {
        const outcome = evaluate(current, rule);
        const info = metrics.find(m => m.key === rule.metric);
        return <div className="rule" key={rule.metric}>
          <b>{info?.label} {rule.operator === "gte" ? "≥" : "≤"} {format(rule.target)}{info?.unit}</b>
          <span className={outcome ? outcome.reached ? "pass" : "fail" : ""}>{outcome ? `${format(outcome.value)}${info?.unit ?? ""} · ${outcome.reached ? "Validé" : "Non validé"}` : "Donnée indisponible"}</span>
          <button type="button" onClick={() => update(current.id, rules[current.id].filter(item => item.metric !== rule.metric))}>Retirer</button>
        </div>;
      })}
    </> : <p>Sélectionne un match pour définir ses objectifs.</p>}
    {!!columns.length && <>
      <h4>Récapitulatif des trackers</h4>
      <div className="scroll"><table>
        <thead><tr><th>Match</th>{columns.map(m => <th key={m.key}>{m.label}</th>)}<th>Objectifs validés</th></tr></thead>
        <tbody>{matches.filter(match => rules[match.id]?.length).map(match => {
          const objectives = rules[match.id];
          const results = objectives.map(rule => evaluate(match, rule));
          return <tr key={match.id}><th>{match.label}</th>{columns.map(m => {
            const rule = objectives.find(item => item.metric === m.key);
            const outcome = rule && evaluate(match, rule);
            return <td key={m.key} className={outcome ? outcome.reached ? "pass" : "fail" : ""}>
              {outcome ? <>{format(outcome.value)}{m.unit}<small>{outcome.reached ? "Validé" : "Non validé"}</small></> : "—"}
              {rule && <small>{rule.operator === "gte" ? "≥" : "≤"} {format(rule.target)}{m.unit}</small>}
            </td>;
          })}<td>{results.filter(result => result?.reached).length}/{objectives.length}</td></tr>;
        })}</tbody>
      </table></div>
    </>}
    <style jsx>{`
      .trackers{border:1px solid #e8dfd8;border-radius:12px;padding:1rem;background:white}
      h3,h4{margin:.25rem 0 .75rem;color:#6b1a2c}
      form,.rule{display:flex;align-items:end;gap:.65rem;flex-wrap:wrap;margin-bottom:.75rem}
      label{display:grid;gap:.3rem;font-size:.85rem;font-weight:650}
      select,input,button{font:inherit;border:1px solid #dbc9ce;border-radius:8px;padding:.45rem;background:white;color:#531324}
      input{max-width:9rem}
      .rule{align-items:center;justify-content:space-between}
      .rule span{padding:.35rem .55rem;border-radius:6px}
      .scroll{overflow-x:auto}
      table{border-collapse:collapse;width:100%;font-size:.85rem}
      th,td{padding:.55rem;border:1px solid #e8dfd8;text-align:center}
      small{display:block}
      .pass{background:#e2f5e9;color:#125a33}
      .fail{background:#ffeaec;color:#971a2b}
    `}</style>
  </article>;
}
