import express from 'express';
import axios from 'axios';
import http from 'http';
import https from 'https';
import dns from 'dns';
import * as cheerio from 'cheerio';

// Force IPv4-first DNS and Axios agents so Windows/Node never stalls on unreachable IPv6
dns.setDefaultResultOrder('ipv4first');
axios.defaults.httpAgent = new http.Agent({ family: 4, keepAlive: true });
axios.defaults.httpsAgent = new https.Agent({ family: 4, keepAlive: true });
import { spawn } from 'child_process';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import youtubedl from 'youtube-dl-exec';
import ffmpeg from 'fluent-ffmpeg';
import { initializeDb } from './db.js';
import { registerUserDataRoutes } from './routes/userDataRoutes.js';
import { registerStudioAdvancedRoutes } from './routes/studioRoutes.js';
import { registerMoodRoutes } from './routes/moodRoutes.js';
import { registerRemoteRoutes } from './routes/remoteRoutes.js';
import { registerWatchPartyRoutes } from './routes/watchPartyRoutes.js';
import { remoteGuardMiddleware } from './services/remoteService.js';
import { attachWatchPartyWebSocket } from './services/watchPartyService.js';

// Resolve native binary paths safely (falls back to system ffmpeg/ffprobe in Docker/cloud)
let ffmpegStatic = null;
try {
  const ffMod = await import('ffmpeg-static');
  if (ffMod.default) {
    ffmpegStatic = ffMod.default;
    ffmpeg.setFfmpegPath(ffmpegStatic);
  }
} catch {
  console.log('ℹ️ Using system ffmpeg from PATH');
}
try {
  const fpMod = await import('@ffprobe-installer/ffprobe');
  const fpPath = fpMod.default?.path || fpMod.path;
  if (fpPath) ffmpeg.setFfprobePath(fpPath);
} catch {
  console.log('ℹ️ Using system ffprobe from PATH');
}

const app = express();
const PORT = process.env.PORT || 3001;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

app.use(cors());
app.use(express.json());
app.use(remoteGuardMiddleware);

const ROOT_DIR = path.resolve(process.env.DOWNLOAD_ROOT || './downloads');
if (!fs.existsSync(ROOT_DIR)) fs.mkdirSync(ROOT_DIR, { recursive: true });

// Database instance
let db;
initializeDb().then(database => {
  db = database;
  console.log('📦 Database initialized');
});

// Serve downloads as static files (with range support for video scrubbing)
app.use('/stream', express.static(ROOT_DIR));

// SSE clients for real-time progress
const sseClients = new Set();
function broadcastProgress(data) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  sseClients.forEach(client => client.res.write(payload));
}

function getErrorText(error, extraLines = []) {
  return [error?.message, error?.stderr, ...extraLines]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
}

function isCookieAccessError(error, extraLines = []) {
  const text = getErrorText(error, extraLines);
  return [
    'could not copy chrome cookie database',
    'could not copy edge cookie database',
    'cookies from browser',
    'extracting cookies from',
    'dpapi',
    'decrypt',
    'keyring',
  ].some(fragment => text.includes(fragment));
}

function isCookieRequiredError(error, extraLines = []) {
  const text = getErrorText(error, extraLines);
  return [
    'sign in to confirm your age',
    'age-restricted',
    'members-only',
    'private video',
    'login required',
    'please sign in',
    'empty media response',
    'instagram sent an empty',
    'cookies-from-browser',
    'requested content is not available',
    'use --cookies',
  ].some(fragment => text.includes(fragment));
}

function cleanText(value = '') {
  return value.replace(/\s+/g, ' ').trim();
}

function sizeTextToBytes(text) {
  const match = cleanText(text).match(/([\d.]+)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)/i);
  if (!match) return null;

  const value = parseFloat(match[1]);
  const unit = match[2].toUpperCase();
  const table = {
    B: 1,
    KB: 1000,
    MB: 1000 ** 2,
    GB: 1000 ** 3,
    TB: 1000 ** 4,
    KIB: 1024,
    MIB: 1024 ** 2,
    GIB: 1024 ** 3,
    TIB: 1024 ** 4,
  };

  return Number.isFinite(value) ? Math.round(value * (table[unit] || 1)) : null;
}

function toAbsoluteUrl(baseUrl, candidate) {
  if (!candidate) return null;
  try {
    return new URL(candidate, baseUrl).href;
  } catch {
    return null;
  }
}

const ISAI_CATALOG_HOST_FRAGMENTS = ['isaimini', 'isaidub', 'moviesda', 'moviesdada', 'moviesdesi', 'tamilyogi', 'tamilrockers'];
const ISAI_RESOLVER_HOST_FRAGMENTS = [...ISAI_CATALOG_HOST_FRAGMENTS, 'dubpage', 'dubmv', 'vidfiles', 'minochinos', 'calistanize', 'callistanise', 'callistan', 'calistan', 'kollyview', 'kollydown', 'tamildownload', 'tamilview'];
const ISAI_SERVER_DOWNLOAD_PATH_RE = /\/download\/\d+(?:\/server[_-]?\d+)?\/?$/i;

function getParsedUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function hostnameIncludesAny(value, fragments = []) {
  const parsed = getParsedUrl(value);
  if (!parsed) return false;

  const hostname = parsed.hostname.toLowerCase();
  return fragments.some(fragment => hostname.includes(fragment));
}

function isIsaiCatalogUrl(value) {
  return hostnameIncludesAny(value, ISAI_CATALOG_HOST_FRAGMENTS);
}

function isIsaiResolverUrl(value) {
  return hostnameIncludesAny(value, ISAI_RESOLVER_HOST_FRAGMENTS);
}

function isIsaiServerDownloadUrl(value) {
  const parsed = getParsedUrl(value);
  if (!parsed) return false;

  return ISAI_SERVER_DOWNLOAD_PATH_RE.test(parsed.pathname);
}

function isDirectDownloadLikeUrl(value) {
  const parsed = getParsedUrl(value);
  if (!parsed) return false;

  const pathname = parsed.pathname.toLowerCase();
  return /\.(?:mp4|mkv|avi|webm|mp3|m4a|aac|mov)(?:$|[?#])/i.test(value)
    || pathname.endsWith('/download.php')
    || pathname.endsWith('download.php')
    || parsed.searchParams.has('dl')
    || isIsaiServerDownloadUrl(value);
}

function isIsaiSelectionUrl(value) {
  if (!value) return false;
  if (typeof value === 'string' && value.startsWith('magnet:')) return true;
  if (typeof value === 'string' && (value.trim() === '#' || value.includes('#'))) return false;
  const parsed = getParsedUrl(value);
  if (!parsed || parsed.hash) return false;

  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  
  if (
    pathname.endsWith('.css') ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.gif') ||
    pathname.endsWith('.ico')
  ) {
    return false;
  }

  const pathParts = pathname.split('/').filter(Boolean);
  if (pathParts.length === 0) return false; // Exclude root home links

  // Exclude A-Z index, pagination, genre/year/category filter links (e.g. /tamil-movies/a/, /page/2/)
  if (/^\/(?:tamil-movies|hindi-movies|telugu-movies|malayalam-movies|english-movies|dubbed-movies|web-series|category|genre|tag|year|page|a-z)\/[a-z0-9\-]{1,12}\/?$/i.test(pathname)) {
    return false;
  }
  if (/\/page\/\d+\/?$/i.test(pathname)) {
    return false;
  }

  // Exclude top-level menu slugs, but allow movie/quality folder slugs (e.g. /king-hq-predvd-movie/)
  const topMenuSlugs = new Set([
    'tamil-movies', 'tamil-dubbed-movies', 'hollywood-movies', 'hindi-movies',
    'telugu-movies', 'malayalam-movies', 'web-series', 'anime', 'trending',
    'latest', 'updates', 'collections', 'genres', 'years', 'search', 'login', 'register',
    'category', 'a-z', 'dubbed-movies', 'english-movies'
  ]);
  if (pathParts.length === 1 && !pathname.includes('download.php') && topMenuSlugs.has(pathParts[0])) {
    return false;
  }

  // Blacklist generic pages
  const blacklistPatterns = [
    '/dmca', '/contact', '/disclaimer', '/request', '/privacy', 
    '/about', '/faq', '/advertise', '/terms', '/rules', '/feed', '/sitemap'
  ];
  if (blacklistPatterns.some(pattern => pathname.includes(pattern))) {
    return false;
  }

  const isaiDomains = ['isaimini', 'isaidub', 'dubpage', 'dubmv', 'moviesda', 'tamilrockers'];
  const isIsaiDomain = isaiDomains.some(frag => hostname.includes(frag));
  
  if (isIsaiDomain) {
    return true;
  }
  
  return isDirectDownloadLikeUrl(value);
}

function scoreIsaiminiLink(candidate) {
  const haystack = `${candidate.url} ${candidate.text}`.toLowerCase();
  let score = 0;

  if (/download server\s*1/i.test(candidate.text)) score += 900;
  else if (/download server/i.test(candidate.text)) score += 800;
  if (/start\s+download/i.test(candidate.text)) score += 950;

  if (/\/download\/\d+\/server[_-]?\d+/i.test(candidate.url)) score += 2000;
  else if (haystack.includes('/download/file/')) score += 1600;
  else if (haystack.includes('/open/file/')) score += 1500;
  else if (haystack.includes('/download/view/')) score += 1400;
  else if (haystack.includes('/download/page/')) score += 1200;
  else if (haystack.includes('/download.php')) score += 1800;
  else if (haystack.includes('/download/')) score += 1000;

  if (haystack.includes('/view/')) score += 700;
  if (haystack.includes('/file/')) score += 600;
  if (haystack.includes('/movie/')) score += 450;
  if (haystack.includes('server_1')) score += 80;

  if (haystack.includes('1080')) score += 300;
  else if (haystack.includes('720')) score += 220;
  else if (haystack.includes('640x360')) score += 160;
  else if (haystack.includes('480')) score += 120;

  const resolutionMatch = haystack.match(/\b(\d{3,4})x(\d{3,4})\b/);
  if (resolutionMatch) {
    score += parseInt(resolutionMatch[1], 10);
  }

  if (haystack.includes('sample')) score -= 600;

  return score;
}

function pickBestIsaiminiLink(candidates) {
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => scoreIsaiminiLink(b) - scoreIsaiminiLink(a))[0];
}

function extractSizeInfoFromText(text = '') {
  const match = cleanText(text).match(/(?:file\s+)?size:\s*([\d.]+\s*(?:B|KB|MB|GB|TB|KiB|MiB|GiB|TiB))/i);
  if (!match) return { sizeLabel: '', sizeBytes: null };

  return {
    sizeLabel: cleanText(match[1]),
    sizeBytes: sizeTextToBytes(match[1]),
  };
}

function extractLinks($, baseUrl, matcher) {
  const seen = new Set();
  const links = [];

  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    const absoluteUrl = toAbsoluteUrl(baseUrl, href);
    const text = cleanText($(element).text());

    if (!absoluteUrl || seen.has(absoluteUrl)) return;

    let isMatch = false;
    if (typeof matcher === 'function') {
      isMatch = matcher({ url: absoluteUrl, text, href, element });
    } else if (matcher instanceof RegExp) {
      isMatch = matcher.test(`${absoluteUrl} ${text}`);
    } else {
      isMatch = absoluteUrl.includes(matcher);
    }

    if (!isMatch) return;

    seen.add(absoluteUrl);
    links.push({
      url: absoluteUrl,
      text,
    });
  });

  return links;
}

function extractHitsFromText(text = '') {
  const match = cleanText(text).match(/hits:\s*([\d,]+)/i);
  return match ? match[1].replace(/,/g, '') : '';
}

function normalizeQualityLabel(text = '') {
  const match = cleanText(text).match(/\b(360|480|720|1080)p\b/i);
  return match ? `${match[1]}p` : '';
}

function isQualityHeadingText(text = '') {
  const normalized = cleanText(text);
  if (!normalized || normalized.length > 120) return false;
  return Boolean(normalizeQualityLabel(normalized)) && /(files?|download)/i.test(normalized);
}

function buildIsaiminiItemLabel(anchorText = '', rowText = '') {
  const stripMeta = (value) => cleanText(value)
    .replace(/\s*hits:\s*[\d,]+/i, '')
    .replace(/\s*\|\s*size:\s*[\d.]+\s*(?:B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)/i, '')
    .replace(/\s*hits:\s*[\d,]+/i, '')
    .replace(/\s*size:\s*[\d.]+\s*(?:B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)/i, '')
    .trim();

  const primary = stripMeta(anchorText);
  if (primary) return primary;

  const cleanedRow = stripMeta(rowText);
  return cleanedRow;
}

function getLinkContextText($, element) {
  return cleanText(
    $(element).closest('tr, li, p, div, td').first().text()
    || $(element).parent().text()
    || $(element).text()
  );
}

function cleanSlugFromUrl(url) {
  const parsed = getParsedUrl(url);
  if (!parsed) return '';
  const parts = parsed.pathname.split('/').filter(Boolean);
  const lastPart = parts[parts.length - 1] || '';
  return lastPart
    .replace(/\.html?$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b[a-z]/g, letter => letter.toUpperCase())
    .trim();
}

function buildSelectionItemLabel(anchorText = '', rowText = '', url = '') {
  let label = buildIsaiminiItemLabel(anchorText, rowText);
  const looksGeneric = /^(?:download|watch)\s+server\s+\d+$/i.test(anchorText);

  // If label is missing, generic, or just a single generic word like "Download", extract from URL slug
  const isGeneric = !label || looksGeneric || /^(?:download|watch|click|here|link|more|read|view|get)$/i.test(label.trim().toLowerCase());

  if (isGeneric && url) {
    const slugLabel = cleanSlugFromUrl(url);
    if (slugLabel && slugLabel.length > 2) {
      return slugLabel;
    }
  }

  if (label && !looksGeneric) return label;

  const rowLabel = buildIsaiminiItemLabel(rowText, '');
  if (rowLabel) return rowLabel;

  const parsed = getParsedUrl(url);
  const fallback = parsed ? path.basename(parsed.pathname) : anchorText;
  return cleanText(fallback);
}


function buildIsaiSelectionItems($, baseUrl, sourceUrl, fallbackQuality = 'Options') {
  const seen = new Set();
  const items = [];

  $('a[href]').each((_, element) => {
    const href = String($(element).attr('href') || '').trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
    const anchorText = cleanText($(element).text());
    if (/^(sms|facebook|twitter|whatsapp|telegram(?:\s+update\s+page)?|share|home|isai(?:dub|mini)\s+home|moviesda\s+home|contact\s+us|dmca(?:\s+policy)?|next|prev|previous|first|last|«|»|‹|›|[A-Z]|0-9|\d{1,3})$/i.test(anchorText)) return;
    const fileUrl = toAbsoluteUrl(baseUrl, href);
    if (!fileUrl || seen.has(fileUrl) || !isIsaiSelectionUrl(fileUrl)) return;

    const rowText = getLinkContextText($, element);
    const label = buildSelectionItemLabel(anchorText, rowText, fileUrl);
    if (!label) return;

    const sizeInfo = extractSizeInfoFromText(rowText);
    const hits = extractHitsFromText(rowText);
    const isDownloadEndpoint = /\/download\/(?:page|view|file|\d+|[a-z0-9\-]{5,})/i.test(fileUrl) || /download server/i.test(label);
    const isFolder = !isDirectDownloadLikeUrl(fileUrl) && !isDownloadEndpoint && !sizeInfo.sizeLabel;

    seen.add(fileUrl);
    items.push({
      id: fileUrl,
      name: label,
      quality: fallbackQuality,
      fileUrl,
      sizeLabel: sizeInfo.sizeLabel || '',
      sizeBytes: sizeInfo.sizeBytes || null,
      hits,
      sourceUrl,
      isFolder,
    });
  });

  return items;
}

function sortQualityGroups(groups = []) {
  const order = { '360p': 1, '480p': 2, '720p': 3, '1080p': 4 };
  return [...groups].sort((a, b) => (order[a.quality] || 999) - (order[b.quality] || 999));
}

async function inspectIsaiminiPage(url) {
  if (!isIsaiCatalogUrl(url)) return null;

  const fetched = await fetchHtmlPage(url);
  const html = typeof fetched === 'string' ? fetched : (fetched?.html || '');
  const $ = cheerio.load(html);
  const pathname = new URL(url).pathname.toLowerCase();

  const title = cleanText(
    $('meta[property="og:title"]').attr('content')
    || $('meta[name="title"]').attr('content')
    || $('title').text()
  );

  const thumbnail = toAbsoluteUrl(
    url,
    $('meta[property="og:image"]').attr('content')
    || $('img[src*="/files/images/"]').first().attr('src')
  ) || '';

  const orderedElements = $('body').find('*').toArray();
  const qualityMap = new Map();
  let currentQuality = '';

  for (const element of orderedElements) {
    const $element = $(element);
    const text = cleanText($element.text());

    if (isQualityHeadingText(text)) {
      currentQuality = normalizeQualityLabel(text);
      if (currentQuality && !qualityMap.has(currentQuality)) {
        qualityMap.set(currentQuality, {
          quality: currentQuality,
          label: text,
          items: [],
        });
      }
      continue;
    }

    if (!currentQuality || element.tagName !== 'a') continue;

    const href = String($element.attr('href') || '').trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) continue;
    if (/^(sms|facebook|twitter|whatsapp|telegram(?:\s+update\s+page)?|share|home|isai(?:dub|mini)\s+home|moviesda\s+home|contact\s+us|dmca(?:\s+policy)?|next|prev|previous|first|last|«|»|‹|›|[A-Z]|0-9|\d{1,3})$/i.test(text)) continue;
    const fileUrl = toAbsoluteUrl(url, href);
    if (!fileUrl || !isIsaiSelectionUrl(fileUrl)) continue;

    const rowText = getLinkContextText($, element);
    const sizeInfo = extractSizeInfoFromText(rowText);
    const hits = extractHitsFromText(rowText);
    const label = buildSelectionItemLabel(text, rowText, fileUrl);
    const group = qualityMap.get(currentQuality);

    if (!group || !label) continue;
    if (group.items.some(item => item.fileUrl === fileUrl)) continue;

    const isDownloadEndpoint = /\/download\/(?:page|view|file|\d+|[a-z0-9\-]{5,})/i.test(fileUrl) || /download server/i.test(label);
    const isFolder = !isDirectDownloadLikeUrl(fileUrl) && !isDownloadEndpoint && !sizeInfo.sizeLabel;

    group.items.push({
      id: fileUrl,
      name: label,
      quality: currentQuality,
      fileUrl,
      sizeLabel: sizeInfo.sizeLabel || '',
      sizeBytes: sizeInfo.sizeBytes || null,
      hits,
      sourceUrl: url,
      isFolder,
    });
  }

  const qualities = sortQualityGroups(
    [...qualityMap.values()].filter(group => group.items.length > 0)
  );

  if (qualities.length) {
    return {
      sourceUrl: url,
      title,
      thumbnail,
      qualities,
    };
  }

  const fallbackQuality = pathname.includes('/category/') || /collections?/i.test(title)
    ? 'Titles'
    : 'Options';
  const fallbackItems = buildIsaiSelectionItems($, url, url, fallbackQuality);
  if (!fallbackItems.length) return null;

  return {
    sourceUrl: url,
    title,
    thumbnail,
    qualities: [
      {
        quality: fallbackQuality,
        label: fallbackQuality === 'Titles' ? 'Choose titles to download' : 'Choose items to download',
        items: fallbackItems,
      },
    ],
  };
}

async function fetchHtmlPage(url, referer) {
  const response = await axios.get(url, {
    responseType: 'text',
    timeout: 30000,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...(referer ? { Referer: referer } : {}),
    },
    maxRedirects: 5,
  });

  const finalUrl = response.request?.res?.responseUrl || response.config?.url || url;
  return { html: response.data, finalUrl };
}

async function resolveVidfiles(url, refererHeader = '') {
  try {
    let targetUrl = url;
    let { html: pageHtml, finalUrl } = await fetchHtmlPage(targetUrl, refererHeader || undefined);
    if (finalUrl) targetUrl = finalUrl;
    let $ = cheerio.load(pageHtml);

    // If on vidfiles.site landing page, extract the Vidfiles (10 GBPS) download link
    const vidLink = $('a').filter((_, el) => /vidfiles/i.test($(el).text()) || ($(el).attr('href') || '').includes('download.php')).first().attr('href');
    if (vidLink) {
      targetUrl = toAbsoluteUrl(targetUrl, vidLink);
      const res2 = await fetchHtmlPage(targetUrl, url);
      pageHtml = res2.html;
      if (res2.finalUrl) targetUrl = res2.finalUrl;
      $ = cheerio.load(pageHtml);
    }

    // Extract 'id' query parameter from vidfiles.com/download.php?id=XYZ
    const parsed = getParsedUrl(targetUrl);
    const id = parsed?.searchParams?.get('id');

    if (id && targetUrl.includes('vidfiles.com')) {
      const apiUrl = `https://ww2.vidfiles.com/api.php?id=${encodeURIComponent(id)}`;
      const res = await axios.get(apiUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': targetUrl,
          'X-Requested-With': 'XMLHttpRequest'
        },
        timeout: 10000
      });

      if (res.data?.success && res.data?.link) {
        return {
          downloadUrl: res.data.link,
          referer: targetUrl,
          title: cleanText($('title').text() || 'Vidfiles Media'),
        };
      }
    }
  } catch (err) {
    console.error('resolveVidfiles error:', err.message);
  }
  return null;
}

async function resolveIsaiminiDownload(url, initialReferer = '') {
  const lowerUrl = (url || '').toLowerCase();
  const isCandidateUrl = isIsaiCatalogUrl(url) ||
                         isIsaiResolverUrl(url) ||
                         lowerUrl.includes('vidfiles') ||
                         lowerUrl.includes('minochinos') ||
                         lowerUrl.includes('calistan') ||
                         lowerUrl.includes('/file/') ||
                         lowerUrl.includes('/download/');
  if (!isCandidateUrl) return null;

  let currentUrl = url;
  let referer = initialReferer;
  let title = '';
  let thumbnail = '';
  let sizeLabel = '';
  let sizeBytes = null;
  const visited = new Set();

  for (let step = 0; step < 8; step += 1) {
    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);

    // If current URL is on vidfiles host, use Vidfiles resolver
    if (currentUrl.includes('vidfiles')) {
      const vidRes = await resolveVidfiles(currentUrl, referer);
      if (vidRes?.downloadUrl) {
        return {
          sourceUrl: url,
          downloadUrl: vidRes.downloadUrl,
          referer: vidRes.referer || currentUrl,
          title: title || vidRes.title || 'Isaimini Movie',
          thumbnail,
          sizeLabel,
          sizeBytes,
        };
      }
    }

    const { html, finalUrl } = await fetchHtmlPage(currentUrl, referer || undefined);
    const $ = cheerio.load(html);

    // Check if redirect brought us to vidfiles
    const effectiveUrl = finalUrl || currentUrl;
    if (effectiveUrl.includes('vidfiles')) {
      const vidRes = await resolveVidfiles(effectiveUrl, referer || currentUrl);
      if (vidRes?.downloadUrl) {
        return {
          sourceUrl: url,
          downloadUrl: vidRes.downloadUrl,
          referer: vidRes.referer || effectiveUrl,
          title: title || vidRes.title || 'Isaimini Movie',
          thumbnail,
          sizeLabel,
          sizeBytes,
        };
      }
    }

    title ||= cleanText(
      $('meta[property="og:title"]').attr('content')
      || $('meta[name="title"]').attr('content')
      || $('title').text()
      || $('.line').first().text()
    );

    thumbnail ||= toAbsoluteUrl(
      currentUrl,
      $('meta[property="og:image"]').attr('content')
      || $('img[src*="/files/images/"]').first().attr('src')
    ) || '';

    if (!sizeLabel) {
      const pageSize = extractSizeInfoFromText(
        [
          ...$('.gmenu').map((_, el) => cleanText($(el).text())).get(),
          ...$('.file-info a').map((_, el) => cleanText($(el).text())).get(),
        ].join(' ')
      );
      sizeLabel = pageSize.sizeLabel || sizeLabel;
      sizeBytes = pageSize.sizeBytes || sizeBytes;
    }

    const nextLink = pickBestIsaiminiLink(extractLinks($, currentUrl, ({ url: candidateUrl, text }) => (
      isDirectDownloadLikeUrl(candidateUrl)
      || /download server|start download/i.test(text)
      || isIsaiSelectionUrl(candidateUrl)
    )));

    if (nextLink) {
      const linkSize = extractSizeInfoFromText(nextLink.text);
      sizeLabel = linkSize.sizeLabel || sizeLabel;
      sizeBytes = linkSize.sizeBytes || sizeBytes;

      if (nextLink.url.includes('vidfiles')) {
        const vidRes = await resolveVidfiles(nextLink.url, currentUrl);
        if (vidRes?.downloadUrl) {
          return {
            sourceUrl: url,
            downloadUrl: vidRes.downloadUrl,
            referer: vidRes.referer || nextLink.url,
            title: title || vidRes.title || 'Isaimini Movie',
            thumbnail,
            sizeLabel,
            sizeBytes,
          };
        }
      }

      if (isDirectDownloadLikeUrl(nextLink.url) || !isIsaiResolverUrl(nextLink.url)) {
        return {
          sourceUrl: url,
          downloadUrl: nextLink.url,
          referer: currentUrl,
          title,
          thumbnail,
          sizeLabel,
          sizeBytes,
        };
      }

      referer = currentUrl;
      currentUrl = nextLink.url;
      continue;
    }

    break;
  }

  return null;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function getPartPath(filePath) {
  if (!filePath) return '';
  if (filePath.endsWith('.part')) return filePath;
  const partPath = `${filePath}.part`;
  return fs.existsSync(partPath) ? partPath : filePath;
}

let currentDownload = null;
let downloadQueue = {
  sourceUrl: '',
  total: 0,
  pending: [],
  completed: [],
};

function resetDownloadQueue() {
  downloadQueue = {
    sourceUrl: '',
    total: 0,
    pending: [],
    completed: [],
  };
}

function sanitizeSelectedItems(items = [], sourceUrl = '') {
  return items
    .map((item, index) => ({
      id: item?.id || item?.fileUrl || item?.url || `${sourceUrl}-${index}`,
      name: cleanText(item?.name || item?.title || ''),
      quality: cleanText(item?.quality || ''),
      fileUrl: item?.fileUrl || item?.url || '',
      sizeLabel: cleanText(item?.sizeLabel || ''),
      sizeBytes: Number.isFinite(item?.sizeBytes) ? item.sizeBytes : sizeTextToBytes(item?.sizeLabel || ''),
      hits: cleanText(item?.hits || ''),
      sourceUrl: item?.sourceUrl || sourceUrl,
    }))
    .filter(item => item.fileUrl);
}

function serializeQueueItem(item = {}) {
  return {
    id: item.id || item.fileUrl || item.url || '',
    name: item.name || item.title || '',
    quality: item.quality || '',
    fileUrl: item.fileUrl || item.url || '',
    sizeLabel: item.sizeLabel || '',
    sizeBytes: item.sizeBytes || null,
    hits: item.hits || '',
    status: item.status || 'queued',
    filePath: item.filePath || '',
  };
}

function startSelectionQueue(items = [], sourceUrl = '') {
  const sanitized = sanitizeSelectedItems(items, sourceUrl);
  resetDownloadQueue();

  if (!sanitized.length) return null;

  downloadQueue = {
    sourceUrl,
    total: sanitized.length,
    pending: sanitized.slice(1),
    completed: [],
  };

  return sanitized[0];
}

function appendQueueMetadata(download) {
  if (!download) return null;

  const total = downloadQueue.total || 0;
  const completedCount = downloadQueue.completed.length;
  const hasActiveQueue = total > 0;
  const queueTotal = hasActiveQueue ? total : 1;
  const queueIndex = hasActiveQueue ? Math.min(total, completedCount + 1) : 1;

  return {
    ...download,
    queueTotal,
    queueIndex,
    queuePendingCount: downloadQueue.pending.length,
    queueCompletedCount: completedCount,
    queueItems: downloadQueue.pending.map(serializeQueueItem),
    completedItems: downloadQueue.completed.map(serializeQueueItem),
  };
}

function serializeDownload(download = currentDownload) {
  if (!download) return null;

  const { process, stopRequested, ...safe } = download;
  const withQueue = appendQueueMetadata(safe);
  return {
    ...withQueue,
    canStop: safe.status === 'downloading',
    canResume: safe.status === 'paused',
  };
}

function broadcastDownloadState() {
  broadcastProgress({ type: 'download_state', download: serializeDownload() });
}

function updateDownloadState(patch = {}) {
  if (!currentDownload) return;
  Object.assign(currentDownload, patch, { updatedAt: new Date().toISOString() });
  broadcastDownloadState();
}

function syncDownloadBytesFromDisk() {
  if (!currentDownload?.filePath) return;

  try {
    const stat = fs.statSync(currentDownload.filePath);
    currentDownload.downloadedBytes = stat.size;
    currentDownload.downloadedLabel = formatBytes(stat.size);
  } catch {
    // Ignore files that do not exist yet.
  }
}

function terminateProcessTree(pid) {
  if (!pid) return Promise.resolve();

  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      killer.on('close', () => resolve());
      killer.on('error', () => resolve());
      return;
    }

    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // Ignore missing process ids.
    }
    resolve();
  });
}

