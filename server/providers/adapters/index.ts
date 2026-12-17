import { getCanonicalDiagnosticsSummary } from '../../core/canonicalIdentity.ts';
import { getCacheStats } from '../../cache.ts';
import { checkAniVaultAdapterHealth } from './anivaultAdapter.ts';
import { checkAnivexaAdapterHealth } from './anivexaAdapter.ts';
import { checkRenimeAdapterHealth } from './renimeAdapter.ts';
import {
  getAllAdapterTelemetrySnapshots,
  isAdapterEnabled,
  setAdapterEnabled,
} from './telemetry.ts';
import type { ApiProviderKey } from './types.ts';

export * from './types.ts';
export * from './telemetry.ts';
export * from './anivaultAdapter.ts';
export * from './anivexaAdapter.ts';
export * from './renimeAdapter.ts';

export async function refreshAllAdapterHealth() {
  const [anivault, anivexa, renime] = await Promise.all([
    checkAniVaultAdapterHealth().catch((e) => ({
      id: 'anivault' as const,
      ok: false,
      status: 0,
      latencyMs: 0,
      baseUrl: 'https://api.anova.cc.cd',
      providers: [],
      error: e?.message || 'Health check failed',
    })),
    checkAnivexaAdapterHealth().catch((e) => ({
      id: 'anivexa' as const,
      ok: false,
      status: 0,
      latencyMs: 0,
      baseUrl: 'https://api2.anova.cc.cd',
      providers: [],
      error: e?.message || 'Health check failed',
    })),
    checkRenimeAdapterHealth().catch((e) => ({
      id: 'renime' as const,
      ok: false,
      status: 0,
      latencyMs: 0,
      baseUrl: 'https://api3.anova.cc.cd',
      providers: [],
      error: e?.message || 'Health check failed',
    })),
  ]);
  return { anivault, anivexa, renime };
}

export async function getAdaptersDiagnosticsSummary(forceRefreshHealth: boolean = false) {
  let liveHealth: Awaited<ReturnType<typeof refreshAllAdapterHealth>> | null = null;
  const snapshots = getAllAdapterTelemetrySnapshots();
  const neverChecked = snapshots.some((s) => s.lastCheckedAt === null);

  if (forceRefreshHealth || neverChecked) {
    liveHealth = await refreshAllAdapterHealth();
  }

  return {
    generatedAt: Date.now(),
    adapters: getAllAdapterTelemetrySnapshots(),
    liveHealth,
    canonicalMappings: getCanonicalDiagnosticsSummary(),
    cache: getCacheStats(),
    controls: {
      anivaultEnabled: isAdapterEnabled('anivault'),
      anivexaEnabled: isAdapterEnabled('anivexa'),
      renimeEnabled: isAdapterEnabled('renime'),
    },
  };
}

export function toggleAdapterState(id: ApiProviderKey, enabled: boolean) {
  setAdapterEnabled(id, enabled);
  return { id, enabled: isAdapterEnabled(id) };
}
