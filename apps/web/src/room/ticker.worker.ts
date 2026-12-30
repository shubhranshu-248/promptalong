/// <reference lib="webworker" />
/** Timers in a worker keep their pace in a tab nobody looks at (see steady-timers.ts). */
const running = new Map<number, { stop: () => void }>();

self.onmessage = (e: MessageEvent<{ id: number; ms?: number; every?: boolean }>) => {
  const { id, ms, every } = e.data;
  running.get(id)?.stop();
  running.delete(id);
  if (ms === undefined) return;
  if (every) {
    const t = setInterval(() => {
      self.postMessage(id);
    }, ms);
    running.set(id, {
      stop: () => {
        clearInterval(t);
      },
    });
  } else {
    const t = setTimeout(() => {
      running.delete(id);
      self.postMessage(id);
    }, ms);
    running.set(id, {
      stop: () => {
        clearTimeout(t);
      },
    });
  }
};
