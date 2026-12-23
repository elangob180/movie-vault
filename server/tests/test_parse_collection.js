import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function parseMovieOrCollection(url) {
  try {
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 10000 });
    const $ = cheerio.load(res.data);
    const title = $('title').text().trim();
    const isCollection = /collection|duology|trilogy|quadrilogy|pentalogy/i.test(url) || /collection|duology|trilogy|quadrilogy|pentalogy/i.test(title);

    console.log(`URL: ${url}`);
    console.log(`Title: ${title}`);
    console.log(`Is Collection: ${isCollection}`);

    if (isCollection) {
      const subMovieLinks = [];
      $('a').each((_, el) => {
        const href = $(el).attr('href');
        const text = $(el).text().trim();
        if (href && (href.includes('/movie/') || href.includes('.html')) && !/home|dmca|contact|telegram/i.test(text)) {
          const fullHref = href.startsWith('http') ? href : new URL(href, url).href;
          if (!subMovieLinks.some(x => x.href === fullHref) && fullHref !== url) {
            subMovieLinks.push({ title: text, href: fullHref });
          }
        }
      });
      console.log(`Found ${subMovieLinks.length} sub-movies in collection:`, subMovieLinks);

      // Inspect sub movies
      const moviesData = [];
      for (const sub of subMovieLinks) {
        try {
          const subRes = await axios.get(sub.href, { headers: { 'User-Agent': USER_AGENT }, timeout: 8000 });
          const $sub = cheerio.load(subRes.data);
          const subFiles = [];
          $sub('a').each((_, el) => {
            const h = $sub(el).attr('href');
            const txt = $sub(el).text().trim();
            if (h && (h.includes('/file/') || h.includes('/movie/') || h.includes('/download.php')) && !/home|dmca|contact/i.test(txt)) {
              const filePageUrl = h.startsWith('http') ? h : new URL(h, sub.href).href;
              const viewPageUrl = filePageUrl.replace('/file/', '/view/');
              subFiles.push({ filename: `${sub.title} - ${txt}`, rawText: txt, filePageUrl, viewPageUrl });
            }
          });
          moviesData.push({ movieTitle: sub.title, movieUrl: sub.href, files: subFiles });
        } catch (e) {
          console.error(`Error inspecting sub movie ${sub.title}:`, e.message);
        }
      }
      return { isCollection: true, collectionTitle: title, movies: moviesData };
    } else {
      // Single movie
      const files = [];
      $('.file-item, .f, div:has(> a)').each((_, el) => {
        const link = $(el).find('a').first();
        const href = link.attr('href') || $(el).attr('href');
        const text = link.text().trim() || $(el).text().trim();
        if (href) {
          const filePageUrl = href.startsWith('http') ? href : new URL(href, url).href;
          const viewPageUrl = filePageUrl.replace('/file/', '/view/');
          files.push({ filename: text, filePageUrl, viewPageUrl });
        }
      });
      return { isCollection: false, files };
    }
  } catch (err) {
    console.error('Error:', err.message);
    return null;
  }
}

async function run() {
  const result = await parseMovieOrCollection('https://isaidub.ceo/movie/batman-triology-tamil-dubbed-collections/');
  console.log('\nParsed Collection Result:', JSON.stringify(result, null, 2));
}

run();
