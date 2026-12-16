// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { gdeltQuery, parseFeed, parseGdelt, sourceUrl, BUILTIN_SOURCES } from './news';
import type { Instrument } from '../domain/types';

const source = { id: 'test', name: 'Test feed' };

describe('news feeds', () => {
  it('reads RSS items and drops ones without a time', () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item><title><![CDATA[Bitcoin <b>jumps</b>]]></title><link>https://example.com/a</link><pubDate>Tue, 15 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Big day&lt;/p&gt;</description></item>
      <item><title>No time</title><link>https://example.com/b</link></item>
      <item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Tue, 15 Dec 2026 11:00:00 GMT</pubDate></item>
    </channel></rss>`;
    const items = parseFeed(xml, source);
    expect(items).toHaveLength(2);
    expect(items[0].title).toBe('Bitcoin jumps');
    expect(items[0].summary).toBe('Big day');
    expect(items[0].time).toBe(Date.UTC(2026, 11, 15, 10));
    expect(items[1].link).toBe('');
  });

  it('reads Atom entries', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Rates held</title><link href="https://example.com/r"/><updated>2026-12-15T18:00:00Z</updated></entry></feed>`;
    const [item] = parseFeed(xml, source);
    expect(item.link).toBe('https://example.com/r');
    expect(item.time).toBe(Date.UTC(2026, 11, 15, 18));
  });

  it('reads GDELT article lists', () => {
    const json = JSON.stringify({ articles: [{ url: 'https://news.example/x', title: 'Fed holds rates', seendate: '20261215T190000Z', domain: 'news.example' }] });
    const [item] = parseGdelt(json, source);
    expect(item.source).toBe('news.example');
    expect(item.time).toBe(Date.UTC(2026, 11, 15, 19));
  });

  it('fills the market into feed addresses', () => {
    const apple = { provider: 'yahoo', symbol: 'AAPL', base: 'AAPL', quote: 'USD', name: 'Apple Inc.', assetClass: 'stock' } as Instrument;
    expect(sourceUrl(BUILTIN_SOURCES.find((item) => item.id === 'yahoo')!, apple)).toContain('s=AAPL');
    expect(gdeltQuery(apple)).toBe('(Apple OR AAPL)');
  });
});
