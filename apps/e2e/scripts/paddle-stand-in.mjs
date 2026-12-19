// Loopback provider for the billing browser project. It stores fictional prices and
// transactions in memory and accepts no payment details or customer data.
import { createServer } from 'node:http';

const prices = new Map();
for (const [plan, interval, cents] of [
  ['BUILDER', 'MONTH', '2900'],
  ['BUILDER', 'YEAR', '29000'],
  ['PRO', 'MONTH', '4900'],
  ['PRO', 'YEAR', '49000'],
]) {
  const id = process.env[`PADDLE_PRICE_${plan}_${interval}`];
  prices.set(id, {
    id,
    status: 'active',
    unit_price: { amount: cents, currency_code: 'USD' },
    billing_cycle: { interval: interval.toLowerCase(), frequency: 1 },
    trial_period: null,
  });
}

const transactions = new Map();

function json(response, status, result) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(result));
}

async function readJson(request) {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return JSON.parse(raw);
}

async function handle(request, response) {
  const price = request.url?.match(/^\/prices\/(pri_[a-z0-9]{26})$/);
  if (request.method === 'GET' && price && prices.has(price[1])) {
    return json(response, 200, { data: prices.get(price[1]) });
  }

  if (request.method === 'POST' && request.url === '/transactions') {
    const selection = await readJson(request);
    const item = selection.items?.[0];
    const accountId = process.env.PADDLE_FIXTURE_ACCOUNT_ID;
    const selected = prices.get(item?.price_id);
    if (selection.collection_mode !== 'automatic' || selection.items?.length !== 1 ||
        item.quantity !== 1 || !selected || selection.custom_data?.account_id !== accountId ||
        Object.keys(selection.custom_data).length !== 1 ||
        Object.keys(selection).some((key) => !['collection_mode', 'items', 'custom_data'].includes(key))) {
      return json(response, 400, { error: { code: 'unexpected_fixture_request' } });
    }

    const id = `txn_${String(transactions.size + 1).padStart(26, '0')}`;
    const data = {
      id,
      status: 'draft',
      custom_data: { account_id: accountId },
      customer_id: null,
      payments: [],
      subscription_id: null,
      discount_id: null,
      currency_code: 'USD',
      collection_mode: 'automatic',
      items: [{ quantity: 1, price: selected }],
      details: { line_items: [{
        price_id: selected.id,
        quantity: 1,
        proration: null,
        unit_totals: { subtotal: selected.unit_price.amount },
      }] },
    };
    transactions.set(id, data);
    return json(response, 201, { data });
  }

  const match = request.url?.match(/^\/transactions\/(txn_[a-z0-9]{26})$/);
  const transaction = match && transactions.get(match[1]);
  if (transaction && request.method === 'GET') {
    return json(response, 200, { data: transaction });
  }
  if (transaction && request.method === 'PATCH') {
    const change = await readJson(request);
    if (change.status !== 'canceled' || Object.keys(change).length !== 1 ||
        transaction.status !== 'draft' || transaction.customer_id !== null || transaction.subscription_id !== null) {
      return json(response, 400, { error: { code: 'unexpected_fixture_request' } });
    }
    transaction.status = 'canceled';
    return json(response, 200, { data: transaction });
  }

  // Test-only controls simulate provider processing and free the fixture between tests.
  const action = request.url?.match(/^\/fixtures\/transactions\/(txn_[a-z0-9]{26})\/(process|cancel)$/);
  if (request.method === 'POST' && action && transactions.has(action[1])) {
    transactions.get(action[1]).status = action[2] === 'process' ? 'paid' : 'canceled';
    return json(response, 200, {});
  }
  return json(response, 404, { error: { code: 'not_found' } });
}

const server = createServer((request, response) => {
  void handle(request, response).catch(() => json(response, 400, { error: { code: 'invalid_fixture_request' } }));
});
server.listen(0, '127.0.0.1', () => {
  console.log(`listening on http://127.0.0.1:${server.address().port}`);
});
