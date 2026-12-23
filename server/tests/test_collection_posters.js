import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function cleanCollectionTitle(title) {
  return title
    .replace(/\b(Collections?|Duology|Trilogy|Quadrilogy|Pentalogy|Anthology|Complete|Series)\b/gi, '')
    .replace(/tamil\s+(dubbed\s+)?movies?/gi, '')
    .replace(/dubbed\s+movies?/gi, '')
    .replace(/\(\d{4}\)/g, '')
    .replace(/hdrip|webrip|bluray/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function testCollectionPosters() {
  const collectionTitles = [
    'Transporter Duology Collections',
    'Batman Triology Collections',
    'Transformers Quadrilogy Collections',
    'The Matrix Trilogy Collections',
    'Spider Man Pentalogy Collections',
    'The Mummy Quadrilogy Collections',
    'Species Duology Collections',
    'Home Alone Trilogy Collections',
    'The Lord of the Rings Trilogy Collections'
  ];

  console.log('=== Cleaning Collection Titles & Testing TMDB Poster Search ===\n');

  for (const raw of collectionTitles) {
    const cleaned = cleanCollectionTitle(raw);
    console.log(`Raw: "${raw}"  =>  Cleaned: "${cleaned}"`);

    // Test Bing / Yahoo image search for cleaned title poster
    try {
      const query = `${cleaned} movie poster`;
      const searchUrl = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&first=1`;
      const resp = await axios.get(searchUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
      const m = resp.data.match(/murl&quot;:&quot;(https?:[^&]+)&quot;/i);
      if (m && m[1]) {
        console.log(`  -> Poster Found: ${m[1].slice(0, 70)}...`);
      } else {
        console.log('  -> No poster found');
      }
    } catch (e) {
      console.log(`  -> Error: ${e.message}`);
    }
  }
}

testCollectionPosters();
