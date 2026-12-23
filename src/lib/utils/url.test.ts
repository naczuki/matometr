import { describe, it, expect } from 'vitest';
import { trimUrlEnd } from './url';

describe('trimUrlEnd', () => {
  it('末尾の半角の句読点を外す', () => {
    expect(trimUrlEnd('https://example.com/foo.')).toBe('https://example.com/foo');
    expect(trimUrlEnd('https://example.com/foo?!')).toBe('https://example.com/foo');
  });

  it('対になっていない閉じかっこだけを外す', () => {
    expect(trimUrlEnd('https://example.com/a_(b)')).toBe('https://example.com/a_(b)');
    expect(trimUrlEnd('https://example.com/a_(b)).')).toBe('https://example.com/a_(b)');
    expect(trimUrlEnd('https://example.com/foo)')).toBe('https://example.com/foo');
  });

  it('途中の記号や末尾の / ・ _ は残す', () => {
    expect(trimUrlEnd('https://example.com/a.b/?q=1,2/')).toBe('https://example.com/a.b/?q=1,2/');
    expect(trimUrlEnd('https://youtu.be/abc_')).toBe('https://youtu.be/abc_');
  });
});
