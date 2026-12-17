/**
 * BingeAPI embed URL builders.
 *
 * BingeAPI owns playback inside its iframe. These helpers intentionally return
 * embed URLs only; they do not pretend to expose raw HLS/MP4 stream URLs.
 */

const BINGE_EMBED_BASE = 'https://bingeapi.st/embed';

export type BingeTitleId = string | number;

function normalizeTitleId(value: BingeTitleId): string {
  const id = String(value).trim();
  if (!/^(\d+|tt\d+)$/.test(id)) {
    throw new Error('BingeAPI requires a numeric TMDB ID or an IMDb ID (tt1234567).');
  }
  return id;
}

export function buildBingeMovieEmbedUrl(
  titleId: BingeTitleId,
  options: { color?: string; autoplay?: boolean; subtitles?: string } = {},
): string {
  const id = normalizeTitleId(titleId);
  const url = new URL(`${BINGE_EMBED_BASE}/movie/${encodeURIComponent(id)}`);
  url.searchParams.set('theme', 'dark');
  url.searchParams.set('color', (options.color || '22d3ee').replace(/^#/, ''));
  url.searchParams.set('autoplay', options.autoplay === false ? '0' : '1');
  url.searchParams.set('right_click', '0');
  if (options.subtitles) {
    url.searchParams.set('sub_lang', options.subtitles.trim().toLowerCase());
    url.searchParams.set('sub_os', '1');
  }
  return url.toString();
}

export function buildBingeEpisodeEmbedUrl(
  titleId: BingeTitleId,
  season: number,
  episode: number,
  options: { color?: string; autoplay?: boolean; subtitles?: string } = {},
): string {
  if (!Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1) {
    throw new Error('BingeAPI season and episode numbers must be positive integers.');
  }
  const id = normalizeTitleId(titleId);
  const url = new URL(
    `${BINGE_EMBED_BASE}/tv/${encodeURIComponent(id)}/${season}/${episode}`,
  );
  url.searchParams.set('theme', 'dark');
  url.searchParams.set('color', (options.color || '22d3ee').replace(/^#/, ''));
  url.searchParams.set('autoplay', options.autoplay === false ? '0' : '1');
  url.searchParams.set('right_click', '0');
  if (options.subtitles) {
    url.searchParams.set('sub_lang', options.subtitles.trim().toLowerCase());
    url.searchParams.set('sub_os', '1');
  }
  return url.toString();
}
