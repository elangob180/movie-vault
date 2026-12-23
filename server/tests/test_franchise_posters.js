import axios from 'axios';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testFranchisePosters() {
  const items = [
    { title: 'Indiana Jones', slug: 'Indiana_Jones_(franchise)' },
    { title: 'The Mummy', slug: 'The_Mummy_(franchise)' },
    { title: 'Toy Story', slug: 'Toy_Story_(franchise)' },
    { title: 'Muppets', slug: 'The_Muppets' },
  ];

  for (const item of items) {
    try {
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(item.slug)}`;
      const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
      console.log(`${item.title} (${item.slug}) => ${res.data?.thumbnail?.source}`);
    } catch (e) {
      console.log(`${item.title} (${item.slug}) => ERROR: ${e.message}`);
    }
  }
}

testFranchisePosters();
