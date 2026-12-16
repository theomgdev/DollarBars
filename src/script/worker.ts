/// <reference lib="webworker" />
import { execute } from './engine';
import type { RunRequest } from './types';

// Scripts can be shared, so they get no way to reach the network or storage from here.
const scope = self as unknown as Record<string, unknown>;
const post = self.postMessage.bind(self);
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker', 'BroadcastChannel']) {
  try {
    Object.defineProperty(scope, name, { value: undefined, configurable: false, writable: false });
  } catch {
    // Not every worker scope has every name.
  }
}

self.onmessage = (event: MessageEvent<RunRequest>) => {
  post(execute(event.data));
};
