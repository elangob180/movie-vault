import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36';

async function fetchPosterViaYahooWebSearch(title, year, industry) {
  try {
    const langMap = { Kollywood:'Tamil', Bollywood:'Hindi', Tollywood:'Telugu', Mollywood:'Malayalam' };
    const lang = langMap[industry] || '';
    const q = `${title} ${year ? `(${year})` : ''} ${lang} movie poster`;
    const searchUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(q)}`;
    console.log('Yahoo Search URL:', searchUrl);
    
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

    const retailDomains = [
      'lowes.com', 'amazon.', 'ebay.', 'walmart.', 'shutterstock.', 
      'alibaba.', 'aliexpress.', 'target.com', 'homedepot.', 'etsy.', 
      'pinterest.', 'dreamstime.', 'istockphoto.', 'vector', 'clipart'
    ];

    $('img').each((i, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src');
      if (src && src.startsWith('http')) {
        const lowerSrc = src.toLowerCase();
        const isYahooIcon = lowerSrc.includes('yimg.com/pb') || 
                            lowerSrc.includes('yimg.com/rz') || 
                            lowerSrc.includes('favicon') || 
                            lowerSrc.includes('search_favicon') || 
                            lowerSrc.includes('default');
        const isSpam = retailDomains.some(domain => lowerSrc.includes(domain));
        if (!isYahooIcon && !isSpam) {
          imgs.push(src);
        }
      }
    });
    console.log('Found Yahoo images:', imgs);
    return imgs[0] || null;
  } catch (err) {
    console.error('Yahoo search failed:', err.message);
  }
  return null;
}

async function test() {
  const p1 = await fetchPosterViaYahooWebSearch('Euphoria', '2026', 'Kollywood');
  console.log('Yahoo Result for Euphoria:', p1);

  const p2 = await fetchPosterViaYahooWebSearch('Rajathandhiram', '2026', 'Kollywood');
  console.log('Yahoo Result for Rajathandhiram:', p2);
}

test();
