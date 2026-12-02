import {
  BROWSER_USER_AGENT,
  assertSafeExternalUrl,
  getQueryParam,
  safeFetchWithRedirects,
  sendJson,
  type ServerlessRequest,
  type ServerlessResponse,
} from './_utils.ts';

interface ExtractionResult {
  streamUrl: string;
  referer: string;
  isHls: boolean;
  title?: string;
}

const SKIP_IFRAME_PATTERNS = [
  'googletagmanager.com',
  'google-analytics.com',
  'doubleclick.net',
  'googlesyndication.com',
  'facebook.com/plugins',
  'connect.facebook.net',
  'platform.twitter.com',
  'recaptcha',
  'hcaptcha.com',
  'challenges.cloudflare.com',
  'mc.yandex.ru',
  'disqus.com',
  'about:blank',
];

const PLAYER_HINT_PATTERNS = [
  'player',
  'embed',
  'video',
  'stream',
  'watch',
  'play',
  'hls',
  'm3u8',
  'kodik',
  'alloha',
  'hdvb',
  'voidboost',
  'ashdi',
  'kadri',
  'kinolab',
  'filemoon',
  'streamtape',
  'dood',
  'voe',
  'vid',
  'cdn',
];

function decodeJsAndHtmlEscapes(raw: string): string {
  return raw
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003D/gi, '=')
    .replace(/\\u003F/gi, '?')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .trim();
}

