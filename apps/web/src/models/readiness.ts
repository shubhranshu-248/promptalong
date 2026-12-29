import { keyIdFor, type RoomModelChoice } from '@promptalong/providers';
import { keyStore } from '../keys/key-store';
import { needsNoKey } from './local-endpoint';
import { isWebLlmReady } from './webllm-state';

/** Can this browser call the model right now (it has the key, or the model is running)? */
export async function canCall(choice: RoomModelChoice): Promise<boolean> {
  if (choice.kind === 'webllm') return isWebLlmReady(choice.model);
  if (choice.kind !== 'byok') return true;
  await keyStore.ready();
  return hasKeyFor(choice);
}

export function hasKeyFor(choice: RoomModelChoice): boolean {
  return keyStore.has(keyIdFor(choice)) || needsNoKey(choice);
}
