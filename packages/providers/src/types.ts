/**
 * The one interface every model backend implements (ADR-003): mock (scripted, no network),
 * byok (the user's own key, browser -> provider), webllm (in the browser via WebGPU) and
 * ollama (localhost).
 */
export type ProviderKind = 'mock' | 'byok' | 'webllm' | 'ollama';

export interface ModelInfo {
  id: string;
  label: string;
  contextWindow: number;
  tokenizer: 'exact' | 'approx';
  /** the public encoding that counts this model's tokens exactly (hosted models only) */
  encoding?: 'o200k_base';
  free?: boolean;
  /** the longest answer the model writes, in tokens (when the provider says) */
  maxOutput?: number;
  /** GPU memory the in-browser model needs, in MB */
  sizeMb?: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  model: string;
  maxTokens?: number;
  temperature?: number;
  /** ask models that think first to think briefly */
  quick?: boolean;
}

export interface StreamChunk {
  text: string;
  done?: boolean;
  usage?: { input: number; output: number };
  /** the answer was cut because it reached the model's length limit */
  cut?: boolean;
}

export type Availability = { ok: true } | { ok: false; reason: string };

export interface Provider {
  readonly kind: ProviderKind;
  available(): Promise<Availability>;
  listModels(): Promise<ModelInfo[]>;
  /** The exact request body. The context panel shows this string and Send posts this string. */
  buildRequestBody(req: ChatRequest): string;
  stream(body: string, signal: AbortSignal): AsyncIterable<StreamChunk>;
}

/**
 * What a room stores about its model. Never a key: `endpoint` names a hosted provider for
 * byok rooms and `setBy` is the participant id of whoever picked it ("Uses Aarav's key").
 */
export interface RoomModelChoice {
  kind: ProviderKind;
  model: string;
  endpoint?: string;
  setBy?: string;
  /** the model's name as its provider lists it (models the catalog does not know) */
  name?: string;
  /** its context window, as the provider lists it */
  window?: number;
  /** the longest answer it writes, as the provider lists it */
  maxOutput?: number;
  /** address of a custom endpoint (endpoint 'custom'), and the format it speaks */
  baseUrl?: string;
  protocol?: 'chat' | 'messages';
  /** false = let thinking models think as long as they like */
  quick?: boolean;
  /**
   * The person who set the model answers for the others while they are here: their browser makes
   * the call with their key or model. Only a label: that browser asks its own person's setting.
   */
  shared?: boolean;
}
