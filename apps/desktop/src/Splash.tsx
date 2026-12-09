import { useEffect } from 'react';

/**
 * Static splash (análisis técnico §5, M9): what the GUI shows when the terminal one cannot
 * play (no Python, or the shell was already running). The same picture: the eagle in ink,
 * the motto, the checks and the glow in the eye. Any key or click dismisses it.
 */
export function Splash({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2600);
    const key = () => onDone();
    window.addEventListener('keydown', key, { capture: true, once: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', key, { capture: true });
    };
  }, [onDone]);

  return (
    <div className="splash" onClick={onDone} role="presentation">
      <div className="splash-logo">
        <img src="/radome-splash.png" alt="RADOME" />
        <i className="splash-eye" />
      </div>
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
