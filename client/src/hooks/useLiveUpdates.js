import { useEffect, useRef } from 'react';
import { careCircleApi } from '../api/careCircle.api';

const CHECK_EVERY_MS = 15 * 1000;
const CHANGED = 'careos:data-changed';

/**
 * Asks every 15 seconds which sections of this family changed (one tiny record) and tells the open page.
 * Pauses while the browser tab is hidden. Used once, in the layout.
 */
export function useLiveUpdates(circleId) {
  useEffect(() => {
    if (!circleId) return undefined;
    let open = true;
    let before = null;
    let timer;
    const check = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const now = await careCircleApi.getChanges(circleId);
          if (!open) return;
          const sections = before ? Object.keys(now).filter((s) => now[s] !== before[s]) : [];
          before = now;
          if (sections.length) window.dispatchEvent(new CustomEvent(CHANGED, { detail: sections }));
        } catch (err) {
          if (err.status === 404) return; // older server
        }
      }
      if (open) timer = setTimeout(check, CHECK_EVERY_MS);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      clearTimeout(timer);
      check();
    };
    check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      open = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [circleId]);
}

/** Runs `reload` when somebody (here or on a phone) changed one of these sections. */
export function useWhenChanged(sections, reload) {
  const latest = useRef({ sections, reload });
  useEffect(() => {
    latest.current = { sections, reload };
  });
  useEffect(() => {
    const onChange = (e) => {
      if (e.detail.some((s) => latest.current.sections.includes(s))) latest.current.reload();
    };
    window.addEventListener(CHANGED, onChange);
    return () => window.removeEventListener(CHANGED, onChange);
  }, []);
}
