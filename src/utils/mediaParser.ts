import type { MediaSourceType } from '../types/watchparty';

export interface ParsedMediaInput {
  sourceType: MediaSourceType;
  url: string;
  videoId?: string;
  title: string;
}

export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const vParam = url.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        return vParam;
      }
      const parts = url.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function isHlsStreamUrl(urlStr: string): boolean {
  const trimmed = urlStr.trim();
  if (!trimmed) return false;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return url.pathname.toLowerCase().endsWith('.m3u8');
  } catch {
    return /\.m3u8(\?.*)?$/i.test(trimmed);
  }
}

export function isDirectVideoUrl(urlStr: string): boolean {
  const trimmed = urlStr.trim();
  if (!trimmed) return false;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const path = url.pathname.toLowerCase();
    return (
      path.endsWith('.mp4') ||
      path.endsWith('.webm') ||
      path.endsWith('.m3u8') ||
      path.endsWith('.ogg') ||
      path.endsWith('.mov') ||
      path.endsWith('.m4v')
    );
  } catch {
    return false;
  }
}

export function looksLikeUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return Boolean(parsed.hostname && (parsed.hostname.includes('.') || parsed.hostname === 'localhost'));
    } catch {
      return false;
    }
  }
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(:\d+)?(\/.*)?$/.test(trimmed)) {
    try {
      const parsed = new URL(`https://${trimmed}`);
      return Boolean(parsed.hostname && parsed.hostname.includes('.'));
    } catch {
      return false;
    }
  }
  return false;
}

export function normalizeExternalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'https://archive.org/details/feature_films';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function buildGoogleSearchIguUrl(rawQuery: string): string {
  const q = rawQuery.trim();
  if (!q) return 'https://www.google.com/webhp?igu=1';
  return `https://www.google.com/search?igu=1&q=${encodeURIComponent(q)}`;
}

export function parseMediaUrl(rawUrl: string, customTitle?: string): ParsedMediaInput {
  const trimmed = rawUrl.trim();
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  const ytId = extractYouTubeId(normalized);
  if (ytId) {
    return {
      sourceType: 'youtube',
      url: `https://www.youtube.com/watch?v=${ytId}`,
      videoId: ytId,
      title: customTitle || 'YouTube Video',
    };
  }

  if (isDirectVideoUrl(normalized)) {
    const filename = normalized.split('/').pop()?.split('?')[0] || 'Direct Video Stream';
    return {
      sourceType: 'direct',
      url: normalized,
      title: customTitle || decodeURIComponent(filename),
    };
  }

  // Handle Vimeo embed conversion automatically
  try {
    const parsed = new URL(normalized);
    if (parsed.hostname.includes('vimeo.com') && !parsed.hostname.includes('player.vimeo.com')) {
      const vimeoId = parsed.pathname.split('/').filter(Boolean)[0];
      if (vimeoId && /^\d+$/.test(vimeoId)) {
        return {
          sourceType: 'web',
          url: `https://player.vimeo.com/video/${vimeoId}`,
          title: customTitle || `Vimeo #${vimeoId}`,
        };
      }
    }
    return {
      sourceType: 'web',
      url: parsed.toString(),
      title: customTitle || parsed.hostname.replace(/^www\./, ''),
    };
  } catch {
    return {
      sourceType: 'web',
      url: normalized,
      title: customTitle || trimmed,
    };
  }
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
