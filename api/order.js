// api/order.js  (Vercel serverless function for lotus-menu)
// Forwards checkout to OrderRestro. The API key never reaches the browser.
const { randomUUID } = require('crypto');

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const base = (process.env.ORDERRESTRO_URL || '').replace(/\/+$/, '');
  const apiKey = process.env.ORDERRESTRO_API_KEY;
  const branchId = process.env.ORDERRESTRO_BRANCH_ID;
  if (!base || !apiKey || !branchId) {
    return res.status(500).json({ error: 'Server is not configured' });
  }

  const b = req.body && typeof req.body === 'object' ? req.body : {};

  // ---- validate ----
  const customerName = String(b.customerName || '').trim().slice(0, 100);
  const customerPhone = String(b.customerPhone || '').trim();
  if (!customerName) return res.status(400).json({ error: 'Name is required' });
  if (customerPhone.length < 6 || customerPhone.length > 20) {
    return res.status(400).json({ error: 'Phone must be 6 to 20 characters' });
  }
  if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 50) {
    return res.status(400).json({ error: 'Cart is empty' });
  }

  const items = [];
  for (const it of b.items) {
    const qty = Number(it && it.quantity);
    if (!it || typeof it.menuItemId !== 'string' || !it.menuItemId) {
      return res.status(400).json({ error: 'Invalid menuItemId' });
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
      return res.status(400).json({ error: 'Invalid quantity' });
    }
    const line = { menuItemId: it.menuItemId, quantity: qty };
    if (Array.isArray(it.modifierIds) && it.modifierIds.length) line.modifierIds = it.modifierIds;
    if (it.kitchenNote) line.kitchenNote = String(it.kitchenNote).slice(0, 200);
    items.push(line);
  }

  // OrderRestro integration orders accept TAKEAWAY or DELIVERY;
  // attach table number and guest note to items[0].kitchenNote.
  const table = b.table ? `Table ${String(b.table).slice(0, 10)}` : '';
  const extra = b.notes ? String(b.notes).trim() : '';
  const orderNote = [table, extra].filter(Boolean).join(' | ');
  if (orderNote) {
    items[0].kitchenNote = [orderNote, items[0].kitchenNote]
      .filter(Boolean)
      .join(' | ')
      .slice(0, 200);
  }

  // Omit `delivery` for TAKEAWAY (sending `delivery: null` fails validation).
  const payload = {
    type: 'TAKEAWAY',
    customerName,
    customerPhone,
    items,
  };

  // Same key on retry = no duplicate order.
  const idemKey = ID_RE.test(String(b.idempotencyKey || '')) ? b.idempotencyKey : randomUUID();

  // ---- forward ----
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(`${base}/api/v1/integrations/locations/${branchId}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });

    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }

    if (!r.ok) {
      console.error('OrderRestro error', r.status, text.slice(0, 1000));
      const extraDetails = data && (data.issues || data.errors || data.details);
      const detailText = extraDetails
        ? `${data.message || data.error || 'Validation failed'}: ${JSON.stringify(extraDetails).slice(0, 300)}`
        : (data && (data.message || data.error)) || text.slice(0, 300);
      return res.status(r.status >= 500 ? 502 : r.status).json({
        error: 'Order was not accepted',
        upstreamStatus: r.status,
        details: { ...(data && typeof data === 'object' ? data : {}), message: detailText },
      });
    }
    return res.status(200).json({ ok: true, idempotencyKey: idemKey, order: data });
  } catch (e) {
    console.error('Proxy failure', e);
    return res.status(502).json({
      error: 'Cannot reach the restaurant system. Please order at the counter.',
    });
  } finally {
    clearTimeout(timer);
  }
};
