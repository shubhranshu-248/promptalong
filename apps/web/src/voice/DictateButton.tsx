import { cx } from '@promptalong/ui';
import { Suspense, lazy, useState } from 'react';
import { MicIcon } from '../room/icons';
import { canRecognize, micIsExclusive } from './recognizer';

const DictateDialog = lazy(() => import('./DictateDialog'));

/** Speak instead of type. Not shown where the browser cannot turn speech into text. */
export function DictateButton({
  inCall,
  target,
  onInsert,
  onBusy,
  className,
}: {
  inCall: boolean;
  target: string;
  onInsert: (text: string) => void;
  /** a phone's microphone belongs to the call right now */
  onBusy: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!canRecognize()) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (inCall && micIsExclusive()) onBusy();
          else setOpen(true);
        }}
        aria-label="Speak instead of typing"
        title="Speak instead of typing"
        className={cx(
          'grid flex-none place-items-center rounded-full text-text-muted transition-colors hover:bg-surface-2 hover:text-text',
          className,
        )}
        data-testid="dictate"
      >
        <MicIcon />
      </button>
      {open ? (
        <Suspense fallback={null}>
          <DictateDialog
            target={target}
            onInsert={onInsert}
            onClose={() => {
              setOpen(false);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
