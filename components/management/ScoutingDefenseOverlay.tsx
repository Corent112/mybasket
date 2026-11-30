"use client";

import { useRef, useState, type PointerEvent } from "react";
import { defenseSegments, defenseColors, defenseTools, defensiveInk, isScoutingPlayer, scoutingPlayerLabel, type CourtPoint, type DefenseArrow, type PhaseDefense } from "@/lib/scouting-defense";

import { drawingActionStrokeRatio } from "@/lib/drawing-action-style";

export default function ScoutingDefenseOverlay({ src, title, value, onChange, previewOnly }: {
  previewOnly?: boolean; src: string; title: string; value?: PhaseDefense; onChange: (value: PhaseDefense) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [color, setColor] = useState<string>(defensiveInk);
  const [kind, setKind] = useState<NonNullable<DefenseArrow["kind"]>>("arrow");
  const [playerNumber, setPlayerNumber] = useState(1);
  const [history, setHistory] = useState<{ working: DefenseArrow[]; undone: DefenseArrow[] }>({ working: [], undone: [] });
  const { working, undone } = history;
  const [draft, setDraft] = useState<DefenseArrow | null>(null);
  const pointer = useRef<{ id: number; from: CourtPoint } | null>(null);
  const arrows = editing ? working : value?.arrows ?? [];
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(100, n));
    return { x: clamp(100 * (event.clientX - bounds.left) / bounds.width), y: clamp(100 * (event.clientY - bounds.top) / bounds.height) };
  };
  const undo = () => setHistory(current => {
    const last = current.working.at(-1);
    return last ? { working: current.working.slice(0, -1), undone: [...current.undone, last] } : current;
  });
  const redo = () => setHistory(current => {
    const next = current.undone.at(-1);
    return next ? { working: [...current.working, next], undone: current.undone.slice(0, -1) } : current;
  });

  return <figure onKeyDown={event => {
    if (!editing || (!event.ctrlKey && !event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    if (key === "y" || event.shiftKey) redo();
    else undo();
  }} style={{ margin: editing ? 0 : "10px 0", maxWidth: editing ? 800 : 540, ...(editing ? {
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
      <button type="button" disabled={!working.length} title="Ctrl ou ⌘ + Z" onClick={undo}>↶ Annuler la dernière action</button>
      <button type="button" disabled={!undone.length} title="Ctrl ou ⌘ + Maj + Z" onClick={redo}>↷ Rétablir</button>
      <button type="button" aria-pressed={kind === "attacker"} onClick={() => setKind("attacker")}>+ Attaquant</button>
      <button type="button" aria-pressed={kind === "defender"} onClick={() => setKind("defender")}>+ Défenseur</button>
      {isScoutingPlayer(kind) && <label>Numéro <select value={playerNumber} onChange={event => setPlayerNumber(Number(event.target.value))}>
        {[1, 2, 3, 4, 5].map(number => <option key={number} value={number}>{number}</option>)}
      </select> · Clique sur le terrain pour placer le joueur</label>}
    </div>}
    <div style={{ position: "relative" }}>
      <img src={src} alt={title} draggable={false} style={{ display: "block", width: "100%", margin: 0 }} />
      <svg tabIndex={editing ? 0 : undefined} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden={editing ? undefined : true} aria-label={editing ? "Terrain à annoter" : undefined}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: editing ? "auto" : "none", touchAction: editing ? "none" : "auto", cursor: "crosshair" }}
        onPointerDown={event => {
          if (!editing || pointer.current || event.button !== 0) return;
          event.currentTarget.focus({ preventScroll: true });
          const from = point(event);
          pointer.current = { id: event.pointerId, from };
          event.currentTarget.setPointerCapture(event.pointerId);
          setDraft({ from, to: from, color, kind, playerNumber });
        }}
        onPointerMove={event => {
          if (pointer.current?.id === event.pointerId) setDraft({ from: pointer.current.from, to: point(event), color, kind, playerNumber });
        }}
        onPointerUp={event => {
          const current = pointer.current;
          if (current?.id !== event.pointerId) return;
          const to = point(event);
          pointer.current = null;
          setDraft(null);
          if (isScoutingPlayer(kind) || Math.hypot(to.x - current.from.x, to.y - current.from.y) >= 1.5) {
            setHistory(previous => ({ working: [...previous.working, { from: current.from, to, color, kind, playerNumber }], undone: [] }));
          }
        }}
        onLostPointerCapture={() => { pointer.current = null; setDraft(null); }}>
        {[...arrows, ...(draft ? [draft] : [])].map((mark, i) => {
          const ink = mark.color ?? defensiveInk;
          if (isScoutingPlayer(mark.kind)) return <g key={i} transform={`translate(${mark.to.x} ${mark.to.y})`}>
            {mark.kind === "defender" && <path d="M-1,0 Q-4,2 -5,-1.8 M1,0 Q4,2 5,-1.8" fill="none" stroke={ink} strokeWidth=".8" strokeLinecap="round" />}
            <circle r="2.25" fill={mark.kind === "attacker" ? ink : "white"} stroke={mark.kind === "attacker" ? "#222" : ink} strokeWidth=".35" />
            <text textAnchor="middle" dominantBaseline="central" fill={mark.kind === "attacker" && ink !== "#ffffff" ? "#fff" : "#222"} fontWeight="700" fontSize="2.75">{scoutingPlayerLabel(mark)}</text>
          </g>;
          return <g key={i}>{defenseSegments(mark.from, mark.to, mark.kind, 2.2).map(([from, to], index) =>
            <line key={index} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={ink} strokeWidth={drawingActionStrokeRatio * 100}
              strokeDasharray={mark.kind === "dash" && index === 0 ? "1.5 .9" : undefined} strokeLinecap="round" />)}</g>;
        })}
      </svg>
    </div>
    <figcaption style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
      {editing ? <>
        <button type="button" onClick={() => { onChange({ ...value, arrows: working }); setEditing(false); }}>Insérer dans le scouting</button>
        <button type="button" onClick={() => setEditing(false)}>Annuler</button>
      </> : <>
        {!previewOnly && <button type="button" onClick={() => { setHistory({ working: value?.arrows ?? [], undone: [] }); setEditing(true); }}>Ouvrir l’éditeur défensif</button>}
        {arrows.length > 0 && <label><input type="checkbox" checked={value?.includeInPdf !== false}
          onChange={event => onChange({ arrows, includeInPdf: event.target.checked })} /> Inclure la réponse dans le PDF</label>}
      </>}
    </figcaption>
  </figure>;
}
