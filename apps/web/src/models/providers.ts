import {
  ByokProvider,
  MockProvider,
  OllamaProvider,
  WebLlmProvider,
  keyIdFor,
  type Provider,
  type RoomModelChoice,
} from '@promptalong/providers';
import { setEngineCounter } from '../context/tokens';
import { keyStore } from '../keys/key-store';
import { needsNoKey } from './local-endpoint';
import { relay } from './relay';
import { webLlmLoader } from './webllm-loader';

/**
 * One instance per kind for the whole tab (the in-browser engine is expensive to start). The
 * scripted test model exists only in test builds; the site's build drops it.
 */
const testProvider = __TEST_MODEL__ ? new MockProvider() : null;
export const ollamaProvider = new OllamaProvider();
export const webLlmProvider = new WebLlmProvider(webLlmLoader);
// the budget counts with the in-browser model's own tokenizer once that model is started
setEngineCounter((model, texts) => webLlmProvider.countTokens(model, texts));

export function providerFor(choice: RoomModelChoice): Provider {
  switch (choice.kind) {
    case 'mock':
      // (a room saved with the test model reads as the default model on the site)
      return testProvider ?? webLlmProvider;
    case 'ollama':
      return ollamaProvider;
    case 'webllm':
      return webLlmProvider;
    case 'byok': {
      const endpoint = choice.endpoint ?? '';
      return new ByokProvider({
        endpoint,
        ...(choice.baseUrl ? { baseUrl: choice.baseUrl } : {}),
        ...(choice.protocol ? { protocol: choice.protocol } : {}),
        getKey: async () =>
          (await keyStore.get(keyIdFor(choice))) ?? (needsNoKey(choice) ? '' : null),
        relay: relay(),
      });
    }
  }
}
