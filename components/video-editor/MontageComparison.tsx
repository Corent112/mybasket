"use client";
import { useRef, useState } from "react";

type Source = { id: string; label: string; url: string; start: number; end: number };

export default function MontageComparison({ first, choices, onClose }: {
  first: Source;
  choices: Source[];
  onClose: () => void;
}) {
  const [secondId, setSecondId] = useState(choices[0]?.id ?? "");
  const second = choices.find(source => source.id === secondId);
  const [cues, setCues] = useState([0, 0]);
  const [message, setMessage] = useState("");
  const firstPlayer = useRef<HTMLVideoElement>(null);
  const secondPlayer = useRef<HTMLVideoElement>(null);
  const ends = useRef([0, 0]);
  const pause = () => { firstPlayer.current?.pause(); secondPlayer.current?.pause(); };

  const play = async () => {
    const left = firstPlayer.current, right = secondPlayer.current;
    if (!left || !right || !second || left.readyState < 1 || right.readyState < 1) {
      setMessage("Attends le chargement des deux vidéos.");
      return;
    }
    const starts = [first.start + cues[0], second.start + cues[1]];
    const duration = Math.min(first.end - starts[0], second.end - starts[1]);
    if (duration <= 0) { setMessage("Place chaque repère avant la fin de son clip."); return; }
    ends.current = starts.map(start => start + duration);
    left.currentTime = starts[0];
    right.currentTime = starts[1];
    try {
      await Promise.all([left.play(), right.play()]);
      setMessage("");
    } catch { pause(); setMessage("La lecture des deux vidéos n’a pas démarré."); }
  };

  return <section role="dialog" aria-label="Comparer deux actions" className="mp-compare">
    <header><h2>Comparer deux actions</h2><button type="button" onClick={onClose}>Fermer</button></header>
    <div className="mp-compare-videos">
      {[first, second].map((source, index) => <section key={index}>
        {index === 0 ? <strong>{first.label}</strong> : <label>Action B <select value={secondId}
          onChange={event => {pause();setSecondId(event.target.value);setCues(current => [current[0],0]);}}>
          {choices.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select></label>}
        {source && <><video ref={index === 0 ? firstPlayer : secondPlayer} src={source.url} playsInline muted preload="metadata"
          onTimeUpdate={event => {if (!event.currentTarget.paused && event.currentTarget.currentTime >= ends.current[index]) pause();}} />
          <label>Repère {index === 0 ? "A" : "B"} (s) <input type="number" min={0} max={source.end-source.start} step=".1" value={cues[index]}
            onChange={event => {const cue = Math.max(0,Number(event.target.value));setCues(current => current.map((value,i) => i === index ? cue : value));}}/></label></>}
      </section>)}
    </div>
    <div><button type="button" onClick={() => void play()} disabled={!second}>Lire ensemble</button> <button type="button" onClick={pause}>Pause</button></div>
    <p role="status">{message || (!second ? "Relie un autre clip vidéo pour le comparer." : "")}</p>
  </section>;
}
