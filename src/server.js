'use strict';

// Accepts gift orders and combines catalog, pricing and delivery data.
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const PORT = Number(process.env.PORT || 8080);
const CATALOG_URL = requiredUrl('CATALOG_URL');
const PRICING_URL = requiredUrl('PRICING_URL');
const DELIVERY_URL = requiredUrl('DELIVERY_URL');

const UPSTREAM_TIMEOUT_MS = 3000;
const MAX_BODY_BYTES = 10_000;

const orders = new Map(); // in memory only: lost on restart

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requiredUrl(name) {
  const value = process.env[name];
  if (!value || !URL.canParse(value)) {
    console.error(`${name} must be set to a URL, e.g. http://host:port`);
    process.exit(1);
  }
  return value.replace(/\/+$/, '');
}

async function callUpstream(url, options = {}) {
  let response;
  let body;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    body = await response.json();
  } catch (error) {
    console.error(`upstream call failed: ${url}: ${error.cause?.message || error.message}`);
    throw new HttpError(502, 'upstream service unavailable');
  }
  if (response.ok) return body;
  // A 4xx from upstream means the customer's input was wrong.
  if (response.status < 500) throw new HttpError(response.status, body.error);
  throw new HttpError(502, 'upstream service failed');
}

async function createOrder(input) {
  const { giftId, quantity = 1, wrapping = 'none', country } = input ?? {};
  if (typeof giftId !== 'string' || !giftId) throw new HttpError(400, 'giftId is required');
  if (typeof country !== 'string' || !country) throw new HttpError(400, 'country is required');

  const gift = await callUpstream(`${CATALOG_URL}/gifts/${encodeURIComponent(giftId)}`);
  const [price, delivery] = await Promise.all([
    callUpstream(`${PRICING_URL}/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceCents: gift.priceCents, quantity, wrapping }),
    }),
    callUpstream(`${DELIVERY_URL}/estimate?country=${encodeURIComponent(country)}`),
  ]);

  const order = {
    id: randomUUID(),
    gift: gift.name,
    quantity,
    wrapping,
    price,
    delivery,
    totalCents: price.totalCents + delivery.costCents,
  };
  orders.set(order.id, order);
  return order;
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'body must be valid JSON');
  }
}

async function route(req) {
  const path = req.url.split('?')[0];
  if (req.method === 'GET' && path === '/health') return [200, { status: 'ok' }];
  if (req.method === 'POST' && path === '/orders') return [201, await createOrder(await readJson(req))];
  if (req.method === 'GET' && path.startsWith('/orders/')) {
    const order = orders.get(path.slice('/orders/'.length));
    if (order) return [200, order];
    throw new HttpError(404, 'order not found');
  }
  throw new HttpError(404, 'not found');
}

const server = http.createServer(async (req, res) => {
  let status;
  let payload;
  try {
    [status, payload] = await route(req);
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    status = error instanceof HttpError ? error.status : 500;
    payload = { error: error instanceof HttpError ? error.message : 'internal error' };
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
});

server.listen(PORT, '0.0.0.0', () => console.log(`order-service listening on port ${PORT}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
  });
}
