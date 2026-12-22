import type { ProvenanceStatus } from '../quant/types';

export interface WatchlistItem {
  symbol: string;
  shortName: string;
  price: number;
  change: number;
  changePct: number;
  currency: string;
  sparkline: number[];
  rv21: number | null;
  regimeState: 0 | 1 | 2;
  provenance: ProvenanceStatus;
}

export interface WatchlistResponse {
  items: WatchlistItem[];
  provenance: ProvenanceStatus;
  fetchedAt: string;
  errors?: string[];
}
