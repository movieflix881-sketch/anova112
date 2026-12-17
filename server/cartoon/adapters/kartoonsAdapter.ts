import axios from 'axios';
import { validateExternalHttpUrlSync } from '../../core/urlSecurity.ts';
import { classifyCartoonCandidate, normalizeCartoonSlug } from '../classifier.ts';
import {
  getKartoonsServerTokenPolicy,
  readAuthorizedKartoonsServerToken,
} from '../configStore.ts';
import type {
  CartoonAudioTrack,
  CartoonContentType,
  CartoonItem,
  CartoonServerOption,
  CartoonStreamResult,
  CartoonSubtitleTrack,
} from '../types.ts';

const REQUEST_TIMEOUT_MS = 10_000;

function sanitizeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim();
  if (!candidate) return null;
  const check = validateExternalHttpUrlSync(candidate);
  return check.ok ? candidate : null;
}

/**
 * Strips any accidental token query parameter so server-side tokens are NEVER
 * leaked into client-visible stream/subtitle URLs or logs.
 */
function stripSensitiveTokenParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of ['token', 'api_key', 'apikey', 'key', 'secret', 'access_token']) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export interface KartoonsAdapterOptions {
  baseUrl?: string;
  httpGet?: (url: string, config?: Record<string, unknown>) => Promise<{ status: number; data: any }>;
}

/**
 * Compliant Kartoons Cartoon adapter.
 *
 * Security & Compliance Invariants:
 * - Ordinary users are NEVER prompted for a Kartoons token or sign-in.
 * - Token is read ONLY from backend env `KARTOONS_SERVER_TOKEN` AND ONLY used when
 *   `KARTOONS_SERVER_TOKEN_AUTHORIZED=true` confirms explicit provider permission.
 * - Never bypasses auth, never scrapes private endpoints, and never fabricates streams/subtitles.
 * - If token is missing, unauthorized, or rejected (401/403), returns honest unavailable metadata.
 */
export class KartoonsCartoonAdapter {
  private readonly baseUrl: string;
  private readonly httpGet: (
    url: string,
    config?: Record<string, unknown>
  ) => Promise<{ status: number; data: any }>;

  constructor(options: KartoonsAdapterOptions = {}) {
    this.baseUrl = (options.baseUrl || process.env.KARTOONS_API_BASE_URL || '')
      .trim()
      .replace(/\/+$/, '');
    this.httpGet =
      options.httpGet ||
      (async (url: string, config?: Record<string, unknown>) => {
        const res = await axios.get(url, {
          timeout: REQUEST_TIMEOUT_MS,
          validateStatus: () => true,
          ...config,
        });
        return { status: res.status, data: res.data };
      });
  }

  private assertSafeBaseUrl(): string {
    if (!this.baseUrl) {
      throw new Error('KARTOONS_API_BASE_URL is not configured.');
    }
    const check = validateExternalHttpUrlSync(this.baseUrl);
    if (!check.ok) {
      throw new Error(`Blocked unsafe Kartoons base URL: ${check.reason || 'invalid URL'}`);
    }
    return this.baseUrl;
  }

