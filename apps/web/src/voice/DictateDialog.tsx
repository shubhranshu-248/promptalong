import { Button } from '@promptalong/ui';
import { useEffect, useId, useRef, useState } from 'react';
import { DialogShell } from '../room/dialogs';
import { isNativeApp } from '../native';
import {
  LANGUAGES,
  createRecognizer,
  joinWords,
  setSpeechLang,
  speechLang,
  type Recognizer,
} from './recognizer';

const TOLD = 'promptalong:dictation-told';
const wasTold = () => {
  try {
    return localStorage.getItem(TOLD) === '1';
  } catch {
    return false;
  }
};

/** Speak, read and correct the words, then put them in. Nothing goes in before "Insert". */
export default function DictateDialog({
  onClose,
  onInsert,
  target,
}: {
  onClose: () => void;
  onInsert: (text: string) => void;
  target: string;
}) {
  const [told, setTold] = useState(wasTold);
  const [lang, setLang] = useState(speechLang);
  const [text, setText] = useState('');
  const [open, setOpen] = useState('');
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const recognizer = useRef<Recognizer | null>(null);
  const ids = { lang: useId(), text: useId() };

  const stop = () => {
    recognizer.current?.stop();
    recognizer.current = null;
    setOn(false);
  };
  const listen = (language: string, before: string) => {
    recognizer.current?.stop();
    const r = createRecognizer();
    if (!r) return;
    recognizer.current = r;
    setProblem(null);
    setOn(true);
    r.start({
      lang: language,
      onText: (done, now) => {
        if (recognizer.current !== r && recognizer.current !== null) return;
        setText(joinWords(before, done));
        setOpen(now);
      },
      onEnd: (why) => {
        if (recognizer.current !== r && recognizer.current !== null) return;
        recognizer.current = null;
        setOn(false);
        setOpen('');
        if (why) setProblem(why);
      },
    });
  };
  useEffect(
    () => () => {
      recognizer.current?.stop();
    },
    [],
  );
  // the button that opened this was the go-ahead, once the notice has been read
  const begun = useRef(false);
  useEffect(() => {
    if (!told || begun.current) return;
    begun.current = true;
    listen(lang, '');
  }, [told, lang]);

  const all = joinWords(text, open);
  return (
    <DialogShell
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Speak"
      footer={
        told ? (
          <>
            <Button
              onClick={() => {
                if (on) stop();
                else listen(lang, text);
              }}
            >
              {on ? 'Pause' : text ? 'Go on' : 'Start'}
            </Button>
            <Button
              variant="primary"
              disabled={!all.trim()}
              onClick={() => {
                stop();
                onInsert(all.trim());
                onClose();
              }}
            >
              Insert
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              try {
                localStorage.setItem(TOLD, '1');
              } catch {
                // asked again next time
              }
              setTold(true);
            }}
          >
            OK, start
          </Button>
        )
      }
    >
      {told ? (
        <div className="grid gap-3">
          <label htmlFor={ids.lang} className="grid gap-1 text-sm font-medium">
            Language
            <select
              id={ids.lang}
              value={lang}
              onChange={(e) => {
                setLang(e.target.value);
                setSpeechLang(e.target.value);
                if (on) listen(e.target.value, all);
              }}
              className="h-11 w-full rounded-md border border-border-strong bg-surface px-3 text-[15px] text-text"
            >
              {LANGUAGES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p role="status" className="text-sm text-text-muted" data-testid="dictate-status">
            {problem ?? (on ? 'Listening… speak now.' : 'Paused. You can correct the text.')}
          </p>
          <label htmlFor={ids.text} className="sr-only">
            What you said
          </label>
          <textarea
            id={ids.text}
            value={on ? all : text}
            readOnly={on}
            rows={6}
            placeholder="Your words appear here"
            onChange={(e) => {
              setText(e.target.value);
            }}
            className="w-full resize-y rounded-md border border-border-strong bg-surface p-3 text-[15px] leading-relaxed text-text"
            data-testid="dictate-text"
          />
          <p className="text-xs text-text-muted">Insert puts the text into {target}.</p>
        </div>
      ) : (
        <p className="text-sm leading-relaxed text-text-muted" data-testid="dictate-notice">
          {isNativeApp()
            ? 'Your phone turns your voice into text. Depending on its settings, the sound may be sent to Google for that.'
            : 'Your browser turns your voice into text. Chrome sends the sound to Google for that, and Safari to Apple.'}{' '}
          PromptAlong does not receive or keep the sound. Nobody sees the text until you insert it.
        </p>
      )}
    </DialogShell>
  );
}
