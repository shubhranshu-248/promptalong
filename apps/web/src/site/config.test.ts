import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, readConfig } from './config';
import { cleanError, codePlace, placeOf } from './errors';

describe('site settings', () => {
  it('anything malformed is the standard setting', () => {
    expect(readConfig(null)).toEqual(DEFAULT_CONFIG);
    expect(readConfig({ banner: 5, room_idle_days: 'x', prompt_ideas: 'x' })).toEqual(
      DEFAULT_CONFIG,
    );
  });
  it('reads what the admin set', () => {
    const c = readConfig({
      maintenance: true,
      allow_create: false,
      banner: { on: true, text: 'Hi', tone: 'warn' },
      room_idle_days: 7,
      prompt_ideas: ['Plan our trip', '', 3],
    });
    expect(c).toMatchObject({
      maintenance: true,
      allowCreate: false,
      allowJoin: true,
      banner: { on: true, text: 'Hi', tone: 'warn' },
      idleDays: 7,
      promptIdeas: ['Plan our trip'],
    });
  });
  it('an announcement without text is off', () => {
    expect(readConfig({ banner: { on: true, text: ' ', tone: 'info' } }).banner.on).toBe(false);
  });
});

describe('error reports hold no content', () => {
  it('takes out quoted text, addresses, e-mail and keys', () => {
    const out = cleanError(
      `SyntaxError: Unexpected token 'M', "My secret plan" is not valid JSON at https://x.y/r/K7QM2X for a@b.co sk-abcdefghijklmnopqrstuvwxyz123`,
    );
    expect(out).not.toMatch(/secret|K7QM2X|a@b|sk-abc/u);
    expect(out).toContain('SyntaxError');
  });
  it('says where, without the room code', () => {
    expect(placeOf('/r/K7QM2X')).toBe('/r/:code');
    expect(codePlace('Error: x\n at f (https://h/assets/RoomPage-a1.js:12:40)')).toBe(
      'RoomPage-a1.js:12:40',
    );
  });
});
