/**
 * Sharing without a server: a script travels inside the link itself, compressed into the
 * part after #, which browsers never send to any server.
 */

const PARAM = 'script';
/** Links get unwieldy past this; scripts that long are better shared as files. */
export const MAX_SHARED_SOURCE = 40_000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const output = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(output).arrayBuffer());
}

/** Inflates at most `limit` bytes, so a tiny link can't unpack into gigabytes before it is checked. */
async function inflateCapped(bytes: Uint8Array, limit: number): Promise<Uint8Array> {
  if (bytes.length > limit) throw new Error('That script is too long to open from a link.');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw new Error('That script link is damaged.');
    }
    if (chunk.done) break;
    size += chunk.value.length;
    if (size > limit) {
      reader.cancel().catch(() => undefined);
      throw new Error('That script is too long to open from a link.');
    }
    parts.push(chunk.value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const canCompress = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

/** "z" + deflated text where the browser can compress, "p" + plain text otherwise. */
export async function encodeScript(source: string): Promise<string> {
  const bytes = new TextEncoder().encode(source);
  if (canCompress()) return 'z' + toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')));
  return 'p' + toBase64Url(bytes);
}

export async function decodeScript(payload: string): Promise<string> {
  const kind = payload[0];
  const bytes = fromBase64Url(payload.slice(1));
  let text: string;
  if (kind === 'z') {
    if (!canCompress()) throw new Error('This browser cannot open compressed script links.');
    text = new TextDecoder().decode(await inflateCapped(bytes, MAX_SHARED_SOURCE * 4));
  } else if (kind === 'p') text = new TextDecoder().decode(bytes);
  else throw new Error('That script link is damaged.');
  if (text.length > MAX_SHARED_SOURCE) throw new Error('That script is too long to open from a link.');
  return text;
}

export async function scriptLink(source: string, base = `${window.location.origin}${window.location.pathname}`): Promise<string> {
  return `${base}#${PARAM}=${await encodeScript(source)}`;
}

/** The payload of a shared script in the current address, if any. */
export function sharedScriptPayload(hash = window.location.hash): string | undefined {
  const match = hash.match(new RegExp(`[#&]${PARAM}=([A-Za-z0-9_-]+)`));
  return match?.[1];
}

/** Takes the script out of the address once it has been read, so a reload doesn't ask again. */
export function clearSharedScript(): void {
  const { pathname, search } = window.location;
  window.history.replaceState(null, '', `${pathname}${search}`);
}
