import axios from 'axios';

async function test() {
  try {
    const q = 'Anbe Diana Tamil movie poster';
    const searchUrl = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
    const res = await axios.get(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      },
      timeout: 5000
    });
    
    console.log('HTML Length:', res.data.length);
    
    // Look for encrypted-tbn0 URLs
    const tbnMatches = res.data.match(/https:\/\/encrypted-tbn[0-9]\.gstatic\.com\/images\?q=tbn:[^"'\\]+/g);
    console.log(`Found ${tbnMatches ? tbnMatches.length : 0} encrypted-tbn matches.`);
    if (tbnMatches) {
      console.log('First 5 matches:', tbnMatches.slice(0, 5));
    }
    
    // Let's also look for standard jpg/png URLs inside the JSON structures
    const imgMatches = res.data.match(/"(https?:\/\/[^"]+\.(?:jpg|jpeg|png))"/gi);
    console.log(`Found ${imgMatches ? imgMatches.length : 0} standard image matches.`);
    if (imgMatches) {
      console.log('First 5 matches:', imgMatches.slice(0, 5));
    }
  } catch (err) {
    console.error('Test failed:', err.message);
  }
}

test();