function parseManagedDownloadLine(line) {
  if (!currentDownload) return;

  const destinationMatch = line.match(/\[download\] Destination:\s+(.+)$/);
  if (destinationMatch) {
    const outputPath = destinationMatch[1].replace(/^"|"$/g, '');
    const filePath = getPartPath(outputPath);
    updateDownloadState({
      outputPath,
      filePath,
      fileName: path.basename(filePath),
      status: 'downloading',
      message: line,
    });
    syncDownloadBytesFromDisk();
    return;
  }

  const mergeMatch = line.match(/\[Merger\] Merging formats into "?(.+?)"?$/);
  if (mergeMatch) {
    const outputPath = mergeMatch[1];
    updateDownloadState({
      outputPath,
      filePath: outputPath,
      fileName: path.basename(outputPath),
      message: line,
    });
    return;
  }

  const audioExtractMatch = line.match(/\[(?:ExtractAudio|ffmpeg)\] Destination:\s+(.+)$/);
  if (audioExtractMatch) {
    const outputPath = audioExtractMatch[1].replace(/^"|"$/g, '');
    updateDownloadState({
      outputPath,
      filePath: outputPath,
      fileName: path.basename(outputPath),
      message: line,
    });
    return;
  }

  const progressMatch = line.match(/\[download\]\s+([\d.]+)% of\s+~?\s*([^\s]+)\s+at\s+([^\s]+)\s+ETA\s+([0-9:]+)/);
  if (progressMatch) {
    const percent = parseFloat(progressMatch[1]);
    const totalLabel = progressMatch[2];
    const speedLabel = progressMatch[3];
    const etaLabel = progressMatch[4];
    const totalBytes = sizeTextToBytes(totalLabel) || currentDownload.totalBytes;

    if (Number.isFinite(totalBytes) && totalBytes > 0) {
      currentDownload.totalBytes = totalBytes;
      currentDownload.totalLabel = formatBytes(totalBytes);
      currentDownload.downloadedBytes = Math.round((percent / 100) * totalBytes);
      currentDownload.downloadedLabel = formatBytes(currentDownload.downloadedBytes);
    }

    syncDownloadBytesFromDisk();
    updateDownloadState({
      status: 'downloading',
      percent,
      speedLabel,
      etaLabel,
      message: line,
    });
    broadcastProgress({ type: 'download_progress_pct', percent, message: line });
    return;
  }

  syncDownloadBytesFromDisk();
  updateDownloadState({ message: line });
}

// ── Magnet / Torrent downloader via WebTorrent ──────────────────────────────
let WebTorrent;
async function getWebTorrent() {
  if (!WebTorrent) {
    try {
      const mod = await import('webtorrent');
      WebTorrent = mod.default;
    } catch {
      WebTorrent = null;
    }
  }
  return WebTorrent;
}

// Server-enforced download runtime settings (Speed Limit & Concurrency)
const downloadRuntimeSettings = {
  maxConcurrent: 1,
  speedLimit: '', // e.g. '5M', '500K', '' (unlimited)
};

function parseSpeedLimitBytes(raw = '') {
  const s = String(raw || '').trim().toUpperCase().replace(/\/S$/, '').replace(/B$/, '');
  if (!s) return 0;
  const m = s.match(/^([\d.]+)\s*(K|M|G)?$/);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 0;
  const mult = m[2] === 'G' ? 1024 ** 3 : m[2] === 'M' ? 1024 ** 2 : m[2] === 'K' ? 1024 : 1;
  return Math.floor(val * mult);
}

function formatYtDlpRate(raw = '') {
  const bytes = parseSpeedLimitBytes(raw);
  if (!bytes) return '';
  if (bytes >= 1024 ** 2) return `${(bytes / (1024 ** 2)).toFixed(2).replace(/\.00$/, '')}M`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}K`;
  return String(bytes);
}

let torrentClient = null;
function destroyTorrentClient() {
  if (torrentClient) {
    try { torrentClient.destroy(); } catch {}
    torrentClient = null;
  }
}

const FAST_TORRENT_TRACKERS = [
  'http://tracker.opentrackr.org:1337/announce',
  'https://tracker.tamersunion.org:443/announce',
  'http://tracker.bt4g.com:2095/announce',
  'http://tracker.renfei.net:8080/announce',
  'http://ipv4.rer.lol:2710/announce',
  'http://tracker.vanitycore.co:6969/announce',
  'http://tracker.sbsub.com:2710/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.tracker.cl:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.stealth.si:80/announce',
  'udp://p4p.arenabg.com:1337/announce',
  'udp://tracker.moeking.me:6969/announce',
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.btorrent.xyz',
];

async function startMagnetDownload(magnetUrl, { item = null } = {}) {
  const WTClass = await getWebTorrent();
  if (!WTClass) {
    throw new Error('WebTorrent is not installed. Run: npm install webtorrent in the server folder.');
  }

  destroyTorrentClient();
  const wtSpeedLimit = parseSpeedLimitBytes(downloadRuntimeSettings.speedLimit);
  const isCloudEnv = process.env.CLOUD_MODE === 'true' || Boolean(process.env.RENDER);
  torrentClient = new WTClass({
    maxConns: isCloudEnv ? 60 : 500,
    dht: true,
    lsd: !isCloudEnv,
    webSeeds: true,
    uploadLimit: isCloudEnv ? 256 * 1024 : -1,
    ...(wtSpeedLimit > 0 ? { downloadLimit: wtSpeedLimit } : { downloadLimit: -1 }),
  });

  return new Promise((resolve, reject) => {
    torrentClient.add(magnetUrl, { path: ROOT_DIR, announce: FAST_TORRENT_TRACKERS }, (torrent) => {
      const torrentName = torrent.name || item?.name || 'torrent';

      // Prioritize main video file(s) and deselect junk (.txt, .jpg, sample)
      const videoFiles = torrent.files.filter(f => /\.(mp4|mkv|avi|webm)$/i.test(f.name) && !/sample/i.test(f.name));
      if (videoFiles.length > 0) {
        torrent.files.forEach(f => {
          if (videoFiles.includes(f)) f.select(1);
          else f.deselect();
        });
      }

      // Update initial state
      updateDownloadState({
        status: 'downloading',
        title: torrentName,
        fileName: torrentName,
        totalBytes: torrent.length,
        totalLabel: formatBytes(torrent.length),
        message: `Downloading torrent: ${torrentName} (${torrent.files.length} files)`,
      });
      broadcastProgress({ type: 'download_progress', message: `Torrent added: ${torrentName} — ${torrent.files.length} file(s), ${formatBytes(torrent.length)}` });

      // Progress ticker + auto re-announce when 0 peers
      let zeroPeerTicks = 0;
      const progressInterval = setInterval(() => {
        if (!currentDownload || currentDownload.stopRequested) {
          clearInterval(progressInterval);
          torrent.destroy();
          destroyTorrentClient();
          return;
        }
        if (torrent.numPeers === 0 || torrent.downloadSpeed === 0) {
          zeroPeerTicks += 1;
          if (zeroPeerTicks % 10 === 0) {
            try { torrent.discovery?.tracker?.update?.(); } catch {}
            try { torrent.resume(); } catch {}
            broadcastProgress({
              type: 'download_progress',
              message: isCloudEnv && zeroPeerTicks >= 15
                ? '[torrent] 0 peers on Render Cloud (P2P ports blocked by cloud host) — use "Open Magnet on PC" for full speed.'
                : `[torrent] ${torrent.numPeers} peers — re-announcing trackers...`,
            });
          }
        } else {
          zeroPeerTicks = 0;
        }
        const percent = Math.round(torrent.progress * 100 * 10) / 10;
        const downloaded = torrent.downloaded;
        const speed = torrent.downloadSpeed;
        const eta = torrent.timeRemaining;
        const speedLabel = speed > 0 ? `${formatBytes(speed)}/s` : '—';
        const etaLabel = eta > 0 && eta < 864000000
          ? new Date(eta).toISOString().substr(11, 8).replace(/^00:/, '')
          : '—';

        updateDownloadState({
          percent,
          downloadedBytes: downloaded,
          downloadedLabel: formatBytes(downloaded),
          speedLabel,
          etaLabel,
          message: (isCloudEnv && torrent.numPeers === 0 && zeroPeerTicks >= 15)
            ? `0 peers on Cloud Server (P2P blocked) — click "Open Magnet on PC" for full speed`
            : `${percent}% — ${formatBytes(downloaded)} of ${formatBytes(torrent.length)} at ${speedLabel} (${torrent.numPeers} peers) · ETA ${etaLabel}`,
        });
        broadcastProgress({ type: 'download_progress_pct', percent, message: `[torrent] ${percent}% (${torrent.numPeers} peers · ${speedLabel})` });
      }, 1500);

      torrent.on('done', async () => {
        clearInterval(progressInterval);
        const firstFile = torrent.files[0];
        const filePath = firstFile ? path.join(ROOT_DIR, firstFile.path) : ROOT_DIR;
        if (currentDownload?.downloadMode === 'video_no_audio' && firstFile && fs.existsSync(filePath)) {
          try { await stripAudioInPlace(filePath); } catch (e) { console.error('torrent stripAudioInPlace error:', e.message); }
        }
        updateDownloadState({
          status: 'completed',
          percent: 100,
          speedLabel: '',
          etaLabel: '',
          filePath,
          fileName: path.basename(filePath),
          message: 'Torrent download completed!',
        });
        broadcastProgress({ type: 'download_done', message: `Torrent complete: ${torrentName}` });
        // Keep seeding for a short while then destroy
        setTimeout(() => destroyTorrentClient(), 30000);
        resolve();
      });

      torrent.on('error', (err) => {
        clearInterval(progressInterval);
        destroyTorrentClient();
        reject(new Error(`Torrent error: ${err.message || err}`));
      });
    });

    torrentClient.on('error', (err) => {
      destroyTorrentClient();
      reject(new Error(`WebTorrent client error: ${err.message || err}`));
    });
  });
}

async function stripAudioInPlace(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return filePath;
  const ext = path.extname(filePath) || '.mp4';
  const tmpOut = filePath.replace(/\.[^.]+$/, '') + '.noaudio' + ext;
  await new Promise((resolve, reject) => {
    ffmpeg(filePath)
      .outputOptions(['-c:v copy', '-an'])
      .on('end', resolve)
      .on('error', reject)
      .save(tmpOut);
  });
  if (fs.existsSync(tmpOut)) {
    fs.unlinkSync(filePath);
    fs.renameSync(tmpOut, filePath);
  }
  return filePath;
}

async function startManagedDownload(url, { resume = false, item = null, downloadMode = 'video' } = {}) {
  if (currentDownload?.status === 'downloading') {
    throw new Error('A download is already running.');
  }

  // ── Magnet link? Route to WebTorrent, not yt-dlp ─────────────────────────
  if (url.startsWith('magnet:')) {
    const torrentName = item?.name || decodeURIComponent(url.match(/dn=([^&]+)/)?.[1] || 'torrent').replace(/\+/g, ' ');
    currentDownload = {
      id: String(Date.now()),
      sourceUrl: url,
      requestedUrl: url,
      resolvedUrl: url,
      referer: '',
      title: torrentName,
      thumbnail: '',
      selectedItem: item ? serializeQueueItem(item) : null,
      selectedQuality: '',
      downloadMode: 'torrent',
      status: 'preparing',
      message: 'Preparing torrent download...',
      percent: 0,
      totalBytes: item?.sizeBytes || null,
      totalLabel: item?.sizeLabel || '',
      downloadedBytes: 0,
      downloadedLabel: '',
      speedLabel: '',
      etaLabel: '',
      outputPath: '',
      filePath: '',
      fileName: torrentName,
      error: '',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      process: null,
      stopRequested: false,
    };
    broadcastProgress({ type: 'download_start', message: `Starting torrent: ${torrentName}` });
    broadcastDownloadState();

    // Run async — same pattern as yt-dlp path
    (async () => {
      try {
        await startMagnetDownload(url, { item });
      } catch (err) {
        updateDownloadState({
          status: 'error',
          error: err.message,
          speedLabel: '',
          etaLabel: '',
          message: `Error: ${err.message}`,
        });
        broadcastProgress({ type: 'download_error', message: `ERROR: ${err.message}` });
      }
    })();
    return;
  }

  const outputString = path.join(ROOT_DIR, '%(playlist_title|)s', '%(playlist_index|)s%(playlist_index& - |)s%(title)s.%(ext)s');
  const initialReferer = item?.sourceUrl || item?.referer || currentDownload?.referer || '';
  let resolvedSiteTarget = null;
  const archItemMatch = url.match(/^https?:\/\/archive\.org\/(?:details|download)\/([^/?#]+)\/?$/i);
  if (archItemMatch) {
    try {
      const archId = archItemMatch[1];
      const meta = await axios.get(`https://archive.org/metadata/${archId}`, { timeout: 8000 });
      const files = (meta.data?.files || []).filter(f => /\.(mp4|mkv|avi|webm)$/i.test(f.name || '') && !/\.ia\./i.test(f.name || ''));
      const best = files.sort((a, b) => (parseInt(b.size || '0', 10) - parseInt(a.size || '0', 10)))[0] || (meta.data?.files || []).find(f => /\.(mp4|mkv)$/i.test(f.name || ''));
      if (best?.name) {
        resolvedSiteTarget = {
          downloadUrl: `https://archive.org/download/${archId}/${encodeURIComponent(best.name)}`,
          title: meta.data?.metadata?.title || best.name,
          referer: `https://archive.org/details/${archId}`,
          sizeBytes: parseInt(best.size || '0', 10) || null,
        };
      }
    } catch {}
  } else if (!/^https?:\/\/archive\.org\/download\/[^/]+\/.+/i.test(url)) {
    resolvedSiteTarget = await resolveIsaiminiDownload(url, initialReferer);
  }
  const downloadUrl = resolvedSiteTarget?.downloadUrl || url;
  const selectedItem = item ? serializeQueueItem(item) : null;

  currentDownload = {
    id: currentDownload?.id || String(Date.now()),
    sourceUrl: item?.sourceUrl || currentDownload?.sourceUrl || url,
    requestedUrl: url,
    resolvedUrl: downloadUrl,
    referer: resolvedSiteTarget?.referer || '',
    title: resume ? (currentDownload?.title || item?.name || resolvedSiteTarget?.title || '') : (item?.name || resolvedSiteTarget?.title || ''),
    thumbnail: currentDownload?.thumbnail || resolvedSiteTarget?.thumbnail || '',
    selectedItem,
    selectedQuality: resume ? (currentDownload?.selectedQuality || item?.quality || '') : (item?.quality || ''),
    downloadMode: resume ? (currentDownload?.downloadMode || downloadMode) : downloadMode,
    status: 'preparing',
    message: resume ? 'Resuming download...' : 'Preparing download...',
    percent: resume ? (currentDownload?.percent || 0) : 0,
    totalBytes: resume ? (currentDownload?.totalBytes || item?.sizeBytes || resolvedSiteTarget?.sizeBytes || null) : (item?.sizeBytes || resolvedSiteTarget?.sizeBytes || null),
    totalLabel: resume ? (currentDownload?.totalLabel || item?.sizeLabel || resolvedSiteTarget?.sizeLabel || '') : (item?.sizeLabel || resolvedSiteTarget?.sizeLabel || ''),
    downloadedBytes: resume ? (currentDownload?.downloadedBytes || 0) : 0,
    downloadedLabel: resume ? (currentDownload?.downloadedLabel || '') : '',
    speedLabel: '',
    etaLabel: '',
    outputPath: resume ? (currentDownload?.outputPath || '') : '',
    filePath: resume ? (currentDownload?.filePath || '') : '',
    fileName: resume ? (currentDownload?.fileName || item?.name || '') : (item?.name || ''),
    error: '',
    startedAt: currentDownload?.startedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    process: null,
    stopRequested: false,
  };

  broadcastProgress({ type: resume ? 'download_resuming' : 'download_start', message: `${resume ? 'Resuming' : 'Starting'} download for: ${url}` });
  if (resolvedSiteTarget) {
    broadcastProgress({ type: 'download_progress', message: `Resolved webpage link to a direct download target on ${new URL(url).hostname}.` });
  }
  broadcastDownloadState();

  const chromeProfile = `${process.env.LOCALAPPDATA}\\Google\\Chrome\\User Data`;
  const edgeProfile = `${process.env.LOCALAPPDATA}\\Microsoft\\Edge\\User Data`;
  const braveProfile = `${process.env.LOCALAPPDATA}\\BraveSoftware\\Brave-Browser\\User Data`;
  const cookiesFilePath = path.join(process.cwd(), 'cookies.txt');
  const hasCookiesFile = fs.existsSync(cookiesFilePath);
  const browserOptions = resolvedSiteTarget
    ? [{ name: 'direct', cookieStr: null, cookiesFile: null }]
    : [
        { name: 'none', cookieStr: null, cookiesFile: null },
        ...(hasCookiesFile ? [{ name: 'cookies.txt', cookieStr: null, cookiesFile: cookiesFilePath }] : []),
        ...(fs.existsSync(braveProfile) ? [{ name: 'brave', cookieStr: `brave:${braveProfile}`, cookiesFile: null }] : []),
        ...(fs.existsSync(chromeProfile) ? [{ name: 'chrome', cookieStr: `chrome:${chromeProfile}`, cookiesFile: null }] : []),
        ...(fs.existsSync(edgeProfile) ? [{ name: 'edge', cookieStr: `edge:${edgeProfile}`, cookiesFile: null }] : []),
      ];

// Turbo 8-Connection Parallel HTTP Range Downloader (IDM-style full-bandwidth saturation)
async function tryTurboHttpDownload(downloadUrl, { title = '', referer = '' } = {}) {
  const headers = { 'User-Agent': USER_AGENT };
  if (referer) headers.Referer = referer;

  const headRes = await axios.head(downloadUrl, { headers, timeout: 8000, maxRedirects: 5 }).catch(() => null);
  const totalBytes = parseInt(headRes?.headers?.['content-length'] || '0', 10);
  const acceptRanges = String(headRes?.headers?.['accept-ranges'] || '').toLowerCase();
  const contentType = String(headRes?.headers?.['content-type'] || '').toLowerCase();

  // Only use Turbo Range mode for binary/video files >= 2MB that support byte ranges
  if (!totalBytes || totalBytes < 2 * 1024 * 1024 || acceptRanges !== 'bytes' || contentType.includes('text/html')) {
    return false;
  }

  const rawName = decodeURIComponent(new URL(downloadUrl).pathname.split('/').pop() || title || 'movie.mp4')
    .replace(/[<>:"/\\|?*]/g, '_');
  const extMatch = rawName.match(/\.(mp4|mkv|avi|webm|mov|mp3|m4a)$/i);
  const safeBase = (title || rawName).replace(/[<>:"/\\|?*]/g, '_').replace(/\.(mp4|mkv|avi|webm|mov)$/i, '').trim();
  const fileName = `${safeBase || 'download'}${extMatch ? extMatch[0] : '.mp4'}`;
  const finalPath = path.join(ROOT_DIR, fileName);
  const partPath = `${finalPath}.part`;

  const CONNECTIONS = 8;
  const chunkSize = Math.ceil(totalBytes / CONNECTIONS);
  const fd = fs.openSync(partPath, 'w');
  fs.ftruncateSync(fd, totalBytes);

  let fdClosed = false;
  const closeFdSafe = () => {
    if (!fdClosed) {
      fdClosed = true;
      try { fs.closeSync(fd); } catch {}
    }
  };
  let downloadedBytes = 0;
  const startedAt = Date.now();
  const controllers = [];
  currentDownload.filePath = partPath;
  currentDownload.outputPath = finalPath;
  currentDownload.fileName = fileName;
  currentDownload.totalBytes = totalBytes;
  currentDownload.totalLabel = formatBytes(totalBytes);

  updateDownloadState({
    status: 'downloading',
    message: `⚡ Turbo 8x parallel download started (${formatBytes(totalBytes)})`,
  });
  broadcastProgress({ type: 'download_progress', message: `⚡ Turbo 8-connection download active: ${fileName} (${formatBytes(totalBytes)})` });

  const ticker = setInterval(() => {
    if (!currentDownload || currentDownload.stopRequested) {
      clearInterval(ticker);
      controllers.forEach(c => { try { c.abort(); } catch {} });
      return;
    }
    const elapsedSec = Math.max(0.5, (Date.now() - startedAt) / 1000);
    const speed = downloadedBytes / elapsedSec;
    const pct = Math.min(99.9, Math.round((downloadedBytes / totalBytes) * 1000) / 10);
    const remSec = speed > 0 ? Math.round((totalBytes - downloadedBytes) / speed) : 0;
    const etaLabel = remSec > 0 ? new Date(remSec * 1000).toISOString().substr(11, 8).replace(/^00:/, '') : '—';
    updateDownloadState({
      percent: pct,
      downloadedBytes,
      downloadedLabel: formatBytes(downloadedBytes),
      speedLabel: `${formatBytes(speed)}/s`,
      etaLabel,
      message: `⚡ Turbo 8x: ${pct}% — ${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)} at ${formatBytes(speed)}/s`,
    });
    broadcastProgress({ type: 'download_progress_pct', percent: pct, message: `[turbo-8x] ${pct}% (${formatBytes(speed)}/s)` });
  }, 800);

  try {
    await Promise.all(
      Array.from({ length: CONNECTIONS }, async (_, idx) => {
        const start = idx * chunkSize;
        const end = Math.min(totalBytes - 1, (idx + 1) * chunkSize - 1);
        if (start > end) return;
        let offset = start;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (fdClosed || currentDownload?.stopRequested || offset > end) return;
          const ac = new AbortController();
          controllers.push(ac);
          try {
            const res = await axios.get(downloadUrl, {
              headers: { ...headers, Range: `bytes=${offset}-${end}` },
              responseType: 'stream',
              signal: ac.signal,
              timeout: 0,
              maxRedirects: 5,
            });
            await new Promise((resolve, reject) => {
              res.data.on('data', (chunk) => {
                if (fdClosed || currentDownload?.stopRequested) {
                  ac.abort();
                  return;
                }
                try {
                  fs.writeSync(fd, chunk, 0, chunk.length, offset);
                  offset += chunk.length;
                  downloadedBytes += chunk.length;
                  const maxBps = parseSpeedLimitBytes(downloadRuntimeSettings.speedLimit);
                  if (maxBps > 0) {
                    const elapsed = Math.max(0.05, (Date.now() - startedAt) / 1000);
                    const currentBps = downloadedBytes / elapsed;
                    if (currentBps > maxBps) {
                      const waitMs = Math.min(800, Math.round(((downloadedBytes / maxBps) - elapsed) * 1000));
                      if (waitMs > 15) {
                        res.data.pause();
                        setTimeout(() => { if (!fdClosed && !currentDownload?.stopRequested) { try { res.data.resume(); } catch {} } }, waitMs);
                      }
                    }
                  }
                } catch {}
              });
              res.data.on('end', resolve);
              res.data.on('error', reject);
            });
            if (offset > end) return;
          } catch (chunkErr) {
            if (fdClosed || currentDownload?.stopRequested || attempt === 3) {
              if (attempt === 3) throw chunkErr;
              return;
            }
            await new Promise(r => setTimeout(r, 1000));
          }
        }
      })
    );
    clearInterval(ticker);
    closeFdSafe();
    if (currentDownload?.stopRequested) return true;
    fs.renameSync(partPath, finalPath);
    if (currentDownload?.downloadMode === 'video_no_audio') {
      try { await stripAudioInPlace(finalPath); } catch (e) { console.error('stripAudioInPlace error:', e.message); }
    }
    updateDownloadState({
      status: 'completed',
      percent: 100,
      downloadedBytes: totalBytes,
      downloadedLabel: formatBytes(totalBytes),
      speedLabel: '',
      etaLabel: '',
      filePath: finalPath,
      fileName,
      message: `⚡ Turbo download complete: ${fileName}`,
    });
    broadcastProgress({ type: 'download_done', message: `✅ Turbo download complete: ${fileName}` });
    return true;
  } catch (err) {
    clearInterval(ticker);
    controllers.forEach(c => { try { c.abort(); } catch {} });
    closeFdSafe();
    if (currentDownload?.stopRequested) return true;
    return false;
  }
}

  (async () => {
    try {
      // Try Turbo 8x parallel HTTP Range downloader first for direct video URLs
      if (currentDownload.downloadMode !== 'audio' && (resolvedSiteTarget || isDirectDownloadLikeUrl(downloadUrl))) {
        const turboOk = await tryTurboHttpDownload(downloadUrl, {
          title: currentDownload.title || item?.name || '',
          referer: resolvedSiteTarget?.referer || '',
        });
        if (turboOk) return;
      }

      const isYouTubeTarget = /(?:youtube\.com|youtu\.be)/i.test(downloadUrl);
      const isSocialTarget = /(?:instagram\.com|tiktok\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|threads\.net)/i.test(downloadUrl);
      for (const browser of browserOptions) {
        const opts = {
          output: outputString,
          yesPlaylist: true,
          ...(ffmpegStatic ? { ffmpegLocation: ffmpegStatic } : {}),
          noWarnings: true,
          retries: 3,
          fragmentRetries: 3,
          concurrentFragments: (isYouTubeTarget || isSocialTarget) ? 4 : 16,
          forceIpv4: true,
          socketTimeout: 20,
          newline: true,
          ageLimit: 99,
          continue: true,
        };
        const ytRate = formatYtDlpRate(downloadRuntimeSettings.speedLimit);
        if (ytRate) opts.limitRate = ytRate;

        if (isYouTubeTarget) {
          // Use Node.js as yt-dlp JS runtime for YouTube signature solving & skip unavailable playlist items
          opts.jsRuntimes = `node:${process.execPath}`;
          opts.ignoreErrors = true;
          opts.sleepRequests = 1;
        } else if (isSocialTarget) {
          // Let yt-dlp use its native Instagram/TikTok/Facebook/X client headers (custom UA stalls extractors)
          opts.noCheckCertificates = true;
        } else {
          opts.httpChunkSize = '16M';
          opts.addHeader = [
            `user-agent:${USER_AGENT}`,
            ...(resolvedSiteTarget?.referer ? [`referer:${resolvedSiteTarget.referer}`] : []),
          ];
        }

        if (currentDownload.downloadMode === 'audio') {
          opts.format = 'bestaudio/best';
          opts.extractAudio = true;
          opts.audioFormat = 'mp3';
          opts.audioQuality = '0';
        } else if (currentDownload.downloadMode === 'video_no_audio') {
          opts.format = 'bv*[vcodec^=avc1][ext=mp4]/best[ext=mp4]/bv*/b';
          opts.mergeOutputFormat = 'mp4';
        } else if (resolvedSiteTarget || isDirectDownloadLikeUrl(downloadUrl)) {
          opts.format = 'best';
        } else {
          opts.format = 'bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/best[ext=mp4]/bv*+ba/b';
          opts.mergeOutputFormat = 'mp4';
        }

        if (browser.cookiesFile) opts.cookies = browser.cookiesFile;
        else if (browser.cookieStr) opts.cookiesFromBrowser = browser.cookieStr;

        updateDownloadState({
          status: 'downloading',
          message: resolvedSiteTarget
            ? 'Using the download link extracted from the webpage...'
            : `Trying downloader with cookies from: ${browser.name}`,
        });

        let metadata = resolvedSiteTarget
          ? { title: item?.name || resolvedSiteTarget.title || 'Unknown', thumbnail: resolvedSiteTarget.thumbnail || '' }
          : null;

        if (!resolvedSiteTarget && !isYouTubeTarget && !isSocialTarget) {
          try {
            metadata = await Promise.race([
              youtubedl(downloadUrl, { dumpSingleJson: true, ...opts }),
              new Promise((_, reject) => setTimeout(() => reject(new Error('Metadata fetch timed out')), 12000)),
            ]);
            if (metadata?.filesize && !currentDownload.totalBytes) {
              updateDownloadState({
                totalBytes: metadata.filesize,
                totalLabel: formatBytes(metadata.filesize),
              });
            }
            broadcastProgress({ type: 'download_progress', message: `Metadata fetched: ${metadata.title}` });
          } catch (e) {
            if (browser.cookieStr && isCookieAccessError(e)) {
              broadcastProgress({ type: 'download_progress', message: `Cookie access failed for ${browser.name}, trying next option...` });
              continue;
            }
            console.error('Metadata error:', e.message);
          }
        }

        const subprocess = youtubedl.exec(downloadUrl, opts);
        currentDownload.process = subprocess;
        currentDownload.stopRequested = false;
        broadcastDownloadState();

        const stderrLines = [];
        let playlistFinished = false;
        subprocess.stderr?.on('data', (data) => {
          const line = data.toString().trim();
          if (!line) return;
          stderrLines.push(line);
          parseManagedDownloadLine(line);
          broadcastProgress({
            type: browser.cookieStr && isCookieAccessError({ message: line }) ? 'download_progress' : 'download_error',
            message: line,
          });
        });

        subprocess.stdout?.on('data', (data) => {
          const line = data.toString().trim();
          if (!line) return;
          if (line.includes('Finished downloading playlist:')) playlistFinished = true;
          parseManagedDownloadLine(line);
          if (!line.includes('% of')) {
            broadcastProgress({ type: 'download_progress', message: line });
          }
        });

        try {
          try {
            await subprocess;
          } catch (subErr) {
            if (!playlistFinished) throw subErr;
            broadcastProgress({ type: 'download_progress', message: '✅ Playlist finished (unavailable/blocked videos were skipped).' });
          }

          const finalPath = currentDownload.outputPath || currentDownload.filePath;
          if (currentDownload.downloadMode === 'video_no_audio' && finalPath) {
            try { await stripAudioInPlace(finalPath); } catch (e) { console.error('stripAudioInPlace error:', e.message); }
          }
          const completedQueueItem = currentDownload.selectedItem
            ? {
                ...currentDownload.selectedItem,
                status: 'completed',
                filePath: finalPath || currentDownload.filePath,
              }
            : null;

          if (completedQueueItem && downloadQueue.total > 0) {
            downloadQueue.completed.push(completedQueueItem);
          }

          const nextQueuedItem = downloadQueue.pending.shift() || null;
          updateDownloadState({
            status: 'completed',
            process: null,
            stopRequested: false,
            percent: 100,
            speedLabel: '',
            etaLabel: '',
            filePath: finalPath || currentDownload.filePath,
            fileName: path.basename(finalPath || currentDownload.fileName || ''),
            message: 'Download completed successfully.',
          });
          syncDownloadBytesFromDisk();

          if (metadata && db) {
            try {
              await db.run(
                'INSERT INTO video_links (url, title, poster) VALUES (?, ?, ?)',
                [url, metadata.title || currentDownload.title || 'Unknown', metadata.thumbnail || currentDownload.thumbnail || '']
              );
            } catch (dbErr) {
              console.error('DB Insert Error:', dbErr.message);
            }
          }

          broadcastProgress({ type: 'download_done', message: 'Download completed successfully!' });
          if (nextQueuedItem) {
            broadcastProgress({
              type: 'download_queue_next',
              message: `Starting next selected file (${downloadQueue.completed.length + 1}/${downloadQueue.total}): ${nextQueuedItem.name}`,
            });
            setTimeout(() => {
              startManagedDownload(nextQueuedItem.fileUrl, { item: nextQueuedItem }).catch((queueErr) => {
                updateDownloadState({
                  status: 'error',
                  error: queueErr.message,
                  speedLabel: '',
                  etaLabel: '',
                  message: `Error: ${queueErr.message}`,
                });
                broadcastProgress({ type: 'download_error', message: `ERROR: ${queueErr.message}` });
              });
            }, 0);
          }
          return;
        } catch (err) {
          currentDownload.process = null;

          if (currentDownload.stopRequested) {
            const pausedPath = getPartPath(currentDownload.outputPath || currentDownload.filePath);
            updateDownloadState({
              status: 'paused',
              filePath: pausedPath,
              fileName: pausedPath ? path.basename(pausedPath) : currentDownload.fileName,
              speedLabel: '',
              etaLabel: '',
              message: 'Download paused.',
              stopRequested: false,
            });
            syncDownloadBytesFromDisk();
            broadcastProgress({ type: 'download_paused', message: 'Download paused.' });
            return;
          }

          if (browser.cookieStr && isCookieAccessError(err, stderrLines)) {
            broadcastProgress({ type: 'download_progress', message: `Cookie access failed for ${browser.name}, trying next option...` });
            continue;
          }
          if (!browser.cookieStr && isCookieRequiredError(err, stderrLines)) {
            broadcastProgress({ type: 'download_progress', message: 'This media appears to need browser cookies, trying your installed browsers...' });
            continue;
          }

          const isDecryptError = stderrLines.some(l =>
            l.includes('DPAPI') || l.includes('decrypt') || l.includes('keyring') || l.includes('cookies')
          );
          if (isDecryptError && browser.name !== 'none') {
            broadcastProgress({ type: 'download_progress', message: `Cookie access failed for ${browser.name}, trying next option...` });
            continue;
          }

          throw err;
        }
      }

      const extraHint = /(?:instagram\.com|threads\.net)/i.test(downloadUrl)
        ? ' Instagram blocked anonymous access for this Reel. Log in via browser (close Brave/Chrome briefly so cookies unlock) or place a Netscape cookies.txt at server/cookies.txt.'
        : '';
      throw new Error(`No working download method succeeded for this URL.${extraHint}`);
    } catch (err) {
      updateDownloadState({
        status: 'error',
        error: err.message,
        speedLabel: '',
        etaLabel: '',
        message: `Error: ${err.message}`,
      });
      broadcastProgress({ type: 'download_error', message: `ERROR: ${err.message}` });
    }
  })();
}

// SSE endpoint for live progress streaming
app.get('/api/progress', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.flushHeaders();

  const client = { id: Date.now(), res };
  sseClients.add(client);
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
  if (currentDownload) {
    res.write(`data: ${JSON.stringify({ type: 'download_state', download: serializeDownload() })}\n\n`);
  }

  req.on('close', () => sseClients.delete(client));
});

// Helper: Resolve IMDb URL to title using Yahoo Search
async function resolveImdbTitle(imdbUrl) {
  try {
    const searchUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(imdbUrl)}`;
    const response = await axios.get(searchUrl, {
      headers: {
        'User-Agent': USER_AGENT,
      }
    });
    const $ = cheerio.load(response.data);
    let title = '';
    
    $('.algo').each((i, el) => {
      const a = $(el).find('a').first();
      const href = a.attr('href');
      if (href && href.includes('/RU=')) {
        const match = href.match(/\/RU=(.+?)\/RK=/);
        if (match) {
          const decoded = decodeURIComponent(match[1]);
          if (decoded.includes('imdb.com/title/')) {
            title = a.find('h3.title').text().trim() || a.text().trim();
            return false; // break
          }
        }
      }
    });
    
    if (title) {
      title = title.replace(/\s*-\s*IMDb.*/i, '').trim();
    }
    return title;
  } catch (err) {
    console.error('Resolve error:', err.message);
    return null;
  }
}

// Helper: Search Yahoo for download pages matching a movie title
async function searchYahooMovies(movieTitle) {
  const results = [];
  const seenUrls = new Set();
  const cleanTitle = movieTitle.replace(/\s*\(\d{4}\)/g, '').trim();
  
  // Search queries (separate to ensure exact domain matching on Yahoo)
  const queries = [
    `${cleanTitle} isaimini`,
    `${cleanTitle} isaidub`
  ];
  
  for (const q of queries) {
    try {
      // Add a 1000ms delay between queries to prevent Yahoo concurrent rate limits
      if (results.length > 0) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      const searchUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(q)}`;
      const response = await axios.get(searchUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5',
        }
      });
      const $ = cheerio.load(response.data);
      
      $('.algo').each((i, el) => {
        const a = $(el).find('a').first();
        const href = a.attr('href');
        const titleText = a.find('h3.title').text().trim() || a.text().trim();
        
        if (href && href.includes('/RU=')) {
          const match = href.match(/\/RU=(.+?)\/RK=/);
          if (match) {
            const decodedUrl = decodeURIComponent(match[1]);
            const parsed = getParsedUrl(decodedUrl);
            if (parsed) {
              const hostname = parsed.hostname.toLowerCase();
              const pathname = parsed.pathname.toLowerCase();
              const isGenericHome = pathname === '/' || pathname === '/index.html' || pathname === '/index.php' || pathname === '';
              
              const isDownloadHost = hostname.includes('isaimini') || 
                                     hostname.includes('isaidub') || 
                                     hostname.includes('isai');

              const lowerUrl = decodedUrl.toLowerCase();
              const isBlogOrNews = lowerUrl.includes('-review') || 
                                   lowerUrl.includes('collection') || 
                                   lowerUrl.includes('storyline') || 
                                   lowerUrl.includes('news') || 
                                   lowerUrl.includes('box-office') ||
                                   lowerUrl.includes('rating') ||
                                   lowerUrl.includes('first-tuesday') ||
                                   lowerUrl.includes('first-day') ||
                                   lowerUrl.includes('first-monday') ||
                                   lowerUrl.includes('budget');

              if (
                isDownloadHost &&
                !seenUrls.has(decodedUrl) &&
                !isGenericHome &&
                !isBlogOrNews
              ) {
                seenUrls.add(decodedUrl);
                results.push({
                  title: titleText.replace(/\s*›.*/, '').trim(),
                  url: decodedUrl,
                  host: hostname,
                });
              }
            }
          }
        }
      });
    } catch (e) {
      console.error('Search error for query:', q, e.message);
    }
  }

  // 0.5 Smart URL Guessing fallback/complement (extremely robust, bypasses search engine rate-limits)
  try {
    const guessed = await guessMovieUrls(movieTitle);
    for (const item of guessed) {
      if (!seenUrls.has(item.url)) {
        seenUrls.add(item.url);
        results.push(item);
      }
    }
  } catch {}

  return results;
}

