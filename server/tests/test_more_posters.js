import axios from 'axios';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testMore() {
  const slugs = [
    'Indiana_Jones_(film_series)',
    'Raiders_of_the_Lost_Ark',
    'Toy_Story_(film)',
    'The_Muppets_(film)',
    'Species_(film)'
  ];

  for (const slug of slugs) {
    try {
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(slug)}`;
      const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
      console.log(`${slug} => ${res.data?.thumbnail?.source}`);
    } catch (e) {
      console.log(`${slug} => ERROR: ${e.message}`);
    }
  }
}

testMore();
