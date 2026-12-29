/**
 * The timers the live parts run on. Browsers slow setTimeout down to once a minute in a tab nobody
 * looks at, and the host's tab answers for the whole room: the app replaces these with timers that
 * keep their pace (see steady-timers.ts in the web app). Tests and Node use the plain ones.
 */
export interface Timers {
  timeout: (run: () => void, ms: number) => () => void;
  interval: (run: () => void, ms: number) => () => void;
}

export const plainTimers: Timers = {
  timeout: (run, ms) => {
    const id = setTimeout(run, ms);
    return () => {
      clearTimeout(id);
    };
  },
  interval: (run, ms) => {
    const id = setInterval(run, ms);
    return () => {
      clearInterval(id);
    };
  },
};

let current: Timers = plainTimers;

export function setTimers(timers: Timers): void {
  current = timers;
}

export const timers: Timers = {
  timeout: (run, ms) => current.timeout(run, ms),
  interval: (run, ms) => current.interval(run, ms),
};
