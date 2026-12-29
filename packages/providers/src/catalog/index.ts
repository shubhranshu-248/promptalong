import type { ModelInfo, ProviderKind } from '../types';

/**
 * Model and vendor names live only in this folder (the trace check skips it).
 * Hosted endpoints are called with the person's own key (ADR-003); free tiers first.
 */
export interface Endpoint {
  id: string;
  label: string;
  baseUrl: string;
  /** where people create a key ('' = unknown, a server somebody typed in) */
  keysUrl: string;
  /** the host the request goes to (CSP connect-src, BYOK traffic test) */
  host: string;
  models: readonly ModelInfo[];
  /** extra headers some endpoints ask for (never secrets) */
  headers?: Readonly<Record<string, string>>;
  /** how requests are written: the common chat format (default) or the messages format */
  protocol?: 'chat' | 'messages';
  /**
   * 'relay': the provider does not take calls from web pages, so the request passes through the
   * site's own forwarder (api/relay.ts), which keeps nothing. Default: straight from the browser.
   */
  via?: 'direct' | 'relay';
  /** how this provider's keys start, to recognise a pasted key */
  keyPrefixes?: readonly string[];
}

const approx = (id: string, label: string, contextWindow: number, free = false): ModelInfo => ({
  id,
  label,
  contextWindow,
  tokenizer: 'approx',
  ...(free ? { free: true } : {}),
});

/**
 * The models named here are only a starting point: with a key, the dialog asks the provider for its
 * own current list (see list-models.ts), so a new model works the day it appears.
 */
export const ENDPOINTS: readonly Endpoint[] = [
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keysUrl: 'https://console.groq.com/keys',
    host: 'api.groq.com',
    keyPrefixes: ['gsk_'],
    models: [
      approx('openai/gpt-oss-120b', 'GPT-OSS 120B', 131_072, true),
      approx('openai/gpt-oss-20b', 'GPT-OSS 20B (fastest)', 131_072, true),
    ],
  },
  {
    id: 'google',
    label: 'Google AI Studio',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keysUrl: 'https://aistudio.google.com/apikey',
    host: 'generativelanguage.googleapis.com',
    keyPrefixes: ['AIza', 'AQ.'],
    models: [
      approx('gemini-3.8-flash', 'Gemini 3.8 Flash', 1_048_576, true),
      approx('gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite (fastest)', 1_048_576, true),
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keysUrl: 'https://platform.openai.com/api-keys',
    host: 'api.openai.com',
    keyPrefixes: ['sk-proj-', 'sk-svcacct-'],
    models: [
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o mini',
        contextWindow: 128_000,
        tokenizer: 'exact',
        encoding: 'o200k_base',
      },
      {
        id: 'gpt-4.1-mini',
        label: 'GPT-4.1 mini',
        contextWindow: 1_047_576,
        tokenizer: 'exact',
        encoding: 'o200k_base',
      },
    ],
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    keysUrl: 'https://platform.claude.com/settings/keys',
    host: 'api.anthropic.com',
    protocol: 'messages',
    keyPrefixes: ['sk-ant-'],
    headers: {
      'anthropic-version': '2023-06-01',
      // the provider's own switch for calls made from a web page with the person's own key
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    models: [
      approx('claude-haiku-5-5', 'Claude Haiku 5.5 (fastest)', 1_000_000),
      approx('claude-sonnet-5-6', 'Claude Sonnet 5.6', 1_000_000),
      approx('claude-opus-5-6', 'Claude Opus 5.6', 1_000_000),
    ],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keysUrl: 'https://openrouter.ai/keys',
    host: 'openrouter.ai',
    headers: { 'X-Title': 'PromptAlong' },
    keyPrefixes: ['sk-or-'],
    models: [approx('openrouter/free', 'Any free model (picked for you)', 131_072, true)],
  },
  // The rest are asked for their models once a key is there; `via: 'relay'` because their
  // documentation does not promise that a web page may call them.
  ...(
    [
      ['mistral', 'Mistral', 'https://api.mistral.ai/v1', 'https://console.mistral.ai/api-keys'],
      [
        'deepseek',
        'DeepSeek',
        'https://api.deepseek.com/v1',
        'https://platform.deepseek.com/api_keys',
      ],
      ['xai', 'xAI', 'https://api.x.ai/v1', 'https://console.x.ai', 'xai-'],
      ['cerebras', 'Cerebras', 'https://api.cerebras.ai/v1', 'https://cloud.cerebras.ai', 'csk-'],
      [
        'together',
        'Together AI',
        'https://api.together.xyz/v1',
        'https://api.together.ai/settings/api-keys',
        'tgp_',
      ],
      [
        'fireworks',
        'Fireworks AI',
        'https://api.fireworks.ai/inference/v1',
        'https://app.fireworks.ai/settings/users/api-keys',
        'fw_',
      ],
      [
        'huggingface',
        'Hugging Face',
        'https://router.huggingface.co/v1',
        'https://huggingface.co/settings/tokens',
        'hf_',
      ],
      [
        'nvidia',
        'NVIDIA',
        'https://integrate.api.nvidia.com/v1',
        'https://build.nvidia.com',
        'nvapi-',
      ],
      ['sambanova', 'SambaNova', 'https://api.sambanova.ai/v1', 'https://cloud.sambanova.ai/apis'],
      [
        'moonshot',
        'Moonshot (Kimi)',
        'https://api.moonshot.ai/v1',
        'https://platform.moonshot.ai/console/api-keys',
      ],
      [
        'zai',
        'Z.ai (GLM)',
        'https://api.z.ai/api/paas/v4',
        'https://z.ai/manage-apikey/apikey-list',
      ],
      [
        'qwen',
        'Alibaba (Qwen)',
        'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        'https://modelstudio.console.alibabacloud.com',
      ],
      [
        'cohere',
        'Cohere',
        'https://api.cohere.ai/compatibility/v1',
        'https://dashboard.cohere.com/api-keys',
      ],
      [
        'perplexity',
        'Perplexity',
        'https://api.perplexity.ai',
        'https://www.perplexity.ai/settings/api',
        'pplx-',
      ],
      [
        'deepinfra',
        'DeepInfra',
        'https://api.deepinfra.com/v1/openai',
        'https://deepinfra.com/dash/api_keys',
      ],
      ['sarvam', 'Sarvam AI', 'https://api.sarvam.ai/v2', 'https://dashboard.sarvam.ai'],
    ] as const
  ).map(([id, label, baseUrl, keysUrl, prefix]): Endpoint => ({
    id,
    label,
    baseUrl,
    keysUrl,
    host: new URL(baseUrl).host,
    models: [],
    via: 'relay',
    ...(prefix ? { keyPrefixes: [prefix] } : {}),
  })),
];

