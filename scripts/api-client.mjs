import { createHmac, randomUUID } from 'node:crypto';

export const baseUrl = process.env.API_URL ?? 'http://127.0.0.1:3000';

export async function request(method, path, body, token, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...headers,
      ...(body === undefined ? null : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : null),
    },
    ...(body === undefined
      ? null
      : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, body: await response.json() };
}

export function expectStatus(response, status = 200) {
  if (response.status !== status) {
    throw new Error(
      `Expected HTTP ${status}, received ${response.status}: ${JSON.stringify(response.body?.error ?? {})}`,
    );
  }
  return response.body;
}

export async function createPaidOrder(customer, restaurant, dropoff) {
  const order = expectStatus(
    await request(
      'POST',
      '/api/orders',
      {
        restaurant_id: restaurant.id,
        items: [{ name: 'Simulator meal', qty: 1, price: 15_000 }],
        dropoff,
      },
      customer.token,
      { 'Idempotency-Key': randomUUID() },
    ),
    201,
  );
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error('PAYMENT_WEBHOOK_SECRET is missing');
  }
  const raw = JSON.stringify({
    id: randomUUID(),
    type: 'payment.succeeded',
    data: { order_id: order.id, amount: order.total },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  expectStatus(
    await request('POST', '/api/payments/webhook', raw, undefined, {
      'X-Signature': `t=${timestamp},v1=${digest}`,
    }),
  );
  return order;
}

export function updateStatus(orderId, actor, status) {
  return request('POST', `/api/orders/${orderId}/status`, { status }, actor.token);
}

export function updateLocation(rider, location) {
  return request('POST', `/api/riders/${rider.id}/location`, location, rider.token);
}

export function getOffers(rider) {
  return request('GET', `/api/riders/${rider.id}/offers`, undefined, rider.token);
}

export function accept(rider, offerId) {
  return request(
    'POST',
    `/api/riders/${rider.id}/offers/${offerId}/accept`,
    undefined,
    rider.token,
  );
}
