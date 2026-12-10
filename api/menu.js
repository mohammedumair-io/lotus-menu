// api/menu.js  (Vercel serverless function for lotus-menu)
// Returns OrderRestro's menu so you can read the real menuItemId values.
// !! The MENU_PATH below is a GUESS. Confirm it in nodedr-restaurant-pos/docs/integrations-api.md
//    (run: grep -n -i "menu" docs/integrations-api.md) and fix it if different.
const MENU_PATH = (branchId) => `/api/v1/integrations/locations/${branchId}/menu`;

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const base = (process.env.ORDERRESTRO_URL || '').replace(/\/+$/, '');
  const apiKey = process.env.ORDERRESTRO_API_KEY;
  const branchId = process.env.ORDERRESTRO_BRANCH_ID;
  if (!base || !apiKey || !branchId) {
    return res.status(500).json({ error: 'Server is not configured' });
  }

  try {
    const r = await fetch(base + MENU_PATH(branchId), {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const text = await r.text();
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.setHeader('Content-Type', r.headers.get('content-type') || 'application/json');
    return res.status(r.ok ? 200 : 502).send(text);
  } catch (e) {
    return res.status(502).json({ error: 'Cannot reach the restaurant system' });
  }
};
