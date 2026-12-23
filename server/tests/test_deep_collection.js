import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function deepScrapeCollection(url) {
  try {
    console.log(`Deep scraping collection: ${url}`);
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 10000 });
    const $ = cheerio.load(res.data);
    const collectionTitle = $('title').text().trim();

    // Level 1: Find sub-movie pages
    const subMovies = [];
    $('a').each((_, el) => {
      const href = $(el).attr('href');
      const text = $(el).text().trim();
      if (href && (href.includes('/movie/') || href.includes('.html')) && !/home|dmca|contact|telegram|privacy|terms/i.test(text)) {
        const fullHref = href.startsWith('http') ? href : new URL(href, url).href;
        if (!subMovies.some(x => x.href === fullHref) && fullHref !== url) {
          subMovies.push({ title: text, href: fullHref });
        }
      }
    });

    console.log(`Found ${subMovies.length} sub-movies in collection.`);

    const moviesData = [];
    const allFiles = [];

    // Level 2: For each sub-movie, find quality folders or direct files
    for (const sub of subMovies) {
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
          // Check if q.href is a quality folder or a direct file page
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
            // Level 3: Fetch quality page to get the file download links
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
                    filename: ftxt,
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

    return { collectionTitle, movies: moviesData, files: allFiles };
  } catch (err) {
    console.error('Error:', err.message);
    return null;
  }
}

async function run() {
  const res = await deepScrapeCollection('https://isaidub.ceo/movie/transporter-duology-tamil-dubbed-collections/');
  console.log('\n--- Deep Scraped Collection Results ---');
  console.log('Collection Title:', res.collectionTitle);
  console.log('Movies count:', res.movies.length);
  console.log('Total files resolved:', res.files.length);
  console.log('Files:', JSON.stringify(res.files, null, 2));
}

run();
