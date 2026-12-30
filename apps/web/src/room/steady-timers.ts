import { plainTimers, setTimers, type Timers } from '@promptalong/core';

/**
 * The host's page answers for everyone, also while the host looks at another tab. Browsers slow
 * timers in such a tab down to once a minute, which would stall answers and make the room think
 * the host is gone; timers inside a worker are not slowed down. While the page is on screen the
 * short one-off timers stay plain ones (no detour).
 */
let started = false;

export function startSteadyTimers(): void {
  if (started || typeof Worker === 'undefined') return;
  started = true;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return;
  }
  const runs = new Map<number, { run: () => void; every: boolean }>();
  let next = 1;
  worker.onmessage = (e: MessageEvent<number>) => {
    const entry = runs.get(e.data);
    if (!entry) return;
    if (!entry.every) runs.delete(e.data);
    entry.run();
  };
  worker.onerror = () => {
    setTimers(plainTimers);
  };
  const start = (run: () => void, ms: number, every: boolean) => {
    const id = next++;
    runs.set(id, { run, every });
    worker.postMessage({ id, ms, every });
    return () => {
      if (runs.delete(id)) worker.postMessage({ id });
    };
  };
  const steady: Timers = {
    timeout: (run, ms) =>
      document.visibilityState === 'visible' ? plainTimers.timeout(run, ms) : start(run, ms, false),
    interval: (run, ms) => start(run, ms, true),
  };
  // used once the worker answers: if it cannot start, the plain timers stay
  const ready = next++;
  runs.set(ready, {
    every: false,
    run: () => {
      setTimers(steady);
    },
  });
  worker.postMessage({ id: ready, ms: 0 });
}
