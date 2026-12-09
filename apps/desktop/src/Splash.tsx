import { useEffect } from 'react';

/**
 * Static splash (análisis técnico §5, M9): what the GUI shows when the animated one cannot
 * play (no Python, or the shell was already running). Any key or click dismisses it.
 */
export function Splash({ clock, onDone }: { clock: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2200);
    const key = () => onDone();
    window.addEventListener('keydown', key, { capture: true, once: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', key, { capture: true });
    };
  }, [onDone]);

  return (
    <div className="splash" onClick={onDone} role="presentation">
      <div className="splash-band">
        <b>RADOME C2</b>
        <span>UNCLASSIFIED // FOR DEVELOPMENT USE</span>
        <span>{clock}</span>
      </div>
      <img src="/radome-logo-ink.png" alt="RADOME" />
      <p className="splash-motto">COMMAND THE SWARM</p>
      <p className="splash-checks">
        {['COMMS', 'AGENT MESH', 'MEMORY', 'KIT'].map((c) => (
          <span key={c}>
            {c} <i className="mk pass" /> OK
          </span>
        ))}
      </p>
    </div>
  );
}
