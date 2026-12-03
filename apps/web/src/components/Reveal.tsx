import { cx } from '@promptalong/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Fades and lifts its content in when it scrolls into view. Visible from the start on the server,
 * without JavaScript, and for people who asked for less motion (the CSS turns the motion off).
 */
export function Reveal({
  children,
  className,
  delay = 0,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: 'div' | 'section' | 'li';
}) {
  const ref = useRef<HTMLElement>(null);
  const [state, setState] = useState<'static' | 'waiting' | 'shown'>('static');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    // already on screen when the page opens: no animation, nothing moves
    const box = el.getBoundingClientRect();
    if (box.top < window.innerHeight) return;
    setState('waiting');
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setState('shown');
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, []);
  return (
    <Tag
      ref={ref as never}
      className={cx('pa-reveal', className)}
      data-reveal={state}
      style={delay ? { transitionDelay: `${String(delay)}ms` } : undefined}
    >
      {children}
    </Tag>
  );
}
