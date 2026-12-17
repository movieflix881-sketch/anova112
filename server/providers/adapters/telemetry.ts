import type { ApiAdapterTelemetry, ApiProviderKey } from './types.ts';

const enabledState: Record<ApiProviderKey, boolean> = {
  anivault: true,
  anivexa: true,
  renime: true,
};

const telemetryStore: Record<ApiProviderKey, ApiAdapterTelemetry> = {
  anivault: {
    id: 'anivault',
    name: 'API 1 — AniVault (Primary)',
    baseUrl: 'https://api.anova.cc.cd',
    docsUrl: 'https://api.anova.cc.cd/docs.html',
    enabled: true,
    healthy: true,
    status: 0,
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastLatencyMs: 0,
    avgLatencyMs: 0,
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    partialFallbackCount: 0,
    supportedProviders: ['megaplay', 'anikoto', 'desidub', 'zokoanime'],
    recentErrors: [],
  },
  anivexa: {
    id: 'anivexa',
    name: 'API 2 — Anivexa (Multi-Provider Stream)',
    baseUrl: 'https://api2.anova.cc.cd',
    docsUrl: 'https://api2.anova.cc.cd/docs.html',
    enabled: true,
    healthy: true,
    status: 0,
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastLatencyMs: 0,
    avgLatencyMs: 0,
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    partialFallbackCount: 0,
    supportedProviders: [
      'reanime',
      'animesalt',
      'kaa',
      'mmani',
      'animedunya',
      'animegg',
      'anihq',
      'anikoto',
      'animenosub',
      'anizone',
      'aniwaves',
      'pahenime',
      'animeonsen',
      'anipm',
      'animeheaven',
    ],
    recentErrors: [],
  },
  renime: {
    id: 'renime',
    name: 'API 3 — ReNime (Multi-Audio & Regional)',
    baseUrl: 'https://api3.anova.cc.cd',
    docsUrl: 'https://api3.anova.cc.cd/docs.html',
    enabled: true,
    healthy: true,
    status: 0,
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastLatencyMs: 0,
    avgLatencyMs: 0,
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    partialFallbackCount: 0,
    supportedProviders: ['animesalt', 'watchanimeworld', 'tooniboy'],
    recentErrors: [],
  },
};

export function isAdapterEnabled(id: ApiProviderKey): boolean {
  return enabledState[id] !== false;
}

export function setAdapterEnabled(id: ApiProviderKey, enabled: boolean): void {
  enabledState[id] = Boolean(enabled);
  telemetryStore[id].enabled = enabledState[id];
}

export function updateAdapterBaseUrl(id: ApiProviderKey, baseUrl: string): void {
  if (baseUrl) {
    telemetryStore[id].baseUrl = baseUrl;
  }
}

export function recordAdapterSuccess(
  id: ApiProviderKey,
  opts: { latencyMs: number; status?: number; providers?: string[]; partialFallback?: boolean }
): void {
  const entry = telemetryStore[id];
  entry.totalRequests += 1;
  entry.successfulRequests += 1;
  entry.healthy = true;
  entry.status = opts.status || 200;
  entry.lastCheckedAt = Date.now();
  entry.lastSuccessAt = entry.lastCheckedAt;
  entry.lastLatencyMs = Math.max(0, Math.round(opts.latencyMs));
  entry.avgLatencyMs = entry.avgLatencyMs
    ? Math.round(entry.avgLatencyMs * 0.7 + entry.lastLatencyMs * 0.3)
    : entry.lastLatencyMs;
  if (opts.partialFallback) {
    entry.partialFallbackCount += 1;
  }
  if (Array.isArray(opts.providers) && opts.providers.length > 0) {
    entry.supportedProviders = Array.from(new Set(opts.providers.map((p) => String(p).toLowerCase())));
  }
}

export function recordAdapterFailure(
  id: ApiProviderKey,
  opts: { latencyMs: number; status?: number; endpoint: string; message: string; markUnhealthy?: boolean }
): void {
  const entry = telemetryStore[id];
  entry.totalRequests += 1;
  entry.failedRequests += 1;
  entry.lastCheckedAt = Date.now();
  entry.lastLatencyMs = Math.max(0, Math.round(opts.latencyMs));
  if (opts.status !== undefined) entry.status = opts.status;
  if (opts.markUnhealthy) {
    entry.healthy = false;
  }
  entry.recentErrors.unshift({
    timestamp: Date.now(),
    endpoint: opts.endpoint,
    status: opts.status,
    message: String(opts.message || 'Unknown error').slice(0, 220),
  });
  if (entry.recentErrors.length > 20) {
    entry.recentErrors.length = 20;
  }
}

export function getAdapterTelemetrySnapshot(id: ApiProviderKey): ApiAdapterTelemetry {
  return {
    ...telemetryStore[id],
    enabled: enabledState[id],
    recentErrors: [...telemetryStore[id].recentErrors],
    supportedProviders: [...telemetryStore[id].supportedProviders],
  };
}

export function getAllAdapterTelemetrySnapshots(): ApiAdapterTelemetry[] {
  return [
    getAdapterTelemetrySnapshot('anivault'),
    getAdapterTelemetrySnapshot('anivexa'),
    getAdapterTelemetrySnapshot('renime'),
  ];
}
