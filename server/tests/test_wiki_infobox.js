import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchMetadataViaWikipedia(title) {
  const metadata = {};

  try {
    const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
    const summRes = await axios.get(summaryUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 });
    if (summRes.data?.extract) metadata.overview = summRes.data.extract;
  } catch {}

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
        const tdEl = $(tr).find('td');
        tdEl.find('style, sup, .reference').remove();
        const value = tdEl.text().trim();
        if (!label || !value) return;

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
          if (minMatch) metadata.duration = `${minMatch[1]} min`;
          else metadata.duration = cleanVal(value);
        }
        if ((label.includes('starring') || label === 'cast') && !metadata.cast) {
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

      if (metadata.duration || metadata.cast || metadata.genre) break;
    } catch {}
  }

  return Object.keys(metadata).length > 0 ? metadata : null;
}

async function test() {
  const titles = ['Jana Nayagan', 'Anbe Diana', 'Drishyam 3'];
  for (const t of titles) {
    console.log(`\n=== ${t} ===`);
    const result = await fetchMetadataViaWikipedia(t);
    if (result) {
      console.log('  Duration:', result.duration);
      console.log('  Cast:', result.cast);
      console.log('  Genre:', result.genre);
      console.log('  Release:', result.releaseDate);
      console.log('  Language:', result.language);
      console.log('  Overview:', result.overview?.slice(0, 100) + '...');
    } else {
      console.log('  No data found');
    }
  }
}

test();