/** The id of "another provider": any server that speaks one of the two formats, by address. */
export const CUSTOM_ENDPOINT = 'custom';

export function findEndpoint(id: string | undefined): Endpoint | undefined {
  return ENDPOINTS.find((e) => e.id === id);
}

/** Which provider a pasted key belongs to, by how it starts (longest match; null = cannot tell). */
export function endpointForKey(key: string): Endpoint | null {
  const value = key.trim();
  let best: { endpoint: Endpoint; length: number } | null = null;
  for (const endpoint of ENDPOINTS) {
    for (const prefix of endpoint.keyPrefixes ?? []) {
      if (value.startsWith(prefix) && prefix.length > (best?.length ?? 0)) {
        best = { endpoint, length: prefix.length };
      }
    }
  }
  return best?.endpoint ?? null;
}

/**
 * "Quick answers": models that think before they write are asked to think briefly, so the first
 * word comes sooner. Only for families known to accept the setting; everything else is left alone.
 */
export function quickFields(
  model: string,
  protocol: Endpoint['protocol'],
): Record<string, unknown> {
  const id = model.toLowerCase();
  if (protocol === 'messages') {
    return /claude-(?:opus|sonnet|haiku|fable)-5/u.test(id)
      ? { output_config: { effort: 'low' } }
      : {};
  }
  return /gpt-oss-(?:20|120)b$|^(?:models\/)?gemini-(?:2\.5|3)/u.test(id)
    ? { reasoning_effort: 'low' }
    : {};
}

/**
 * Small open models that run in the browser (prebuilt for the in-browser engine). The engine's
 * default window is 4,096; these windows are passed to it when the model starts (a bigger window
 * needs more graphics memory, so they stay within what the models were trained for and a laptop
 * can hold).
 */
export const WEBLLM_MODELS: readonly ModelInfo[] = [
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen 2.5 0.5B (smallest)',
    contextWindow: 16_384,
    tokenizer: 'exact',
    free: true,
    sizeMb: 945,
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B',
    contextWindow: 16_384,
    tokenizer: 'exact',
    free: true,
    sizeMb: 880,
  },
  {
    id: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
    label: 'SmolLM2 360M (fastest)',
    contextWindow: 8192,
    tokenizer: 'exact',
    free: true,
    sizeMb: 376,
  },
];

export const OLLAMA_SUGGESTED_MODEL = 'llama3.2';

/**
 * The models people can pick. The scripted test model ('mock') is not one of them: it exists only
 * for automated tests (see `allowTestModel`), so the site never offers or ships it.
 */
export const CATALOG: Record<ProviderKind, readonly ModelInfo[]> = {
  mock: [],
  byok: ENDPOINTS.flatMap((e) => e.models),
  webllm: WEBLLM_MODELS,
  ollama: [],
};

/** A new room's model: free, no key, runs in the browser (ADR-013: no demo model on the site). */
export const DEFAULT_MODEL = {
  kind: 'webllm',
  model: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
} as const;
