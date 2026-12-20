'use strict';

const { cache, withCache, invalidate } = require('../src/utils/cache');

beforeEach(() => cache.flushAll());
afterAll(() => cache.close());   // the TTL sweeper holds the process open otherwise

describe('withCache', () => {
  test('calls the fetcher once and serves the rest from memory', async () => {
    const fetcher = jest.fn().mockResolvedValue({ value: 42 });

    const first = await withCache('k', 60, fetcher);
    const second = await withCache('k', 60, fetcher);

    expect(first).toEqual({ value: 42 });
    expect(second).toEqual({ value: 42 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test('different keys do not share an entry', async () => {
    await withCache('a', 60, async () => 'A');
    await withCache('b', 60, async () => 'B');
    expect(await withCache('a', 60, async () => 'changed')).toBe('A');
    expect(await withCache('b', 60, async () => 'changed')).toBe('B');
  });

  test('a rejected fetch is not cached, so the next call retries', async () => {
    const fetcher = jest.fn()
      .mockRejectedValueOnce(new Error('HubSpot timed out'))
      .mockResolvedValueOnce('recovered');

    await expect(withCache('k', 60, fetcher)).rejects.toThrow('HubSpot timed out');
    await expect(withCache('k', 60, fetcher)).resolves.toBe('recovered');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('a cached falsy value is still a hit, not a miss', async () => {
    // `0` is a legitimate forecast. Caching that must not re-query HubSpot
    // every time, which a truthiness check would.
    const fetcher = jest.fn().mockResolvedValue(0);
    expect(await withCache('zero', 60, fetcher)).toBe(0);
    expect(await withCache('zero', 60, fetcher)).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test('an entry past its TTL is fetched again', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    await withCache('k', 1, fetcher);
    cache.set('k', 'old', -1);                 // expire it without waiting
    expect(await withCache('k', 1, fetcher)).toBe('new');
  });
});

describe('invalidate', () => {
  test('clears every key with the prefix and leaves the others', async () => {
    await withCache('forecast:weighted:q1', 60, async () => 1);
    await withCache('forecast:category:q1', 60, async () => 2);
    await withCache('deals:all', 60, async () => 3);

    invalidate('forecast:');

    expect(cache.get('forecast:weighted:q1')).toBeUndefined();
    expect(cache.get('forecast:category:q1')).toBeUndefined();
    expect(cache.get('deals:all')).toBe(3);
  });

  test('a prefix matching nothing is a no-op, not an error', () => {
    cache.set('deals:all', 3);
    expect(() => invalidate('nothing:')).not.toThrow();
    expect(cache.get('deals:all')).toBe(3);
  });

  test('matching is by prefix, not substring', () => {
    cache.set('forecast:a', 1);
    cache.set('x:forecast:b', 2);
    invalidate('forecast:');
    expect(cache.get('forecast:a')).toBeUndefined();
    expect(cache.get('x:forecast:b')).toBe(2);
  });
});
