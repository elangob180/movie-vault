import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testTransporter() {
  const url = 'https://isaidub.ceo/movie/transporter-duology-tamil-dubbed-collections/';
  console.log(`Fetching: ${url}`);
  const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT } });
  const $ = cheerio.load(res.data);

  console.log('Title:', $('title').text().trim());

  const subMovieLinks = [];
  $('a').each((_, el) => {
    const href = $(el).attr('href');
    const text = $(el).text().trim();
    if (href && (href.includes('/movie/') || href.includes('.html')) && !/home|dmca|contact|telegram|privacy|terms/i.test(text)) {
      const fullHref = href.startsWith('http') ? href : new URL(href, url).href;
      if (!subMovieLinks.some(x => x.href === fullHref) && fullHref !== url) {
        subMovieLinks.push({ title: text, href: fullHref });
      }
    }
  });

  console.log('Sub movies found:', subMovieLinks);

  for (const sub of subMovieLinks) {
    console.log(`\nFetching sub movie: ${sub.title} (${sub.href})`);
    const subRes = await axios.get(sub.href, { headers: { 'User-Agent': USER_AGENT } });
    const $sub = cheerio.load(subRes.data);
    
    // Check links inside sub movie page
    $sub('a').each((_, el) => {
      const h = $sub(el).attr('href');
      const txt = $sub(el).text().trim();
      if (h && (h.includes('/file/') || h.includes('/movie/') || h.includes('/download.php') || h.includes('.html')) && !/home|dmca|contact|telegram/i.test(txt)) {
        console.log(`  File/Quality link: [${txt}] -> ${h}`);
      }
    });
  }
}

testTransporter();
