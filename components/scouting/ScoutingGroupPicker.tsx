"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./PlayerScouting.module.css";

type PlayerGroup = { id: string; name: string; color: string };

export default function ScoutingGroupPicker({ groups, value, playerName, disabled, onChange }: {
  groups: PlayerGroup[];
  value: string;
  playerName: string;
  disabled: boolean;
  onChange: (groupId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const menu = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState({ right: 0, top: 0, bottom: 0, above: false });
  const trigger = useRef<HTMLButtonElement>(null);
  const firstOption = useRef<HTMLButtonElement>(null);
  const index = groups.findIndex(group => group.id === value);
  const group = groups[index];

  function cancelPress() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }

  function openMenu() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    setAnchor({
      right: Math.max(8, window.innerWidth - rect.right),
      top: rect.bottom + 4,
      bottom: window.innerHeight - rect.top + 4,
      above: window.innerHeight - rect.bottom < 248 && rect.top > window.innerHeight - rect.bottom,
    });
    setOpen(true);
  }

  useEffect(() => cancelPress, []);
  useEffect(() => {
    if (!open) return;
    firstOption.current?.focus({ preventScroll: true });

    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !menu.current?.contains(event.target)) setOpen(false);
    };
    const closeOnScroll = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [open]);

  function choose(groupId: string) {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    if (groupId !== value) onChange(groupId);
  }

  return <div className={styles.cardGroupPicker}
    onKeyDown={event => {
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }
    }}>
    <button ref={trigger} type="button" className={styles.groupTrigger} disabled={disabled}
      aria-label={`Groupe de ${playerName} · ${group?.name ?? "Aucun groupe"}`}
      aria-expanded={open} aria-keyshortcuts="ArrowDown"
      title={`${group?.name ?? "Aucun groupe"} · Clic pour avancer, appui long pour choisir`}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        cancelPress();
        longPressed.current = false;
        timer.current = window.setTimeout(() => {
          longPressed.current = true;
          openMenu();
        }, 500);
      }}
      onPointerUp={cancelPress} onPointerCancel={cancelPress} onPointerLeave={cancelPress}
      onContextMenu={event => {
        event.preventDefault();
        cancelPress();
        longPressed.current = true;
        openMenu();
      }}
      onKeyDown={event => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          openMenu();
        }
      }}
      onClick={event => {
        if (event.detail > 0 && longPressed.current) {
          longPressed.current = false;
          return;
        }
        if (open) setOpen(false);
        else if (groups.length) {
          const nextId = groups[index + 1]?.id ?? "";
          if (nextId !== value) onChange(nextId);
        } else openMenu();
      }}>
      <span className={styles.cardGroupDot} aria-hidden="true" style={{ backgroundColor: group?.color }}/>
    </button>
    {open && createPortal(<div ref={menu} className={`${styles.workspace} ${styles.groupOptions}`} role="group" aria-label="Choisir le groupe"
      style={{ position: "fixed", zIndex: 10000, right: anchor.right,
        top: anchor.above ? "auto" : anchor.top, bottom: anchor.above ? anchor.bottom : "auto",
        maxWidth: `min(180px, calc(100vw - ${anchor.right + 8}px))`,
        maxHeight: `min(240px, calc(100dvh - ${(anchor.above ? anchor.bottom : anchor.top) + 8}px))` }}>
      {groups.length === 0 && <p>Crée un groupe dans « Groupes ».</p>}
      <button ref={firstOption} type="button" disabled={disabled} aria-pressed={!group} onClick={() => choose("")}>Aucun groupe</button>
      {groups.map(option => <button key={option.id} type="button" disabled={disabled}
        aria-pressed={option.id === value} onClick={() => choose(option.id)}>
        <span className={styles.cardGroupDot} aria-hidden="true" style={{ backgroundColor: option.color }}/>
        {option.name}
      </button>)}
    </div>, document.body)}
  </div>;
}