async function guessMovieUrls(movieTitle) {
  const cleanTitle = movieTitle.replace(/\s*\(\d{4}\)/g, '').trim();
  const slug = cleanTitle.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');

  const baseDomains = [
    'https://www.isaimini18.info',
    'https://www.isaimini.eu',
    'https://www.isaimini.nl',
    'https://www.isaiminimob.com',
    'https://isaidub.info',
    'https://www.isaimini.auction',
    'https://www.isaimini.courses',
    'https://www.isaimini.video'
  ];

  const candidates = [];
  for (const domain of baseDomains) {
    candidates.push(`${domain}/${slug}/`);
    candidates.push(`${domain}/tag/${slug}/`);
    candidates.push(`${domain}/movie/${slug}/`);
  }

  const results = [];
  
  await Promise.all(candidates.map(async (url) => {
    try {
      const res = await axios.get(url, {
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5',
        },
        timeout: 4000
      });
      if (res.status === 200) {
        const host = new URL(url).hostname;
        results.push({
          title: `${cleanTitle} - Catalog Page`,
          url: url,
          host: host
        });
      }
    } catch {}
  }));

  return results;
}

// Dynamic Current Year Helpers (single source of truth)
function getLatestSupportedYear() {
  return new Date().getFullYear();
}

function getDynamicYears(minYear = 2012, includeOld = true) {
  const maxYear = getLatestSupportedYear();
  const years = [];
  for (let y = maxYear; y >= minYear; y--) {
    years.push(String(y));
  }
  if (includeOld) years.push('Old');
  return years;
}

// Helper: Scrape Wikipedia list of movies for a specific year and industry/language (with 10-min cache to avoid 429)
const wikiCalendarCache = new Map();

async function scrapeWikipediaCalendar(year = getLatestSupportedYear(), lang = 'hollywood') {
  const cacheKey = `${year}:${lang}`;
  const cached = wikiCalendarCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    return cached.movies;
  }
  const industries = {
    hollywood: { name: 'Hollywood', path: `List_of_American_films_of_${year}` },
    bollywood: { name: 'Bollywood', path: `List_of_Hindi_films_of_${year}` },
    kollywood: { name: 'Kollywood', path: `List_of_Tamil_films_of_${year}` },
    tollywood: { name: 'Tollywood', path: `List_of_Telugu_films_of_${year}` },
    mollywood: { name: 'Mollywood', path: `List_of_Malayalam_films_of_${year}` },
    japanese: { name: 'Japanese', path: `List_of_Japanese_films_of_${year}` },
    chinese: { name: 'Chinese', path: `List_of_Chinese_films_of_${year}` },
    korean: { name: 'Korean', path: `List_of_South_Korean_films_of_${year}` }
  };

  const scrapeSingle = async (key) => {
    const config = industries[key];
    if (!config) return [];
    
    try {
      const url = `https://en.wikipedia.org/wiki/${config.path}`;
      const response = await axios.get(url, {
        headers: {
          'User-Agent': USER_AGENT,
        },
        timeout: 10000
      });
      
      const $ = cheerio.load(response.data);
      const movies = [];
      
      const quarterMonths = {
        "january-march": ["January", "February", "March"],
        "april-june": ["April", "May", "June"],
        "july-september": ["July", "August", "September"],
        "october-december": ["October", "November", "December"],
        "january-june": ["January", "February", "March", "April", "May", "June"],
        "july-december": ["July", "August", "September", "October", "November", "December"],
        "january": ["January"], "february": ["February"], "march": ["March"],
        "april": ["April"], "may": ["May"], "june": ["June"],
        "july": ["July"], "august": ["August"], "september": ["September"],
        "october": ["October"], "november": ["November"], "december": ["December"],
        "upcoming releases": ["Upcoming"], "upcoming": ["Upcoming"],
        "scheduled releases": ["Scheduled"], "released": ["Released"],
      };

      $('table.wikitable').each((tIdx, table) => {
        const headingEl = $(table).prevAll('.mw-heading, h2, h3, h4').first();
        const rawHeading = headingEl.text().replace(/\[edit\]/g, '').trim();
        
        // Normalize headings: lowercase, convert em/en dash/hyphens, collapse all spaces/non-breaking spaces
        const headingText = rawHeading.toLowerCase()
          .replace(/[\s\u00A0]+/g, ' ')
          .replace(/[\u2013\u2014-]/g, '-')
          .replace(/\s*-\s*/g, '-')
          .trim();

        if (headingText.includes('box office') || headingText.includes('award') || headingText.includes('death')) return;

        const headers = [];
        $(table).find('tr').first().find('th').each((_, el) => {
          const txt = $(el).text().trim().toLowerCase();
          const cs = parseInt($(el).attr('colspan') || '1', 10);
          for (let c = 0; c < cs; c++) headers.push(txt);
        });
        if (headers.length === 0) return;

        let months = quarterMonths[headingText] || [];
        if (months.length === 0) {
          // Fallback: if table has a Title/Film column, parse it as Upcoming/Release
          if (headers.some(h => h.includes('title') || h.includes('film') || h.includes('name'))) {
            months = [rawHeading || 'Release'];
          } else {
            return;
          }
        }
        
        let titleIdx = headers.findIndex(h => h.includes('title') || h.includes('film') || h.includes('name'));
        let dateIdx = headers.findIndex(h => h.includes('opening') || h.includes('date'));
        let studioIdx = headers.findIndex(h => h.includes('studio') || h.includes('production') || h.includes('company') || h.includes('house') || h.includes('distributor'));
        let castIdx = headers.findIndex(h => h.includes('cast') || h.includes('crew') || h.includes('starring') || h.includes('actor'));
        
        if (titleIdx === -1) titleIdx = 1;
        if (dateIdx === -1) dateIdx = 0;
        if (studioIdx === -1) studioIdx = 2;
        if (castIdx === -1) castIdx = 3;
        
        let currentMonthIdx = 0;
        let lastDayVal = -1;
        let activeDay = '';
        const pendingRowspans = [];

        $(table).find('tr').each((rIdx, row) => {
          if (rIdx === 0) return;

          const cells = $(row).children('th, td');
          if (cells.length === 0) return;

          // Expand rowspans so every cell aligns accurately with headers[]
          const aligned = [];
          let cellPtr = 0;
          const totalCols = Math.max(headers.length, cells.length);
          for (let col = 0; col < totalCols; col++) {
            if (pendingRowspans[col] && pendingRowspans[col].remaining > 0) {
              aligned[col] = pendingRowspans[col].el;
              pendingRowspans[col].remaining--;
            } else if (cellPtr < cells.length) {
              const el = cells[cellPtr++];
              aligned[col] = el;
              const rs = parseInt($(el).attr('rowspan') || '1', 10);
              if (rs > 1) {
                pendingRowspans[col] = { el, remaining: rs - 1 };
              }
            }
          }

          const dateTd = aligned[dateIdx];
          const titleTd = aligned[titleIdx];
          const studioTd = aligned[studioIdx];
          const castTd = aligned[castIdx];
          if (!titleTd) return;

          const dateText = dateTd ? $(dateTd).text().trim() : '';
          if (dateText) {
            const dayVal = parseInt(dateText.replace(/[^\d]/g, ''), 10);
            if (!isNaN(dayVal) && dayVal >= 1 && dayVal <= 31) {
              if (dayVal < lastDayVal && currentMonthIdx < months.length - 1) {
                currentMonthIdx++;
              }
              lastDayVal = dayVal;
              activeDay = String(dayVal);
            }
          }

          const currentMonth = months[currentMonthIdx] || rawHeading || String(year);
          const fullDate = activeDay ? `${currentMonth} ${activeDay}` : currentMonth;

          const titleEl = $(titleTd);
          const titleLink = titleEl.find('i a, b a, a').first();
          const rawTitle = (titleLink.text().trim() || titleEl.find('i').first().text().trim() || titleEl.text().trim())
            .replace(/\[\d+\]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          const href = titleLink.attr('href');

          // Reject non-movie cells (numbers, refs, empty, TBA)
          if (!rawTitle || rawTitle.length < 2 || /^\d+$/.test(rawTitle) || /^tba$/i.test(rawTitle)) return;

          const studioText = studioTd ? $(studioTd).text().replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim() : '';
          const castText = castTd ? $(castTd).text().replace(/\[\d+\]/g, '').replace(/\n/g, ', ').replace(/\s+/g, ' ').trim().substring(0, 200) : '';

          movies.push({
            title: `${rawTitle} (${year})`,
            cleanTitle: rawTitle,
            year: String(year),
            wikiUrl: href ? 'https://en.wikipedia.org' + href : '',
            downloadUrl: `${getActiveSourceBase('isaimini', 'https://www.isaimini18.info')}/search?q=${encodeURIComponent(rawTitle)}`,
            releaseDate: fullDate,
            studio: studioText || `${config.name} ${year}`,
            cast: castText || 'Cast TBA',
            industry: config.name,
          });
        });
      });
      
      if (movies.length > 0) {
        if (wikiCalendarCache.size > 100) {
          wikiCalendarCache.delete(wikiCalendarCache.keys().next().value);
        }
        wikiCalendarCache.set(cacheKey, { ts: Date.now(), movies });
      }
      return movies;
    } catch (err) {
      console.error(`Error parsing wiki calendar for ${key}:`, err.message);
      return [];
    }
  };

  const targetKey = lang.toLowerCase();
  if (targetKey === 'all') {
    const keys = Object.keys(industries);
    const results = await Promise.all(keys.map(k => scrapeSingle(k)));
    const merged = results.flat();
    return sortMergedMovies(merged);
  } else {
    let key = targetKey;
    if (key === 'english') key = 'hollywood';
    if (key === 'tamil') key = 'kollywood';
    if (key === 'hindi') key = 'bollywood';
    if (key === 'telugu') key = 'tollywood';
    if (key === 'malayalam') key = 'mollywood';

    const list = await scrapeSingle(key);
    return sortMergedMovies(list);
  }
}

function sortMergedMovies(moviesList) {
  const monthOrder = {
    'january': 0, 'february': 1, 'march': 2, 'april': 3,
    'may': 4, 'june': 5, 'july': 6, 'august': 7,
    'september': 8, 'october': 9, 'november': 10, 'december': 11
  };
  
  return moviesList.sort((a, b) => {
    const aMatch = a.releaseDate.match(/^([A-Za-z]+)\s+(\d+)/);
    const bMatch = b.releaseDate.match(/^([A-Za-z]+)\s+(\d+)/);
    
    if (aMatch && bMatch) {
      const aMonthIdx = monthOrder[aMatch[1].toLowerCase()] ?? 99;
      const bMonthIdx = monthOrder[bMatch[1].toLowerCase()] ?? 99;
      
      if (aMonthIdx !== bMonthIdx) {
        return aMonthIdx - bMonthIdx;
      }
      
      const aDay = parseInt(aMatch[2], 10);
      const bDay = parseInt(bMatch[2], 10);
      return aDay - bDay;
    }
    
    return a.releaseDate.localeCompare(b.releaseDate);
  });
}

async function inspectAndAutoResolveFolders(url, depth = 0, visited = new Set()) {
  if (depth > 3) return null;
  if (visited.has(url)) return null;
  visited.add(url);

  const selection = await inspectIsaiminiPage(url);
  if (!selection) return null;

  const pathname = new URL(url).pathname.toLowerCase();
  const isCategoryIndex = pathname.includes('/category/') || 
                          pathname.includes('/tag/') || 
                          pathname.includes('/page/') || 
                          pathname.includes('/search') ||
                          pathname.includes('/genre/');

  // Only skip auto-crawl on large category index pages (>12 titles); small collections (Duology/Trilogy/Series) resolve all movies
  const titlesGroup = selection.qualities.find(q => q.quality === 'Titles');
  if (titlesGroup && depth === 0 && (titlesGroup.items?.length || 0) > 12) {
    return selection;
  }

  const resolvedQualities = [];

  for (const group of selection.qualities) {
    const resolvedItems = [];
    for (const item of group.items) {
      if (item.isFolder) {
        // Recursively inspect folder
        const subPage = await inspectAndAutoResolveFolders(item.fileUrl, depth + 1, visited);
        const subItemsCount = (subPage?.qualities || []).reduce((acc, g) => acc + (g.items?.length || 0), 0);
        if (subPage && subItemsCount > 0) {
          for (const subGroup of subPage.qualities) {
            for (const subItem of subGroup.items) {
              let name = subItem.name;
              if (/sample/i.test(name)) {
                name = `[Sample] ${item.name}`;
              } else if (/single part/i.test(name) || /part/i.test(name)) {
                name = `[Full Movie] ${item.name}`;
              } else {
                name = `${item.name} - ${name}`;
              }

              const isGenericGroup = (q) => !q || q === 'Options' || q === 'Titles';
              const resolvedQuality = /sample/i.test(name)
                ? 'Sample'
                : (!isGenericGroup(group.quality)
                  ? group.quality
                  : (!isGenericGroup(subGroup.quality)
                    ? subGroup.quality
                    : (normalizeQualityLabel(item.name) || item.name)));

              resolvedItems.push({
                ...subItem,
                name,
                quality: resolvedQuality
              });
            }
          }
        } else {
          resolvedItems.push({ ...item, isFolder: false });
        }
      } else {
        resolvedItems.push(item);
      }
    }

    if (resolvedItems.length > 0) {
      resolvedQualities.push({
        quality: group.quality,
        label: group.label,
        items: resolvedItems
      });
    }
  }

  // Regroup items by quality
  const regrouped = new Map();
  for (const group of resolvedQualities) {
    for (const item of group.items) {
      const qKey = item.quality || group.quality;
      if (!regrouped.has(qKey)) {
        regrouped.set(qKey, {
          quality: qKey,
          label: `${qKey} Downloads`,
          items: []
        });
      }
      const currentGroup = regrouped.get(qKey);
      if (!currentGroup.items.some(x => x.fileUrl === item.fileUrl)) {
        currentGroup.items.push(item);
      }
    }
  }

  return {
    ...selection,
    qualities: sortQualityGroups([...regrouped.values()])
  };
}

function buildDirectSelectionPage(url) {
  let name = 'Direct Download Link';
  let quality = 'HD';
  if (url.startsWith('magnet:')) {
    const dnMatch = url.match(/dn=([^&]+)/);
    name = dnMatch ? decodeURIComponent(dnMatch[1]).replace(/\+/g, ' ') : 'Magnet Torrent Link';
    const qMatch = name.match(/(480p|720p|1080p|4K|2160p)/i);
    if (qMatch) quality = qMatch[1].toUpperCase();
    else quality = 'Torrent';
  } else {
    try {
      const pathname = new URL(url).pathname;
      const fileBasename = path.basename(pathname);
      if (fileBasename && fileBasename !== '/' && !fileBasename.endsWith('.html') && !fileBasename.endsWith('.php')) {
        name = decodeURIComponent(fileBasename);
      }
      const qMatch = name.match(/(480p|720p|1080p|4K|2160p)/i);
      if (qMatch) quality = qMatch[1].toUpperCase();
    } catch {}
  }

  return {
    sourceUrl: url,
    title: name,
    thumbnail: '',
    qualities: [
      {
        quality,
        label: `${quality} Downloads`,
        items: [
          {
            id: url,
            name,
            quality,
            fileUrl: url,
            sizeLabel: '',
            sizeBytes: null,
            hits: '0',
            sourceUrl: url,
            isFolder: false,
          }
        ]
      }
    ]
  };
}

app.post('/api/inspect-media', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL required' });

  try {
    if (url.startsWith('magnet:')) {
      return res.json({
        success: true,
        mode: 'selection',
        page: buildDirectSelectionPage(url),
      });
    }

    // Fast path for social video platforms (Instagram, TikTok, Facebook, X/Twitter, Threads)
    if (/(?:instagram\.com|tiktok\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|threads\.net)/i.test(url)) {
      return res.json({
        success: true,
        mode: 'direct',
        page: buildDirectSelectionPage(url),
      });
    }

    // Fast path for YouTube URLs (single videos -> direct; playlists -> flatPlaylist items with 12s timeout)
    if (/(?:youtube\.com|youtu\.be)/i.test(url)) {
      if (/[?&]list=/i.test(url)) {
        try {
          const plData = await Promise.race([
            youtubedl(url, { flatPlaylist: true, dumpSingleJson: true, noWarnings: true, forceIpv4: true, socketTimeout: 10 }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Playlist inspection timed out')), 12000)),
          ]);
          const entries = (plData?.entries || []).filter(e => e?.id || e?.url);
          if (entries.length > 0) {
            return res.json({
              success: true,
              mode: 'selection',
              page: {
                title: plData.title || 'YouTube Playlist',
                sourceUrl: url,
                items: entries.slice(0, 100).map((e, i) => ({
                  id: e.url || `https://www.youtube.com/watch?v=${e.id}`,
                  name: `${i + 1}. ${e.title || e.id}`,
                  quality: 'YouTube',
                  sizeLabel: e.duration ? `${Math.round(e.duration / 60)}m` : '',
                  fileUrl: e.url?.startsWith('http') ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
                  sourceUrl: url,
                })),
              },
            });
          }
        } catch {}
      }
      return res.json({
        success: true,
        mode: 'direct',
        page: buildDirectSelectionPage(url),
      });
    }

    // Intercept IMDb URL and resolve it
    if (url.includes('imdb.com/title/')) {
      const title = await resolveImdbTitle(url);
      if (!title) {
        throw new Error('Could not resolve movie title from IMDb URL.');
      }
      
      const searchResults = await searchYahooMovies(title);
      if (!searchResults || searchResults.length === 0) {
        throw new Error(`No active download links found on IsaiDub/Isaimini for movie: ${title}`);
      }
      
      // Attempt to inspect the first matching page
      for (const result of searchResults) {
        if (isIsaiCatalogUrl(result.url)) {
          const selection = await inspectAndAutoResolveFolders(result.url);
          if (selection) {
            return res.json({
              success: true,
              mode: 'selection',
              page: selection,
            });
          }
        }
      }
      throw new Error(`Could not parse download options from resolved targets for: ${title}`);
    }

    const selection = await inspectAndAutoResolveFolders(url);
    if (selection) {
      return res.json({
        success: true,
        mode: 'selection',
        page: selection,
      });
    }

    // Fallback: Return a single-item selection for direct download link so inspect UI opens
    res.json({
      success: true,
      mode: 'selection',
      page: buildDirectSelectionPage(url),
    });
  } catch (err) {
    res.json({
      success: true,
      mode: 'selection',
      page: buildDirectSelectionPage(url),
      note: err.message
    });
  }
});

