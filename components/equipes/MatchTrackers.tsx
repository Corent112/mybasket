"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type TrackerMetric = { key: string; label: string; unit?: string };
type TrackerMatch = { id: string; label: string; values: Record<string, number | null> };
type Rule = { metric: string; operator: "gte" | "lte"; target: number };

const format = (value: number) => value.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

export default function MatchTrackers({ teamId, matchId, metrics, matches }: {
  teamId: string; matchId: string; metrics: TrackerMetric[]; matches: TrackerMatch[];
}) {
  const [selection, setSelection] = useState<string[] | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportTable = useRef<HTMLDivElement>(null);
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

  function update(updated: Record<string, Rule[]>) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
      setRules(updated);
      setError("");
    } catch {
      setError("Impossible d’enregistrer les trackers sur cet appareil.");
    }
  }

  const selectedIds = selection ?? (matchId === "all" ? matches.map(match => match.id) : [matchId]);
  const selected = matches.filter(match => selectedIds.includes(match.id));
  const title = selected.length === 1 ? selected[0].label : `Moyenne · ${selected.length} matchs`;
  const hasSelectionResults = selected.some(match => rules[match.id]?.length);

  async function exportSelection(kind: "jpeg" | "pdf") {
    if (!exportTable.current) return;
    setExporting(true);
    setError("");
    try {
      const { default: html2canvas } = await import("html2canvas");
      const canvas = await html2canvas(exportTable.current, { backgroundColor: "#fff", scale: 2 });
      const jpeg = canvas.toDataURL("image/jpeg", 0.94);
      if (kind === "jpeg") {
        const link = document.createElement("a");
        link.href = jpeg;
        link.download = "trackers-mybasket.jpeg";
        link.click();
      } else {
        const { jsPDF } = await import("jspdf");
        const pdf = new jsPDF("landscape");
        const ratio = Math.min(277 / canvas.width, 190 / canvas.height);
        pdf.addImage(jpeg, "JPEG", 10, 10, canvas.width * ratio, canvas.height * ratio);
        pdf.save("trackers-mybasket.pdf");
      }
    } catch {
      setError("Impossible de télécharger le tableau. Réessaie.");
    } finally { setExporting(false); }
  }

  const columns = metrics.filter(m => matches.some(match => rules[match.id]?.some(rule => rule.metric === m.key)));

  function evaluate(match: TrackerMatch, rule: Rule) {
    const value = match.values[rule.metric];
    return typeof value === "number" && Number.isFinite(value)
      ? { value, reached: rule.operator === "gte" ? value >= rule.target : value <= rule.target }
      : null;
  }

  return <><article className="trackers">
    <h3>Trackers par match</h3>
    {error && <p role="alert">{error}</p>}
    <div className="tracker-controls">
      <details>
        <summary>{selected.length} match{selected.length === 1 ? "" : "s"} sélectionné{selected.length === 1 ? "" : "s"}</summary>
        <div className="choices">
          <div className="tracker-controls">
            <button type="button" onClick={() => setSelection(matches.map(match => match.id))}>Tout cocher</button>
            <button type="button" onClick={() => setSelection([])}>Tout décocher</button>
          </div>
          {matches.map(match => <label key={match.id}>
            <input type="checkbox" checked={selectedIds.includes(match.id)} onChange={event => {
              setSelection(event.target.checked ? [...selectedIds, match.id] : selectedIds.filter(id => id !== match.id));
            }} />{match.label}
          </label>)}
        </div>
      </details>
      <button type="button" disabled={exporting || !hasSelectionResults} onClick={() => void exportSelection("jpeg")}>Télécharger JPEG</button>
      <button type="button" disabled={exporting || !hasSelectionResults} onClick={() => void exportSelection("pdf")}>Télécharger PDF</button>
    </div>
    {!!selected.length && <>
      <form onSubmit={event => {
        event.preventDefault();
        if (!storageKey || target.trim() === "" || !Number.isFinite(Number(target))) return;
        const rule = { metric, operator, target: Number(target) };
        const updated = { ...rules };
        for (const match of selected) updated[match.id] = [...(updated[match.id] || []).filter(item => item.metric !== metric), rule];
        update(updated);
        setTarget("");
      }}>
        <label>Statistique<select value={metric} onChange={event => setMetric(event.target.value)}>{metrics.map(m => <option value={m.key} key={m.key}>{m.label}</option>)}</select></label>
        <label>Condition<select value={operator} onChange={event => setOperator(event.target.value === "lte" ? "lte" : "gte")}><option value="gte">Supérieur ou égal à</option><option value="lte">Inférieur ou égal à</option></select></label>
        <label>Valeur cible<input value={target} onChange={event => setTarget(event.target.value)} type="number" step="any" required /></label>
        <button disabled={!storageKey}>Enregistrer pour {selected.length === 1 ? "ce match" : "ces matchs"}</button>
      </form>
      <div className="export-table" ref={exportTable}>
        <h4>{title}</h4>
        <table>
          <thead><tr><th>Tracker</th><th>Objectif</th><th>{selected.length === 1 ? "Valeur" : "Moyenne"}</th><th>Résultat</th></tr></thead>
          <tbody>{columns.filter(item => selected.some(match => rules[match.id]?.some(rule => rule.metric === item.key))).map(item => {
            const objectives = selected.map(match => rules[match.id]?.find(rule => rule.metric === item.key));
            const objective = objectives[0];
            const sameTarget = objective && objectives.every(rule => rule?.operator === objective.operator && rule?.target === objective.target);
            const values = selected.map(match => match.values[item.key]).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
            const average = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
            const reached = sameTarget && average != null ? (objective.operator === "gte" ? average >= objective.target : average <= objective.target) : null;
            return <tr key={item.key}>
              <th>{item.label}</th>
              <td>{sameTarget ? `${objective.operator === "gte" ? "≥" : "≤"} ${format(objective.target)}${item.unit ?? ""}` : "Selon le match"}</td>
              <td>{average == null ? "—" : `${format(average)}${item.unit ?? ""}`}{selected.length > 1 && <small>{values.length}/{selected.length} matchs renseignés</small>}</td>
              <td className={reached === null ? "" : reached ? "pass" : "fail"}>
                {reached === null ? "—" : reached ? "Validé" : "Non validé"}
                {selected.length === 1 && <button className="remove" data-html2canvas-ignore="true" type="button" onClick={() => update({ ...rules, [selected[0].id]: (rules[selected[0].id] || []).filter(rule => rule.metric !== item.key) })}>Retirer</button>}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </>}
    </article>
    <article className="trackers">
      <h3>Récapitulatif des trackers par match</h3>
      {!columns.length && <p>Aucun tracker enregistré pour ces matchs.</p>}
      {!!columns.length && <>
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
      .tracker-controls{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-bottom:.75rem}
      details{position:relative}
      summary{cursor:pointer;padding:.5rem .65rem;border:1px solid #dbc9ce;border-radius:8px}
      .choices{position:absolute;z-index:5;top:calc(100% + .25rem);width:min(390px,80vw);max-height:300px;overflow:auto;padding:.75rem;background:white;border:1px solid #dbc9ce;border-radius:8px;box-shadow:0 6px 20px #0002}
      .choices label{display:flex;align-items:center;gap:.4rem;padding:.3rem}
      .export-table{background:#fff;padding:.55rem}
      .export-table thead{background:#6b1a2c;color:white}
      .remove{display:block;margin:.25rem auto 0;font-size:.75rem}
      table{border-collapse:collapse;width:100%;font-size:.85rem}
      th,td{padding:.55rem;border:1px solid #e8dfd8;text-align:center}
      small{display:block}
      .pass{background:#e2f5e9;color:#125a33}
      .fail{background:#ffeaec;color:#971a2b}
    `}</style>
  </article></>;
}
