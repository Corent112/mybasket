"use client";

import { useRef, useState, type PointerEvent } from "react";
import { defenseSegments, defenseColors, defenseTools, defensiveInk, type CourtPoint, type DefenseArrow, type PhaseDefense } from "@/lib/scouting-defense";

export default function ScoutingDefenseOverlay({ src, title, value, onChange }: {
  src: string; title: string; value?: PhaseDefense; onChange: (value: PhaseDefense) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [color, setColor] = useState<string>(defensiveInk);
  const [kind, setKind] = useState<NonNullable<DefenseArrow["kind"]>>("arrow");
  const [defender, setDefender] = useState(1);
  const [working, setWorking] = useState<DefenseArrow[]>([]);
  const [draft, setDraft] = useState<DefenseArrow | null>(null);
  const pointer = useRef<{ id: number; from: CourtPoint } | null>(null);
  const arrows = editing ? working : value?.arrows ?? [];
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(100, n));
    return { x: clamp(100 * (event.clientX - bounds.left) / bounds.width), y: clamp(100 * (event.clientY - bounds.top) / bounds.height) };
  };
  const save = (next: DefenseArrow[]) => setWorking(next);

  return <figure style={{ margin: editing ? 0 : "10px 0", maxWidth: editing ? 800 : 540, ...(editing ? {
    position: "fixed", inset: "5vh 12px auto", marginInline: "auto", zIndex: 1000, background: "white",
    border: "1px solid #d9c1ca", borderRadius: 12, padding: 16, maxHeight: "90vh", overflow: "auto", boxShadow: "0 0 0 100vmax #0008",
  } : {}) }}>
    {editing && <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 10 }}>
      <select aria-label="Outil de dessin" value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
        {defenseTools.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <label>Couleur <input type="color" value={color} onChange={event => setColor(event.target.value)} /></label>
      {defenseColors.map(ink => <button type="button" key={ink} aria-label={`Couleur ${ink}`} aria-pressed={ink === color}
        onClick={() => setColor(ink)} style={{ background: ink, minWidth: 25, minHeight: 25, border: ink === color ? "2px solid #d4a24c" : "1px solid #888" }} />)}
      {kind === "defender" && <select aria-label="Numéro du défenseur" value={defender} onChange={event => setDefender(Number(event.target.value))}>
        {[1, 2, 3, 4, 5].map(number => <option key={number} value={number}>D{number}</option>)}
      </select>}
    </div>}
    <div style={{ position: "relative" }}>
      <img src={src} alt={title} draggable={false} style={{ display: "block", width: "100%", margin: 0 }} />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: editing ? "auto" : "none", touchAction: editing ? "none" : "auto", cursor: "crosshair" }}
        onPointerDown={event => {
          if (!editing || pointer.current || event.button !== 0) return;
          const from = point(event);
          pointer.current = { id: event.pointerId, from };
          event.currentTarget.setPointerCapture(event.pointerId);
          setDraft({ from, to: from, color, kind, defender });
        }}
        onPointerMove={event => {
          if (pointer.current?.id === event.pointerId) setDraft({ from: pointer.current.from, to: point(event), color, kind, defender });
        }}
        onPointerUp={event => {
          const current = pointer.current;
          if (current?.id !== event.pointerId) return;
          const to = point(event);
          pointer.current = null;
          setDraft(null);
          if (kind === "defender" || Math.hypot(to.x - current.from.x, to.y - current.from.y) >= 1.5) {
            save([...arrows, { from: current.from, to, color, kind, defender }]);
          }
        }}
        onLostPointerCapture={() => { pointer.current = null; setDraft(null); }}>
        {[...arrows, ...(draft ? [draft] : [])].map((mark, i) => {
          const ink = mark.color ?? defensiveInk;
          if (mark.kind === "defender") return <g key={i}>
            <circle cx={mark.to.x} cy={mark.to.y} r="3.1" fill="white" stroke={ink} strokeWidth="1" />
            <text x={mark.to.x} y={mark.to.y} textAnchor="middle" dominantBaseline="central" fill="#222" fontSize="3.8">{mark.defender ?? 1}</text>
          </g>;
          return <g key={i}>{defenseSegments(mark.from, mark.to, mark.kind, 4).map(([from, to], index) =>
            <line key={index} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={ink} strokeWidth="1.1"
              strokeDasharray={mark.kind === "dash" && index === 0 ? "2.5 1.6" : undefined} strokeLinecap="round" />)}</g>;
        })}
      </svg>
    </div>
    <figcaption style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
      {editing ? <>
        <button type="button" onClick={() => { onChange({ ...value, arrows: working }); setEditing(false); }}>Insérer dans le scouting</button>
        <button type="button" onClick={() => setEditing(false)}>Annuler</button>
        <button type="button" disabled={!arrows.length} onClick={() => save(arrows.slice(0, -1))}>Retirer le dernier élément</button>
      </> : <>
        <button type="button" onClick={() => { setWorking(value?.arrows ?? []); setEditing(true); }}>Ouvrir l’éditeur défensif</button>
        {arrows.length > 0 && <label><input type="checkbox" checked={value?.includeInPdf !== false}
          onChange={event => onChange({ arrows, includeInPdf: event.target.checked })} /> Inclure la réponse dans le PDF</label>}
      </>}
    </figcaption>
  </figure>;
}