function resolveCandidateUrl(raw: string, baseUrl: string): string | null {
  const cleaned = decodeJsAndHtmlEscapes(raw).replace(/^["']|["']$/g, '').trim();
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:') || cleaned.startsWith('javascript:')) {
    return null;
  }
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function isLikelyStreamAsset(urlStr: string): { match: boolean; isHls: boolean; score: number } {
  const lower = urlStr.toLowerCase();
  if (
    /\.(?:jpg|jpeg|png|webp|gif|svg|css|js|woff2?|ttf|ico|vtt|srt)(?:$|\?)/i.test(lower) ||
    lower.includes('doubleclick') ||
    lower.includes('googlesyndication') ||
    lower.includes('blank.mp4') ||
    lower.includes('/ads/')
  ) {
    return { match: false, isHls: false, score: -1 };
  }

  if (/\.m3u8(?:$|\?|&|#)/i.test(lower) || lower.includes('m3u8')) {
    let score = 100;
    if (lower.includes('master') || lower.includes('index') || lower.includes('playlist')) score += 20;
    if (lower.includes('trailer') || lower.includes('teaser') || lower.includes('preview')) score -= 40;
    return { match: true, isHls: true, score };
  }

  if (/\.mp4(?:$|\?|&|#)/i.test(lower)) {
    let score = 60;
    if (lower.includes('trailer') || lower.includes('teaser') || lower.includes('preview')) score -= 30;
    return { match: true, isHls: false, score };
  }

  return { match: false, isHls: false, score: -1 };
}

function extractTitleFromHtml(html: string): string | undefined {
  const ogMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (ogMatch?.[1]) return ogMatch[1].trim().slice(0, 120);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) return titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 120);
  return undefined;
}

function findStreamsInHtml(html: string, pageUrl: string): Array<{ url: string; isHls: boolean; score: number }> {
  const candidates = new Map<string, { url: string; isHls: boolean; score: number }>();
  const normalizedHtml = decodeJsAndHtmlEscapes(html);

  const addCandidate = (raw: string | undefined, bonus = 0) => {
    if (!raw) return;
    const resolved = resolveCandidateUrl(raw, pageUrl);
    if (!resolved) return;
    const check = isLikelyStreamAsset(resolved);
    if (!check.match) return;
    const totalScore = check.score + bonus;
    const existing = candidates.get(resolved);
    if (!existing || existing.score < totalScore) {
      candidates.set(resolved, { url: resolved, isHls: check.isHls, score: totalScore });
    }
  };

  // 1. <video src="...">, <source src="...">, and <meta property="og:video...">
  const mediaTagRegex = /<(?:video|source)[^>]+(?:src|data-src)=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = mediaTagRegex.exec(normalizedHtml)) !== null) {
    addCandidate(m[1], 30);
  }

  const ogVideoRegex = /<meta[^>]+property=["']og:video(?::url|:secure_url)?["'][^>]+content=["']([^"']+)["']/gi;
  while ((m = ogVideoRegex.exec(normalizedHtml)) !== null) {
    addCandidate(m[1], 25);
  }

  // 2. Player script keys: file: "...", source: "...", src: "...", hls: "...", etc.
  const playerKeyRegex =
    /(?:file|source|hls|playlist|streamUrl|stream_url|videoUrl|video_url|mp4|m3u8|src)\s*[:=]\s*["']([^"'\s<>]+\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?)["']/gi;
  while ((m = playerKeyRegex.exec(normalizedHtml)) !== null) {
    addCandidate(m[1], 35);
  }

  const sourcesArrayRegex =
    /sources?\s*[:=]\s*\[\s*\{[^[\]]*?(?:file|src|url)\s*[:=]\s*["']([^"'\s<>]+)["']/gi;
  while ((m = sourcesArrayRegex.exec(normalizedHtml)) !== null) {
    addCandidate(m[1], 35);
  }

  // 3. Raw https://... or //... .m3u8 / .mp4 links inside scripts or HTML
  const rawUrlRegex =
    /(?:https?:)?\/\/[^"'`\s<>\\()]+?\.(?:m3u8|mp4)(?:\?[^"'`\s<>\\()]*)?/gi;
  while ((m = rawUrlRegex.exec(normalizedHtml)) !== null) {
    addCandidate(m[0], 10);
  }

  return Array.from(candidates.values()).sort((a, b) => b.score - a.score);
}

function findIframeUrlsInHtml(html: string, pageUrl: string): string[] {
  const found = new Map<string, number>();

  const considerIframe = (rawSrc: string | undefined, contextText = '') => {
    if (!rawSrc) return;
    const resolved = resolveCandidateUrl(rawSrc, pageUrl);
    if (!resolved || resolved === pageUrl) return;
    const lower = resolved.toLowerCase();
    if (SKIP_IFRAME_PATTERNS.some((skip) => lower.includes(skip))) return;

    let score = 0;
    const haystack = `${lower} ${contextText.toLowerCase()}`;
    for (const hint of PLAYER_HINT_PATTERNS) {
      if (haystack.includes(hint)) score += 10;
    }
    const prev = found.get(resolved) ?? -999;
    if (score > prev) found.set(resolved, score);
  };

  const iframeRegex = /<iframe\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = iframeRegex.exec(html)) !== null) {
    const attrs = m[1] || '';
    const srcMatch =
      attrs.match(/\bdata-src=["']([^"']+)["']/i) ||
      attrs.match(/\bdata-lazy-src=["']([^"']+)["']/i) ||
      attrs.match(/\bdata-litespeed-src=["']([^"']+)["']/i) ||
      attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (srcMatch?.[1]) {
      considerIframe(srcMatch[1], attrs);
    }
  }

  // Also detect JS-assigned iframe URLs (e.g., iframe.src = "https://..." or '<iframe src="...">')
  const jsIframeRegex = /iframe[^;\n]{0,80}\.src\s*=\s*["']([^"']+)["']/gi;
  while ((m = jsIframeRegex.exec(decodeJsAndHtmlEscapes(html))) !== null) {
    considerIframe(m[1], 'player');
  }

  return Array.from(found.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([url]) => url);
}

async function fetchHtmlPage(url: string, referer: string): Promise<{ html: string; finalUrl: string } | null> {
  try {
    const targetObj = new URL(url);
    const { response, finalUrl } = await safeFetchWithRedirects(url, {
      method: 'GET',
      timeoutMs: 7500,
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: referer || `${targetObj.origin}/`,
      },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    // If the URL directly points to a playlist, return as text so stream scanner still catches it
    if (
      contentType &&
      !contentType.includes('text/') &&
      !contentType.includes('html') &&
      !contentType.includes('json') &&
      !contentType.includes('javascript') &&
      !contentType.includes('mpegurl')
    ) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const html = await response.text();
    return { html: html.slice(0, 1_500_000), finalUrl };
  } catch {
    return null;
  }
}

export async function extractStreamFromUrl(rawUrl: string): Promise<ExtractionResult | null> {
  const visited = new Set<string>();
  const rootUrlObj = await assertSafeExternalUrl(rawUrl);
  const rootUrl = rootUrlObj.toString();

  // If the URL itself is already an .m3u8 or .mp4 stream
  const directCheck = isLikelyStreamAsset(rootUrl);
  if (directCheck.match) {
    return {
      streamUrl: rootUrl,
      referer: `${rootUrlObj.origin}/`,
      isHls: directCheck.isHls,
    };
  }

  let rootTitle: string | undefined;

  async function scanLevel(
    targetUrl: string,
    refererUrl: string,
    depth: number
  ): Promise<ExtractionResult | null> {
    if (visited.has(targetUrl) || visited.size >= 8) return null;
    visited.add(targetUrl);

    const page = await fetchHtmlPage(targetUrl, refererUrl);
    if (!page) return null;

    if (depth === 0) {
      rootTitle = extractTitleFromHtml(page.html);
    }

    // Direct #EXTM3U playlist response
    if (page.html.trimStart().startsWith('#EXTM3U')) {
      return {
        streamUrl: page.finalUrl,
        referer: refererUrl,
        isHls: true,
        title: rootTitle,
      };
    }

    const streams = findStreamsInHtml(page.html, page.finalUrl);
    for (const candidate of streams) {
      try {
        await assertSafeExternalUrl(candidate.url);
        return {
          streamUrl: candidate.url,
          referer: page.finalUrl,
          isHls: candidate.isHls,
          title: rootTitle,
        };
      } catch {
        // skip unsafe stream candidate
      }
    }

    // Follow up to 2 nested player iframes (depth 0 -> depth 1 -> depth 2)
    if (depth < 2) {
      const iframes = findIframeUrlsInHtml(page.html, page.finalUrl);
      const limit = depth === 0 ? 4 : 3;
      for (const iframeUrl of iframes.slice(0, limit)) {
        try {
          await assertSafeExternalUrl(iframeUrl);
        } catch {
          continue;
        }
        const nested = await scanLevel(iframeUrl, page.finalUrl, depth + 1);
        if (nested) return nested;
      }
    }

    return null;
  }

  return scanLevel(rootUrl, `${rootUrlObj.origin}/`, 0);
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const rawInput = getQueryParam(req, 'url').trim();
  if (!rawInput) {
    sendJson(res, 400, { error: 'Missing required ?url= parameter.' });
    return;
  }

  const normalized = /^https?:\/\//i.test(rawInput) ? rawInput : `https://${rawInput}`;

  try {
    await assertSafeExternalUrl(normalized);
  } catch (err) {
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : 'Invalid or blocked URL.',
    });
    return;
  }

  try {
    const result = await extractStreamFromUrl(normalized);
    if (!result) {
      sendJson(res, 404, {
        error: 'No direct .m3u8 or .mp4 stream found on that page.',
      });
      return;
    }

    sendJson(res, 200, {
      streamUrl: result.streamUrl,
      referer: result.referer,
      isHls: result.isHls,
      title: result.title,
    });
  } catch (err) {
    sendJson(res, 502, {
      error: err instanceof Error ? err.message : 'Stream extraction failed.',
    });
  }
}
