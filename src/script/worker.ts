/// <reference lib="webworker" />
import { execute } from './engine';
import type { RunRequest } from './types';

/*
 * Scripts can be shared, so this worker is locked down before any of them runs:
 * - no way to reach the network, storage, timers or other pages (removed from the global scope);
 * - the built-in objects are frozen, so one script can't change Math.max or Array.prototype
 *   and quietly alter what every later script, backtest or bot computes;
 * - the global scope takes no new names, so nothing carries over from one run to the next;
 * - a script can't listen to or answer other runs' messages.
 * The page also forbids loading code from other sites (its content security policy), which
 * covers dynamic import() in here, since this worker is started from the page's own code.
 */
const scope = self as unknown as Record<string, unknown>;
const post = self.postMessage.bind(self);
// Taken before the lockdown below removes them from reach.
self.addEventListener('message', (event: MessageEvent<RunRequest>) => {
  post(execute(event.data));
});

const REMOVE = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'Worker',
  'SharedWorker', 'BroadcastChannel', 'MessageChannel', 'FontFace', 'fonts', 'RTCPeerConnection', 'Notification', 'Request',
  'postMessage', 'close', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask', 'requestAnimationFrame',
  'addEventListener', 'removeEventListener', 'dispatchEvent', 'onerror', 'onmessageerror', 'navigator', 'location',
];
for (const name of REMOVE) {
  try {
    Object.defineProperty(scope, name, { value: undefined, configurable: false, writable: false });
  } catch {
    // Not every worker scope has every name.
  }
}
// The same calls through EventTarget.prototype would let a script hear other runs' requests.
try {
  const noop = () => undefined;
  Object.defineProperty(EventTarget.prototype, 'addEventListener', { value: noop, configurable: false, writable: false });
  Object.defineProperty(EventTarget.prototype, 'dispatchEvent', { value: noop, configurable: false, writable: false });
} catch {
  // Locked already.
}

const INTRINSICS = [
  'Object', 'Function', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'JSON', 'Date', 'RegExp', 'Map', 'Set',
  'WeakMap', 'WeakSet', 'WeakRef', 'Promise', 'Reflect', 'Proxy', 'Intl', 'Error', 'TypeError', 'RangeError', 'SyntaxError',
  'ReferenceError', 'EvalError', 'URIError', 'AggregateError', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Atomics',
  'Float64Array', 'Float32Array', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array',
  'Uint32Array', 'BigInt64Array', 'BigUint64Array', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'encodeURIComponent',
  'decodeURIComponent', 'encodeURI', 'decodeURI', 'structuredClone', 'console', 'performance', 'EventTarget', 'globalThis', 'self',
];

function deepFreeze(value: unknown, seen: Set<unknown>): void {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null || seen.has(value)) return;
  seen.add(value);
  for (const key of Reflect.ownKeys(value as object)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) continue;
    if ('value' in descriptor) deepFreeze(descriptor.value, seen);
    else {
      deepFreeze(descriptor.get, seen);
      deepFreeze(descriptor.set, seen);
    }
  }
  deepFreeze(Object.getPrototypeOf(value), seen);
  try {
    Object.freeze(value);
  } catch {
    // Some host objects refuse; the binding below still can't be replaced.
  }
}

const seen = new Set<unknown>([scope]);
// Hidden intrinsics a script can reach without a global name.
const hidden = [
  Object.getPrototypeOf(function* generator() { /* empty */ }),
  Object.getPrototypeOf(async function asyncFn() { /* empty */ }),
  Object.getPrototypeOf(async function* asyncGen() { /* empty */ }),
  Object.getPrototypeOf(Uint8Array),
  Object.getPrototypeOf([][Symbol.iterator]()),
  Object.getPrototypeOf(new Map().entries()),
  Object.getPrototypeOf(new Set().values()),
  Object.getPrototypeOf(''[Symbol.iterator]()),
];
for (const value of hidden) deepFreeze(value, seen);
for (const name of INTRINSICS) {
  if (name === 'globalThis' || name === 'self') continue;
  deepFreeze(scope[name], seen);
}
for (const name of INTRINSICS) {
  try {
    Object.defineProperty(scope, name, { value: scope[name], configurable: false, writable: false });
  } catch {
    // Already fixed by the platform.
  }
}

// No other handler can be set, so no script can read the other runs' requests.
try {
  Object.defineProperty(scope, 'onmessage', { value: null, configurable: false, writable: false });
} catch {
  // Locked already.
}
Object.preventExtensions(scope);