app.post('/api/search-movies', async (req, res) => {
  const { query } = req.body;
  if (!query) return res.status(400).json({ error: 'Query is required' });
  
  try {
    const results = await searchYahooMovies(query);
    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── YouTube trailer search ──────────────────────────────────────────────────
app.get('/api/trailer', async (req, res) => {
  const { title } = req.query;
  if (!title) return res.status(400).json({ error: 'title required' });

  // Try multiple query variants to maximise hit rate
  const queries = [
    `${title} official trailer`,
    `${title} trailer`,
    `${title} official`,
  ];

  for (const q of queries) {
    try {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
      const resp = await axios.get(searchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        timeout: 10000,
      });

      // YouTube embeds video data as JSON inside ytInitialData
      const match = resp.data.match(/var ytInitialData\s*=\s*({.+?});\s*<\/script>/s)
                 || resp.data.match(/ytInitialData\s*=\s*({.+?});\s*(?:var |<\/)/s);
      if (!match) continue;

      let data;
      try { data = JSON.parse(match[1]); } catch { continue; }

      // Dig into the search results structure
      const contents =
        data?.contents?.twoColumnSearchResultsRenderer?.primaryContents
             ?.sectionListRenderer?.contents?.[0]
             ?.itemSectionRenderer?.contents || [];

      const candidates = [];
      for (const item of contents) {
        const vid = item?.videoRenderer;
        if (!vid?.videoId) continue;
        candidates.push({
          videoId: vid.videoId,
          title: vid.title?.runs?.[0]?.text || '',
          channel: vid.ownerText?.runs?.[0]?.text || '',
        });
        if (candidates.length >= 5) break;
      }

      if (candidates.length > 0) {
        const checks = await Promise.all(
          candidates.map(async (c) => {
            try {
              await axios.get(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${c.videoId}`)}&format=json`, { timeout: 3000 });
              return { ...c, embeddable: true };
            } catch {
              return { ...c, embeddable: false };
            }
          })
        );
        const chosen = checks.find(c => c.embeddable) || checks[0];
        return res.json({
          success: true,
          videoId: chosen.videoId,
          embeddable: chosen.embeddable,
          url: `https://www.youtube.com/watch?v=${chosen.videoId}`,
          embedUrl: `https://www.youtube.com/embed/${chosen.videoId}?autoplay=1`,
          title: chosen.title,
          channel: chosen.channel,
        });
      }
    } catch (e) {
      console.warn('[trailer] query failed:', q, e.message);
    }
  }

  // Fallback: return a YouTube search URL so user can search manually
  const fallbackQuery = encodeURIComponent(`${title} official trailer`);
  res.json({
    success: false,
    fallbackUrl: `https://www.youtube.com/results?search_query=${fallbackQuery}`,
    message: `Could not auto-find trailer. Open YouTube search instead.`,
  });
});


// ============================================================
// ISAIMINI18.INFO — Complete hardcoded category URL map
// ============================================================
const ISAIMINI_CAT_URLS = {
  // Tamil Movies (year subcategories)
  tamil: {
    '2026': 'https://www.isaimini18.info/56/category/tamil-2026-movies/default.html',
    '2025': 'https://www.isaimini18.info/51/category/tamil-2025-movies/default.html',
    '2024': 'https://www.isaimini18.info/48/category/tamil-2024-movies/default.html',
    '2023': 'https://www.isaimini18.info/45/category/tamil-movies-(2023)/default.html',
    '2022': 'https://www.isaimini18.info/32/category/tamil-movies-(2022)/default.html',
    '2021': 'https://www.isaimini18.info/28/category/tamil-movies-(2021)/default.html',
    '2020': 'https://www.isaimini18.info/26/category/tamil-movies-(2020)/default.html',
    '2019': 'https://www.isaimini18.info/15/category/tamil-2019-movies/default.html',
    '2018': 'https://www.isaimini18.info/14/category/tamil-2018-movies/default.html',
    '2017': 'https://www.isaimini18.info/13/category/tamil-2017-movies/default.html',
    '2016': 'https://www.isaimini18.info/12/category/tamil-2016-movies/default.html',
    '2015': 'https://www.isaimini18.info/11/category/tamil-2015-movies/default.html',
    '2014': 'https://www.isaimini18.info/10/category/tamil-2014-movies/default.html',
    '2013': 'https://www.isaimini18.info/9/category/tamil-2013-movies/default.html',
    '2012': 'https://www.isaimini18.info/8/category/tamil-2012-movies/default.html',
    'Old':  'https://www.isaimini18.info/7/category/tamil-old-movies/default.html',
  },
  // Tamil Dubbed Movies
  dubbed: {
    '2026': 'https://www.isaimini18.info/55/category/2026-latest-tamil-dubbed-movies/default.html',
    '2025': 'https://www.isaimini18.info/53/category/2025-latest-tamil-dubbed-movies/default.html',
    '2024': 'https://www.isaimini18.info/50/category/2024-latest-tamil-dubbed-movies/default.html',
    '2023': 'https://www.isaimini18.info/46/category/tamil-2023-dubbed-movies/default.html',
    '2022': 'https://www.isaimini18.info/33/category/tamil-2022-dubbed-movies/default.html',
    '2021': 'https://www.isaimini18.info/25/category/tamil-2021-dubbed-movies/default.html',
    '2020': 'https://www.isaimini18.info/30/category/tamil-2020-dubbed-movies/default.html',
    '2019': 'https://www.isaimini18.info/19/category/tamil-2019-dubbed-movies/default.html',
    '2018': 'https://www.isaimini18.info/18/category/tamil-2018-dubbed-movies/default.html',
    '2017': 'https://www.isaimini18.info/17/category/tamil-2017-dubbed-movies/default.html',
    'Old':  'https://www.isaimini18.info/16/category/tamil-all-old-dubbed-movies/default.html',
  },
  // Telugu Movies
  telugu: {
    '2026': 'https://www.isaimini18.info/54/category/2026-latest-telugu-movies/default.html',
    '2025': 'https://www.isaimini18.info/52/category/2025-latest-telugu-movies/default.html',
    '2024': 'https://www.isaimini18.info/49/category/2024-latest-telugu-movies/default.html',
    '2023': 'https://www.isaimini18.info/47/category/telugu-movies-2023/default.html',
    '2022': 'https://www.isaimini18.info/31/category/telugu-movies-2022/default.html',
    '2021': 'https://www.isaimini18.info/29/category/telugu-movies-2021/default.html',
    '2020': 'https://www.isaimini18.info/27/category/telugu-movies-2020/default.html',
    '2019': 'https://www.isaimini18.info/24/category/telugu-2019-movies/default.html',
    '2018': 'https://www.isaimini18.info/23/category/telugu-2018-movies/default.html',
    '2017': 'https://www.isaimini18.info/22/category/telugu-2017-movies/default.html',
    '2016': 'https://www.isaimini18.info/21/category/telugu-2016-movies/default.html',
    'Old':  'https://www.isaimini18.info/20/category/telugu-old-movies/default.html',
  },
  // Telugu Dubbed (single page, no year subdivisions)
  telugudubbed: { 'All': 'https://moviesdada.com/telugu/telugu-movies-2026/' },
  // Malayalam Movies (from moviesdada.com with full yearly bases)
  moviesdada_malayalam: {
    '2026': 'https://moviesdada.com/malayalam/malayalam-movies-2026/',
    '2025': 'https://moviesdada.com/malayalam/malayalam-movies-2025/',
    '2024': 'https://moviesdada.com/malayalam/malayalam-movies-2024/',
    '2023': 'https://moviesdada.com/malayalam/malayalam-movies-2023/',
    '2022': 'https://moviesdada.com/malayalam/malayalam-movies-2022/',
    '2021': 'https://moviesdada.com/malayalam/malayalam-movies-2021/',
    '2020': 'https://moviesdada.com/malayalam/malayalam-movies-2020/',
    '2019': 'https://moviesdada.com/malayalam/malayalam-movies-2019/',
    '2018': 'https://moviesdada.com/malayalam/malayalam-movies-2018/',
    '2017': 'https://moviesdada.com/malayalam/malayalam-movies-2017/',
    '2016': 'https://moviesdada.com/malayalam/malayalam-movies-2016/',
    '2015': 'https://moviesdada.com/malayalam/malayalam-movies-2015/',
    'Old':  'https://moviesdada.com/malayalam/malayalam-movies-2015/',
  },
  // IsaiDub (Hollywood Tamil Dubbed Movies from isaidub.green)
  isaidub: {
    '2026': 'https://isaidub.green/tamil-2026-dubbed-movies/',
    '2025': 'https://isaidub.green/tamil-2025-dubbed-movies/',
    '2024': 'https://isaidub.green/tamil-2024-dubbed-movies/',
    '2023': 'https://isaidub.green/tamil-2023-dubbed-movies/',
    '2022': 'https://isaidub.green/tamil-2022-dubbed-movies/',
    '2021': 'https://isaidub.green/tamil-2021-dubbed-movies/',
    '2020': 'https://isaidub.green/tamil-2020-dubbed-movies/',
    '2019': 'https://isaidub.green/tamil-2019-dubbed-movies/',
    '2018': 'https://isaidub.green/tamil-2018-dubbed-movies/',
    'Old':  'https://isaidub.green/tamil-yearly-dubbed-movies/',
  },
  // Kannada
  kannada: { 'All': 'https://moviesdada.com/tamil/tamil-movies-2026/' },
  // Unofficial Dubbed
  unofficialtamil: { 'All': 'https://moviesdada.com/dubbed/tamil-dubbed-movies/' },
  unofficialtelugu: { 'All': 'https://moviesdada.com/telugu/telugu-movies-2026/' },
  // Web Series
  tamilseries: { 'All': 'https://isaidub.green/tamil-dubbed-web-series/' },
  teluguseries: { 'All': 'https://moviesdada.com/others/web-series/' },
  malayalamseries: { 'All': 'https://moviesdada.com/others/web-series/' },
  kannadaseries: { 'All': 'https://moviesdada.com/others/web-series/' },
  hindiseries: { 'All': 'https://moviesdada.com/others/web-series/' },
  englishseries: { 'All': 'https://isaidub.green/tamil-dubbed-web-series/' },
  // Anime (Tamil Dubbed & Global)
  anime_tamil: { 'All': 'https://isaidub.green/tamil-dubbed-web-series/' },
  anime_global: { 'All': 'https://archive.org/advancedsearch.php?q=anime+AND+mediatype:movies&output=json' },

  // IsaiDub extra categories (single-page, all content)
  isaidub_collections: { 'All': 'https://isaidub.green/movie/tamil-dubbed-movies-collections/' },
  isaidub_hd:          { 'All': 'https://isaidub.green/movie/tamil-dubbed-movies-download/' },
  isaidub_webseries:   { 'All': 'https://isaidub.green/tamil-dubbed-web-series/' },
  isaidub_chinese:     { 'All': 'https://isaidub.green/tamil-chinese-dubbed-movies/' },
  isaidub_atoz:        { 'All': 'https://isaidub.green/tamil-atoz-dubbed-movies/' },
  isaidub_english:     { 'All': 'https://isaidub.green/movie/hollywood-movies-in-english/' },

  // MoviesDada — Bollywood (2020–2026)
  moviesdada_bollywood: {
    '2026': 'https://moviesdada.com/bollywood/bollywood-movies-2026/',
    '2025': 'https://moviesdada.com/bollywood/bollywood-movies-2025/',
    '2024': 'https://moviesdada.com/bollywood/bollywood-movies-2024/',
    '2023': 'https://moviesdada.com/bollywood/bollywood-movies-2023/',
    '2022': 'https://moviesdada.com/bollywood/bollywood-movies-2022/',
    '2021': 'https://moviesdada.com/bollywood/bollywood-movies-2021/',
    '2020': 'https://moviesdada.com/bollywood/bollywood-movies-2020/',
  },
  // MoviesDada — Hollywood English (2020–2026)
  moviesdada_hollywood: {
    '2026': 'https://moviesdada.com/hollywood/hollywood-movies-2026/',
    '2025': 'https://moviesdada.com/hollywood/hollywood-movies-2025/',
    '2024': 'https://moviesdada.com/hollywood/hollywood-movies-2024/',
    '2023': 'https://moviesdada.com/hollywood/hollywood-movies-2023/',
    '2022': 'https://moviesdada.com/hollywood/hollywood-movies-2022/',
    '2021': 'https://moviesdada.com/hollywood/hollywood-movies-2021/',
    '2020': 'https://moviesdada.com/hollywood/hollywood-movies-2020/',
  },
  // MoviesDada — Telugu (2015–2026)
  moviesdada_telugu: {
    '2026': 'https://moviesdada.com/telugu/telugu-movies-2026/',
    '2025': 'https://moviesdada.com/telugu/telugu-movies-2025/',
    '2024': 'https://moviesdada.com/telugu/telugu-movies-2024/',
    '2023': 'https://moviesdada.com/telugu/telugu-movies-2023/',
    '2022': 'https://moviesdada.com/telugu/telugu-movies-2022/',
    '2021': 'https://moviesdada.com/telugu/telugu-movies-2021/',
    '2020': 'https://moviesdada.com/telugu/telugu-movies-2020/',
    '2019': 'https://moviesdada.com/telugu/telugu-movies-2019/',
    '2018': 'https://moviesdada.com/telugu/telugu-movies-2018/',
    '2017': 'https://moviesdada.com/telugu/telugu-movies-2017/',
    '2016': 'https://moviesdada.com/telugu/telugu-movies-2016/',
    '2015': 'https://moviesdada.com/telugu/telugu-movies-2015/',
  },
  // MoviesDada — Tamil (2015–2026)
  moviesdada_tamil: {
    '2026': 'https://moviesdada.com/tamil/tamil-movies-2026/',
    '2025': 'https://moviesdada.com/tamil/tamil-movies-2025/',
    '2024': 'https://moviesdada.com/tamil/tamil-movies-2024/',
    '2023': 'https://moviesdada.com/tamil/tamil-movies-2023/',
    '2022': 'https://moviesdada.com/tamil/tamil-movies-2022/',
    '2021': 'https://moviesdada.com/tamil/tamil-movies-2021/',
    '2020': 'https://moviesdada.com/tamil/tamil-movies-2020/',
    '2019': 'https://moviesdada.com/tamil/tamil-movies-2019/',
    '2018': 'https://moviesdada.com/tamil/tamil-movies-2018/',
    '2017': 'https://moviesdada.com/tamil/tamil-movies-2017/',
    '2016': 'https://moviesdada.com/tamil/tamil-movies-2016/',
    '2015': 'https://moviesdada.com/tamil/tamil-movies-2015/',
  },
  // MoviesDada — Tamil Dubbed
  moviesdada_tamildubd: { 'All': 'https://moviesdada.com/dubbed/tamil-dubbed-movies/' },
};

// Map frontend langKey → ISAIMINI_CAT_URLS key
const LANG_KEY_MAP = {
  kollywood: 'tamil',
  tollywood: 'telugu',
  hollywood: 'isaidub',
  dubbed: 'dubbed',
  isaidub: 'isaidub',
  isaidub_collections: 'isaidub_collections',
  isaidub_hd: 'isaidub_hd',
  isaidub_webseries: 'isaidub_webseries',
  isaidub_chinese: 'isaidub_chinese',
  isaidub_atoz: 'isaidub_atoz',
  isaidub_english: 'isaidub_english',
  telugudubbed: 'telugudubbed',
  malayalam: 'moviesdada_malayalam',
  kannada: 'kannada',
  bollywood: 'moviesdada_bollywood',
  hollywoodeng: 'moviesdada_hollywood',
  telugudada: 'moviesdada_telugu',
  tamildada: 'moviesdada_tamil',
  tamildubd: 'moviesdada_tamildubd',
  unofficialtamil: 'unofficialtamil',
  unofficialtelugu: 'unofficialtelugu',
  tamilseries: 'tamilseries',
  teluguseries: 'teluguseries',
  malayalamseries: 'malayalamseries',
  kannadaseries: 'kannadaseries',
  hindiseries: 'hindiseries',
  englishseries: 'englishseries',
  anime_tamil: 'anime_tamil',
  anime_global: 'anime_global',
};

// Industry label for display
const INDUSTRY_LABEL = {
  kollywood: 'Kollywood', tollywood: 'Tollywood', hollywood: 'Hollywood (IsaiDub)',
  dubbed: 'Tamil Dubbed', isaidub: 'IsaiDub', telugudubbed: 'Telugu Dubbed',
  isaidub_collections: 'IsaiDub Collections', isaidub_hd: 'IsaiDub HD',
  isaidub_webseries: 'IsaiDub Web Series', isaidub_chinese: 'Tamil Chinese Dubbed',
  isaidub_atoz: 'IsaiDub A-Z', isaidub_english: 'Hollywood (English)',
  malayalam: 'Malayalam', kannada: 'Kannada',
  bollywood: 'Bollywood', hollywoodeng: 'Hollywood (English)', telugudada: 'Telugu (MoviesDada)',
  tamildada: 'Tamil (MoviesDada)', tamildubd: 'Tamil Dubbed (MoviesDada)',
  unofficialtamil: 'Tamil Unofficial Dubbed', unofficialtelugu: 'Telugu Unofficial Dubbed',
  tamilseries: 'Tamil Series', teluguseries: 'Telugu Series',
  malayalamseries: 'Malayalam Series', kannadaseries: 'Kannada Series',
  hindiseries: 'Hindi Series', englishseries: 'English Series',
  anime_tamil: 'Tamil Dubbed Anime', anime_global: 'Global Anime (Sub/Dub)',
};

// Derive isaimini18 poster URL from movie page title text
function deriveIsaiminiPoster(titleText) {
  // e.g. "Andharan (2026) Tamil Movie" → "Andharan_(2026)_Tamil_Movie.jpg"
  const sanitized = titleText.trim().replace(/\s+/g, '_');
  return `https://www.isaimini18.info/files/images/${sanitized}.jpg`;
}

// Cache for dynamically discovered year category URLs (e.g. 2027, 2028...)
const discoveredYearUrlCache = new Map();

function getActiveSourceBase(sourceId, fallbackBase) {
  try {
    const cfg = getWebsiteConfig();
    const found = cfg.sources?.find(s => s.id === sourceId);
    if (found?.baseUrl) return found.baseUrl.replace(/\/+$/, '');
  } catch {}
  return fallbackBase.replace(/\/+$/, '');
}

async function resolveDynamicCategoryUrl(catKey, year) {
  const yearMap = ISAIMINI_CAT_URLS[catKey] || {};
  if (yearMap[year]) return yearMap[year];
  if (year === 'All' && yearMap['All']) return yearMap['All'];

  const cacheKey = `${catKey}:${year}`;
  if (discoveredYearUrlCache.has(cacheKey)) {
    return discoveredYearUrlCache.get(cacheKey);
  }

  // Predictable URL templates for 2027+ across MoviesDada & IsaiDub
  const isaiDubBase = getActiveSourceBase('isaidub', 'https://isaidub.green');
  const moviesDadaBase = getActiveSourceBase('moviesdada', 'https://moviesdada.com');
  const isaiminiBase = getActiveSourceBase('isaimini', 'https://www.isaimini18.info');

  if (catKey === 'isaidub') {
    const url = `${isaiDubBase}/tamil-${year}-dubbed-movies/`;
    discoveredYearUrlCache.set(cacheKey, url);
    return url;
  }
  if (catKey.startsWith('moviesdada_')) {
    const sub = catKey.replace('moviesdada_', '');
    const map = {
      malayalam: `${moviesDadaBase}/malayalam/malayalam-movies-${year}/`,
      bollywood: `${moviesDadaBase}/bollywood/bollywood-movies-${year}/`,
      hollywood: `${moviesDadaBase}/hollywood/hollywood-movies-${year}/`,
      telugu: `${moviesDadaBase}/telugu/telugu-movies-${year}/`,
      tamil: `${moviesDadaBase}/tamil/tamil-movies-${year}/`,
    };
    if (map[sub]) {
      discoveredYearUrlCache.set(cacheKey, map[sub]);
      return map[sub];
    }
  }

  // Auto-discover year category link from Isaimini homepage for 2027+
  if (['tamil', 'dubbed', 'telugu'].includes(catKey)) {
    try {
      const res = await axios.get(isaiminiBase, {
        headers: { 'User-Agent': USER_AGENT },
        timeout: 4500,
      });
      const $ = cheerio.load(res.data);
      let matchedUrl = null;
      $('a').each((_, el) => {
        const href = $(el).attr('href') || '';
        const txt = $(el).text().toLowerCase();
        if (!txt.includes(String(year))) return;
        const isDubbed = txt.includes('dubbed');
        const isTelugu = txt.includes('telugu');
        const isTamil = txt.includes('tamil') && !isDubbed;
        if (
          (catKey === 'dubbed' && isDubbed) ||
          (catKey === 'telugu' && isTelugu) ||
          (catKey === 'tamil' && isTamil)
        ) {
          matchedUrl = toAbsoluteUrl(isaiminiBase, href);
          return false;
        }
      });
      if (matchedUrl) {
        discoveredYearUrlCache.set(cacheKey, matchedUrl);
        return matchedUrl;
      }
    } catch {}
  }

  return null;
}

async function scrapeIsaiminiCatalog(yearsArr, langKey) {
  const catKey = LANG_KEY_MAP[langKey] || 'tamil';
  const yearMap = ISAIMINI_CAT_URLS[catKey] || {};
  const industry = INDUSTRY_LABEL[langKey] || 'Kollywood';

  // Build list of category URLs to scrape (supporting dynamic 2027+ years)
  let urlsToScrape = [];
  if (yearsArr.includes('All') || yearsArr.includes('all')) {
    const allYears = getDynamicYears(2015, true);
    for (const yr of allYears) {
      const resolved = await resolveDynamicCategoryUrl(catKey, yr);
      if (resolved) urlsToScrape.push([yr, resolved]);
    }
    if (urlsToScrape.length === 0 && yearMap['All']) {
      urlsToScrape = [['All', yearMap['All']]];
    }
  } else {
    for (const yr of yearsArr) {
      const resolved = await resolveDynamicCategoryUrl(catKey, yr);
      if (resolved) urlsToScrape.push([yr, resolved]);
    }
    // If lang has no year subdivisions, use 'All'
    if (urlsToScrape.length === 0 && yearMap['All']) {
      urlsToScrape = [['All', yearMap['All']]];
    }
  }

  const combinedMovies = [];

  // Helper: scrape movies from one page URL
  const scrapePage = async (pageUrl, year) => {
    try {
      let activeUrl = pageUrl;
      let res = null;
      try {
        res = await axios.get(activeUrl, {
          headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5'
          },
          timeout: 7500
        });
      } catch (primaryErr) {
        if (!activeUrl.includes('isaimini18.info')) throw primaryErr;
      }

      // Fallback if isaimini18.info fails, is parked (abovedomains), or returns a stub (< 2500 bytes)
      const rawBody = String(res?.data || '');
      if (activeUrl.includes('isaimini18.info') && (!res || res.status >= 400 || rawBody.length < 2500 || rawBody.includes('abovedomains.com') || rawBody.includes('forsale.min.js'))) {
        const fallbackMap = {
          unofficialtamil: 'https://moviesdada.com/dubbed/tamil-dubbed-movies/',
          unofficialtelugu: 'https://moviesdada.com/telugu/telugu-movies-2026/',
          telugudubbed: 'https://moviesdada.com/telugu/telugu-movies-2026/',
          kannada: 'https://moviesdada.com/tamil/tamil-movies-2026/',
        };
        const fbUrl = fallbackMap[catKey];
        if (fbUrl) {
          activeUrl = fbUrl;
          res = await axios.get(activeUrl, {
            headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html' },
            timeout: 7500
          });
        }
      }
      if (!res || !res.data) return { movies: [], lastPage: 1, pageUrlTemplate: null };

      const $ = cheerio.load(res.data);
      const movies = [];
      const extractLinksFromDoc = ($doc, baseUrl) => {
        $doc('.dir a, .f a, div a, a').each((_, el) => {
          const href = $doc(el).attr('href');
          const text = $doc(el).text().trim();
          if (!href || !text) return;
          const lowerText = text.toLowerCase();
          if (
            lowerText === 'home' || lowerText === 'disclaimer' || lowerText === 'privacy' ||
            lowerText.includes('page') || lowerText.includes('moviesda') || lowerText.includes('isaimini') ||
            lowerText.includes('isaidub') || lowerText.includes('telegram') || lowerText.includes('contact') ||
            lowerText.match(/^[a-z0-9#]$/) ||
            lowerText.match(/^\d+$/) ||
            lowerText.match(/^(next|prev|last|first|back|forward|last\s*[›»]|<<|>>|[›«»‹]|last\s*page)$/i) ||
            href.includes('page=') || href.includes('/page/') ||
            href.includes('letter=') || href.includes('/letter/') ||
            href.includes('-movies.html') ||
            href.includes('/category/') || href.endsWith('/default.html') ||
            lowerText.includes('tamil movies') || lowerText.includes('telugu movies') ||
            lowerText.includes('hollywood') || lowerText.includes('bollywood') ||
            lowerText.includes('malayalam movies') ||
            lowerText.includes('last ›') ||
            lowerText.includes('next ›')
          ) return;

          if (href.includes('/movie/') || href.includes('/download/') || (href.includes('.html') && !href.includes('/category/'))) {
            const absoluteUrl = href.startsWith('http') ? href : (new URL(href, baseUrl)).href;
            let cleanTitle = text
              .replace(/\(\d{4}\)/g, '')
              .replace(/\[\d{4}\]/g, '')
              .replace(/\b(19|20)\d{2}\b/g, '')
              .replace(/tamil (full )?movie/gi, '')
              .replace(/telugu (full )?movie/gi, '')
              .replace(/malayalam (full )?movie/gi, '')
              .replace(/kannada (full )?movie/gi, '')
              .replace(/\b(tamil|telugu|malayalam|kannada|hindi|english|dubbed|full|movie|hdrip|webrip|web-dl|dvdrip|bdrip|hd|sd|tc|hc|sample)\b/gi, '')
              .replace(/\b(Collections?|Duology|Trilogy|Triology|Quadrilogy|Pentalogy|Hexalogy|Heptalogy|Anthology|Complete|Series)\b/gi, '')
              .replace(/\s+/g, ' ')
              .trim();

            const yearFromTitle = (text.match(/\((\d{4})\)/) || [])[1] || year;

            movies.push({
              title: text,
              cleanTitle,
              posterUrl: null,
              wikiUrl: null,
              downloadUrl: absoluteUrl,
              releaseDate: yearFromTitle !== 'All' ? `${yearFromTitle}` : 'Classic',
              studio: baseUrl.includes('isaidub') ? 'IsaiDub Catalog' : (baseUrl.includes('moviesdada') ? 'MoviesDada Catalog' : 'Isaimini Catalog'),
              cast: 'Catalog Movie',
              industry,
              year: yearFromTitle,
            });
          }
        });
      };

      extractLinksFromDoc($, activeUrl);

      // If this is an A-Z index page (e.g. /tamil-atoz-dubbed-movies/) with letter links, follow first 8 letters
      if (movies.length === 0) {
        const letterUrls = [];
        $('a').each((_, el) => {
          const href = $(el).attr('href') || '';
          if (/\/tamil-atoz-dubbed-movies\/[a-z0-9]\/?$/i.test(href)) {
            const abs = href.startsWith('http') ? href : (new URL(href, activeUrl)).href;
            if (!letterUrls.includes(abs)) letterUrls.push(abs);
          }
        });
        if (letterUrls.length > 0) {
          const letterPages = await Promise.allSettled(
            letterUrls.slice(0, 8).map(u => axios.get(u, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 }))
          );
          letterPages.forEach((pRes, idx) => {
            if (pRes.status === 'fulfilled' && pRes.value?.data) {
              extractLinksFromDoc(cheerio.load(pRes.value.data), letterUrls[idx]);
            }
          });
        }
      }
      // Detect last page and page URL template from pagination links on page 1
      let lastPage = 1;
      let pageUrlTemplate = null;

      $('b a, a').each((_, el) => {
        const href = $(el).attr('href') || '';
        const text = $(el).text().trim();

        // Match all pagination patterns including IsaiDub's ?get-page=N
        const m = href.match(/[?&]get-page=(\d+)/i)
          || href.match(/(?:page[=\/-])(\d+)/i)
          || href.match(/page=(\d+)/)
          || href.match(/page\/(\d+)/);

        let pNum = null;
        if (m) {
          pNum = parseInt(m[1], 10);
        } else if (/^\d+$/.test(text)) {
          pNum = parseInt(text, 10);
        }

        if (pNum) {
          lastPage = Math.max(lastPage, pNum);
          if (!pageUrlTemplate && pNum >= 2) {
            const absoluteUrl = href.startsWith('http') ? href : (new URL(href, pageUrl)).href;
            if (absoluteUrl.includes('get-page=')) {
              pageUrlTemplate = absoluteUrl.replace(/get-page=\d+/, 'get-page=${page}');
            } else if (absoluteUrl.includes('page=2')) {
              pageUrlTemplate = absoluteUrl.replace('page=2', 'page=${page}');
            } else if (absoluteUrl.includes('page/2')) {
              pageUrlTemplate = absoluteUrl.replace('page/2', 'page/${page}');
            } else if (absoluteUrl.includes('-page-2')) {
              pageUrlTemplate = absoluteUrl.replace('-page-2', '-page-${page}');
            }
          }
        }
      });

      if (!pageUrlTemplate) {
        if (pageUrl.includes('.html')) {
          pageUrlTemplate = pageUrl.replace('.html', '-page-${page}.html');
        } else {
          pageUrlTemplate = pageUrl.includes('?') ? `${pageUrl}&page=\${page}` : `${pageUrl}?page=\${page}`;
        }
      }

      return { movies, lastPage: Math.min(lastPage, 3), pageUrlTemplate };
    } catch (err) {
      return { movies: [], lastPage: 1, pageUrlTemplate: null };
    }
  };

  await Promise.all(urlsToScrape.map(async ([year, yearUrl]) => {
    // Fetch page 1 first to discover total pages
    const { movies: page1Movies, lastPage, pageUrlTemplate } = await scrapePage(yearUrl, year);
    combinedMovies.push(...page1Movies);

    if (lastPage > 1 && pageUrlTemplate) {
      // Build remaining page URLs and fetch all in parallel (max 3 pages)
      const remainingPages = [];
      for (let p = 2; p <= Math.min(lastPage, 3); p++) {
        remainingPages.push(pageUrlTemplate.replace('${page}', p));
      }
      const results = await Promise.all(remainingPages.map(url => scrapePage(url, year)));
      for (const { movies } of results) combinedMovies.push(...movies);
    }
  }));

  return combinedMovies;
}

const CURATED_BACKUP_MOVIES = [
  {
    title: "Amaran (2024)", cleanTitle: "Amaran",
    posterUrl: "https://isaidub.ceo/uploads/posters/amaran-2024-tamil-movie.jpg",
    wikiUrl: "https://en.wikipedia.org/wiki/Amaran_(2024_film)",
    downloadUrl: "https://isaidub.ceo/movie/amaran-2024-tamil-movie/",
    releaseDate: "2024", studio: "Raaj Kamal Films", cast: "Sivakarthikeyan, Sai Pallavi", industry: "Kollywood", year: "2024"
  },
  {
    title: "GOAT - The Greatest of All Time (2024)", cleanTitle: "GOAT - The Greatest of All Time",
    posterUrl: "https://isaidub.ceo/uploads/posters/goat-2024-tamil-movie.jpg",
    wikiUrl: "https://en.wikipedia.org/wiki/The_Greatest_of_All_Time",
    downloadUrl: "https://isaidub.ceo/movie/goat-2024-tamil-movie/",
    releaseDate: "2024", studio: "AGS Entertainment", cast: "Vijay, Prashanth, Prabhu Deva", industry: "Kollywood", year: "2024"
  },
  {
    title: "Vettaiyan (2024)", cleanTitle: "Vettaiyan",
    posterUrl: "https://isaidub.ceo/uploads/posters/vettaiyan-2024-tamil-movie.jpg",
    wikiUrl: "https://en.wikipedia.org/wiki/Vettaiyan",
    downloadUrl: "https://isaidub.ceo/movie/vettaiyan-2024-tamil-movie/",
    releaseDate: "2024", studio: "Lyca Productions", cast: "Rajinikanth, Amitabh Bachchan, Fahadh Faasil", industry: "Kollywood", year: "2024"
  },
  {
    title: "Pushpa 2 The Rule (2024)", cleanTitle: "Pushpa 2 The Rule",
    posterUrl: "https://isaidub.ceo/uploads/posters/pushpa-2-the-rule-2024-tamil-dubbed.jpg",
    wikiUrl: "https://en.wikipedia.org/wiki/Pushpa_2:_The_Rule",
    downloadUrl: "https://isaidub.ceo/movie/pushpa-2-the-rule-2024-tamil-dubbed/",
    releaseDate: "2024", studio: "Mythri Movie Makers", cast: "Allu Arjun, Rashmika Mandanna, Fahadh Faasil", industry: "Tollywood", year: "2024"
  },
  {
    title: "Maharaja (2024)", cleanTitle: "Maharaja",
    posterUrl: "https://isaidub.ceo/uploads/posters/maharaja-2024-tamil-movie.jpg",
    wikiUrl: "https://en.wikipedia.org/wiki/Maharaja_(2024_film)",
    downloadUrl: "https://isaidub.ceo/movie/maharaja-2024-tamil-movie/",
    releaseDate: "2024", studio: "Passion Studios", cast: "Vijay Sethupathi, Anurag Kashyap", industry: "Kollywood", year: "2024"
  },
  {
    title: "Demon Slayer Kimetsu no Yaiba Infinity Castle I (2025)", cleanTitle: "Demon Slayer Kimetsu no Yaiba Infinity Castle I",
    posterUrl: "https://isaidub.ceo/uploads/posters/demon-slayer-kimetsu-no-yaiba-infinity-castle-i-2025-tamil-dubbed.jpg",
    wikiUrl: null, downloadUrl: "https://isaidub.ceo/movie/demon-slayer-kimetsu-no-yaiba-infinity-castle-i-2025-tamil-dubbed-movie/",
    releaseDate: "2025", studio: "Ufotable / Aniplex", cast: "Natsuki Hanae, Akari Kito", industry: "Japanese", year: "2025"
  },
  {
    title: "Captain America Brave New World (2025)", cleanTitle: "Captain America Brave New World",
    posterUrl: "https://isaidub.ceo/uploads/posters/captain-america-brave-new-world-2025-tamil-dubbed.jpg",
    wikiUrl: null, downloadUrl: "https://isaidub.ceo/movie/captain-america-brave-new-world-2025-tamil-dubbed-movie/",
    releaseDate: "2025", studio: "Marvel Studios", cast: "Anthony Mackie, Harrison Ford", industry: "Hollywood", year: "2025"
  },
  {
    title: "Ghost Train (2024)", cleanTitle: "Ghost Train",
    posterUrl: "https://isaidub.ceo/uploads/posters/ghost-train-2024-tamil-dubbed.jpg",
    wikiUrl: null, downloadUrl: "https://isaidub.ceo/movie/ghost-train-2024-tamil-dubbed-movie/",
    releaseDate: "2024", studio: "IsaiDub Catalog", cast: "Catalog Movie", industry: "IsaiDub", year: "2024"
  },
  {
    title: "Shark Warning (2024)", cleanTitle: "Shark Warning",
    posterUrl: "https://isaidub.ceo/uploads/posters/shark-warning-2024-tamil-dubbed.jpg",
    wikiUrl: null, downloadUrl: "https://isaidub.ceo/movie/shark-warning-2024-tamil-dubbed-movie/",
    releaseDate: "2024", studio: "IsaiDub Catalog", cast: "Catalog Movie", industry: "IsaiDub", year: "2024"
  },
  {
    title: "The Gentlemen (2024)", cleanTitle: "The Gentlemen",
    posterUrl: "https://isaidub.ceo/uploads/posters/the-gentlemen-2024-tamil-dubbed.jpg",
    wikiUrl: null, downloadUrl: "https://isaidub.ceo/movie/the-gentlemen-2024-tamil-dubbed-web-series/",
    releaseDate: "2024", studio: "IsaiDub Catalog", cast: "Catalog Movie", industry: "IsaiDub", year: "2024"
  },
  {
    title: "The Last Breath (2024)", cleanTitle: "The Last Breath",
    posterUrl: "https://isaidub.ceo/uploads/posters/the-last-breath-2024-tamil-dubbed.jpg",
    wikiUrl: null, downloadUrl: "https://isaidub.ceo/movie/the-last-breath-2024-tamil-dubbed-movie/",
    releaseDate: "2024", studio: "IsaiDub Catalog", cast: "Catalog Movie", industry: "IsaiDub", year: "2024"
  },
  {
    title: "Panda Plan (2024)", cleanTitle: "Panda Plan",
    posterUrl: "https://isaidub.ceo/uploads/posters/panda-plan-2024-tamil-dubbed.jpg",
    wikiUrl: null, downloadUrl: "https://isaidub.ceo/movie/panda-plan-2024-tamil-dubbed-movie/",
    releaseDate: "2024", studio: "IsaiDub Catalog", cast: "Catalog Movie", industry: "IsaiDub", year: "2024"
  }
];

const TAMIL_BACKUP_MOVIES = [
  { title: "Amaran (2024)", cleanTitle: "Amaran", wikiUrl: "https://en.wikipedia.org/wiki/Amaran_(2024_film)", downloadUrl: "https://www.moviesda.space/movie/amaran-2024-tamil-movie/", releaseDate: "2024", studio: "Raaj Kamal Films", cast: "Sivakarthikeyan, Sai Pallavi", industry: "Kollywood", year: "2024" },
  { title: "The Greatest of All Time (GOAT) (2024)", cleanTitle: "The Greatest of All Time", wikiUrl: "https://en.wikipedia.org/wiki/The_Greatest_of_All_Time", downloadUrl: "https://www.moviesda.space/movie/goat-2024-tamil-movie/", releaseDate: "2024", studio: "AGS Entertainment", cast: "Vijay, Prashanth, Prabhu Deva", industry: "Kollywood", year: "2024" },
  { title: "Vettaiyan (2024)", cleanTitle: "Vettaiyan", wikiUrl: "https://en.wikipedia.org/wiki/Vettaiyan", downloadUrl: "https://www.moviesda.space/movie/vettaiyan-2024-tamil-movie/", releaseDate: "2024", studio: "Lyca Productions", cast: "Rajinikanth, Amitabh Bachchan, Fahadh Faasil", industry: "Kollywood", year: "2024" },
  { title: "Kanguva (2024)", cleanTitle: "Kanguva", wikiUrl: "https://en.wikipedia.org/wiki/Kanguva", downloadUrl: "https://www.moviesda.space/movie/kanguva-2024-tamil-movie/", releaseDate: "2024", studio: "Studio Green", cast: "Suriya, Bobby Deol, Disha Patani", industry: "Kollywood", year: "2024" },
  { title: "Indian 2 (2024)", cleanTitle: "Indian 2", wikiUrl: "https://en.wikipedia.org/wiki/Indian_2", downloadUrl: "https://www.moviesda.space/movie/indian-2-2024-tamil-movie/", releaseDate: "2024", studio: "Lyca Productions", cast: "Kamal Haasan, Siddharth, Rakul Preet Singh", industry: "Kollywood", year: "2024" },
  { title: "Maharaja (2024)", cleanTitle: "Maharaja", wikiUrl: "https://en.wikipedia.org/wiki/Maharaja_(2024_film)", downloadUrl: "https://www.moviesda.space/movie/maharaja-2024-tamil-movie/", releaseDate: "2024", studio: "Passion Studios", cast: "Vijay Sethupathi, Anurag Kashyap", industry: "Kollywood", year: "2024" },
  { title: "Raayan (2024)", cleanTitle: "Raayan", wikiUrl: "https://en.wikipedia.org/wiki/Raayan", downloadUrl: "https://www.moviesda.space/movie/raayan-2024-tamil-movie/", releaseDate: "2024", studio: "Sun Pictures", cast: "Dhanush, SJ Suryah, Sundeep Kishan", industry: "Kollywood", year: "2024" },
  { title: "Garudan (2024)", cleanTitle: "Garudan", wikiUrl: "https://en.wikipedia.org/wiki/Garudan_(2024_film)", downloadUrl: "https://www.moviesda.space/movie/garudan-2024-tamil-movie/", releaseDate: "2024", studio: "Lark Studios", cast: "Soori, M. Sasikumar, Unni Mukundan", industry: "Kollywood", year: "2024" },
  { title: "Lubber Pandhu (2024)", cleanTitle: "Lubber Pandhu", wikiUrl: "https://en.wikipedia.org/wiki/Lubber_Pandhu", downloadUrl: "https://www.moviesda.space/movie/lubber-pandhu-2024-tamil-movie/", releaseDate: "2024", studio: "Prince Pictures", cast: "Harish Kalyan, Attakathi Dinesh", industry: "Kollywood", year: "2024" },
  { title: "Meiyazhagan (2024)", cleanTitle: "Meiyazhagan", wikiUrl: "https://en.wikipedia.org/wiki/Meiyazhagan", downloadUrl: "https://www.moviesda.space/movie/meiyazhagan-2024-tamil-movie/", releaseDate: "2024", studio: "2D Entertainment", cast: "Karthi, Arvind Swamy", industry: "Kollywood", year: "2024" },
  { title: "Captain Miller (2024)", cleanTitle: "Captain Miller", wikiUrl: "https://en.wikipedia.org/wiki/Captain_Miller_(film)", downloadUrl: "https://www.moviesda.space/movie/captain-miller-2024-tamil-movie/", releaseDate: "2024", studio: "Sathya Jyothi Films", cast: "Dhanush, Shiva Rajkumar, Priyanka Arul Mohan", industry: "Kollywood", year: "2024" },
  { title: "Ayalaan (2024)", cleanTitle: "Ayalaan", wikiUrl: "https://en.wikipedia.org/wiki/Ayalaan", downloadUrl: "https://www.moviesda.space/movie/ayalaan-2024-tamil-movie/", releaseDate: "2024", studio: "KJR Studios", cast: "Sivakarthikeyan, Rakul Preet Singh", industry: "Kollywood", year: "2024" },
  { title: "Leo (2023)", cleanTitle: "Leo", wikiUrl: "https://en.wikipedia.org/wiki/Leo_(2023_Indian_film)", downloadUrl: "https://www.moviesda.space/movie/leo-2023-tamil-movie/", releaseDate: "2023", studio: "Seven Screen Studio", cast: "Vijay, Sanjay Dutt, Trisha", industry: "Kollywood", year: "2023" },
  { title: "Jailer (2023)", cleanTitle: "Jailer", wikiUrl: "https://en.wikipedia.org/wiki/Jailer_(film)", downloadUrl: "https://www.moviesda.space/movie/jailer-2023-tamil-movie/", releaseDate: "2023", studio: "Sun Pictures", cast: "Rajinikanth, Mohanlal, Shiva Rajkumar", industry: "Kollywood", year: "2023" },
  { title: "Vikram (2022)", cleanTitle: "Vikram", wikiUrl: "https://en.wikipedia.org/wiki/Vikram_(2022_film)", downloadUrl: "https://www.moviesda.space/movie/vikram-2022-tamil-movie/", releaseDate: "2022", studio: "Raaj Kamal Films", cast: "Kamal Haasan, Vijay Sethupathi, Fahadh Faasil", industry: "Kollywood", year: "2022" }
];

function getLanguageBackupMovies(langKey) {
  const isTamil = ['kollywood', 'tamil', 'tamildada', 'dubbed', 'unofficialtamil'].includes(langKey);
  const isTelugu = ['tollywood', 'telugu', 'telugudada', 'telugudubbed', 'unofficialtelugu'].includes(langKey);
  const isMalayalam = ['malayalam', 'malayalamseries'].includes(langKey);
  const isBollywood = ['bollywood'].includes(langKey);

  if (isTamil) return TAMIL_BACKUP_MOVIES;
  if (isTelugu) return TAMIL_BACKUP_MOVIES.map(m => ({ ...m, industry: 'Tollywood', studio: 'Isaimini Catalog' }));
  if (isMalayalam) return TAMIL_BACKUP_MOVIES.map(m => ({ ...m, industry: 'Malayalam', studio: 'MoviesDada Catalog' }));
  if (isBollywood) return TAMIL_BACKUP_MOVIES.map(m => ({ ...m, industry: 'Bollywood', studio: 'MoviesDada Catalog' }));
  return CURATED_BACKUP_MOVIES;
}

app.get('/api/upcoming-releases', async (req, res) => {
  const currentYr = getLatestSupportedYear();
  const years = req.query.years || req.query.year || String(currentYr);
  const lang = req.query.lang || 'kollywood';

  const yearsArr = typeof years === 'string' ? years.split(',').map(y => y.trim()).filter(Boolean) : [String(years)];
  const includeAll = yearsArr.some(y => y.toLowerCase() === 'all');
  const catKey = LANG_KEY_MAP[lang] || 'tamil';
  const isYearlessCategory = Boolean(ISAIMINI_CAT_URLS[catKey]?.['All']);

  try {
    let movies = [];
    if (lang === 'anime_global') {
      const gql = `query { Page(page: 1, perPage: 40) { media(type: ANIME, sort: POPULARITY_DESC) { id title { romaji english } seasonYear episodes coverImage { large } studios(isMain: true) { nodes { name } } } } }`;
      const aniRes = await axios.post('https://graphql.anilist.co', { query: gql }, { timeout: 8000 });
      const items = aniRes.data?.data?.Page?.media || [];
      movies = items.map(m => {
        const t = m.title?.english || m.title?.romaji || 'Anime';
        const yr = m.seasonYear ? String(m.seasonYear) : 'Classic';
        return {
          title: m.seasonYear ? `${t} (${m.seasonYear})` : t,
          cleanTitle: t,
          posterUrl: m.coverImage?.large || null,
          wikiUrl: null,
          downloadUrl: `https://anilist.co/anime/${m.id}`,
          releaseDate: yr,
          studio: m.studios?.nodes?.[0]?.name || 'AniList Global',
          cast: m.episodes ? `${m.episodes} Episodes` : 'Anime Series',
          industry: 'Global Anime',
          year: yr,
        };
      });
    } else {
      movies = await scrapeIsaiminiCatalog(yearsArr, lang);
    }

    if ((!movies || movies.length === 0) && !includeAll && !isYearlessCategory) {
      // Fallback to Wikipedia Calendar for the exact requested years only
      const wikiResults = await Promise.all(
        yearsArr
          .filter(y => /^\d{4}$/.test(y))
          .slice(0, 3)
          .map(y => scrapeWikipediaCalendar(Number(y), lang).catch(() => []))
      );
      movies = wikiResults.flat();
    }

    // Strict year safeguard: only return movies matching the requested years (skip for 'All' or yearless categories)
    if (!includeAll && !isYearlessCategory && yearsArr.length > 0 && Array.isArray(movies)) {
      const requestedNumericYears = yearsArr.filter(y => /^\d{4}$/.test(y));
      if (requestedNumericYears.length > 0) {
        movies = movies.filter(m => {
          const yr = String(m.year || (m.title || '').match(/\b(19\d{2}|20\d{2})\b/)?.[1] || '');
          return requestedNumericYears.includes(yr);
        });
      }
    }

    res.json({ success: true, year: yearsArr.join(','), currentYear: currentYr, movies: movies || [] });
  } catch (err) {
    res.json({ success: true, year: yearsArr.join(','), currentYear: currentYr, movies: [] });
  }
});

// ============================================================
// NEW: /api/movie-files — scrape quality options or sub-movies from single/collection movie pages
// ============================================================
app.post('/api/movie-files', async (req, res) => {
  const { movieUrl, title: reqTitle } = req.body;
  if (!movieUrl && !reqTitle) {
    return res.status(400).json({ error: 'Movie URL is required' });
  }

  try {
    // 1. Magnet / Torrent link directly
    if (movieUrl && movieUrl.startsWith('magnet:')) {
      return res.json({
        success: true,
        isCollection: false,
        poster: '',
        files: [{
          id: movieUrl,
          filename: reqTitle || 'Worldwide HD Torrent',
          quality: 'HD / Torrent',
          source: 'YTS Worldwide',
          size: 'Magnet Stream',
          hits: 0,
          filePageUrl: movieUrl,
          viewPageUrl: movieUrl,
        }],
      });
    }

    // 2. Archive.org details/download URL -> list all video episodes/files via metadata API
    const archMatch = movieUrl?.match(/archive\.org\/(?:details|download)\/([^/?#]+)/i);
    if (archMatch) {
      const identifier = archMatch[1];
      const metaRes = await axios.get(`https://archive.org/metadata/${identifier}`, { timeout: 9000 });
      const rawFiles = metaRes.data?.files || [];
      const videoFiles = rawFiles
        .filter(f => /\.(mp4|mkv|avi|webm|mov)$/i.test(f.name || '') && !/\.ia\./i.test(f.name || ''))
        .slice(0, 60)
        .map(f => {
          const dlUrl = `https://archive.org/download/${identifier}/${encodeURIComponent(f.name)}`;
          const bytes = parseInt(f.size || '0', 10);
          const sizeStr = bytes > 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : bytes > 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : '';
          const qMatch = f.name.match(/(480p|720p|1080p|4K|2160p)/i);
          return {
            id: dlUrl,
            filename: f.name.replace(/\.[^.]+$/, ''),
            quality: qMatch ? qMatch[1].toUpperCase() : 'HD',
            source: 'Archive.org Direct',
            size: sizeStr,
            hits: 0,
            filePageUrl: dlUrl,
            viewPageUrl: dlUrl,
          };
        });
      return res.json({
        success: true,
        isCollection: false,
        poster: `https://archive.org/services/img/${identifier}`,
        files: videoFiles,
      });
    }

    // 3. Search URL (?s=... or ?q=...) from AniList / Wikipedia -> auto-find matching page across regional & global sources
    let targetUrl = movieUrl;
    if (targetUrl && /[?&](?:s|q)=/i.test(targetUrl)) {
      const u = new URL(targetUrl);
      const qTerm = u.searchParams.get('s') || u.searchParams.get('q') || reqTitle || '';
      const cfg = getWebsiteConfig();
      const searchBases = [
        getActiveSourceBase('isaidub', 'https://isaidub.green'),
        getActiveSourceBase('isaimini', 'https://www.moviesda.space'),
        ...(cfg.sources || []).map(s => s.baseUrl).filter(Boolean),
      ];
      const qClean = qTerm.replace(/\(\d{4}\)/g, '').replace(/[^a-z0-9\s]/gi, ' ').trim().toLowerCase();
      const qWords = qClean.split(/\s+/).filter(w => w.length >= 2 && !['the', 'and', 'for', 'movie'].includes(w));
      const matchesTitle = (candidateText = '') => {
        const lower = candidateText.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!lower || /home|dmca|privacy|telegram|contact|disclaimer|latest|trending|documentary|vlog|lecture|course|tutorial|webinar|open\s*course|six\s*sigma/i.test(lower)) return false;
        if (qWords.length <= 1) {
          return lower === qClean || lower === `${qClean} movie` || new RegExp(`^${qClean}(?:\\s+(?:19|20)\\d{2})?$`).test(lower);
        }
        if (qClean && (lower === qClean || new RegExp(`\\b${qClean.replace(/\s+/g, '\\s+')}\\b`).test(lower))) return true;
        const lWords = lower.split(' ');
        const hits = qWords.filter(w => lWords.includes(w)).length;
        return hits === qWords.length;
      };

      let foundPage = null;
      const searchHits = await Promise.all(
        Array.from(new Set(searchBases)).map(async (base) => {
          try {
            const sr = await axios.get(`${base.replace(/\/+$/, '')}/?s=${encodeURIComponent(qTerm)}`, {
              headers: { 'User-Agent': USER_AGENT },
              timeout: 4000,
            });
            const $s = cheerio.load(sr.data);
            const matchedHref = $s('a[href*="/movie/"], .dir a, article a').filter((_, el) => {
              return matchesTitle($s(el).text().trim());
            }).first().attr('href');
            return matchedHref ? toAbsoluteUrl(base, matchedHref) : null;
          } catch {
            return null;
          }
        })
      );
      foundPage = searchHits.find(Boolean) || null;
      if (foundPage) {
        targetUrl = foundPage;
      } else if (qTerm) {
        // Fallback 1: YTS Worldwide exact title search (parallel across working mirrors)
        const ytsResults = await Promise.all(
          ['https://yts.am', 'https://yts.bz', 'https://yts.mx'].map(async (mirror) => {
            try {
              const yr = await axios.get(`${mirror}/api/v2/list_movies.json?query_term=${encodeURIComponent(qClean || qTerm)}&limit=8`, { timeout: 6000 });
              const yMovies = (yr.data?.data?.movies || []).filter(m => matchesTitle(m.title_long || m.title));
              return yMovies[0] || null;
            } catch {
              return null;
            }
          })
        );
        const yMatch = ytsResults.find(Boolean);
        if (yMatch) {
          const files = (yMatch.torrents || []).map(t => {
            const magnet = `magnet:?xt=urn:btih:${t.hash}&dn=${encodeURIComponent(yMatch.title_long || yMatch.title)}&tr=udp://open.demonii.com:1337/announce&tr=udp://tracker.openbittorrent.com:80`;
            return {
              id: magnet,
              filename: `${yMatch.title_long || yMatch.title} [${t.quality}]`,
              quality: t.quality || 'HD',
              source: 'YTS Worldwide',
              size: t.size || '',
              hits: t.seeds || 0,
              filePageUrl: magnet,
              viewPageUrl: yMatch.url,
            };
          });
          if (files.length > 0) {
            return res.json({ success: true, isCollection: false, poster: yMatch.medium_cover_image || '', files });
          }
        }

        // Fallback 2: Archive.org title-scoped search (season-aware + deduplicated episodes)
        try {
          const seasonMatch = (qClean || qTerm).match(/\b(?:season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s*season|s0?(\d+))\b/i);
          const seasonNum = seasonMatch ? (seasonMatch[1] || seasonMatch[2] || seasonMatch[3]) : null;
          const baseSeriesTitle = (qClean || qTerm)
            .replace(/\b(season|part|cour|series|vol|volume)\s*\d*\b/gi, '')
            .replace(/\b\d+(st|nd|rd|th)\s+season\b/gi, '')
            .replace(/\s+/g, ' ')
            .trim();
          const searchArchTitle = baseSeriesTitle.length >= 3 ? baseSeriesTitle : (qClean || qTerm);
          const ar = await axios.get(
            `https://archive.org/advancedsearch.php?q=title:(${encodeURIComponent(searchArchTitle)})+AND+mediatype:movies+AND+-capcut+AND+-template+AND+-ocw+AND+-lecture+AND+-course&fl[]=identifier,title&rows=40&sort[]=downloads+desc&output=json`,
            { timeout: 5000 }
          );
          const rawDocs = (ar.data?.response?.docs || []).filter(d => {
            const id = (d.identifier || '').toLowerCase();
            if (/^ocw-|mit|lecture|course|tutorial/i.test(id)) return false;
            const dl = (d.title || '').toLowerCase();
            return matchesTitle(d.title || '') || (baseSeriesTitle.length >= 3 && qWords.length >= 2 && dl.includes(baseSeriesTitle.toLowerCase()));
          });
          // Prioritize exact season matches when a season number was requested
          const seasonRe = seasonNum
            ? new RegExp(`\\b(season\\s*0?${seasonNum}|0?${seasonNum}(?:st|nd|rd|th)\\s*season|s0?${seasonNum})\\b`, 'i')
            : null;
          const seasonDocs = seasonRe ? rawDocs.filter(d => seasonRe.test(d.title || '') || seasonRe.test(d.identifier || '')) : [];
          const docs = seasonDocs.length > 0 ? seasonDocs : rawDocs;

          if (docs.length > 0) {
            let files = [];
            // If top item is a multi-episode pack, expand and deduplicate its video files via metadata API
            try {
              const topMeta = await axios.get(`https://archive.org/metadata/${docs[0].identifier}`, { timeout: 4500 });
              const rawVidFiles = (topMeta.data?.files || []).filter(f => /\.(mp4|mkv|avi|webm)$/i.test(f.name || '') && !/\.ia\./i.test(f.name || ''));
              // Deduplicate by base episode name (prefer original or largest file)
              const dedupMap = new Map();
              for (const f of rawVidFiles) {
                const key = (f.name || '').replace(/\.[^.]+$/, '').toLowerCase().trim();
                const existing = dedupMap.get(key);
                const fSize = parseInt(f.size || '0', 10);
                const eSize = existing ? parseInt(existing.size || '0', 10) : -1;
                if (!existing || (f.source === 'original' && existing.source !== 'original') || fSize > eSize) {
                  dedupMap.set(key, f);
                }
              }
              const vidFiles = Array.from(dedupMap.values());
              if (vidFiles.length > 1) {
                files = vidFiles.slice(0, 50).map(f => {
                  const dlUrl = `https://archive.org/download/${docs[0].identifier}/${encodeURIComponent(f.name)}`;
                  const bytes = parseInt(f.size || '0', 10);
                  const sizeStr = bytes > 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : bytes > 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : '';
                  const langHint = /\b(dual|multi|tamil|hindi|eng|dub|sub|jpn|jap)\b/i.exec(f.name || '')?.[1]?.toUpperCase() || '';
                  return {
                    id: dlUrl,
                    filename: f.name.replace(/\.[^.]+$/, ''),
                    quality: (f.name.match(/(480p|720p|1080p|4K|2160p)/i) || [])[1]?.toUpperCase() || 'HD',
                    source: langHint ? `Archive.org · ${langHint}` : 'Archive.org Episode',
                    size: sizeStr,
                    hits: 0,
                    filePageUrl: dlUrl,
                    viewPageUrl: dlUrl,
                  };
                });
              }
            } catch {}

            if (files.length === 0) {
              const seenTitles = new Set();
              files = docs.filter(d => {
                const k = (d.title || d.identifier).toLowerCase().trim();
                if (seenTitles.has(k)) return false;
                seenTitles.add(k);
                return true;
              }).map(d => ({
                id: `https://archive.org/details/${d.identifier}`,
                filename: d.title || d.identifier,
                quality: 'HD / Direct',
                source: seasonDocs.length > 0 ? `Archive.org · S${seasonNum}` : 'Archive.org',
                size: '',
                hits: 0,
                filePageUrl: `https://archive.org/download/${d.identifier}`,
                viewPageUrl: `https://archive.org/details/${d.identifier}`,
              }));
            }
            return res.json({ success: true, isCollection: false, poster: `https://archive.org/services/img/${docs[0].identifier}`, files });
          }
        } catch {}

        // Fallback 3: ApiBay global torrent index (title-matched with active seeders)
        try {
          const ab = await axios.get(
            `https://apibay.org/q.php?q=${encodeURIComponent(qClean || qTerm)}&cat=200`,
            { timeout: 5000 }
          );
          const abHits = (Array.isArray(ab.data) ? ab.data : [])
            .filter(item => item?.id && item.id !== '0' && parseInt(item.seeders || '0', 10) > 0 && matchesTitle(item.name || ''))
            .slice(0, 8);
          if (abHits.length > 0) {
            const files = abHits.map(item => {
              const magnet = `magnet:?xt=urn:btih:${item.info_hash}&dn=${encodeURIComponent(item.name)}&${FAST_TORRENT_TRACKERS.map(t => `tr=${encodeURIComponent(t)}`).join('&')}`;
              const bytes = parseInt(item.size || '0', 10);
              const sizeStr = bytes > 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : bytes > 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : '';
              return {
                id: magnet,
                filename: item.name,
                quality: (item.name.match(/(480p|720p|1080p|4K|2160p)/i) || [])[1]?.toUpperCase() || 'HD',
                source: `Global (${item.seeders} seeds)`,
                size: sizeStr,
                hits: parseInt(item.seeders || '0', 10),
                filePageUrl: magnet,
                viewPageUrl: magnet,
              };
            });
            return res.json({ success: true, isCollection: false, poster: '', files });
          }
        } catch {}

        return res.json({ success: true, isCollection: false, poster: '', files: [] });
      }
    }

    const response = await axios.get(targetUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      timeout: 12000
    });
    const $ = cheerio.load(response.data);
    const title = $('title').text().trim() || cleanText($('h1').text());

    // Get movie poster
    let poster = $('img[src*="/files/images/"]').first().attr('src')
      || $('img').not('[alt="ar"]').not('[alt="home"]').not('[alt="movie"]').first().attr('src') || '';
    if (poster && !poster.startsWith('http')) {
      poster = new URL(poster, targetUrl).href;
    }

    const isCollection = /collection|duology|trilogy|quadrilogy|pentalogy|anthology/i.test(targetUrl)
      || /collection|duology|trilogy|quadrilogy|pentalogy|anthology/i.test(title);

    if (isCollection) {
      // Level 1: Find sub-movie pages inside the collection
      const subMovieLinks = [];
      $('a').each((_, el) => {
        const href = $(el).attr('href');
        const text = $(el).text().trim();
        if (href && (href.includes('/movie/') || href.includes('.html')) && !/home|dmca|contact|telegram|privacy|terms/i.test(text)) {
          const fullHref = href.startsWith('http') ? href : new URL(href, targetUrl).href;
          if (!subMovieLinks.some(x => x.href === fullHref) && fullHref !== targetUrl) {
            subMovieLinks.push({ title: text, href: fullHref });
          }
        }
      });

      const moviesData = [];
      const allFiles = [];

      // Level 2 & 3: Resolve each sub-movie to its actual downloadable files
      for (const sub of subMovieLinks) {
        try {
          const subRes = await axios.get(sub.href, { headers: { 'User-Agent': USER_AGENT }, timeout: 8000 });
          const $sub = cheerio.load(subRes.data);

          const qualityLinks = [];
          $sub('a').each((_, el) => {
            const h = $sub(el).attr('href');
            const txt = $sub(el).text().trim();
            if (h && (h.includes('/file/') || h.includes('/movie/') || h.includes('/download/') || h.includes('.html')) && !/home|dmca|contact|telegram/i.test(txt)) {
              const fullH = h.startsWith('http') ? h : new URL(h, sub.href).href;
              if (!qualityLinks.some(x => x.href === fullH) && fullH !== sub.href) {
                qualityLinks.push({ label: txt, href: fullH });
              }
            }
          });

          const subFiles = [];
          for (const q of qualityLinks) {
            if (q.href.includes('/download/page/') || q.href.includes('/file/')) {
              const qualityMatch = q.label.match(/(480p|720p|1080p|4K|2160p|640x360|480x320|HD)/i);
              const quality = qualityMatch ? qualityMatch[1] : 'HD';
              const item = {
                id: q.href,
                movieTitle: sub.title,
                filename: `${sub.title} - ${q.label}`,
                quality,
                source: 'Collection Item',
                filePageUrl: q.href,
                viewPageUrl: q.href.replace('/file/', '/view/'),
              };
              subFiles.push(item);
              allFiles.push(item);
            } else {
              // Level 3: Scrape quality folder page
              try {
                const qRes = await axios.get(q.href, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
                const $q = cheerio.load(qRes.data);
                $q('a').each((_, el) => {
                  const fh = $q(el).attr('href');
                  const ftxt = $q(el).text().trim();
                  if (fh && (fh.includes('/download/page/') || fh.includes('/file/') || fh.includes('/view/')) && !/sample/i.test(ftxt)) {
                    const fullFh = fh.startsWith('http') ? fh : new URL(fh, q.href).href;
                    const qualityMatch = ftxt.match(/(480p|720p|1080p|4K|2160p|640x360|480x320|HD)/i) || q.label.match(/(480p|720p|1080p|4K|2160p|640x360|480x320|HD)/i);
                    const quality = qualityMatch ? qualityMatch[1] : 'HD';
                    const item = {
                      id: fullFh,
                      movieTitle: sub.title,
                      filename: ftxt.includes(sub.title) ? ftxt : `${sub.title} - ${ftxt}`,
                      quality,
                      source: 'Collection Item',
                      filePageUrl: fullFh,
                      viewPageUrl: fullFh.replace('/file/', '/view/'),
                    };
                    if (!subFiles.some(x => x.id === fullFh)) {
                      subFiles.push(item);
                      allFiles.push(item);
                    }
                  }
                });
              } catch (e) {
                console.error(`Error inspecting quality page ${q.href}:`, e.message);
              }
            }
          }

          moviesData.push({ movieTitle: sub.title, movieUrl: sub.href, files: subFiles });
        } catch (e) {
          console.error(`Error inspecting sub-movie ${sub.title}:`, e.message);
        }
      }

      return res.json({
        success: true,
        isCollection: true,
        collectionTitle: title,
        poster,
        movies: moviesData,
        files: allFiles
      });
    }

    // Parse single movie page items
    const files = [];
    $('.file-item, .f, div:has(> a), a').each((_, el) => {
      const link = $(el).is('a') ? $(el) : $(el).find('a').first();
      const href = link.attr('href') || $(el).attr('href');
      const text = (link.text().trim() || $(el).text().trim()).replace(/\s+/g, ' ');

      if (!href) return;

      // Filter out navigation, breadcrumbs, home links, player links, dmca, telegram channel, category archive lists, etc.
      if (href.startsWith('#') ||
          /skip to content|editorial policy|sitemap|tamilyogi|telegram|whatsapp|how to|broken link|home|moviesda home|moviesdada home|player \d+|dmca|contact|privacy|terms|disclaimer|about|faq|search|categories|genre|tags?/i.test(text) ||
          /^(tamil|telugu|malayalam|kannada|hindi|bollywood|hollywood|english|dubbed|anime|web\s*series)\s*(movies|series|dubbed)?$/i.test(text.trim()) ||
          /home|dmca|contact|disclaimer|privacy|about|terms|faq|rules|telegram|whatsapp|sitemap|editorial|\/player\/|\/year\/|\/category\/|\/featured\/|\/xfsearch\/|\/tamil-movies-|\/telugu-movies-|\/malayalam-movies-|\/bollywood-movies-|\/hollywood-movies-/i.test(href) ||
          /\/(tamil|telugu|malayalam|bollywood|hollywood|dubbed|others)\/[a-z0-9-]+-\d{4}\/?$/i.test(href)) {
        return;
      }

      const filePageUrl = href.startsWith('magnet:') ? href : (href.startsWith('http') ? href : new URL(href, targetUrl).href);
      try {
        const originUrl = new URL(targetUrl).origin;
        if (filePageUrl === targetUrl || filePageUrl === `${originUrl}/` || filePageUrl === originUrl) return;
      } catch {}

      // Must look like a movie/file/download link, not a random site nav link
      if (!/(\/file\/|\/download\/|\/view\/|\/movie\/|\.mp4|\.mkv|\.avi|\.webm|\.html|^magnet:)/i.test(filePageUrl)) {
        return;
      }

      // Avoid duplicates
      if (files.some(f => f.filePageUrl === filePageUrl || f.id === filePageUrl)) return;

      const viewPageUrl = filePageUrl.replace('/file/', '/view/');

      const qualityMatch = text.match(/(480p|720p|1080p|4K|2160p|640x360|480x320|HD)/i);
      const quality = qualityMatch ? qualityMatch[1].toUpperCase() : 'HD';

      const sourceMatch = text.match(/(WEB-DL|WEBRip|CAMRip|HDRip|BluRay|HDCAM|HQ HDRip|DVDRip|DVDScr)/i);
      const source = sourceMatch ? sourceMatch[1] : '';

      const sizeMatch = text.match(/Size:\s*([\d.]+\s*[KMGT]B)/i);
      const hitsMatch = text.match(/Hits:\s*([\d,]+)/i);
      const size = sizeMatch ? sizeMatch[1] : '';
      const hits = hitsMatch ? hitsMatch[1].replace(/,/g, '') : '0';

      const filenameParts = text.split(/\d{3,4}p/);
      const filename = (filenameParts[0] || text).trim().replace(/\s+$/, '');

      files.push({
        id: viewPageUrl,
        filename,
        quality,
        source,
        size,
        hits: parseInt(hits) || 0,
        filePageUrl,
        viewPageUrl
      });
    });

    if (files.length === 0) {
      throw new Error('No downloadable movie files found on page');
    }

    res.json({ success: true, isCollection: false, poster, files });
  } catch (err) {
    console.error('movie-files error:', err.message);
    // Multi-source fallback on 404 / unreachable primary URL
    const slugTitle = (movieUrl || '').split('/').filter(Boolean).pop()?.replace(/[-_]+/g, ' ').replace(/\b(tamil|telugu|malayalam|hindi|dubbed|movie|movies|20\d{2})\b/gi, '').trim() || '';
    const fallbackTitle = cleanText(reqTitle || slugTitle).replace(/\(\d{4}\)/g, '').trim();
    if (fallbackTitle && fallbackTitle.length >= 2) {
      const cleanFb = fallbackTitle.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const qWords = cleanFb.split(' ').filter(w => w.length >= 2);
      const matchesTitle = (txt = '') => {
        const l = txt.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!l || /documentary|vlog|carpet|presstv/i.test(l)) return false;
        if (cleanFb && (l === cleanFb || new RegExp(`\\b${cleanFb.replace(/\s+/g, '\\s+')}\\b`).test(l))) return true;
        if (qWords.length <= 1) return false;
        const lWords = l.split(' ');
        return qWords.filter(w => lWords.includes(w)).length === qWords.length;
      };

      // Try YTS Worldwide fallback
      for (const mirror of ['https://yts.am', 'https://yts.bz', 'https://yts.mx']) {
        try {
          const yr = await axios.get(`${mirror}/api/v2/list_movies.json?query_term=${encodeURIComponent(fallbackTitle)}&limit=5`, { timeout: 5000 });
          const yMovies = (yr.data?.data?.movies || []).filter(m => matchesTitle(m.title_long || m.title));
          if (yMovies.length > 0) {
            const m = yMovies[0];
            const files = (m.torrents || []).map(t => {
              const magnet = `magnet:?xt=urn:btih:${t.hash}&dn=${encodeURIComponent(m.title_long || m.title)}&tr=udp://open.demonii.com:1337/announce&tr=udp://tracker.openbittorrent.com:80`;
              return {
                id: magnet,
                filename: `${m.title_long || m.title} [${t.quality}]`,
                quality: t.quality || 'HD',
                source: 'YTS Worldwide',
                size: t.size || '',
                hits: t.seeds || 0,
                filePageUrl: magnet,
                viewPageUrl: m.url,
              };
            });
            if (files.length > 0) {
              return res.json({ success: true, isCollection: false, poster: m.medium_cover_image || '', files });
            }
          }
          break;
        } catch {}
      }

      // Try Archive.org fallback
      try {
        const ar = await axios.get(
          `https://archive.org/advancedsearch.php?q=title:(${encodeURIComponent(fallbackTitle)})+AND+mediatype:movies+AND+-capcut+AND+-template&fl[]=identifier,title&rows=6&output=json`,
          { timeout: 5000 }
        );
        const docs = (ar.data?.response?.docs || []).filter(d => matchesTitle(d.title || ''));
        if (docs.length > 0) {
          const files = docs.map(d => ({
            id: `https://archive.org/details/${d.identifier}`,
            filename: d.title || d.identifier,
            quality: 'HD / Direct',
            source: 'Archive.org',
            size: '',
            hits: 0,
            filePageUrl: `https://archive.org/download/${d.identifier}`,
            viewPageUrl: `https://archive.org/details/${d.identifier}`,
          }));
          return res.json({ success: true, isCollection: false, poster: `https://archive.org/services/img/${docs[0].identifier}`, files });
        }
      } catch {}
    }

    res.json({ success: true, isCollection: false, poster: '', files: [] });
  }
});

// Scrape details from page content HTML
function parsePageMetadata(html) {
  const $ = cheerio.load(html);
  const metadata = {};
  const textContent = $('body').text();

  const patterns = {
    name: /(?:Movie\s*Name|Name)\s*:\s*([^\n\r<]+)/i,
    releaseDate: /(?:Release\s*Date|Date)\s*:\s*([^\n\r<]+)/i,
    language: /(?:Language|Lang)\s*:\s*([^\n\r<]+)/i,
    genre: /(?:Genre|Genres|Category)\s*:\s*([^\n\r<]+)/i,
    cast: /(?:Cast|Starring|Actors|Starcast)\s*:\s*([^\n\r<]+)/i,
    duration: /(?:Duration|Runtime|Run\s*Time)\s*:\s*([^\n\r<]+)/i
  };

  for (const [key, regex] of Object.entries(patterns)) {
    const match = textContent.match(regex);
    if (match) {
      metadata[key] = match[1].trim();
    }
  }

  $('b, strong, td').each((_, el) => {
    const label = $(el).text().trim().toLowerCase();
    const nextText = el.nextSibling ? $(el.nextSibling).text().trim() : '';
    const parentText = $(el).parent().text().trim();

    if (label.includes('name') && !metadata.name) {
      const match = parentText.match(/(?:name)\s*:\s*([^\n\r]+)/i);
      if (match) metadata.name = match[1].trim();
    }
    if (label.includes('date') && !metadata.releaseDate) {
      const match = parentText.match(/(?:date)\s*:\s*([^\n\r]+)/i);
      if (match) metadata.releaseDate = match[1].trim();
    }
    if (label.includes('language') && !metadata.language) {
      const match = parentText.match(/(?:language)\s*:\s*([^\n\r]+)/i);
      if (match) metadata.language = match[1].trim();
    }
    if (label.includes('genre') && !metadata.genre) {
      const match = parentText.match(/(?:genre)\s*:\s*([^\n\r]+)/i);
      if (match) metadata.genre = match[1].trim();
    }
    if (label.includes('cast') && !metadata.cast) {
      const match = parentText.match(/(?:cast)\s*:\s*([^\n\r]+)/i);
      if (match) metadata.cast = match[1].trim();
    }
    if (label.includes('duration') && !metadata.duration) {
      const match = parentText.match(/(?:duration|runtime)\s*:\s*([^\n\r]+)/i);
      if (match) metadata.duration = match[1].trim();
    }
  });

  return metadata;
}

async function fetchMetadataViaTMDB(title, year, industry) {
  const key = process.env.TMDB_API_KEY;
  if (!key) return null;
  try {
    const langMap = { Kollywood:'ta', Bollywood:'hi', Tollywood:'te', Mollywood:'ml', Japanese:'ja' };
    const lang = langMap[industry] || 'en';
    const queryYear = year ? `&year=${year}` : '';
    const url = `https://api.themoviedb.org/3/search/movie?api_key=${key}&query=${encodeURIComponent(title)}${queryYear}&language=${lang}`;
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
    const results = res.data?.results || [];
    const movieData = results[0];
    if (movieData) {
      const detailUrl = `https://api.themoviedb.org/3/movie/${movieData.id}?api_key=${key}&language=en-US`;
      const detailRes = await axios.get(detailUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
      const details = detailRes.data;

      return {
        name: details.title || details.original_title,
        releaseDate: details.release_date,
        language: details.spoken_languages?.map(l => l.english_name).join(', ') || details.original_language,
        genre: details.genres?.map(g => g.name).join(', '),
        duration: details.runtime ? `${details.runtime} mins` : '',
        overview: details.overview
      };
    }
  } catch {}
  return null;
}

async function fetchMetadataViaWikipedia(title) {
  const metadata = {};

  // Step 1: REST summary for overview
  try {
    const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
    const summRes = await axios.get(summaryUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 });
    if (summRes.data?.extract) metadata.overview = summRes.data.extract;
  } catch {}

  // Step 2: Scrape infobox from the Wikipedia page for duration, cast, genre, release date
  const variants = [title, `${title} (film)`, `${title} (Tamil film)`];
  for (const variant of variants) {
    try {
      const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(variant.replace(/\s+/g, '_'))}`;
      const pageRes = await axios.get(pageUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000, maxRedirects: 5 });
      const $ = cheerio.load(pageRes.data);
      const infobox = $('table.infobox');
      if (!infobox.length) continue;

      infobox.find('tr').each((_, tr) => {
        const label = $(tr).find('th').text().trim().toLowerCase();
        // Remove <style> and <sup> tags before extracting text to avoid CSS junk
        const tdEl = $(tr).find('td');
        tdEl.find('style, sup, .reference').remove();
        const value = tdEl.text().trim();
        if (!label || !value) return;

        // Helper: clean a value by stripping wiki ref brackets and CSS artifacts
        const cleanVal = (v) => v
          .replace(/\[.*?\]/g, '')
          .replace(/\.mw-parser-output[^}]*\}/g, '')
          .replace(/\.mw-parser-output[^,]*,/g, '')
          .replace(/\{[^}]*\}/g, '')
          .replace(/\n+/g, ', ')
          .replace(/,\s*,/g, ',')
          .replace(/^\s*,\s*/, '')
          .trim();

        if ((label.includes('running time') || label.includes('runtime') || label.includes('duration')) && !metadata.duration) {
          const minMatch = value.match(/(\d+)\s*min/);
          if (minMatch) {
            metadata.duration = `${minMatch[1]} min`;
          } else {
            metadata.duration = cleanVal(value);
          }
        }
        if ((label.includes('starring') || label === 'cast') && !metadata.cast) {
          // Extract individual list items if available
          const items = [];
          tdEl.find('li, a').each((_, el) => {
            const t = $(el).text().trim();
            if (t && t.length > 1 && !t.startsWith('.')) items.push(t);
          });
          metadata.cast = items.length > 0 ? [...new Set(items)].join(', ') : cleanVal(value);
        }
        if (label.includes('genre') && !metadata.genre) {
          metadata.genre = cleanVal(value);
        }
        if ((label.includes('release date') || label.includes('released')) && !metadata.releaseDate) {
          const dateMatch = value.match(/(\d{1,2}\s+\w+\s+\d{4}|\w+\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})/);
          if (dateMatch) metadata.releaseDate = dateMatch[1].trim();
          else metadata.releaseDate = cleanVal(value).slice(0, 50);
        }
        if (label.includes('language') && !metadata.language) {
          metadata.language = cleanVal(value);
        }
      });

      // If we got useful data from the infobox, stop trying variants
      if (metadata.duration || metadata.cast || metadata.genre) break;
    } catch {}
  }

  return Object.keys(metadata).length > 0 ? metadata : null;
}

app.get('/api/movie-info', async (req, res) => {
  const { url, title, year, industry } = req.query;

  const isCollection = /collection|duology|trilogy|quadrilogy|pentalogy|anthology/i.test(title || '')
    || /collection|duology|trilogy|quadrilogy|pentalogy|anthology/i.test(url || '');

  if (isCollection) {
    return res.json({
      success: true,
      metadata: {
        name: title || 'Movie Collection',
        releaseDate: 'All Parts Collection',
        language: 'Tamil Dubbed / Multi-Language',
        genre: 'Franchise / Collection Folder',
        cast: 'Multiple Starring Casts',
        duration: 'Collection Folder (Multi-Movie)',
        overview: `Collection folder containing all movies/episodes in the ${title || 'franchise'} series. Click "Download Movie" to view and select individual sub-movies and quality files.`
      }
    });
  }
  function cleanMovieTitle(rawTitle) {
    if (!rawTitle) return '';
    return rawTitle
      .replace(/\s+\d{3,4}p.*$/i, '')          // strip "480p ..." and everything after
      .replace(/\s+(CAMRip|WEB-DL|HDTC|PreDVD|HDRip|DVDRip|BRRip|BluRay|PRE-HD)\.?.*$/i, '')
      .replace(/\s+\d{4}\s+(Tamil|Hindi|Telugu|Malayalam|Kannada).*$/i, '')  // strip "2026 Tamil Full Movie"
      .replace(/\.(mp4|mkv|avi|webm)$/i, '')   // strip file extension
      .replace(/\s+Season\s+\d+.*$/i, '')       // strip web series season info
      .replace(/\s+S\d+EP\d+.*$/i, '')          // strip episode info
      .trim();
  }

  const responseData = {
    name: title || '',
    releaseDate: year || '',
    language: '',
    genre: '',
    cast: '',
    duration: '',
    overview: ''
  };

  // Low-priority: scrape isaimini page for hints (often inaccurate)
  let isaiminiData = {};
  if (url && (url.includes('isaimini') || url.includes('isaidub') || url.includes('moviesdada'))) {
    try {
      const pageRes = await axios.get(url, {
        headers: { 'User-Agent': USER_AGENT },
        timeout: 8000
      });
      isaiminiData = parsePageMetadata(pageRes.data);
    } catch (e) {
      console.error('Failed to scrape movie page details:', e.message);
    }
  }

  // Clean the title for queries
  const rawQueryTitle = isaiminiData.name || title || '';
  const queryTitle = cleanMovieTitle(rawQueryTitle) || rawQueryTitle;
  responseData.name = queryTitle || title || '';

  // High-priority: TMDB (most accurate)
  let tmdbData = null;
  if (queryTitle) {
    tmdbData = await fetchMetadataViaTMDB(queryTitle, year, industry);
  }

  // High-priority: Wikipedia infobox (duration, cast, genre, release date, overview)
  let wikiData = null;
  if (queryTitle) {
    wikiData = await fetchMetadataViaWikipedia(queryTitle);
  }

  // Merge data with priority: TMDB > Wikipedia > Isaimini > defaults
  // Duration
  responseData.duration = tmdbData?.duration || wikiData?.duration || '';
  // Genre
  responseData.genre = tmdbData?.genre || wikiData?.genre || isaiminiData?.genre || '';
  // Cast
  responseData.cast = wikiData?.cast || isaiminiData?.cast || '';
  // Release date
  responseData.releaseDate = tmdbData?.releaseDate || wikiData?.releaseDate || isaiminiData?.releaseDate || year || '';
  // Overview
  responseData.overview = tmdbData?.overview || wikiData?.overview || '';
  // Language
  responseData.language = tmdbData?.language || wikiData?.language || isaiminiData?.language || '';

  // Fallbacks for missing fields
  if (!responseData.language) {
    const langMap = { kollywood: 'Tamil', bollywood: 'Hindi', tollywood: 'Telugu', mollywood: 'Malayalam' };
    responseData.language = langMap[String(industry).toLowerCase()] || industry || 'Cinema';
  }
  if (!responseData.genre) responseData.genre = 'N/A';
  if (!responseData.duration) responseData.duration = 'N/A';

  res.json({ success: true, metadata: responseData });
});

// ============================================================
// NEW: /api/isaimini-search — search isaimini18.info
// ============================================================
app.get('/api/isaimini-search', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.status(400).json({ error: 'Query required' });

  try {
    const searchUrl = `https://www.isaimini18.info/search?q=${encodeURIComponent(q)}`;
    const response = await axios.get(searchUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      timeout: 10000
    });
    const $ = cheerio.load(response.data);
    const results = [];
    $('.dir a, a[href*="/movie/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().trim();
      if (href.includes('/movie/') && text) {
        const absoluteUrl = href.startsWith('http') ? href : `https://www.isaimini18.info${href}`;
        if (!results.find(r => r.url === absoluteUrl)) {
          results.push({
            title: text,
            url: absoluteUrl,
            poster: deriveIsaiminiPoster(text),
          });
        }
      }
    });
    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// NEW: /api/isaimini-categories — return all available categories + dynamic 2027+ years
// ============================================================
app.get('/api/isaimini-categories', (req, res) => {
  const latestYear = getLatestSupportedYear();
  const categories = {};
  for (const [langKey, yearMap] of Object.entries(ISAIMINI_CAT_URLS)) {
    const baseKeys = Object.keys(yearMap);
    if (baseKeys.includes('All')) {
      categories[langKey] = baseKeys;
    } else {
      const merged = new Set(baseKeys);
      for (let y = latestYear; y >= 2026; y--) {
        merged.add(String(y));
      }
      categories[langKey] = Array.from(merged);
    }
  }
  res.json({
    success: true,
    latestYear,
    dynamicYears: getDynamicYears(2012, true),
    categories,
  });
});


// In-memory poster cache
const posterCache = new Map();

// Strategy 0 (Optional): TMDB API – set TMDB_API_KEY in .env for best coverage
async function fetchPosterViaTMDB(title, industry, year = '') {
  const key = process.env.TMDB_API_KEY;
  if (!key) return null;
  try {
    // Determine language for better results
    const langMap = { Kollywood:'ta', Bollywood:'hi', Tollywood:'te', Mollywood:'ml', Japanese:'ja', Chinese:'zh', Korean:'ko' };
    const lang = langMap[industry] || 'en';
    const yearParam = /^\d{4}$/.test(String(year || '')) ? `&primary_release_year=${year}` : '';
    const url = `https://api.themoviedb.org/3/search/movie?api_key=${key}&query=${encodeURIComponent(title)}&language=${lang}-${lang.toUpperCase()}&include_adult=false${yearParam}`;
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
    const results = res.data?.results || [];
    // Also try English results if native language returns nothing
    let poster = results[0]?.poster_path;
    if (!poster && lang !== 'en') {
      const res2 = await axios.get(url.replace(`language=${lang}-${lang.toUpperCase()}`, 'language=en-US'), { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
      poster = (res2.data?.results || [])[0]?.poster_path;
    }
    if (poster) return `https://image.tmdb.org/t/p/w500${poster}`;
  } catch {}
  return null;
}

// Strategy 0b: IMDb Suggestion API (fast, free, verified movie title + year match)
async function fetchPosterViaIMDb(title, year = '') {
  try {
    const cleanQ = cleanText(title).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!cleanQ) return null;
    const url = `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(cleanQ)}.json`;
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
    const items = res.data?.d || [];
    const cleanLower = cleanText(title).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const targetWords = cleanLower.split(' ').filter(w => w.length >= 2);
    const targetYr = /^\d{4}$/.test(String(year || '')) ? Number(year) : null;

    const match = items.find(x => {
      if (!x?.i?.imageUrl) return false;
      if (x.qid && !['movie', 'tvSeries', 'tvMiniSeries', 'tvMovie'].includes(x.qid)) return false;
      const l = (x.l || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      if (targetWords.length <= 1) {
        if (l !== cleanLower && !l.startsWith(`${cleanLower} `) && !l.endsWith(` ${cleanLower}`)) return false;
      } else {
        const wordHits = targetWords.filter(w => l.split(' ').includes(w)).length;
        if (wordHits < targetWords.length) return false;
      }
      if (targetYr && x.y && Number(x.y) !== targetYr) return false;
      return true;
    });
    if (match?.i?.imageUrl) {
      const sized = match.i.imageUrl.replace(/\._V1_.*\.jpg$/i, '._V1_UX500_.jpg');
      if (isValidMoviePosterUrl(sized)) return sized;
    }
  } catch {}
  return null;
}

// Map industry → preferred Wikipedia language codes to try (in order)
const INDUSTRY_WIKI_LANGS = {
  Kollywood: ['ta', 'en'],
  Bollywood: ['hi', 'en'],
  Tollywood: ['te', 'en'],
  Mollywood: ['ml', 'en'],
  Japanese:  ['ja', 'en'],
  Chinese:   ['zh', 'en'],
  Korean:    ['ko', 'en'],
  Hollywood: ['en'],
};

// STRICT server-side poster URL validator — only accept trusted movie databases
function isValidMoviePosterUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (!url.startsWith('http')) return false;
  const lower = url.toLowerCase();
  // Must come from one of these trusted movie image sources
  const trustedHosts = [
    'upload.wikimedia.org',
    'image.tmdb.org',
    'tmdb.org',
    'm.media-amazon.com',
    'media-amazon.com',
    'images.justwatch.com',
    'fanart.tv',
    'thetvdb.com',
  ];
  const isFromTrustedHost = trustedHosts.some(h => lower.includes(h));
  if (!isFromTrustedHost) return false;
  // Reject non-poster file types
  if (/\.(svg|gif|ico|webp)(\?|$)/i.test(lower)) return false;
  // Reject icons, logos, and banners
  if (/logo|icon|banner|flag|sprite|avatar|profile|background|hero|cover\.jpg/i.test(lower)) return false;
  // For Wikipedia images: validate based on path and filename
  if (lower.includes('upload.wikimedia.org')) {
    // Images from /wikipedia/en/ are film article-specific — always accept
    if (lower.includes('/wikipedia/en/')) return true;
    // Images from /wikipedia/ta/, /wikipedia/hi/ etc are also film-specific
    if (/\/wikipedia\/(ta|hi|te|ml|ja|ko|zh)\//.test(lower)) return true;
    // For /commons/ images, require the filename to look like a movie poster
    const filename = lower.split('/').pop()?.split('?')[0] || '';
    const posterKeywords = ['poster', 'film', 'movie', 'official', 'dvd', 'blu', 'release', 'theatrical'];
    const hasPosterKeyword = posterKeywords.some(kw => filename.includes(kw));
    // Reject if filename is clearly generic non-movie content
    const genericKeywords = ['nurse', 'doctor', 'patient', 'hospital', 'map', 'photo', 'photograph', 'portrait', 'picture', 'flag', 'seal', 'coat_of', 'emblem', 'statue', 'landscape', 'plant', 'flower', 'food', 'street'];
    const isGeneric = genericKeywords.some(kw => filename.includes(kw));
    if (isGeneric && !hasPosterKeyword) return false;
    if (!hasPosterKeyword) return false;
  }
  return true;
}

// Strategy 1: Wikipedia REST v1 Summary (fastest – returns thumbnail directly)
async function fetchPosterViaRestSummary(pageTitle, lang = 'en', year = null, industry = '') {
  const langLabel = lang === 'ta' ? 'Tamil' : lang === 'hi' ? 'Hindi' : lang === 'te' ? 'Telugu' : lang === 'ml' ? 'Malayalam' : '';
  // Build rich variants including year-specific ones
  const variants = [
    pageTitle,
    `${pageTitle} (film)`,
    langLabel ? `${pageTitle} (${langLabel} film)` : null,
    year ? `${pageTitle} (${year} film)` : null,
    year && langLabel ? `${pageTitle} (${year} ${langLabel} film)` : null,
    `${pageTitle} (film series)`,
    `${pageTitle} (franchise)`,
  ].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);

  for (const variant of variants) {
    try {
      const slug = encodeURIComponent(variant.replace(/ /g, '_'));
      const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`;
      const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
      if (res.data?.thumbnail?.source) {
        const src = res.data.thumbnail.source.replace(/\/\d+px-/, '/300px-');
        if (isValidMoviePosterUrl(src)) return src;
      }
    } catch {}
  }
  return null;
}

// Strategy 2: Wikipedia pageimages API search
async function fetchPosterViaSearch(title, lang = 'en', year = null, industry = '') {
  const langLabel = lang === 'ta' ? 'Tamil' : lang === 'hi' ? 'Hindi' : lang === 'te' ? 'Telugu' : lang === 'ml' ? 'Malayalam' : '';
  try {
    const queries = [
      title,
      `${title} film`,
      langLabel ? `${title} ${langLabel} film` : null,
      year ? `${title} ${year} film` : null,
    ].filter(Boolean);

    for (const q of queries) {
      const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=5&format=json&origin=*`;
      const searchRes = await axios.get(searchUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
      const hits = searchRes.data?.query?.search || [];

      for (const hit of hits) {
        // Verify it looks like a film page
        const snippet = (hit.snippet || '').toLowerCase();
        const htitle = (hit.title || '').toLowerCase();
        const firstWord = title.toLowerCase().split(' ')[0];
        if (!snippet.includes('film') && !snippet.includes('movie') && !snippet.includes('cinema') &&
            !htitle.includes(firstWord)) continue;

        // Get pageimage thumbnail
        const thumbUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(hit.title)}&prop=pageimages&format=json&pithumbsize=400&origin=*`;
        const thumbRes = await axios.get(thumbUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
        const pages = thumbRes.data?.query?.pages || {};
        const page = Object.values(pages)[0];
        if (page?.thumbnail?.source) {
          const src = page.thumbnail.source;
          if (isValidMoviePosterUrl(src)) return src;
        }
      }
    }
  } catch {}
  return null;
}

// Strategy 3: Scrape infobox from a Wikipedia page URL
async function fetchPosterFromWikiPage(wikiUrl) {
  try {
    const response = await axios.get(wikiUrl, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 8000,
      maxRedirects: 5,
    });
    const $ = cheerio.load(response.data);
    let imgSrc =
      $('.infobox-image img').first().attr('src') ||
      $('table.infobox img').first().attr('src') ||
      $('.infobox img').first().attr('src') ||
      $('figure.mw-default-size img').first().attr('src');
    if (imgSrc) {
      if (imgSrc.startsWith('//')) imgSrc = 'https:' + imgSrc;
      const src = imgSrc.replace(/\/\d+px-/, '/300px-');
      if (isValidMoviePosterUrl(src)) return src;
    }
  } catch {}
  return null;
}

async function fetchPosterViaBing(title, industry) {
  try {
    const q = `${title} ${industry || ''} movie poster`;
    const searchUrl = `https://www.bing.com/images/search?q=${encodeURIComponent(q)}`;
    const res = await axios.get(searchUrl, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5000
    });
    const $ = cheerio.load(res.data);
    let posterUrl = null;

    $('.iusc').each((i, el) => {
      const m = $(el).attr('m');
      if (m && !posterUrl) {
        try {
          const parsed = JSON.parse(m);
          if (parsed.murl && isValidMoviePosterUrl(parsed.murl)) {
            posterUrl = parsed.murl;
          }
        } catch {}
      }
    });
    return posterUrl;
  } catch {}
  return null;
}

async function fetchPosterViaYahooWebSearch(title, year, industry) {
  try {
    const langMap = { Kollywood:'Tamil', Bollywood:'Hindi', Tollywood:'Telugu', Mollywood:'Malayalam', Japanese:'Japanese', Chinese:'Chinese', Korean:'Korean' };
    const lang = langMap[industry] || '';
    const q = `${title} ${year ? `(${year})` : ''} ${lang} movie poster`;
    const searchUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(q)}`;
    const res = await axios.get(searchUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      timeout: 5000
    });
    const $ = cheerio.load(res.data);
    const imgs = [];

    $('img').each((i, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src');
      if (src && isValidMoviePosterUrl(src)) {
        imgs.push(src);
      }
    });

    return imgs[0] || null;
  } catch {}
  return null;
}

app.get('/api/movie-poster', async (req, res) => {
  const { wikiUrl, title, industry, year } = req.query;
  const cacheKey = (wikiUrl || '') + '||' + (title || '') + '||' + (industry || '') + '||' + (year || '');
  if (!wikiUrl && !title) return res.status(400).json({ error: 'wikiUrl or title required' });

  if (posterCache.has(cacheKey)) {
    return res.json({ success: true, posterUrl: posterCache.get(cacheKey) });
  }


  // Normalize industry label (strip "(MoviesDada)", "(IsaiDub)", "Catalog", etc.)
  let industryClean = (industry || '')
    .replace(/\s*\(MoviesDada\)/i, '')
    .replace(/\s*\(IsaiDub\)/i, '')
    .replace(/\s*Catalog/i, '')
    .trim();

  // Map catalog industry labels to standard INDUSTRY_WIKI_LANGS keys
  const industryMap = {
    'Tamil': 'Kollywood',
    'Tamil Dubbed': 'Kollywood',
    'Telugu': 'Tollywood',
    'Malayalam': 'Mollywood',
    'Hindi': 'Bollywood',
    'English': 'Hollywood',
    'Hollywood': 'Hollywood',
  };
  industryClean = industryMap[industryClean] || industryClean;

  const langs = INDUSTRY_WIKI_LANGS[industryClean] || ['ta', 'en'];
  const movieTitle = title || (wikiUrl ? decodeURIComponent(wikiUrl.split('/wiki/').pop().replace(/_/g, ' ')) : '');

  // Strip trailing year and collection suffixes
  let cleanTitle = movieTitle.trim();
  cleanTitle = cleanTitle
    .replace(/\s*\(?\d{4}\)?$/, '')
    .replace(/\b(Collections?|Duology|Trilogy|Triology|Quadrilogy|Pentalogy|Hexalogy|Heptalogy|Anthology|Complete|Series)\b/gi, '')
    .replace(/tamil\s+(dubbed\s+)?movies?/gi, '')
    .replace(/dubbed\s+movies?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  let posterUrl = null;

  // Strategy 0: TMDB (fastest & most comprehensive — needs TMDB_API_KEY in .env)
  if (!posterUrl && cleanTitle) {
    const tmdbResult = await fetchPosterViaTMDB(cleanTitle, industryClean, year);
    if (tmdbResult && isValidMoviePosterUrl(tmdbResult)) posterUrl = tmdbResult;
  }

  // Strategy 0b: IMDb Suggestion API (free, fast, verified title + year match)
  if (!posterUrl && cleanTitle) {
    posterUrl = await fetchPosterViaIMDb(cleanTitle, year);
  }

  // Strategy 1a: Scrape from the known Wikipedia page (e.g. the wikiUrl from scraper)
  if (wikiUrl && !posterUrl) {
    posterUrl = await fetchPosterFromWikiPage(wikiUrl);
  }

  // Strategy 1b: Try REST v1 summary for each language wiki (with year & industry)
  if (!posterUrl && cleanTitle) {
    for (const lang of langs) {
      posterUrl = await fetchPosterViaRestSummary(cleanTitle, lang, year, industryClean);
      if (posterUrl) break;
    }
  }

  // Strategy 2: Search each language wiki for the title (with year & industry)
  if (!posterUrl && cleanTitle) {
    for (const lang of langs) {
      posterUrl = await fetchPosterViaSearch(cleanTitle, lang, year, industryClean);
      if (posterUrl) break;
    }
  }

  // Strategy 3: Try English Wikipedia with year appended
  if (!posterUrl && cleanTitle && year) {
    posterUrl = await fetchPosterViaSearch(`${cleanTitle} ${year}`, 'en');
  }

  // Final guard — NEVER return random Bing/Yahoo web images or untrusted URLs
  if (posterUrl && !isValidMoviePosterUrl(posterUrl)) {
    posterUrl = null;
  }

  if (posterCache.size > 500) {
    const firstKey = posterCache.keys().next().value;
    posterCache.delete(firstKey);
  }
  posterCache.set(cacheKey, posterUrl);
  return res.json({ success: true, posterUrl });
});

app.get('/api/download-status', (req, res) => {
  res.json({ success: true, download: serializeDownload() });
});

app.get('/api/resolve-stream', async (req, res) => {
  const { url, title } = req.query;
  if (!url && !title) return res.status(400).json({ error: 'URL or title required' });

  // 1. Try primary URL
  if (url) {
    try {
      const resolved = await resolveIsaiminiDownload(url);
      if (resolved?.downloadUrl) {
        return res.json({ success: true, streamUrl: resolved.downloadUrl, usedSource: 'primary', fallbackUsed: false });
      }
    } catch {}
  }

  // 2. Multi-source fallback: search across configured active sources if title is given
  if (title) {
    const cleanQ = String(title).replace(/\(\d{4}\)/g, '').trim();
    const cfg = getWebsiteConfig();
    for (const src of (cfg.sources || [])) {
      const candidates = [src.baseUrl, ...(src.fallbackUrls || [])].filter(Boolean);
      for (const base of candidates) {
        try {
          const searchUrl = `${base.replace(/\/+$/, '')}/?s=${encodeURIComponent(cleanQ)}`;
          const r = await axios.get(searchUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 4500 });
          const $ = cheerio.load(r.data);
          const firstLink = $('a[href*="/movie/"], .dir a, article a').first().attr('href');
          if (firstLink) {
            const abs = toAbsoluteUrl(base, firstLink);
            const resolvedFallback = await resolveIsaiminiDownload(abs);
            if (resolvedFallback?.downloadUrl) {
              return res.json({
                success: true,
                streamUrl: resolvedFallback.downloadUrl,
                usedSource: src.name,
                fallbackUsed: true,
              });
            }
          }
        } catch {}
      }
    }
  }

  res.json({ success: true, streamUrl: url || '', usedSource: 'direct', fallbackUsed: false });
});

app.get('/api/stream-youtube', (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).send('URL is required');

  res.setHeader('Content-Type', 'video/mp4');

  const ytdlpPath = youtubedl.constants.YOUTUBE_DL_PATH;

  // Stream best MP4 directly
  const proc = spawn(ytdlpPath, [
    url,
    '-f', 'best[ext=mp4][acodec!=none][vcodec!=none]/18/22/best',
    '-o', '-',
    '--no-playlist'
  ]);

  proc.stdout.pipe(res);

  req.on('close', () => {
    try {
      proc.kill('SIGINT');
    } catch {}
  });

  proc.on('error', () => {
    try {
      proc.kill();
    } catch {}
  });
});


app.post('/api/download-media', async (req, res) => {
  const { url, items = [], downloadMode = 'video' } = req.body;
  if (!url) return res.status(400).json({ error: 'URL required' });
  if (currentDownload && ['preparing', 'downloading', 'stopping', 'paused'].includes(currentDownload.status)) {
    return res.status(409).json({ error: 'Finish, stop, or resume the current managed download before starting another one.' });
  }

  try {
    const firstQueueItem = items.length ? startSelectionQueue(items, url) : null;
    if (!firstQueueItem && items.length) {
      return res.status(400).json({ error: 'Select at least one file to download.' });
    }

    if (!firstQueueItem) resetDownloadQueue();

    await startManagedDownload(firstQueueItem?.fileUrl || url, { item: firstQueueItem, downloadMode });
    res.json({ success: true, message: 'Download engine started.', download: serializeDownload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/download-stop', async (req, res) => {
  if (!currentDownload || currentDownload.status !== 'downloading') {
    return res.status(400).json({ error: 'No active download to stop.' });
  }

  currentDownload.stopRequested = true;
  updateDownloadState({ status: 'stopping', message: 'Stopping download...', speedLabel: '', etaLabel: '' });

  // Handle torrent stops
  if (currentDownload.downloadMode === 'torrent') {
    destroyTorrentClient();
    updateDownloadState({
      status: 'paused',
      speedLabel: '',
      etaLabel: '',
      message: 'Torrent download stopped. Restart to resume from where the torrent left off.',
      stopRequested: false,
    });
    return res.json({ success: true, download: serializeDownload() });
  }

  if (!currentDownload.process?.pid) {
    return res.status(400).json({ error: 'No active download process to stop.' });
  }
  await terminateProcessTree(currentDownload.process.pid);
  res.json({ success: true, download: serializeDownload() });
});

app.post('/api/download-resume', async (req, res) => {
  if (!currentDownload || currentDownload.status !== 'paused') {
    return res.status(400).json({ error: 'No paused download to resume.' });
  }

  try {
    await startManagedDownload(currentDownload.requestedUrl || currentDownload.sourceUrl, {
      resume: true,
      item: currentDownload.selectedItem || null,
    });
    res.json({ success: true, message: 'Download resumed.', download: serializeDownload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/download-cancel', async (req, res) => {
  if (!currentDownload && (!downloadQueue || downloadQueue.pending.length === 0)) {
    return res.status(400).json({ error: 'No active or queued download to cancel.' });
  }

  // Destroy torrent client if this is a torrent download
  if (currentDownload?.downloadMode === 'torrent') {
    currentDownload.stopRequested = true;
    destroyTorrentClient();
  } else if (currentDownload && currentDownload.process?.pid) {
    currentDownload.stopRequested = true;
    try {
      await terminateProcessTree(currentDownload.process.pid);
    } catch (e) {
      console.error('Error terminating process on cancel:', e.message);
    }
  }

  resetDownloadQueue();
  currentDownload = null;
  res.json({ success: true, message: 'Download cancelled and queue cleared.' });
});



// 2. FILE MANAGER: Recursive directory scan
function getFilesRecursive(dir) {
  let results = [];
  try {
    const list = fs.readdirSync(dir);
    list.forEach(file => {
      const fullPath = path.join(dir, file);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        results.push({ name: file, type: 'folder', path: fullPath, children: getFilesRecursive(fullPath) });
      } else {
        results.push({ name: file, type: 'file', path: fullPath, size: stat.size, ext: path.extname(file).toLowerCase() });
      }
    });
  } catch (e) { console.error('Dir error:', e.message); }
  return results;
}

// ============================================================
// DYNAMIC WEBSITE CONFIG & DOMAIN MANAGER
// ============================================================
const CONFIG_FILE_PATH = path.join(process.cwd(), 'website_config.json');

function getWebsiteConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE_PATH)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_FILE_PATH, 'utf8'));
      return data;
    }
  } catch (err) {
    console.error('Error reading website_config.json:', err.message);
  }
  return {
    sources: [
      { id: 'isaidub', name: 'IsaiDub', description: 'Tamil Dubbed Hollywood Movies', badgeColor: '#f59e0b', baseUrl: 'https://isaidubweb.me', fallbackUrls: ['https://isaidub.net', 'https://isaidub.co'], searchKeyword: 'isaidub tamil dubbed movies' },
      { id: 'isaimini', name: 'Isaimini / Moviesda', description: 'Tamil & Telugu Original Releases', badgeColor: '#7c6af7', baseUrl: 'https://www.moviesda.space', fallbackUrls: ['https://isaimini.vip'], searchKeyword: 'isaimini moviesda tamil movies' },
      { id: 'moviesdada', name: 'MoviesDada', description: 'Malayalam, Bollywood & Regional Cinema', badgeColor: '#10b981', baseUrl: 'https://moviesdada.com', fallbackUrls: ['https://moviesdesi.com'], searchKeyword: 'moviesdada malayalam movies' },
      { id: 'tamilyogi', name: 'TamilYogi', description: 'HD Tamil Cinema Streams', badgeColor: '#ec4899', baseUrl: 'https://tamilyogi.dev', fallbackUrls: ['https://tamilyogi.cc'], searchKeyword: 'tamilyogi latest movies' }
    ]
  };
}

function saveWebsiteConfig(configData) {
  try {
    fs.writeFileSync(CONFIG_FILE_PATH, JSON.stringify(configData, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Error writing website_config.json:', err.message);
    return false;
  }
}

async function testWebsiteUrl(targetUrl) {
  const start = Date.now();
  try {
    const res = await axios.get(targetUrl, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5000,
      maxRedirects: 5
    });
    const duration = Date.now() - start;
    const rawBody = String(res.data || '');
    const $ = cheerio.load(rawBody);
    const title = $('title').text().trim() || 'No title tag';
    const isParkedStub =
      rawBody.includes('abovedomains.com') ||
      rawBody.includes('forsale.min.js') ||
      /domain\s+is\s+for\s+sale|buy\s+this\s+domain|sedoparking|hugedomains/i.test(rawBody) ||
      (rawBody.length < 1500 && title === 'No title tag');
    const isOk = res.status >= 200 && res.status < 400 && !isParkedStub;
    return {
      url: targetUrl,
      ok: isOk,
      status: res.status,
      latency: `${duration}ms`,
      title: isParkedStub ? 'Parked / Dead Stub Domain' : title,
      error: isParkedStub ? 'Parked or dead stub detected' : null,
      finalUrl: res.request?.res?.responseUrl || targetUrl
    };
  } catch (err) {
    return {
      url: targetUrl,
      ok: false,
      status: err.response?.status || 0,
      latency: 'Timeout / Error',
      error: err.message,
      title: 'Connection Failed'
    };
  }
}

async function autoDiscoverDomainForSource(source) {
  const query = source.searchKeyword || `${source.name} latest domain`;
  try {
    const searchUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(query)}`;
    const res = await axios.get(searchUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
    const $ = cheerio.load(res.data);
    const discovered = [];
    $('.algo').each((_, el) => {
      const a = $(el).find('a').first();
      const href = a.attr('href');
      if (href && href.includes('/RU=')) {
        const match = href.match(/\/RU=(.+?)\/RK=/);
        if (match) {
          const decoded = decodeURIComponent(match[1]);
          try {
            const u = new URL(decoded);
            const origin = u.origin;
            if (!discovered.includes(origin) && (origin.includes(source.id) || origin.includes('movies') || origin.includes('isai'))) {
              discovered.push(origin);
            }
          } catch {}
        }
      }
    });
    return discovered;
  } catch (err) {
    return [];
  }
}

// ── API ENDPOINTS FOR WEBSITE LINK MANAGER ────────────────────────────────
app.get('/api/website-sources', async (req, res) => {
  const config = getWebsiteConfig();
  const sourcesWithStatus = await Promise.all(
    config.sources.map(async (src) => {
      const ping = await testWebsiteUrl(src.baseUrl);
      return {
        ...src,
        status: ping.ok ? 'online' : 'offline',
        latency: ping.latency,
        statusCode: ping.status,
        pageTitle: ping.title,
        error: ping.error || null,
      };
    })
  );
  res.json({ success: true, sources: sourcesWithStatus });
});

app.post('/api/website-sources', (req, res) => {
  const { sources } = req.body;
  if (!Array.isArray(sources)) {
    return res.status(400).json({ error: 'sources must be an array' });
  }
  const current = getWebsiteConfig();
  current.sources = sources;
  const ok = saveWebsiteConfig(current);
  if (ok) {
    res.json({ success: true, message: 'Website links updated successfully!', sources });
  } else {
    res.status(500).json({ error: 'Failed to save configuration.' });
  }
});

app.post('/api/test-website-source', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'url required' });
  const result = await testWebsiteUrl(url);
  res.json({ success: true, result });
});

app.post('/api/auto-discover-domains', async (req, res) => {
  const config = getWebsiteConfig();
  const discoveries = {};
  for (const src of config.sources) {
    const found = await autoDiscoverDomainForSource(src);
    discoveries[src.id] = found;
  }
  res.json({ success: true, discoveries });
});

app.get('/api/files', (req, res) => {
  res.json({ success: true, files: getFilesRecursive(ROOT_DIR) });
});

app.get('/api/download-file', (req, res) => {
  const reqPath = String(req.query.path || '').trim();
  const cleanup = req.query.cleanup === '1';
  if (!reqPath) return res.status(400).json({ error: 'Missing path parameter' });
  const resolved = path.resolve(reqPath);
  const rel = path.relative(ROOT_DIR, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return res.status(403).json({ error: 'Access denied' });
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    return res.status(404).json({ error: 'File not found' });
  }
  return res.download(resolved, path.basename(resolved), (err) => {
    if (!err && cleanup) {
      try { if (fs.existsSync(resolved)) fs.unlinkSync(resolved); } catch {}
    }
  });
});

app.get('/api/direct-browser-download', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  const mode = String(req.query.mode || 'video').trim();
  const rawTitle = String(req.query.title || '').trim();
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return res.status(400).json({ error: 'Valid http(s) URL required' });
  }

  const safeBase = (rawTitle || 'CineVault_Media')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'CineVault_Media';

  try {
    let targetUrl = rawUrl;
    let referer = '';
    const isYt = /(?:youtube\.com|youtu\.be)/i.test(rawUrl);
    if (!isDirectDownloadLikeUrl(rawUrl) && !isYt && !/(instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|tiktok\.com)/i.test(rawUrl)) {
      try {
        const resolved = await resolveIsaiminiDownload(rawUrl);
        if (resolved?.downloadUrl) {
          targetUrl = resolved.downloadUrl;
          referer = resolved.referer || rawUrl;
        }
      } catch {}
    }

    const trackStreamProgress = (stream, outName, totalBytes = 0) => {
      const startTime = Date.now();
      let downloadedBytes = 0;
      let lastReportAt = 0;
      const dlId = `direct-${Date.now()}`;
      currentDownload = {
        id: dlId,
        sourceUrl: rawUrl,
        requestedUrl: rawUrl,
        resolvedUrl: targetUrl,
        referer,
        title: outName,
        thumbnail: '',
        selectedItem: null,
        selectedQuality: '',
        downloadMode: mode,
        status: 'downloading',
        message: `Streaming ${outName} directly to your browser...`,
        percent: 0,
        totalBytes: totalBytes || 0,
        totalLabel: totalBytes ? formatBytes(totalBytes) : '—',
        downloadedBytes: 0,
        downloadedLabel: '0 B',
        speedLabel: '—',
        etaLabel: '—',
        outputPath: `Browser Downloads/${outName}`,
        filePath: `Browser Downloads/${outName}`,
        fileName: outName,
        error: '',
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isDirectStream: true,
        canStop: false,
        canResume: false,
      };
      broadcastDownloadState();
      broadcastProgress({ type: 'download_progress', message: `⬇ Started direct browser download: ${outName}${totalBytes ? ` (${formatBytes(totalBytes)})` : ''}` });

      stream.on('data', (chunk) => {
        downloadedBytes += chunk.length;
        const now = Date.now();
        if (now - lastReportAt >= 1000) {
          lastReportAt = now;
          const elapsedSec = Math.max(0.2, (now - startTime) / 1000);
          const speedBps = downloadedBytes / elapsedSec;
          const speedLabel = `${formatBytes(speedBps)}/s`;
          const percent = totalBytes > 0 ? Math.min(99.9, Math.round((downloadedBytes / totalBytes) * 1000) / 10) : 0;
          const etaSec = totalBytes > 0 && speedBps > 0 ? Math.round((totalBytes - downloadedBytes) / speedBps) : 0;
          const etaLabel = etaSec > 0 ? new Date(etaSec * 1000).toISOString().substr(11, 8).replace(/^00:/, '') : '—';
          updateDownloadState({
            status: 'downloading',
            percent,
            downloadedBytes,
            downloadedLabel: formatBytes(downloadedBytes),
            speedLabel,
            etaLabel,
            message: totalBytes > 0
              ? `${percent}% — ${formatBytes(downloadedBytes)} of ${formatBytes(totalBytes)} at ${speedLabel} · ETA ${etaLabel}`
              : `${formatBytes(downloadedBytes)} downloaded at ${speedLabel}`,
          });
          broadcastProgress({ type: 'download_progress_pct', percent, message: `[browser-stream] ${percent ? `${percent}% · ` : ''}${formatBytes(downloadedBytes)}${totalBytes ? ` / ${formatBytes(totalBytes)}` : ''} · ${speedLabel}` });
        }
      });

      res.on('finish', () => {
        updateDownloadState({
          status: 'completed',
          percent: 100,
          downloadedBytes: totalBytes || downloadedBytes,
          downloadedLabel: formatBytes(totalBytes || downloadedBytes),
          speedLabel: '',
          etaLabel: '',
          message: `✅ Saved directly to Browser Downloads: ${outName}`,
        });
        broadcastProgress({ type: 'download_done', message: `✅ Browser download complete: ${outName}` });
      });
    };

    if (isDirectDownloadLikeUrl(targetUrl) && mode !== 'video_no_audio') {
      const upstream = await axios({
        method: 'GET',
        url: targetUrl,
        responseType: 'stream',
        timeout: 30000,
        maxRedirects: 5,
        headers: {
          'User-Agent': USER_AGENT,
          ...(referer ? { Referer: referer } : {}),
        },
      });
      const urlName = (() => {
        try { return path.basename(new URL(targetUrl).pathname); } catch { return ''; }
      })();
      const isMediaExt = /\.(mp4|mkv|webm|avi|mov|mp3|m4a|aac|flac|ogg)$/i.test(urlName);
      const ext = isMediaExt ? path.extname(urlName) : (mode === 'audio' ? '.mp3' : '.mp4');
      const outName = isMediaExt ? urlName : `${safeBase}${ext}`;
      const totalBytes = parseInt(upstream.headers['content-length'] || '0', 10) || 0;
      res.setHeader('Content-Disposition', `attachment; filename="${outName.replace(/"/g, '')}"`);
      if (upstream.headers['content-type']) res.setHeader('Content-Type', upstream.headers['content-type']);
      if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
      trackStreamProgress(upstream.data, outName, totalBytes);
      upstream.data.pipe(res);
      req.on('close', () => { try { upstream.data.destroy(); } catch {} });
      return;
    }

    const ytdlpPath = youtubedl.constants.YOUTUBE_DL_PATH;
    const ext = mode === 'audio' ? 'm4a' : 'mp4';
    const outName = `${safeBase}.${ext}`;
    const formatExpr = mode === 'audio'
      ? 'bestaudio[ext=m4a]/bestaudio/best'
      : mode === 'video_no_audio'
        ? 'bestvideo[ext=mp4]/bestvideo/best[ext=mp4]/best'
        : 'best[ext=mp4][acodec!=none][vcodec!=none]/18/22/best';

    res.setHeader('Content-Disposition', `attachment; filename="${outName.replace(/"/g, '')}"`);
    res.setHeader('Content-Type', mode === 'audio' ? 'audio/mp4' : 'video/mp4');

    const args = [
      targetUrl,
      '-f', formatExpr,
      '-o', '-',
      '--no-playlist',
      '--no-part',
      '--no-warnings',
      '--user-agent', USER_AGENT,
    ];
    if (referer) args.push('--referer', referer);

    const proc = spawn(ytdlpPath, args);
    trackStreamProgress(proc.stdout, outName, 0);
    proc.stdout.pipe(res);
    proc.stderr.on('data', () => {});
    proc.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ error: err.message });
      else res.end();
    });
    req.on('close', () => {
      try { proc.kill('SIGKILL'); } catch {}
    });
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: err.message || 'Direct download failed' });
  }
});

