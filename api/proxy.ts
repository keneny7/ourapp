import { Readable } from 'stream';
import type { ReadableStream as WebReadableStream } from 'stream/web';
import {
  BROWSER_USER_AGENT,
  assertSafeExternalUrl,
  getQueryParam,
  safeFetchWithRedirects,
  sendJson,
  type ServerlessRequest,
  type ServerlessResponse,
} from './_utils.ts';

function rewriteM3u8Playlist(playlistText: string, baseUrl: string, referer: string): string {
  const toProxy = (rawUri: string): string => {
    const trimmed = rawUri.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
      return rawUri;
    }
    try {
      const absolute = new URL(trimmed, baseUrl).toString();
      return `/api/proxy?url=${encodeURIComponent(absolute)}&referer=${encodeURIComponent(referer)}`;
    } catch {
      return rawUri;
    }
  };

  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI=(["'])([^"']+)\1/gi, (_match, quote: string, uri: string) => {
          return `URI=${quote}${toProxy(uri)}${quote}`;
        });
      }
      return toProxy(trimmed);
    })
    .join('\n');
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Origin, Content-Type, Accept');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const rawUrl = getQueryParam(req, 'url').trim();
  const rawReferer = getQueryParam(req, 'referer').trim();
  const formatHint = getQueryParam(req, 'format').trim().toLowerCase();

  if (!rawUrl) {
    sendJson(res, 400, { error: 'Missing required ?url= parameter.' });
    return;
  }

  let targetUrl: URL;
  try {
    targetUrl = await assertSafeExternalUrl(rawUrl);
  } catch (err) {
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : 'Invalid or blocked target URL.',
    });
    return;
  }

  let validReferer = `${targetUrl.origin}/`;
  if (rawReferer) {
    try {
      const parsedRef = await assertSafeExternalUrl(rawReferer);
      validReferer = parsedRef.toString();
    } catch {
      validReferer = `${targetUrl.origin}/`;
    }
  }
  const validOrigin = new URL(validReferer).origin;

  const upstreamHeaders: Record<string, string> = {
    'User-Agent': BROWSER_USER_AGENT,
    Referer: validReferer,
    Origin: validOrigin,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
    upstreamHeaders.Range = rangeHeader;
  }

  const abortController = new AbortController();
  const handleClose = () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  };
  req.on('close', handleClose);

  try {
    const { response: upstream, finalUrl } = await safeFetchWithRedirects(targetUrl.toString(), {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders,
      timeoutMs: 25000,
      signal: abortController.signal,
    });

    const finalUrlObj = new URL(finalUrl);
    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const contentLengthHeader = upstream.headers.get('content-length');
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

    const looksLikePlaylist =
      contentType.includes('mpegurl') ||
      contentType.includes('m3u8') ||
      finalUrlObj.pathname.toLowerCase().endsWith('.m3u8') ||
      (formatHint === 'm3u8' && (!contentLength || contentLength < 5_000_000));

    if (looksLikePlaylist && req.method !== 'HEAD') {
      const text = await upstream.text();
      if (
        text.trimStart().startsWith('#EXTM3U') ||
        contentType.includes('mpegurl') ||
        finalUrlObj.pathname.toLowerCase().endsWith('.m3u8')
      ) {
        const rewritten = rewriteM3u8Playlist(text, finalUrl, validReferer);
        res.statusCode = upstream.ok ? 200 : upstream.status;
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(rewritten);
        return;
      }

      // Not actually an M3U8 playlist despite formatHint — send raw text bytes
      res.statusCode = upstream.status;
      if (contentType) res.setHeader('Content-Type', contentType);
      res.end(text);
      return;
    }

    res.statusCode = upstream.status;
    if (contentType) {
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    } else {
      res.setHeader('Content-Type', 'application/octet-stream');
    }

    const acceptRanges = upstream.headers.get('accept-ranges');
    const contentRange = upstream.headers.get('content-range');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    if (contentLengthHeader) res.setHeader('Content-Length', contentLengthHeader);

    if (req.method === 'HEAD' || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as unknown as WebReadableStream);
    const cleanup = () => {
      req.off('close', handleClose);
      nodeStream.destroy();
    };
    res.once('finish', cleanup);
    res.once('close', cleanup);
    nodeStream.on('error', () => {
      cleanup();
      if (!res.writableEnded) {
        res.end();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    req.off('close', handleClose);
    if (abortController.signal.aborted) {
      return;
    }
    sendJson(res, 502, {
      error: err instanceof Error ? err.message : 'Upstream stream proxy failed.',
    });
  }
}
