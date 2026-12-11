import type { ProviderId } from '../../domain/types';
import { binance } from './binance';
import { bybit, coinbase, okx } from './crypto';
import { twelveData, yahoo } from './stocks';
import type { Provider } from './types';

export const PROVIDERS: Provider[] = [binance, bybit, okx, coinbase, yahoo, twelveData];

export function providerById(id: string | null | undefined): Provider | undefined {
  return PROVIDERS.find((provider) => provider.id === id);
}

export function requireProvider(id: ProviderId): Provider {
  return providerById(id) ?? binance;
}

export type { Provider } from './types';
