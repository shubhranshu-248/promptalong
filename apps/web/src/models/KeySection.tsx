import {
  CUSTOM_ENDPOINT,
  ENDPOINTS,
  cleanBaseUrl,
  endpointForKey,
  fetchModels,
  findEndpoint,
  keyIdFor,
  resolveEndpoint,
  scrubSecrets,
  type ModelInfo,
  type RoomModelChoice,
} from '@promptalong/providers';
import { cx } from '@promptalong/ui';
import { useEffect, useId, useImperativeHandle, useMemo, useState, type Ref } from 'react';
import { keyStore } from '../keys/key-store';
import { useKeyStore } from '../keys/useKeyStore';
import { needsNoKey } from './local-endpoint';
import { relay } from './relay';

const field =
  'h-11 w-full rounded-md border border-border-strong bg-surface px-3 text-[15px] text-text';
const label = 'mb-1.5 block text-sm font-semibold';
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

type ListState =
  | { state: 'idle' | 'loading' }
  | { state: 'ready'; models: ModelInfo[] }
  | { state: 'failed'; message: string };

export function KeyNote({
  via,
  endpointLabel,
}: {
  via: 'direct' | 'relay';
  endpointLabel: string;
}) {
  return (
    <p className="mt-3 rounded-md bg-accent-soft px-3.5 py-3 text-sm leading-relaxed">
      <b>Your key stays with you.</b> It is stored only in this browser. Everyone in the room can
      use the model while you are here: your browser makes the calls, and nobody else ever sees the
      key.{' '}
      {via === 'relay'
        ? `${endpointLabel} does not take calls from web pages, so requests pass through this site's server on their way. It forwards them and keeps nothing: no key, no prompt, no answer.`
        : `Requests go straight from this browser to ${endpointLabel}.`}
    </p>
  );
}

export interface KeySectionHandle {
  /** saves the key and gives the choice, or says what is missing */
  finish: () => Promise<{ choice: RoomModelChoice } | { problem: string }>;
}

