import { describe, expect, it } from 'vitest';
import { canTranscribe, transcribe } from './transcribe';

describe('speech to text', () => {
  it('sends the sound with the key to its own provider and returns the words', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const text = await transcribe(
      'groq',
      'gsk_x',
      new Blob(['a'], { type: 'audio/webm;codecs=opus' }),
      {
        fetch: (url, init) => {
          seen = { url: url as string, init: init ?? {} };
          return Promise.resolve(Response.json({ text: ' namaste ' }));
        },
      },
    );
    expect(text).toBe('namaste');
    const { url, init } = seen as unknown as { url: string; init: { body: FormData } };
    expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect(init.body.get('model')).toBe('whisper-large-v3-turbo');
    expect((init.body.get('file') as File).name).toBe('speech.webm');
  });

  it('never repeats the key in an error', async () => {
    const failed = transcribe('groq', 'gsk_secret123', new Blob(['a']), {
      fetch: () => Promise.resolve(new Response('bad key gsk_secret123', { status: 401 })),
    });
    await expect(failed).rejects.toMatchObject({ code: 'auth' });
    await expect(failed).rejects.not.toThrow('gsk_secret123');
  });

  it('only knows the providers that offer it', () => {
    expect(canTranscribe('groq')).toBe(true);
    expect(canTranscribe('mistral')).toBe(false);
    expect(canTranscribe(undefined)).toBe(false);
  });
});
