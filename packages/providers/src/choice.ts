import { CATALOG, DEFAULT_MODEL } from './catalog/index';
import { cleanBaseUrl, resolveEndpoint } from './endpoint';
import type { ModelInfo, ProviderKind, RoomModelChoice } from './types';

const KINDS = new Set<ProviderKind>(['mock', 'byok', 'webllm', 'ollama']);

/** The scripted model automated tests use (it is never offered on the site). */
export const TEST_MODEL = { kind: 'mock', model: 'mock-pitch-coach' } as const;
const TEST_CONTEXT_WINDOW = 1_048_576;

let testModel = false;

/**
 * Automated tests only: the scripted test model becomes allowed and the default. Off on the site,
 * where a room saved with it falls back to DEFAULT_MODEL.
 */
export function allowTestModel(on: boolean): void {
  testModel = on;
}

/** The model a new room starts with. */
export function defaultModel(): RoomModelChoice {
  return testModel ? { ...TEST_MODEL } : { ...DEFAULT_MODEL };
}

/** A window or answer length from the network: a whole number a model could really have. */
function tokenCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return value >= 1024 && value <= 20_000_000 ? Math.floor(value) : undefined;
}

/** Validates a model choice read from the room document (it comes from the network). */
export function readModelChoice(value: unknown): RoomModelChoice {
  if (typeof value !== 'object' || value === null) return defaultModel();
  const v = value as Record<string, unknown>;
  if (typeof v.kind !== 'string' || !KINDS.has(v.kind as ProviderKind)) return defaultModel();
  if (v.kind === 'mock' && !testModel) return defaultModel();
  if (typeof v.model !== 'string' || v.model.length === 0 || v.model.length > 200) {
    return defaultModel();
  }
  const kind = v.kind as ProviderKind;
  const choice: RoomModelChoice = { kind, model: v.model };
  if (kind === 'byok') {
    if (typeof v.endpoint !== 'string') return defaultModel();
    choice.endpoint = v.endpoint;
    if (v.protocol === 'chat' || v.protocol === 'messages') choice.protocol = v.protocol;
    if (typeof v.baseUrl === 'string') {
      const url = cleanBaseUrl(v.baseUrl);
      if (url) choice.baseUrl = url;
    }
    if (!resolveEndpoint(choice)) return defaultModel();
    if (typeof v.name === 'string' && v.name) choice.name = v.name.slice(0, 120);
    const window = tokenCount(v.window);
    if (window) choice.window = window;
    const maxOutput = tokenCount(v.maxOutput);
    if (maxOutput) choice.maxOutput = maxOutput;
    if (v.quick === false) choice.quick = false;
  }
  if (v.shared === true) choice.shared = true;
  if (typeof v.setBy === 'string' && v.setBy.length <= 64) choice.setBy = v.setBy;
  return choice;
}

export function sameChoice(a: RoomModelChoice, b: RoomModelChoice): boolean {
  return (
    a.kind === b.kind && a.model === b.model && a.endpoint === b.endpoint && a.baseUrl === b.baseUrl
  );
}

/** "Test model", "OpenRouter · Llama 3.3 70B (free)", "In your browser · Qwen …", "Ollama · llama3.2". */
export function modelLabel(choice: RoomModelChoice, short = false): string {
  const model = CATALOG[choice.kind].find((m) => m.id === choice.model);
  switch (choice.kind) {
    case 'mock':
      return short ? 'Test' : 'Test model';
    case 'byok': {
      const endpoint = resolveEndpoint(choice);
      const name = choice.name ?? model?.label ?? choice.model;
      return short ? (endpoint?.label ?? 'Own key') : `${endpoint?.label ?? 'Own key'} · ${name}`;
    }
    case 'webllm':
      return short ? 'In browser' : `In-browser · ${model?.label ?? choice.model}`;
    case 'ollama':
      return short ? 'Ollama' : `Ollama · ${choice.model}`;
  }
}

/** How a model's tokens can be counted before sending (ADR-005). */
export interface ModelLimits {
  contextWindow: number;
  /**
   * 'encoding': a public encoding counts it exactly; 'engine': the in-browser model counts it
   * exactly once it is started; 'estimate': no public tokenizer, counts are "about".
   */
  counting: 'encoding' | 'engine' | 'estimate';
  encoding?: NonNullable<ModelInfo['encoding']>;
}

export const DEFAULT_CONTEXT_WINDOW = 131_072;

/** The context window and token counting of the room's model. Unknown models get 131,072. */
export function modelLimits(choice: RoomModelChoice): ModelLimits {
  if (choice.kind === 'mock') return { contextWindow: TEST_CONTEXT_WINDOW, counting: 'estimate' };
  const models = choice.kind === 'byok' ? resolveEndpoint(choice)?.models : CATALOG[choice.kind];
  const model = models?.find((m) => m.id === choice.model);
  const contextWindow = choice.window ?? model?.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  if (choice.kind === 'webllm') return { contextWindow, counting: 'engine' };
  if (model?.tokenizer === 'exact' && model.encoding) {
    return { contextWindow, counting: 'encoding', encoding: model.encoding };
  }
  return { contextWindow, counting: 'estimate' };
}