/** "An API key": paste a key of any provider; its provider is recognised and its models listed. */
export function KeySection({
  current,
  handle,
}: {
  current: RoomModelChoice;
  handle: Ref<KeySectionHandle>;
}) {
  const ids = {
    endpoint: useId(),
    model: useId(),
    key: useId(),
    forget: useId(),
    base: useId(),
    format: useId(),
    find: useId(),
    quick: useId(),
  };
  const keys = useKeyStore();
  const mine = current.kind === 'byok';
  const [endpoint, setEndpoint] = useState(
    (mine ? current.endpoint : undefined) ?? ENDPOINTS[0]?.id ?? '',
  );
  const [baseUrl, setBaseUrl] = useState(mine ? (current.baseUrl ?? '') : '');
  const [protocol, setProtocol] = useState<'chat' | 'messages'>(
    mine ? (current.protocol ?? 'chat') : 'chat',
  );
  const [model, setModel] = useState(mine ? current.model : '');
  const [keyInput, setKeyInput] = useState('');
  const [find, setFind] = useState('');
  const [quick, setQuick] = useState(!mine || current.quick !== false);
  const [guessed, setGuessed] = useState(false);
  const [answer, setAnswer] = useState<{ about: string; list: ListState } | null>(null);

  const custom = endpoint === CUSTOM_ENDPOINT;
  const target = useMemo(
    () => ({
      endpoint,
      ...(custom ? { baseUrl: cleanBaseUrl(baseUrl) ?? '', protocol } : {}),
    }),
    [endpoint, custom, baseUrl, protocol],
  );
  const ep = useMemo(() => resolveEndpoint(target), [target]);
  const keyId = ep ? keyIdFor(target) : '';
  const hasKey = keyId !== '' && keys.has(keyId);
  const noKeyNeeded = needsNoKey(target);
  const [forget, setForget] = useState(() => hasKey && !keys.remembered(keyId));
  const name = custom ? (ep?.label ?? 'the provider') : (findEndpoint(endpoint)?.label ?? '');

  // With a key there, the provider says which models it can use. (After typing stops: a pasted key
  // arrives at once.)
  const typedKey = keyInput.trim();
  const canAsk = ep !== undefined && (typedKey !== '' || hasKey || noKeyNeeded);
  const about = canAsk ? `${keyId} ${protocol} ${typedKey}` : '';
  const list: ListState = answer?.about === about ? answer.list : { state: 'idle' };
  useEffect(() => {
    if (!ep || !canAsk) return;
    const setList = (next: ListState) => {
      if (!ctrl.signal.aborted) setAnswer({ about, list: next });
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setList({ state: 'loading' });
      void (typedKey ? Promise.resolve(typedKey) : keyStore.get(keyId))
        .then((key) => fetchModels(ep, key ?? '', { relay: relay(), signal: ctrl.signal }))
        .then(
          (models) => {
            setList({ state: 'ready', models });
          },
          (error: unknown) => {
            const text = error instanceof Error ? error.message : String(error);
            setList({ state: 'failed', message: scrubSecrets(text, [typedKey]).slice(0, 200) });
          },
        );
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [ep, canAsk, about, typedKey, keyId]);

  // the suggested models first, as long as this key can really use them
  const ready = list.state === 'ready' ? list.models : null;
  const models = useMemo(() => {
    const known = ep?.models ?? [];
    const listed = ready ?? [];
    if (listed.length === 0) return [...known];
    const byId = new Map(listed.map((m) => [m.id, m]));
    const first = known.flatMap((k) => {
      const live = byId.get(k.id);
      byId.delete(k.id);
      return live
        ? [
            {
              ...k,
              ...(live.contextWindow ? { contextWindow: live.contextWindow } : {}),
              ...(live.maxOutput ? { maxOutput: live.maxOutput } : {}),
            },
          ]
        : [];
    });
    return [...first, ...byId.values()];
  }, [ep, ready]);
  const words = find.trim().toLowerCase();
  const shown = words
    ? models.filter((m) => `${m.label} ${m.id}`.toLowerCase().includes(words))
    : models;
  const typedName = models.length === 0;
  const chosen = typedName
    ? model.trim()
    : (shown.find((m) => m.id === model)?.id ?? shown[0]?.id ?? '');
  const info = models.find((m) => m.id === chosen);

  const changeProvider = (id: string) => {
    setEndpoint(id);
    setModel('');
    setFind('');
    setGuessed(false);
  };

  useImperativeHandle(handle, () => ({
    finish: async () => {
      if (!ep) return { problem: 'Enter the address of the provider first (https://…).' };
      if (typedKey) {
        await keyStore.set(keyId, typedKey, !forget);
        setKeyInput('');
      } else if (!hasKey && !noKeyNeeded) {
        return { problem: `Paste your ${name} key first.` };
      } else if (hasKey && keys.remembered(keyId) === forget) {
        // the checkbox changed: move the key between "remembered" and "this tab only"
        const k = await keyStore.get(keyId);
        if (k) await keyStore.set(keyId, k, !forget);
      }
      if (!chosen) return { problem: 'Pick a model, or type its name.' };
      return {
        choice: {
          kind: 'byok' as const,
          endpoint,
          model: chosen,
          ...(custom ? { baseUrl: ep.baseUrl, protocol } : {}),
          ...(info && info.label !== info.id ? { name: info.label } : {}),
          ...(info?.contextWindow ? { window: info.contextWindow } : {}),
          ...(info?.maxOutput ? { maxOutput: info.maxOutput } : {}),
          ...(quick ? {} : { quick: false }),
        },
      };
    },
  }));

  return (
    <>
      <label className={label} htmlFor={ids.key}>
        API key
      </label>
      <div className="relative">
        <input
          id={ids.key}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={keyInput}
          placeholder={
            hasKey
              ? '•••••••••••••••••••• (saved)'
              : noKeyNeeded
                ? 'Not needed for a server on this computer'
                : 'Paste a key from any provider'
          }
          onChange={(e) => {
            const value = e.target.value;
            setKeyInput(value);
            const found = endpointForKey(value);
            if (found && !custom && found.id !== endpoint) {
              changeProvider(found.id);
              setGuessed(true);
            }
          }}
          className={cx(field, 'pr-[150px] font-mono')}
          data-testid="key-input"
        />
        {hasKey && !keyInput ? (
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-text-muted">
            {keys.remembered(keyId) ? 'Saved on this device' : 'Only for this tab'}
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 text-xs text-text-muted" aria-live="polite" data-testid="key-status">
        {list.state === 'loading'
          ? `Checking with ${name}…`
          : list.state === 'ready'
            ? `This key works${models.length > 0 ? `: ${String(models.length)} models` : ''}.`
            : list.state === 'failed'
              ? `${name} did not list its models: ${list.message}`
              : guessed
                ? `This looks like a key from ${name}.`
                : ep?.keysUrl
                  ? 'No key yet?'
                  : ''}{' '}
        {ep?.keysUrl && !hasKey && !typedKey ? (
          <a className="underline" href={ep.keysUrl} target="_blank" rel="noreferrer noopener">
            Create one at {name}
          </a>
        ) : null}
        {hasKey ? (
          <button
            type="button"
            className="underline"
            onClick={() => {
              void keyStore.forget(keyId);
            }}
          >
            Remove the saved key
          </button>
        ) : null}
      </p>

      <div className="mt-3.5 grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <div>
          <label className={label} htmlFor={ids.endpoint}>
            Provider
          </label>
          <select
            id={ids.endpoint}
            className={field}
            value={endpoint}
            onChange={(e) => {
              changeProvider(e.target.value);
            }}
          >
            {ENDPOINTS.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
            <option value={CUSTOM_ENDPOINT}>Another provider (by address)</option>
          </select>
        </div>
        <div>
          <label className={label} htmlFor={ids.model}>
            Model
          </label>
          {typedName ? (
            <input
              id={ids.model}
              className={field}
              value={model}
              spellCheck={false}
              placeholder="The model's name, as the provider writes it"
              onChange={(e) => {
                setModel(e.target.value);
              }}
              data-testid="model-name"
            />
          ) : (
            <select
              id={ids.model}
              className={field}
              value={chosen}
              onChange={(e) => {
                setModel(e.target.value);
              }}
              data-testid="model-select"
            >
              {shown.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.free ? ' · free' : ''}
                  {m.contextWindow ? ` · ${compact.format(m.contextWindow)}` : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {models.length > 12 ? (
        <div className="mt-3">
          <label className="sr-only" htmlFor={ids.find}>
            Find a model
          </label>
          <input
            id={ids.find}
            type="search"
            className={field}
            value={find}
            placeholder={`Find one of ${String(models.length)} models`}
            onChange={(e) => {
              setFind(e.target.value);
            }}
          />
        </div>
      ) : null}
      {custom ? (
        <div className="mt-3 grid grid-cols-[2fr_1fr] gap-3 max-md:grid-cols-1">
          <div>
            <label className={label} htmlFor={ids.base}>
              Address
            </label>
            <input
              id={ids.base}
              type="url"
              className={cx(field, 'font-mono text-sm')}
              value={baseUrl}
              spellCheck={false}
              placeholder="https://api.example.com/v1"
              onChange={(e) => {
                setBaseUrl(e.target.value);
              }}
              data-testid="custom-address"
            />
          </div>
          <div>
            <label className={label} htmlFor={ids.format}>
              Format
            </label>
            <select
              id={ids.format}
              className={field}
              value={protocol}
              onChange={(e) => {
                setProtocol(e.target.value === 'messages' ? 'messages' : 'chat');
              }}
            >
              <option value="chat">Chat completions (most)</option>
              <option value="messages">Messages</option>
            </select>
          </div>
        </div>
      ) : null}
      <KeyNote via={ep?.via ?? 'direct'} endpointLabel={name} />
      <label className="mt-3 flex items-center gap-2.5 text-sm" htmlFor={ids.quick}>
        <input
          id={ids.quick}
          type="checkbox"
          checked={quick}
          onChange={(e) => {
            setQuick(e.target.checked);
          }}
          className="size-4 accent-[var(--c-accent)]"
        />
        Quick answers (models that think first keep it short)
      </label>
      <label className="mt-2.5 flex items-center gap-2.5 text-sm" htmlFor={ids.forget}>
        <input
          id={ids.forget}
          type="checkbox"
          checked={forget}
          onChange={(e) => {
            setForget(e.target.checked);
          }}
          className="size-4 accent-[var(--c-accent)]"
        />
        Forget the key when I close this tab
      </label>
    </>
  );
}
