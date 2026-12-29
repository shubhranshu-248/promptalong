import { isNativeApp } from '../native';

/** Speech to text on this device: the browser's own, or Android's in the app. */
export interface Recognizer {
  start(options: {
    lang: string;
    /** everything heard since the start: finished text, and the words still being worked out */
    onText: (done: string, open: string) => void;
    /** null = it ended by itself */
    onEnd: (problem: string | null) => void;
  }): void;
  stop(): void;
}

/** the parts of the browser's SpeechRecognition used here (not in TypeScript's library) */
interface BrowserSpeech {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((e: {
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

const browserSpeech = (): (new () => BrowserSpeech) | null => {
  const g = globalThis as unknown as Record<string, unknown>;
  return (g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null) as
    (new () => BrowserSpeech) | null;
};

export const canRecognize = (): boolean => isNativeApp() || browserSpeech() !== null;
const onAndroid = () => navigator.userAgent.includes('Android');
/** on phones only one thing at a time may use the microphone: a call, or speech to text */
export const micIsExclusive = (): boolean =>
  isNativeApp() || onAndroid() || /iPhone|iPad/u.test(navigator.userAgent);

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser’s settings.',
  'service-not-allowed': 'This browser does not allow speech to text here.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech to text needs an internet connection.',
  'language-not-supported': 'This browser cannot write down that language.',
};

export const joinWords = (a: string, b: string): string =>
  [a.trim(), b.trim()].filter(Boolean).join(' ');

class BrowserRecognizer implements Recognizer {
  private speech: BrowserSpeech | null = null;
  private wanted = false;

  constructor(private readonly Speech: new () => BrowserSpeech) {}

  start({ lang, onText, onEnd }: Parameters<Recognizer['start']>[0]): void {
    this.wanted = true;
    let before = '';
    let problem: string | null = null;
    let quick = 0;
    const listen = () => {
      const s = new this.Speech();
      this.speech = s;
      s.lang = lang;
      // Android repeats finished text in continuous mode: there, one sentence at a time
      s.continuous = !onAndroid();
      s.interimResults = true;
      let done = '';
      const began = Date.now();
      s.onresult = (e) => {
        done = '';
        let open = '';
        for (const r of Array.from(e.results)) {
          const text = r[0]?.transcript ?? '';
          if (r.isFinal) done = joinWords(done, text);
          else open = joinWords(open, text);
        }
        onText(joinWords(before, done), open);
      };
      s.onerror = (e) => {
        if (e.error !== 'no-speech' && e.error !== 'aborted') {
          problem = PROBLEMS[e.error] ?? 'Speech to text stopped. Try again.';
        }
      };
      s.onend = () => {
        before = joinWords(before, done);
        quick = Date.now() - began < 400 ? quick + 1 : 0;
        // it stops at every longer pause: go on until the person is done
        if (this.wanted && !problem && quick < 4) listen();
        else {
          this.wanted = false;
          onEnd(problem);
        }
      };
      s.start();
    };
    try {
      listen();
    } catch {
      onEnd('Speech to text could not start. Try again.');
    }
  }

  stop(): void {
    this.wanted = false;
    this.speech?.stop();
  }
}

interface NativeSpeech {
  requestPermissions(): Promise<{ speechRecognition: string }>;
  start(o: object): Promise<{ matches?: string[] }>;
  stop(): Promise<void>;
  addListener(
    event: string,
    listener: (data: { matches?: string[]; status?: string }) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

class NativeRecognizer implements Recognizer {
  private wanted = false;
  private plugin: NativeSpeech | null = null;

  start({ lang, onText, onEnd }: Parameters<Recognizer['start']>[0]): void {
    this.wanted = true;
    void (async () => {
      const { registerPlugin } = await import('@capacitor/core');
      const speech = registerPlugin<NativeSpeech>('SpeechRecognition');
      this.plugin = speech;
      const allowed = await speech.requestPermissions();
      if (allowed.speechRecognition !== 'granted') {
        onEnd('The microphone is blocked. Allow it for PromptAlong in your phone’s settings.');
        return;
      }
      let before = '';
      let heard = '';
      const partial = await speech.addListener('partialResults', (d) => {
        heard = d.matches?.[0] ?? heard;
        onText(before, heard);
      });
      try {
        while (this.wanted) {
          heard = '';
          const listening = new Promise<void>((resolve) => {
            void speech.addListener('listeningState', (d) => {
              if (d.status === 'stopped') resolve();
            });
          });
          await speech.start({ language: lang, partialResults: true, popup: false, maxResults: 1 });
          await listening;
          before = joinWords(before, heard);
          onText(before, '');
        }
        onEnd(null);
      } catch {
        onEnd(before ? null : 'Speech to text stopped. Try again.');
      } finally {
        void partial.remove();
      }
    })();
  }

  stop(): void {
    this.wanted = false;
    void this.plugin?.stop().catch(() => undefined);
  }
}

export function createRecognizer(): Recognizer | null {
  if (isNativeApp()) return new NativeRecognizer();
  const Speech = browserSpeech();
  return Speech ? new BrowserRecognizer(Speech) : null;
}

const LANG = 'promptalong:speech-lang';
export const LANGUAGES = [
  ['en-IN', 'Hinglish / English (India)'],
  ['hi-IN', 'हिन्दी'],
  ['en-US', 'English (US)'],
] as const;

export function speechLang(): string {
  try {
    const kept = localStorage.getItem(LANG);
    return LANGUAGES.some(([l]) => l === kept) ? (kept ?? 'en-IN') : 'en-IN';
  } catch {
    return 'en-IN';
  }
}
export function setSpeechLang(lang: string): void {
  try {
    localStorage.setItem(LANG, lang);
  } catch {
    // for this visit only
  }
}