app.get('/api/history', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  const rows = await db.all('SELECT * FROM video_links ORDER BY created_at DESC LIMIT 50');
  res.json({ success: true, history: rows });
});

app.post('/api/rename', (req, res) => {
  const { oldPath, newName } = req.body;
  const newPath = path.join(path.dirname(oldPath), newName);
  try { fs.renameSync(oldPath, newPath); res.json({ success: true, newPath }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/delete', (req, res) => {
  const { filePath } = req.body;
  try {
    fs.statSync(filePath).isDirectory()
      ? fs.rmSync(filePath, { recursive: true, force: true })
      : fs.unlinkSync(filePath);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 3. GET VIDEO METADATA (duration, resolution, bitrate)
app.post('/api/metadata', (req, res) => {
  const { filePath } = req.body;
  ffmpeg.ffprobe(filePath, (err, metadata) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, metadata });
  });
});

// 4. MERGE VIDEOS
app.post('/api/editor/merge', (req, res) => {
  const { filePaths } = req.body;
  if (!filePaths || filePaths.length < 2) return res.status(400).json({ error: 'At least 2 files required for merge' });

  const outputPath = makeOutput(filePaths[0], '_merged', 'mp4');
  res.json({ success: true, message: 'Merge started in background.', output: outputPath });
  broadcastProgress({ type: 'studio', message: `🔗 Merging ${filePaths.length} files...` });

  let command = ffmpeg();
  filePaths.forEach(fp => command = command.input(fp));

  command.on('progress', p => broadcastProgress({ type: 'studio', message: `Merge progress: ${Math.floor(p.percent || 0)}%` }))
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Merge complete → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
    .mergeToFile(outputPath, ROOT_DIR);
});

// Helper: generate output path
function makeOutput(inputPath, suffix, ext) {
  const p = path.parse(inputPath);
  return path.join(p.dir, `${p.name}${suffix}.${ext || p.ext.slice(1)}`);
}

// 4. TRIM VIDEO
app.post('/api/editor/trim', (req, res) => {
  const { inputPath, startSec, endSec } = req.body;
  const outputPath = makeOutput(inputPath, '_trimmed', 'mp4');
  res.json({ success: true, message: 'Trim started in background.', output: outputPath });
  broadcastProgress({ type: 'studio', message: `✂️ Trimming: ${path.basename(inputPath)}` });
  ffmpeg(inputPath).setStartTime(startSec).setDuration(endSec - startSec)
    .videoCodec('copy').audioCodec('copy').output(outputPath)
    .on('progress', p => broadcastProgress({ type: 'studio', message: `Trim progress: ${Math.floor(p.percent || 0)}%` }))
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Trim done → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
    .run();
});

// 5. CONVERT TO MP3
app.post('/api/editor/convert', (req, res) => {
  const { inputPath, bitrate } = req.body;
  const outputPath = makeOutput(inputPath, '_audio', 'mp3');
  res.json({ success: true, message: 'Audio extraction started.', output: outputPath });
  broadcastProgress({ type: 'studio', message: `🎵 Extracting audio: ${path.basename(inputPath)}` });
  ffmpeg(inputPath).toFormat('mp3').audioBitrate(bitrate || '320k')
    .output(outputPath)
    .on('progress', p => broadcastProgress({ type: 'studio', message: `Audio extraction: ${Math.floor(p.percent || 0)}%` }))
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ MP3 done → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
    .run();
});

// 6. CHANGE VIDEO SPEED
app.post('/api/editor/speed', (req, res) => {
  const { inputPath, speed } = req.body; // 0.5 = half speed, 2.0 = double
  const outputPath = makeOutput(inputPath, `_x${speed}`, 'mp4');
  const vf = `setpts=${(1 / speed).toFixed(4)}*PTS`;
  const af = `atempo=${speed}`;
  res.json({ success: true, message: `Speed change started (x${speed}).`, output: outputPath });
  broadcastProgress({ type: 'studio', message: `⚡ Changing speed to x${speed}: ${path.basename(inputPath)}` });
  ffmpeg(inputPath).videoFilters(vf).audioFilters(af).output(outputPath)
    .on('progress', p => broadcastProgress({ type: 'studio', message: `Speed: ${Math.floor(p.percent || 0)}%` }))
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Speed change done → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
    .run();
});

// 7. MUTE AUDIO
app.post('/api/editor/mute', (req, res) => {
  const { inputPath } = req.body;
  const outputPath = makeOutput(inputPath, '_muted', 'mp4');
  res.json({ success: true, message: 'Muting audio...', output: outputPath });
  broadcastProgress({ type: 'studio', message: `🔇 Muting: ${path.basename(inputPath)}` });
  ffmpeg(inputPath).noAudio().videoCodec('copy').output(outputPath)
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Muted → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
    .run();
});

// 8. FORMAT CONVERTER (mp4, mkv, avi, webm, gif)
app.post('/api/editor/format', (req, res) => {
  const { inputPath, targetFormat } = req.body;
  const outputPath = makeOutput(inputPath, `_converted`, targetFormat);
  res.json({ success: true, message: `Converting to ${targetFormat}...`, output: outputPath });
  broadcastProgress({ type: 'studio', message: `🔄 Converting to ${targetFormat}: ${path.basename(inputPath)}` });
  ffmpeg(inputPath).toFormat(targetFormat).output(outputPath)
    .on('progress', p => broadcastProgress({ type: 'studio', message: `Convert: ${Math.floor(p.percent || 0)}%` }))
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Converted → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
    .run();
});

// 9. REVERSE VIDEO
app.post('/api/editor/reverse', (req, res) => {
  const { inputPath } = req.body;
  const outputPath = makeOutput(inputPath, '_reversed', 'mp4');
  res.json({ success: true, message: 'Reversing video...', output: outputPath });
  broadcastProgress({ type: 'studio', message: `🔁 Reversing: ${path.basename(inputPath)}` });
  ffmpeg(inputPath).videoFilters('reverse').audioFilters('areverse').output(outputPath)
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Reversed → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
    .run();
});

// 10. EXTRACT THUMBNAIL (screenshot at given second)
app.post('/api/editor/thumbnail', (req, res) => {
  const { inputPath, atSec } = req.body;
  const p = path.parse(inputPath);
  const outputPath = path.join(p.dir, `${p.name}_thumb.jpg`);
  res.json({ success: true, message: 'Extracting thumbnail...', output: outputPath });
  ffmpeg(inputPath).screenshots({ timestamps: [atSec || 1], filename: `${p.name}_thumb.jpg`, folder: p.dir })
    .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Thumbnail saved → ${path.basename(outputPath)}` }))
    .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }));
});

// ============================================================
// AUTO-HEAL & AUTO-DISCOVER WEBSITE SOURCES (Zero-touch link updates)
// ============================================================
let lastAutoHealAt = 0;
async function autoHealWebsiteSources(force = false) {
  const now = Date.now();
  if (!force && now - lastAutoHealAt < 5 * 60 * 1000) return { skipped: true };
  lastAutoHealAt = now;

  const config = getWebsiteConfig();
  let updated = false;
  const report = [];

  for (const src of (config.sources || [])) {
    const primaryTest = await testWebsiteUrl(src.baseUrl);
    if (primaryTest.ok) {
      src.status = 'online';
      src.latency = primaryTest.latency;
      src.statusCode = primaryTest.status;
      src.pageTitle = primaryTest.title || src.pageTitle;
      src.error = null;
      report.push({ id: src.id, status: 'online', activeUrl: src.baseUrl, healed: false });
      continue;
    }

    // Primary failed -> test fallbacks + auto-discover new domains
    let healedUrl = null;
    const discovered = await autoDiscoverDomainForSource(src);
    const candidates = Array.from(new Set([...(src.fallbackUrls || []), ...discovered])).filter(
      u => u && u !== src.baseUrl
    );

    for (const candidate of candidates) {
      const ping = await testWebsiteUrl(candidate);
      if (ping.ok) {
        healedUrl = candidate;
        const oldBase = src.baseUrl;
        src.baseUrl = candidate;
        src.fallbackUrls = Array.from(new Set([oldBase, ...(src.fallbackUrls || [])])).filter(u => u && u !== candidate);
        src.status = 'online';
        src.latency = ping.latency;
        src.statusCode = ping.status;
        src.pageTitle = ping.title || src.pageTitle;
        src.error = null;
        updated = true;
        break;
      }
    }

    if (!healedUrl) {
      src.status = 'offline';
      src.error = primaryTest.error || 'All mirrors unreachable';
    }
    report.push({ id: src.id, status: src.status, activeUrl: src.baseUrl, healed: Boolean(healedUrl) });
  }

  if (updated) {
    saveWebsiteConfig(config);
    discoveredYearUrlCache.clear();
  }
  return { updated, report, sources: config.sources };
}

app.post('/api/auto-heal-sources', async (req, res) => {
  try {
    const result = await autoHealWebsiteSources(true);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// USER WATCHLIST ENDPOINTS
// ============================================================
app.get('/api/watchlist', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  try {
    const items = await db.all('SELECT * FROM watchlist ORDER BY created_at DESC');
    res.json({ success: true, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/watchlist', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  const { movieKey, title, year, language, industry, poster, source, pageUrl, wikiUrl, status = 'planned' } = req.body || {};
  if (!title) return res.status(400).json({ error: 'title is required' });
  const key = movieKey || `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${year || 'all'}`;
  try {
    await db.run(
      `INSERT INTO watchlist (movie_key, title, year, language, industry, poster, source, page_url, wiki_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(movie_key) DO UPDATE SET
         title=excluded.title, poster=COALESCE(excluded.poster, watchlist.poster),
         page_url=COALESCE(excluded.page_url, watchlist.page_url), status=excluded.status`,
      [key, title, year || '', language || '', industry || '', poster || '', source || '', pageUrl || '', wikiUrl || '', status]
    );
    const items = await db.all('SELECT * FROM watchlist ORDER BY created_at DESC');
    res.json({ success: true, movieKey: key, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/watchlist/:key', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  try {
    await db.run('DELETE FROM watchlist WHERE movie_key = ?', [req.params.key]);
    const items = await db.all('SELECT * FROM watchlist ORDER BY created_at DESC');
    res.json({ success: true, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// PERSONALIZED RECOMMENDATIONS & ACTIVITY TRACKING
// ============================================================
app.post('/api/track-activity', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  const { movieKey, title, language, industry, year, studio, action = 'view' } = req.body || {};
  if (!title) return res.status(400).json({ error: 'title required' });
  const key = movieKey || title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  try {
    await db.run(
      `INSERT INTO watch_history (movie_key, title, language, industry, year, studio, action) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [key, title, language || '', industry || '', year || '', studio || '', action]
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/recommendations', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  const currentYr = getLatestSupportedYear();
  const targetYear = /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : String(currentYr);
  try {
    const historyRows = await db.all('SELECT * FROM watch_history ORDER BY created_at DESC LIMIT 60');
    const watchlistRows = await db.all('SELECT * FROM watchlist ORDER BY created_at DESC LIMIT 30');

    // Score user's preferred language & industry
    const langScores = {};
    for (const r of [...historyRows, ...watchlistRows]) {
      const lang = (r.language || r.industry || 'kollywood').toLowerCase();
      langScores[lang] = (langScores[lang] || 0) + (r.action === 'download' ? 3 : 1);
    }

    const topLang = Object.entries(langScores).sort((a, b) => b[1] - a[1])[0]?.[0] || 'kollywood';
    const langMap = {
      kollywood: 'kollywood', tamil: 'kollywood',
      tollywood: 'tollywood', telugu: 'tollywood',
      hollywood: 'hollywood', 'hollywood (isaidub)': 'hollywood',
      malayalam: 'malayalam', bollywood: 'bollywood',
    };
    const targetLang = langMap[topLang] || 'kollywood';
    let pool = await scrapeIsaiminiCatalog([targetYear], targetLang);
    if (!pool || pool.length === 0) {
      pool = await scrapeWikipediaCalendar(Number(targetYear), targetLang).catch(() => []);
    }
    pool = (pool || []).filter(m => String(m.year || '') === targetYear);

    const seenKeys = new Set(watchlistRows.map(w => w.movie_key));
    const recommendations = pool
      .filter(m => !seenKeys.has((m.cleanTitle || m.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')))
      .slice(0, 12)
      .map(m => ({ ...m, year: targetYear, recommendedBecause: `Based on your ${targetLang} & ${targetYear} interest` }));

    res.json({
      success: true,
      currentYear: currentYr,
      selectedYear: targetYear,
      preferredLanguage: targetLang,
      recommendations,
    });
  } catch (err) {
    res.json({ success: true, currentYear: currentYr, selectedYear: targetYear, preferredLanguage: 'kollywood', recommendations: [] });
  }
});

// ============================================================
// MULTI-LANGUAGE SUBTITLES (.srt -> .vtt auto-conversion)
// ============================================================
function srtToVtt(srtText = '') {
  if (srtText.trim().startsWith('WEBVTT')) return srtText;
  const converted = srtText
    .replace(/\r+/g, '')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${converted}`;
}

app.get('/api/subtitles', async (req, res) => {
  const { title = '', movieKey = '' } = req.query;
  const normalizedTitle = String(title).toLowerCase().replace(/\.[^.]+$/, '').trim();
  const tracks = [];

  // 1. Check DB saved subtitles
  if (db && (movieKey || normalizedTitle)) {
    const rows = await db.all(
      'SELECT id, movie_key, title, lang_code, lang_label, format FROM subtitles WHERE movie_key = ? OR LOWER(title) LIKE ?',
      [movieKey || normalizedTitle, `%${normalizedTitle}%`]
    );
    for (const r of rows) {
      tracks.push({
        id: r.id,
        langCode: r.lang_code,
        langLabel: r.lang_label,
        url: `/api/subtitles/vtt?id=${r.id}`,
        source: 'library',
      });
    }
  }

  // 2. Check local .srt / .vtt files in ROOT_DIR matching the movie title
  try {
    const allFiles = getFilesRecursive(ROOT_DIR);
    const subFiles = allFiles.filter(f => /\.(srt|vtt)$/i.test(f.name));
    for (const sf of subFiles) {
      const base = sf.name.toLowerCase();
      if (!normalizedTitle || base.includes(normalizedTitle.slice(0, 8))) {
        const langMatch = base.match(/\.(ta|en|hi|ml|te|ko|ja)\.(srt|vtt)$/i);
        const code = langMatch ? langMatch[1].toLowerCase() : 'en';
        const labels = { ta: 'Tamil (தமிழ்)', en: 'English', hi: 'Hindi (हिन्दी)', ml: 'Malayalam', te: 'Telugu', ko: 'Korean', ja: 'Japanese' };
        tracks.push({
          langCode: code,
          langLabel: labels[code] || code.toUpperCase(),
          url: `/api/subtitles/vtt?file=${encodeURIComponent(sf.relativePath || sf.name)}`,
          source: 'local',
        });
      }
    }
  } catch {}

  res.json({ success: true, tracks });
});

app.get('/api/subtitles/vtt', async (req, res) => {
  const { id, file } = req.query;
  res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
  try {
    if (id && db) {
      const row = await db.get('SELECT content FROM subtitles WHERE id = ?', [id]);
      if (row?.content) return res.send(srtToVtt(row.content));
    }
    if (file) {
      const safePath = path.resolve(ROOT_DIR, String(file));
      if (safePath.startsWith(ROOT_DIR) && fs.existsSync(safePath)) {
        const raw = fs.readFileSync(safePath, 'utf8');
        return res.send(srtToVtt(raw));
      }
    }
    res.status(404).send('WEBVTT\n\n');
  } catch {
    res.status(500).send('WEBVTT\n\n');
  }
});

app.post('/api/subtitles/save', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  const { movieKey, title, langCode = 'ta', langLabel = 'Tamil (தமிழ்)', content } = req.body || {};
  if (!title || !content) return res.status(400).json({ error: 'title and content are required' });
  const key = movieKey || title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  try {
    await db.run(
      `INSERT INTO subtitles (movie_key, title, lang_code, lang_label, format, content)
       VALUES (?, ?, ?, ?, 'vtt', ?)
       ON CONFLICT(movie_key, lang_code) DO UPDATE SET content=excluded.content, lang_label=excluded.lang_label`,
      [key, title, langCode, langLabel, srtToVtt(content)]
    );
    res.json({ success: true, message: `Saved ${langLabel} subtitle for ${title}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// WORLDWIDE MOVIE SEARCH & DOWNLOAD (Global YTS + Archive.org + Local Sources)
// ============================================================
app.get('/api/worldwide-search', async (req, res) => {
  const q = cleanText(req.query.q || '');
  const region = req.query.region || 'all';
  const mediaType = (req.query.type || 'all').toLowerCase(); // all | movie | series | anime
  const targetLang = (req.query.language || 'all').toLowerCase(); // all | ta | en | hi | te | ml | kn | ja | ko | zh
  const yearFilter = cleanText(req.query.year || 'all');
  const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);

  const langKeywords = {
    ta: 'tamil', en: 'english', hi: 'hindi', te: 'telugu',
    ml: 'malayalam', kn: 'kannada', ja: 'japanese', ko: 'korean', zh: 'chinese',
  };
  const typeTag = mediaType === 'anime' ? 'anime' : mediaType === 'series' ? 'series' : '';
  const langTag = targetLang !== 'all' ? (langKeywords[targetLang] || targetLang) : '';
  const yearTag = /^\d{4}$/.test(yearFilter) ? yearFilter : '';
  const defaultQuery = mediaType === 'anime' ? 'anime' : mediaType === 'series' ? 'web series' : 'action';
  const effectiveQ = q || defaultQuery;
  const searchTerm = cleanText([effectiveQ, typeTag, langTag, yearTag].filter(Boolean).join(' '));

  const results = [];
  let totalAvailable = 0;

  // 1. AniList Global Anime Catalog (Fetch 2 pages x 50 = 100 items per page-batch for 1000+ catalog)
  if (mediaType === 'anime' || mediaType === 'all') {
    const aniStartPage = (page - 1) * 2 + 1;
    const aniPages = mediaType === 'anime' ? [aniStartPage, aniStartPage + 1, aniStartPage + 2] : [aniStartPage];
    const aniBatches = await Promise.all(
      aniPages.map(async (pNum) => {
        try {
          const yearClause = yearTag ? `, seasonYear: ${Number(yearTag)}` : '';
          const anilistQuery = q
            ? `query ($search: String, $page: Int) { Page(page: $page, perPage: 50) { pageInfo { total hasNextPage } media(type: ANIME, search: $search${yearClause}, sort: POPULARITY_DESC) { id title { english romaji } seasonYear coverImage { large } episodes averageScore genres siteUrl } } }`
            : `query ($page: Int) { Page(page: $page, perPage: 50) { pageInfo { total hasNextPage } media(type: ANIME${yearClause}, sort: [TRENDING_DESC, POPULARITY_DESC]) { id title { english romaji } seasonYear coverImage { large } episodes averageScore genres siteUrl } } }`;
          const aniRes = await axios.post(
            'https://graphql.anilist.co',
            { query: anilistQuery, variables: q ? { search: q, page: pNum } : { page: pNum } },
            { timeout: 7000 }
          );
          return aniRes.data?.data?.Page || null;
        } catch {
          return null;
        }
      })
    );
    for (const pg of aniBatches) {
      if (!pg) continue;
      if (pg.pageInfo?.total) totalAvailable = Math.max(totalAvailable, pg.pageInfo.total);
      for (const a of (pg.media || [])) {
        const displayTitle = a.title?.english || a.title?.romaji || 'Anime';
        results.push({
          id: `anilist-${a.id}`,
          title: displayTitle,
          cleanTitle: displayTitle,
          year: a.seasonYear ? String(a.seasonYear) : String(getLatestSupportedYear()),
          language: langTag || 'Multi-Lang (Sub/Dub)',
          industry: 'Anime',
          mediaType: 'anime',
          source: 'AniList Global',
          studio: (a.genres || []).slice(0, 2).join(', ') || 'Anime Series',
          quality: `${a.episodes ? `${a.episodes} Eps · ` : ''}${a.averageScore ? `★ ${(a.averageScore / 10).toFixed(1)}` : 'HD'}`,
          poster: a.coverImage?.large || '',
          posterUrl: a.coverImage?.large || '',
          pageUrl: a.siteUrl,
          downloadUrl: `${getActiveSourceBase('isaidub', 'https://isaidub.green')}/?s=${encodeURIComponent(displayTitle)}`,
          streamType: 'catalog',
        });
      }
    }
  }

  // 2. Regional Movies (Tamil, Telugu, Malayalam, Kannada, Hindi) — real regional catalog instead of English Archive.org clips
  const regionalMovieCats = {
    ta: ['tamildada', 'tamildubd'],
    te: ['telugudada'],
    ml: ['malayalam'],
    kn: ['kannada'],
    hi: ['bollywood'],
  };
  if (page === 1 && (mediaType === 'all' || mediaType === 'movie') && regionalMovieCats[targetLang]) {
    const targetYears = yearTag ? [yearTag] : [String(getLatestSupportedYear()), String(getLatestSupportedYear() - 1)];
    const catResults = await Promise.allSettled(
      regionalMovieCats[targetLang].map(cat => scrapeIsaiminiCatalog(targetYears, cat))
    );
    const seenReg = new Set();
    for (const cr of catResults) {
      if (cr.status !== 'fulfilled' || !Array.isArray(cr.value)) continue;
      for (const m of cr.value) {
        const clean = m.cleanTitle || m.title || '';
        const low = clean.toLowerCase();
        if (!clean || seenReg.has(low)) continue;
        if (q && !`${m.title} ${clean} ${m.cast || ''}`.toLowerCase().includes(q.toLowerCase())) continue;
        if (yearTag && String(m.year || '') !== yearTag) continue;
        seenReg.add(low);
        results.push({
          id: `regmov-${targetLang}-${results.length}-${clean.slice(0, 12)}`,
          title: m.title,
          cleanTitle: clean,
          year: m.year || String(getLatestSupportedYear()),
          language: langTag ? (langTag[0].toUpperCase() + langTag.slice(1)) : 'Regional',
          industry: m.industry || (langTag ? (langTag[0].toUpperCase() + langTag.slice(1)) : 'Regional'),
          mediaType: 'movie',
          source: m.studio || 'MoviesDada / Regional',
          studio: m.studio || 'Regional Cinema',
          quality: 'HD / Multi-Quality',
          poster: m.posterUrl || '',
          posterUrl: m.posterUrl || '',
          pageUrl: m.downloadUrl,
          downloadUrl: m.downloadUrl,
          streamType: 'catalog',
        });
      }
    }
    totalAvailable += results.length;
  }

  // 3. YTS Worldwide Cinema (HD/4K Torrent/Magnet, limit=40, paginated)
  if ((mediaType === 'all' || mediaType === 'movie') && !regionalMovieCats[targetLang]) {
    const ytsMirrors = ['https://yts.am', 'https://yts.bz', 'https://yts.mx'];
    for (const mirror of ytsMirrors) {
      try {
        const ytsQuery = q ? `query_term=${encodeURIComponent(q)}&limit=40&page=${page}` : `sort_by=download_count&limit=40&page=${page}`;
        const ytsRes = await axios.get(`${mirror}/api/v2/list_movies.json?${ytsQuery}`, {
          headers: { 'User-Agent': USER_AGENT },
          timeout: 5500,
        });
        totalAvailable += ytsRes.data?.data?.movie_count || 0;
        const movies = ytsRes.data?.data?.movies || [];
        if (movies.length > 0) {
          for (const m of movies) {
            if (targetLang !== 'all' && m.language && m.language.toLowerCase() !== targetLang) continue;
            if (yearTag && String(m.year) !== yearTag) continue;
            const bestTorrent = (m.torrents || []).sort((a, b) => (b.seeds || 0) - (a.seeds || 0))[0];
            const magnet = bestTorrent?.hash
              ? `magnet:?xt=urn:btih:${bestTorrent.hash}&dn=${encodeURIComponent(m.title_long || m.title)}&tr=udp://open.demonii.com:1337/announce&tr=udp://tracker.openbittorrent.com:80`
              : null;
            results.push({
              id: `yts-${m.id}`,
              title: m.title_long || `${m.title} (${m.year})`,
              cleanTitle: m.title,
              year: String(m.year || ''),
              language: m.language || 'en',
              industry: 'Worldwide Movie',
              mediaType: 'movie',
              source: 'YTS Worldwide',
              studio: (m.genres || []).slice(0, 2).join(', ') || 'Worldwide Cinema',
              quality: bestTorrent ? `${bestTorrent.quality} (${bestTorrent.size})` : 'HD',
              poster: m.medium_cover_image || m.large_cover_image,
              posterUrl: m.medium_cover_image || m.large_cover_image,
              pageUrl: m.url,
              downloadUrl: magnet || bestTorrent?.url || m.url,
              magnetUrl: magnet,
              rating: m.rating,
              genres: m.genres || [],
              streamType: magnet ? 'torrent' : 'direct',
            });
          }
          break;
        }
      } catch {}
    }
  }

  // 4. Archive.org Worldwide Public Domain Cinema (skip for regional languages without query; filter out game speedruns/junk)
  const shouldQueryArchive = !regionalMovieCats[targetLang] || Boolean(q);
  if (shouldQueryArchive) {
    try {
      const archQuery = q
        ? `${searchTerm} AND mediatype:movies AND -capcut AND -template AND -speedrun AND -longplay`
        : (mediaType === 'anime'
            ? `subject:anime AND mediatype:movies AND -capcut AND -template AND -slow${yearTag ? ` AND year:${yearTag}` : ''}`
            : mediaType === 'series'
              ? `collection:television AND mediatype:movies AND -capcut AND -template${yearTag ? ` AND year:${yearTag}` : ''}`
              : `collection:feature_films AND mediatype:movies AND -capcut AND -template AND -speedrun${yearTag ? ` AND year:${yearTag}` : ''}`);
      const archUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(archQuery)}&fl[]=identifier,title,year,description,language&rows=30&page=${page}&sort[]=downloads+desc&output=json`;
      const archRes = await axios.get(archUrl, { timeout: 6500 });
      const numFound = archRes.data?.response?.numFound || 0;
      totalAvailable += numFound;
      const docs = archRes.data?.response?.docs || [];
      const JUNK_ARCHIVE_RE = /\b(n64|snes|nes|ps1|ps2|ps3|gba|gamecube|speedrun|longplay|playthrough|100%|walkthrough|baldur|zelda|chrono trigger|castlevania|grand theft auto|sex madness|joan avoids|norm macdonald)\b/i;
      for (const d of docs) {
        const docTitle = String(d.title || d.identifier || '');
        if (JUNK_ARCHIVE_RE.test(docTitle)) continue;
        const actualLang = Array.isArray(d.language) ? d.language[0] : (d.language || 'English');
        if (regionalMovieCats[targetLang] && !String(actualLang).toLowerCase().includes(langTag) && !docTitle.toLowerCase().includes(langTag)) continue;
        results.push({
          id: `archive-${d.identifier}`,
          title: docTitle,
          cleanTitle: docTitle,
          year: d.year ? String(d.year) : '',
          language: actualLang,
          industry: mediaType === 'anime' ? 'Anime' : mediaType === 'series' ? 'Web Series' : 'Worldwide',
          mediaType: mediaType === 'all' ? 'movie' : mediaType,
          source: 'Archive.org (Worldwide)',
          studio: 'Archive.org Global',
          quality: 'HD / Direct Stream',
          poster: `https://archive.org/services/img/${d.identifier}`,
          posterUrl: `https://archive.org/services/img/${d.identifier}`,
          pageUrl: `https://archive.org/details/${d.identifier}`,
          downloadUrl: `https://archive.org/download/${d.identifier}`,
          streamType: 'direct-archive',
        });
      }
    } catch {}
  }

  // 4. Regional Web Series & Anime (IsaiDub / MoviesDada / Isaimini) on page 1
  if (page === 1 && (region === 'all' || region === 'regional') && (mediaType === 'all' || mediaType === 'series' || mediaType === 'anime')) {
    try {
      const seriesList = await scrapeIsaiminiCatalog(['All'], mediaType === 'anime' ? 'anime_tamil' : 'tamilseries');
      for (const s of (seriesList || []).slice(0, 20)) {
        const lower = (s.title || '').toLowerCase();
        const detectedType = lower.includes('anime') ? 'anime' : 'series';
        if (mediaType !== 'all' && mediaType !== detectedType) continue;
        results.push({
          id: `reg-${results.length}-${(s.title || '').slice(0, 12)}`,
          title: s.title,
          cleanTitle: s.cleanTitle || s.title,
          year: s.year || String(getLatestSupportedYear()),
          language: langTag || 'Tamil / Multi-Lang',
          industry: detectedType === 'anime' ? 'Anime' : 'Web Series',
          mediaType: detectedType,
          source: s.studio || 'IsaiDub / Regional',
          studio: s.studio || 'Web Series / Anime',
          quality: 'Multi-Language HD',
          poster: s.posterUrl || '',
          posterUrl: s.posterUrl || '',
          pageUrl: s.downloadUrl,
          downloadUrl: s.downloadUrl,
          streamType: 'catalog',
        });
      }
    } catch {}
  }

  res.json({
    success: true,
    query: q,
    mediaType,
    targetLang,
    page,
    count: results.length,
    totalAvailable: Math.max(totalAvailable, results.length),
    hasMore: results.length >= 20,
    results,
  });
});

// ============================================================
// MULTI-LANGUAGE AUDIO TRACKS (ffprobe + ffmpeg track switcher)
// ============================================================
app.get('/api/audio-tracks', (req, res) => {
  const { file } = req.query;
  if (!file) return res.json({ success: true, tracks: [] });
  const safePath = path.resolve(ROOT_DIR, String(file).replace(/^.*downloads[\\/]/, ''));
  if (!safePath.startsWith(ROOT_DIR) || !fs.existsSync(safePath)) {
    return res.json({ success: true, tracks: [] });
  }
  ffmpeg.ffprobe(safePath, (err, meta) => {
    if (err || !meta?.streams) return res.json({ success: true, tracks: [] });
    const audioStreams = meta.streams
      .filter(s => s.codec_type === 'audio')
      .map((s, idx) => ({
        index: idx,
        streamIndex: s.index,
        language: s.tags?.language || `track-${idx + 1}`,
        title: s.tags?.title || (s.tags?.language ? s.tags.language.toUpperCase() : `Audio ${idx + 1}`),
        codec: s.codec_name || '',
        channels: s.channels || 2,
      }));
    res.json({ success: true, tracks: audioStreams });
  });
});

app.get('/api/stream-with-audio', (req, res) => {
  const { file, track = '0' } = req.query;
  if (!file) return res.status(400).send('file required');
  const safePath = path.resolve(ROOT_DIR, String(file).replace(/^.*downloads[\\/]/, ''));
  if (!safePath.startsWith(ROOT_DIR) || !fs.existsSync(safePath)) {
    return res.status(404).send('File not found');
  }
  res.setHeader('Content-Type', 'video/mp4');
  ffmpeg(safePath)
    .outputOptions([
      '-map 0:v:0',
      `-map 0:a:${parseInt(track, 10) || 0}`,
      '-c:v copy',
      '-c:a aac',
      '-movflags frag_keyframe+empty_moov',
    ])
    .format('mp4')
    .on('error', () => {})
    .pipe(res, { end: true });
});

// ============================================================
// PHASE 2–4 ADDITIVE APIs: PRESETS, COLLECTIONS, META, STUDIO, SETTINGS, HEALTH
// ============================================================

// Library Move & Duplicate Detector
app.post('/api/files/move', (req, res) => {
  const { filePath, targetFolder = '' } = req.body;
  if (!filePath) return res.status(400).json({ error: 'filePath required' });
  try {
    const safeDir = path.resolve(ROOT_DIR, targetFolder.replace(/\.\./g, ''));
    if (!fs.existsSync(safeDir)) fs.mkdirSync(safeDir, { recursive: true });
    const dest = path.join(safeDir, path.basename(filePath));
    fs.renameSync(filePath, dest);
    res.json({ success: true, newPath: dest });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/files/duplicates', (req, res) => {
  const flat = [];
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.type === 'file') flat.push(n);
      else if (n.children) walk(n.children);
    }
  };
  walk(getFilesRecursive(ROOT_DIR));
  const bySize = {};
  flat.forEach(f => {
    if ((f.size || 0) < 1024 * 1024) return;
    const k = String(f.size);
    (bySize[k] ||= []).push(f);
  });
  const groups = Object.values(bySize).filter(g => g.length > 1);
  res.json({ success: true, groups });
});