  async checkHealth(): Promise<{ ok: boolean; status: number; latencyMs: number; message: string }> {
    const start = Date.now();
    const policy = getKartoonsServerTokenPolicy();

    if (!this.baseUrl) {
      return {
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        message: 'KARTOONS_API_BASE_URL is not configured. Public catalog and protected streams are unavailable.',
      };
    }

    try {
      const base = this.assertSafeBaseUrl();
      const res = await this.httpGet(`${base}/api/shows`, {
        headers: { Accept: 'application/json' },
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          status: res.status,
          latencyMs: Date.now() - start,
          message: policy.streamsPermitted
            ? `Kartoons returned HTTP ${res.status}. Verify server token permissions.`
            : `Kartoons endpoint requires authentication (HTTP ${res.status}). Shared server-side token is not enabled/authorized.`,
        };
      }
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        latencyMs: Date.now() - start,
        message:
          res.status >= 200 && res.status < 300
            ? policy.streamsPermitted
              ? 'Kartoons endpoint reachable (authorized server token active).'
              : 'Kartoons public metadata reachable; protected streams remain disabled pending explicit shared-token authorization.'
            : `Kartoons responded with HTTP ${res.status}`,
      };
    } catch (err: any) {
      return {
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        message: err?.message || 'Unable to reach Kartoons endpoint',
      };
    }
  }

  async listPublicCatalog(
    expectedType: CartoonContentType,
    page = 1
  ): Promise<{
    items: CartoonItem[];
    currentPage: number;
    totalPages: number;
    filteredOutCount: number;
    authBlocked?: boolean;
    message?: string;
  }> {
    if (!this.baseUrl) {
      return {
        items: [],
        currentPage: page,
        totalPages: 1,
        filteredOutCount: 0,
        message: 'KARTOONS_API_BASE_URL is not configured.',
      };
    }

    const base = this.assertSafeBaseUrl();
    const endpoint =
      expectedType === 'movie'
        ? `${base}/api/movies?page=${encodeURIComponent(String(page))}`
        : `${base}/api/shows?page=${encodeURIComponent(String(page))}`;

    const res = await this.httpGet(endpoint, { headers: { Accept: 'application/json' } });

    if (res.status === 401 || res.status === 403) {
      return {
        items: [],
        currentPage: page,
        totalPages: 1,
        filteredOutCount: 0,
        authBlocked: true,
        message: `Kartoons public catalog endpoint returned HTTP ${res.status} (authentication required).`,
      };
    }

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Kartoons catalog endpoint returned HTTP ${res.status}`);
    }

    const rawList: any[] = Array.isArray(res.data?.data)
      ? res.data.data
      : Array.isArray(res.data?.results)
      ? res.data.results
      : Array.isArray(res.data)
      ? res.data
      : [];

    const items: CartoonItem[] = [];
    let filteredOutCount = 0;

    for (const raw of rawList) {
      const title = String(raw?.title || raw?.name || '').trim();
      const slug = String(raw?.slug || raw?.id || normalizeCartoonSlug(title)).trim();
      if (!title || !slug) {
        filteredOutCount += 1;
        continue;
      }

      const classification = classifyCartoonCandidate({
        id: slug,
        slug,
        title,
        expectedType,
        declaredType: raw?.type || expectedType,
        genres: Array.isArray(raw?.genres) ? raw.genres : [],
        studio: raw?.studio || null,
        network: raw?.network || null,
        originCountry: raw?.originCountry || raw?.country || null,
        overview: raw?.overview || raw?.description || null,
      });

      if (!classification.admitted || classification.contentType !== expectedType) {
        filteredOutCount += 1;
        continue;
      }

      items.push({
        id: slug,
        slug,
        title,
        contentType: expectedType,
        poster: sanitizeExternalUrl(raw?.poster || raw?.image),
        overview: raw?.overview || raw?.description || undefined,
        year: raw?.year ? String(raw.year) : undefined,
        rating: raw?.rating ? String(raw.rating) : undefined,
        studio: classification.matchedStudio || raw?.studio || undefined,
        network: classification.matchedNetwork || raw?.network || undefined,
        genres: Array.isArray(raw?.genres) ? raw.genres.map(String) : [],
        languages: Array.isArray(raw?.languages) ? raw.languages.map(String) : [],
        sourceProvider: 'kartoons',
        classificationSource: classification.classificationSource || 'curated_allowlist',
      });
    }

    return {
      items,
      currentPage: Number(res.data?.page || res.data?.currentPage) || page,
      totalPages: Number(res.data?.totalPages) || 1,
      filteredOutCount,
    };
  }

  /**
   * Resolves protected Kartoons stream/subtitle endpoints ONLY when:
   * 1. `KARTOONS_SERVER_TOKEN` is set in server environment, AND
   * 2. `KARTOONS_SERVER_TOKEN_AUTHORIZED=true` confirms explicit provider permission.
   *
   * Never bypasses 401/403, never prompts ordinary users for tokens, and never fabricates streams.
   */
  async getProtectedStreams(params: {
    contentType: CartoonContentType;
    id: string;
    title?: string;
    season?: number;
    episode?: number;
  }): Promise<CartoonStreamResult> {
    const cleanId = params.id.trim().replace(/^\/+|\/+$/g, '');
    const exactIdentityKey =
      params.contentType === 'series'
        ? `${cleanId}:s${params.season ?? 0}:e${params.episode ?? 0}`
        : `${cleanId}:movie`;
    const checkedAt = Date.now();

    if (params.title) {
      const check = classifyCartoonCandidate({
        id: cleanId,
        slug: cleanId,
        title: params.title,
        expectedType: params.contentType,
        declaredType: params.contentType,
      });
      if (!check.admitted || check.contentType !== params.contentType) {
        return {
          available: false,
          provider: 'kartoons',
          contentType: params.contentType,
          titleId: cleanId,
          season: params.season,
          episode: params.episode,
          exactIdentityKey,
          servers: [],
          reasonCode: check.decision === 'exclude_wrong_type' ? 'WRONG_CONTENT_TYPE' : 'NOT_VERIFIED_CARTOON',
          message: check.reason,
          checkedAt,
        };
      }
    }

    const policy = getKartoonsServerTokenPolicy();

    if (!policy.tokenConfigured) {
      return {
        available: false,
        provider: 'kartoons',
        contentType: params.contentType,
        titleId: cleanId,
        season: params.season,
        episode: params.episode,
        exactIdentityKey,
        servers: [],
        reasonCode: 'KARTOONS_TOKEN_MISSING',
        message:
          'Kartoons streams and subtitles are unavailable: KARTOONS_SERVER_TOKEN is not configured on the server. Ordinary users are never asked for provider tokens.',
        checkedAt,
      };
    }

    if (!policy.sharedServerTokenAuthorized) {
      return {
        available: false,
        provider: 'kartoons',
        contentType: params.contentType,
        titleId: cleanId,
        season: params.season,
        episode: params.episode,
        exactIdentityKey,
        servers: [],
        reasonCode: 'KARTOONS_SHARED_AUTH_NOT_PERMITTED',
        message:
          'Kartoons streams and subtitles are paused: shared server-side token usage requires explicit authorization (KARTOONS_SERVER_TOKEN_AUTHORIZED=true).',
        checkedAt,
      };
    }

    if (!this.baseUrl) {
      return {
        available: false,
        provider: 'kartoons',
        contentType: params.contentType,
        titleId: cleanId,
        season: params.season,
        episode: params.episode,
        exactIdentityKey,
        servers: [],
        reasonCode: 'UPSTREAM_UNAVAILABLE',
        message: 'KARTOONS_API_BASE_URL is not configured.',
        checkedAt,
      };
    }

    const token = readAuthorizedKartoonsServerToken();
    if (!token) {
      return {
        available: false,
        provider: 'kartoons',
        contentType: params.contentType,
        titleId: cleanId,
        season: params.season,
        episode: params.episode,
        exactIdentityKey,
        servers: [],
        reasonCode: 'KARTOONS_TOKEN_MISSING',
        message: 'Server-side Kartoons token unavailable.',
        checkedAt,
      };
    }

    try {
      const base = this.assertSafeBaseUrl();
      const target =
        params.contentType === 'series'
          ? `${base}/api/streams/${encodeURIComponent(cleanId)}/${encodeURIComponent(
              String(params.season)
            )}/${encodeURIComponent(String(params.episode))}`
          : `${base}/api/movies/${encodeURIComponent(cleanId)}/streams`;

      // Pass token strictly via server-side Authorization header, never in logs or responses
      const res = await this.httpGet(target, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.status === 401 || res.status === 403) {
        return {
          available: false,
          provider: 'kartoons',
          contentType: params.contentType,
          titleId: cleanId,
          season: params.season,
          episode: params.episode,
          exactIdentityKey,
          servers: [],
          reasonCode: 'KARTOONS_UPSTREAM_UNAUTHORIZED',
          message: `Kartoons rejected server credentials (HTTP ${res.status}). Streams and subtitles are unavailable.`,
          checkedAt,
        };
      }

      if (res.status < 200 || res.status >= 300) {
        return {
          available: false,
          provider: 'kartoons',
          contentType: params.contentType,
          titleId: cleanId,
          season: params.season,
          episode: params.episode,
          exactIdentityKey,
          servers: [],
          reasonCode: 'UPSTREAM_UNAVAILABLE',
          message: `Kartoons upstream returned HTTP ${res.status}.`,
          checkedAt,
        };
      }

      // Enforce exact episode identity if series response includes season/episode
      if (params.contentType === 'series') {
        if (
          res.data?.season !== undefined &&
          Number(res.data.season) !== Number(params.season)
        ) {
          return {
            available: false,
            provider: 'kartoons',
            contentType: 'series',
            titleId: cleanId,
            season: params.season,
            episode: params.episode,
            exactIdentityKey,
            servers: [],
            reasonCode: 'EPISODE_IDENTITY_MISMATCH',
            message: `Kartoons returned season ${res.data.season} instead of requested season ${params.season}.`,
            checkedAt,
          };
        }
        if (
          res.data?.episode !== undefined &&
          Number(res.data.episode) !== Number(params.episode)
        ) {
          return {
            available: false,
            provider: 'kartoons',
            contentType: 'series',
            titleId: cleanId,
            season: params.season,
            episode: params.episode,
            exactIdentityKey,
            servers: [],
            reasonCode: 'EPISODE_IDENTITY_MISMATCH',
            message: `Kartoons returned episode ${res.data.episode} instead of requested episode ${params.episode}.`,
            checkedAt,
          };
        }
      }

      const rawServers: any[] = Array.isArray(res.data?.servers)
        ? res.data.servers
        : Array.isArray(res.data?.streams)
        ? res.data.streams
        : [];

      const servers: CartoonServerOption[] = [];
      for (let idx = 0; idx < rawServers.length; idx += 1) {
        const s = rawServers[idx];
        const rawUrl = sanitizeExternalUrl(s?.streamUrl || s?.url || s?.embedUrl);
        if (!rawUrl) continue;
        // Strip any accidental secret params before sending to client
        const cleanUrl = stripSensitiveTokenParams(rawUrl);
        const serverId = String(s?.serverId || s?.id || `kartoons-server-${idx + 1}`).trim();
        const isHls = cleanUrl.toLowerCase().includes('.m3u8');
        const isMp4 = cleanUrl.toLowerCase().includes('.mp4');

        const audioTracks: CartoonAudioTrack[] = Array.isArray(s?.audioTracks)
          ? s.audioTracks
              .map((a: any, ai: number) => {
                const label = String(a?.label || a?.language || '').trim();
                if (!label) return null;
                return {
                  id: `${serverId}:audio:${ai}:${normalizeCartoonSlug(label)}`,
                  language: String(a?.language || label).toLowerCase(),
                  label,
                  isDefault: Boolean(a?.isDefault) || ai === 0,
                  serverId,
                };
              })
              .filter(Boolean) as CartoonAudioTrack[]
          : [];

        const subtitles: CartoonSubtitleTrack[] = Array.isArray(s?.subtitles)
          ? s.subtitles
              .map((sub: any, si: number) => {
                const subUrl = sanitizeExternalUrl(sub?.url);
                if (!subUrl) return null;
                const label = String(sub?.label || sub?.language || `Sub ${si + 1}`).trim();
                return {
                  id: `${serverId}:sub:${si}:${normalizeCartoonSlug(label)}`,
                  language: String(sub?.language || label).toLowerCase(),
                  label,
                  url: stripSensitiveTokenParams(subUrl),
                  format: subUrl.toLowerCase().endsWith('.vtt')
                    ? 'vtt'
                    : subUrl.toLowerCase().endsWith('.srt')
                    ? 'srt'
                    : 'unknown',
                  serverId,
                };
              })
              .filter(Boolean) as CartoonSubtitleTrack[]
          : [];

        servers.push({
          serverId,
          name: String(s?.name || `Kartoons Server ${idx + 1}`).trim(),
          provider: 'kartoons',
          playbackType: isHls ? 'hls' : isMp4 ? 'mp4' : 'iframe',
          embedUrl: !isHls && !isMp4 ? cleanUrl : null,
          streamUrl: isHls || isMp4 ? cleanUrl : null,
          quality: typeof s?.quality === 'string' ? s.quality : null,
          audioTracks,
          subtitles,
          exactMatchVerified: true,
          resolvedAt: checkedAt,
        });
      }

      return {
        available: servers.length > 0,
        provider: 'kartoons',
        contentType: params.contentType,
        titleId: cleanId,
        season: params.season,
        episode: params.episode,
        exactIdentityKey,
        servers,
        reasonCode: servers.length > 0 ? undefined : 'NO_VALIDATED_STREAMS',
        message:
          servers.length > 0
            ? undefined
            : 'Kartoons returned no validated streams for this exact title/episode.',
        checkedAt,
      };
    } catch (err: any) {
      // Never include raw token in error messages
      const safeMessage = String(err?.message || 'Kartoons request failed').replace(token, '[REDACTED]');
      return {
        available: false,
        provider: 'kartoons',
        contentType: params.contentType,
        titleId: cleanId,
        season: params.season,
        episode: params.episode,
        exactIdentityKey,
        servers: [],
        reasonCode: 'UPSTREAM_UNAVAILABLE',
        message: safeMessage,
        checkedAt,
      };
    }
  }
}
