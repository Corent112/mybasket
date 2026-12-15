"use client";

import { useEffect, useRef, useState } from "react";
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
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstOption = useRef<HTMLButtonElement>(null);
  const index = groups.findIndex(group => group.id === value);
  const group = groups[index];

  function cancelPress() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(() => cancelPress, []);
  useEffect(() => {
    if (!open) return;
    firstOption.current?.focus({ preventScroll: true });

    // Safari can blur a focused button without moving focus to the clicked
    // option. Keep the menu mounted until the option receives its click.
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  function choose(groupId: string) {
    setOpen(false);
    trigger.current?.focus();
    if (groupId !== value) onChange(groupId);
  }

  return <div ref={picker} className={styles.cardGroupPicker}
    onKeyDown={event => {
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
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
          setOpen(true);
        }, 500);
      }}
      onPointerUp={cancelPress} onPointerCancel={cancelPress} onPointerLeave={cancelPress}
      onContextMenu={event => {
        event.preventDefault();
        cancelPress();
        longPressed.current = true;
        setOpen(true);
      }}
      onKeyDown={event => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setOpen(true);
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
        } else setOpen(true);
      }}>
      <span className={styles.cardGroupDot} aria-hidden="true" style={{ backgroundColor: group?.color }}/>
    </button>
    {open && <div className={styles.groupOptions} role="group" aria-label="Choisir le groupe">
      {groups.length === 0 && <p>Crée un groupe dans « Groupes ».</p>}
      <button ref={firstOption} type="button" aria-pressed={!group} onClick={() => choose("")}>Aucun groupe</button>
      {groups.map(option => <button key={option.id} type="button" disabled={disabled}
        aria-pressed={option.id === value} onClick={() => choose(option.id)}>
        <span className={styles.cardGroupDot} aria-hidden="true" style={{ backgroundColor: option.color }}/>
        {option.name}
      </button>)}
    </div>}
  </div>;
}
