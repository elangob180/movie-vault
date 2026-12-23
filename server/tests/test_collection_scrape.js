import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testCollectionScrape(url) {
  try {
    console.log(`\n=== Testing Collection URL: ${url} ===`);
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 8000 });
    const $ = cheerio.load(res.data);
    
    console.log('Title:', $('title').text().trim());

    // Check links on page
    const links = [];
    $('a').each((_, el) => {
      const href = $(el).attr('href');
      const text = $(el).text().trim();
      if (href && text && text.length > 2 && !/home|dmca|contact|disclaimer/i.test(text)) {
        links.push({ text, href });
      }
    });

    console.log(`Found ${links.length} total links.`);
    console.log('Sample links:', links.slice(0, 15));
  } catch (err) {
    console.error('Error:', err.message);
  }
}

async function run() {
  await testCollectionScrape('https://isaidub.ceo/movie/batman-trilogy-tamil-dubbed-movies-collections/');
  await testCollectionScrape('https://www.isaimini18.info/movie/9896/police-police-(2025)-season-1-tamil-webseries.html');
}

run();
