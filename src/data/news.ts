import type { Instrument } from '../domain/types';
import type { ProviderSettings } from './providers/types';
import { fetchText } from './http';

/**
 * Headlines come straight from public feeds, read in the browser. Most feeds don't let a
 * browser read them directly; those go through the proxy set in Settings, if there is one.
 */
export interface NewsSource {
  id: string;
  name: string;
  kind: 'rss' | 'gdelt';
  /** {symbol} and {query} are filled in for the market on screen. */
  url: string;
  /** Which markets this source speaks about. */
  scope: 'crypto' | 'stocks' | 'any';
  builtin?: boolean;
}

export interface Headline {
  id: string;
  sourceId: string;
  source: string;
  title: string;
  link: string;
  time: number;
  summary?: string;
}

export const BUILTIN_SOURCES: NewsSource[] = [
  { id: 'coindesk', name: 'CoinDesk', kind: 'rss', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', scope: 'crypto', builtin: true },
  { id: 'cointelegraph', name: 'Cointelegraph', kind: 'rss', url: 'https://cointelegraph.com/rss', scope: 'crypto', builtin: true },
  { id: 'decrypt', name: 'Decrypt', kind: 'rss', url: 'https://decrypt.co/feed', scope: 'crypto', builtin: true },
  { id: 'yahoo', name: 'Yahoo Finance', kind: 'rss', url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s={symbol}&region=US&lang=en-US', scope: 'stocks', builtin: true },
  { id: 'gdelt', name: 'GDELT world news', kind: 'gdelt', url: 'https://api.gdeltproject.org/api/v2/doc/doc?query={query}&mode=artlist&format=json&maxrecords=60&timespan=7d&sort=datedesc', scope: 'any', builtin: true },
];

export function sourceFits(source: NewsSource, instrument: Instrument): boolean {
  if (source.scope === 'any') return true;
  const crypto = instrument.assetClass === 'crypto';
  return source.scope === 'crypto' ? crypto : !crypto;
}

function text(node: Element | null | undefined): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function stripTags(html: string): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function hash(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function safeLink(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

/** RSS 2.0 and Atom. Items without a readable time are dropped: an impact needs a moment. */
export function parseFeed(xml: string, source: Pick<NewsSource, 'id' | 'name'>): Headline[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error(`${source.name} didn't send a readable feed.`);
  const items = [...doc.querySelectorAll('item, entry')];
  const out: Headline[] = [];
  for (const item of items) {
    const title = stripTags(text(item.querySelector('title')));
    // Atom entries can carry several links; the article is the "alternate" one (or the one without rel).
    const links = [...item.querySelectorAll('link')];
    const linkNode = links.find((node) => !node.getAttribute('rel') || node.getAttribute('rel') === 'alternate') ?? links[0];
    const link = safeLink(linkNode?.getAttribute('href') || text(linkNode));
    const when = text(item.querySelector('pubDate')) || text(item.querySelector('published')) || text(item.querySelector('updated')) || text(item.getElementsByTagName('dc:date')[0]);
    const time = Date.parse(when);
    if (!title || !Number.isFinite(time)) continue;
    const summary = stripTags(text(item.querySelector('description')) || text(item.querySelector('summary'))).slice(0, 280);
    out.push({ id: `${source.id}:${hash(link || title)}`, sourceId: source.id, source: source.name, title, link, time, summary: summary || undefined });
  }
  return out;
}

interface GdeltArticle {
  url?: string;
  title?: string;
  seendate?: string;
  domain?: string;
}

export function parseGdelt(json: string, source: Pick<NewsSource, 'id' | 'name'>): Headline[] {
  let data: { articles?: GdeltArticle[] };
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error(`${source.name} didn't send readable results.`);
  }
  const out: Headline[] = [];
  for (const article of data.articles ?? []) {
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(article.seendate ?? '');
    if (!article.title || !match) continue;
    const time = Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]);
    const link = safeLink(article.url ?? '');
    out.push({ id: `${source.id}:${hash(link || article.title)}`, sourceId: source.id, source: article.domain || source.name, title: article.title.trim(), link, time });
  }
  return out;
}

export function gdeltQuery(instrument: Instrument): string {
  const name = instrument.name.replace(/\b(inc|corp|corporation|plc|ltd|class [a-z]|token)\b\.?/gi, '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim();
  const terms = [...new Set([name, instrument.base].filter((term) => term && term.length >= 3))];
  return terms.length > 1 ? `(${terms.map((term) => (term.includes(' ') ? `"${term}"` : term)).join(' OR ')})` : terms[0] || instrument.symbol;
}

export function sourceUrl(source: NewsSource, instrument: Instrument): string {
  const symbol = instrument.provider === 'yahoo' ? instrument.symbol : instrument.base;
  return source.url.replace('{symbol}', encodeURIComponent(symbol)).replace('{query}', encodeURIComponent(gdeltQuery(instrument)));
}

export async function loadSource(source: NewsSource, instrument: Instrument, settings: ProviderSettings, signal?: AbortSignal): Promise<Headline[]> {
  const body = await fetchText(sourceUrl(source, instrument), { signal, label: source.name, proxyTemplate: settings.proxyTemplate || undefined });
  return source.kind === 'gdelt' ? parseGdelt(body, source) : parseFeed(body, source);
}
