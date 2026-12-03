import { diffById } from '../diff';

describe('diffById', () => {
  const a = { id: 'a', v: 1 };
  const b = { id: 'b', v: 1 };

  test('reports nothing for the same items', () => {
    expect(diffById([a, b], [a, b])).toEqual({ upserted: [], removedIds: [] });
  });

  test('reports new and replaced items as upserts and missing ids as removals', () => {
    const b2 = { id: 'b', v: 2 };
    const c = { id: 'c', v: 1 };
    expect(diffById([a, b], [b2, c])).toEqual({ upserted: [b2, c], removedIds: ['a'] });
  });

  test('ignores reordering', () => {
    expect(diffById([a, b], [b, a])).toEqual({ upserted: [], removedIds: [] });
  });
});
