import { likeLiteral } from './search';

describe('likeLiteral', () => {
  it('escapes LIKE wildcards and the escape character, and nothing else', () => {
    expect(likeLiteral('100%')).toBe(String.raw`100\%`);
    expect(likeLiteral('a_b')).toBe(String.raw`a\_b`);
    expect(likeLiteral(String.raw`back\slash`)).toBe(String.raw`back\\slash`);
    expect(likeLiteral("O'Brien")).toBe("O'Brien");
    expect(likeLiteral('Rohan')).toBe('Rohan');
  });
});