// Item 2: Server-Enforced Downloader Controls (Settings, Retry, Persistent Scheduler)
app.get('/api/download-settings', (req, res) => {
  res.json({ success: true, settings: { ...downloadRuntimeSettings } });
});

app.post('/api/download-settings', async (req, res) => {
  const { maxConcurrent, speedLimit } = req.body || {};
  if (maxConcurrent !== undefined) {
    downloadRuntimeSettings.maxConcurrent = Math.max(1, Math.min(3, parseInt(maxConcurrent, 10) || 1));
  }
  if (speedLimit !== undefined) {
    downloadRuntimeSettings.speedLimit = String(speedLimit || '').trim();
    const limitBps = parseSpeedLimitBytes(downloadRuntimeSettings.speedLimit);
    if (torrentClient && typeof torrentClient.throttleDownload === 'function') {
      try { torrentClient.throttleDownload(limitBps > 0 ? limitBps : -1); } catch {}
    }
  }
  if (db) {
    try {
      await db.run(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('download_runtime', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`,
        [JSON.stringify(downloadRuntimeSettings)]
      );
    } catch {}
  }
  res.json({ success: true, settings: { ...downloadRuntimeSettings } });
});

app.post('/api/download-retry', async (req, res) => {
  if (!currentDownload || !['error', 'paused'].includes(currentDownload.status)) {
    return res.status(400).json({ error: 'No failed or paused download to retry.' });
  }
  try {
    const targetUrl = currentDownload.requestedUrl || currentDownload.sourceUrl;
    const mode = currentDownload.downloadMode || 'video';
    await startManagedDownload(targetUrl, { resume: true, item: currentDownload.selectedItem || null, downloadMode: mode });
    res.json({ success: true, message: 'Retrying download...', download: serializeDownload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/download-schedule', async (req, res) => {
  if (!db) return res.json({ success: true, items: [] });
  try {
    const items = await db.all('SELECT * FROM scheduled_downloads ORDER BY run_at ASC, id DESC LIMIT 50');
    res.json({ success: true, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/download-schedule', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  const { url, title = '', downloadMode = 'video', runAt } = req.body || {};
  if (!url || !runAt) return res.status(400).json({ error: 'url and runAt are required' });
  try {
    const r = await db.run(
      `INSERT INTO scheduled_downloads (url, title, download_mode, run_at, status) VALUES (?, ?, ?, ?, 'scheduled')`,
      [String(url).trim(), title || String(url).trim(), downloadMode, String(runAt)]
    );
    const items = await db.all('SELECT * FROM scheduled_downloads ORDER BY run_at ASC, id DESC LIMIT 50');
    broadcastProgress({ type: 'schedule_update', message: `⏰ Scheduled download for ${runAt}` });
    res.json({ success: true, id: r.lastID, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/download-schedule/:id', async (req, res) => {
  if (!db) return res.status(500).json({ error: 'DB not ready' });
  try {
    await db.run('DELETE FROM scheduled_downloads WHERE id = ?', [req.params.id]);
    const items = await db.all('SELECT * FROM scheduled_downloads ORDER BY run_at ASC, id DESC LIMIT 50');
    res.json({ success: true, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function processScheduledDownloads() {
  if (!db) return;
  const isBusy = currentDownload && ['preparing', 'downloading', 'stopping'].includes(currentDownload.status);
  if (isBusy) return;
  try {
    const nowIso = new Date().toISOString();
    const due = await db.get(
      `SELECT * FROM scheduled_downloads WHERE status = 'scheduled' AND run_at <= ? ORDER BY run_at ASC LIMIT 1`,
      [nowIso]
    );
    if (!due) return;
    await db.run(`UPDATE scheduled_downloads SET status = 'starting' WHERE id = ?`, [due.id]);
    broadcastProgress({ type: 'schedule_update', message: `⏰ Starting scheduled download: ${due.title || due.url}` });
    try {
      await db.run(`UPDATE scheduled_downloads SET status = 'running' WHERE id = ?`, [due.id]);
      await startManagedDownload(due.url, { downloadMode: due.download_mode || 'video' });
    } catch (err) {
      await db.run(`UPDATE scheduled_downloads SET status = 'failed', error = ? WHERE id = ?`, [err.message, due.id]);
      broadcastProgress({ type: 'schedule_update', message: `❌ Scheduled download failed: ${err.message}` });
    }
  } catch {}
}

// Modular route registrations (extracted into server/routes/)
registerUserDataRoutes(app, { getDb: () => db, getWebsiteConfig, rootDir: ROOT_DIR });
registerStudioAdvancedRoutes(app, { ffmpeg, makeOutput, broadcastProgress });
registerMoodRoutes(app, { getDb: () => db });
registerRemoteRoutes(app, { getDb: () => db, port: PORT });
registerWatchPartyRoutes(app, { port: PORT });

app.get('/', (req, res) => {
  if (process.env.CLOUD_MODE === 'true') {
    return res.json({ ok: true, service: 'CineVault Media Studio API', status: 'online' });
  }
  res.redirect('http://127.0.0.1:8080');
});

const serverInstance = app.listen(PORT, '0.0.0.0', () => {
  console.log(`🎬 Media Studio API running on http://localhost:${PORT}`);
  attachWatchPartyWebSocket(serverInstance);
  // Background auto-heal of source domains on startup + every 6 hours
  setTimeout(() => {
    autoHealWebsiteSources(true).catch(() => {});
  }, 3000);
  setInterval(() => {
    autoHealWebsiteSources(true).catch(() => {});
  }, 6 * 60 * 60 * 1000);
  // Restore persisted download runtime settings & run persistent scheduler every 15s
  setTimeout(async () => {
    try {
      if (db) {
        const row = await db.get(`SELECT value FROM app_settings WHERE key = 'download_runtime'`);
        if (row?.value) Object.assign(downloadRuntimeSettings, JSON.parse(row.value));
      }
    } catch {}
    processScheduledDownloads();
  }, 2000);
  setInterval(() => { processScheduledDownloads(); }, 15000);
});
serverInstance.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`\n⚠️  Port ${PORT} is already in use. Media Studio API is ALREADY ACTIVE on http://localhost:${PORT}.\n`);
  } else {
    console.error('Server Listen Error:', err.message);
  }
});
