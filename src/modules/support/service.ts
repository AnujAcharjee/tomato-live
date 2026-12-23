import { z } from '@hono/zod-openapi';
import type { Redis } from 'ioredis';
import type { Actor } from '../../api/auth.ts';
import { getOrder } from '../orders/service.ts';
import type { OrderResponse } from '../orders/schemas.ts';
import { trackingSnapshot } from '../tracking/service.ts';

const toolSchema = z.enum(['get_order_status', 'classify_delay']);
type Tool = z.infer<typeof toolSchema>;
const functionResponse = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(
            z.object({
              functionCall: z
                .object({ name: toolSchema, args: z.object({ order_id: z.uuid() }) })
                .optional(),
            }),
          ),
        }),
      }),
    )
    .min(1),
});

export const supportRequestSchema = z.object({
  order_id: z.uuid(),
  question: z.string().trim().min(1).max(500),
});
const delays = z.enum([
  'PAYMENT_PENDING',
  'RESTAURANT_PREPARATION',
  'WAITING_FOR_RIDER',
  'RIDER_OFFLINE',
  'AWAITING_PICKUP',
  'IN_TRANSIT',
  'DELIVERED',
  'CANCELLED',
]);
export const supportResponseSchema = z.object({
  order_id: z.uuid(),
  status: z.string(),
  delay_reason: delays,
  eta_seconds: z.number().nullable(),
  answer: z.string(),
  tool: z.object({ name: toolSchema, source: z.enum(['gemini', 'local']) }),
});

export async function selectSupportTool(
  question: string,
  orderId: string,
  fetcher: typeof fetch = fetch,
): Promise<{ name: Tool; source: 'gemini' | 'local' }> {
  const fallback = {
    name: /late|delay|why|slow/i.test(question)
      ? ('classify_delay' as const)
      : ('get_order_status' as const),
    source: 'local' as const,
  };
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return fallback;
  }
  const model = process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
  try {
    const response = await fetcher(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: 'Select one read-only tool for the order question. Use only the supplied order_id. Do not infer status or write data. Choose classify_delay for why an order is late, or get_order_status for where it is.',
              },
            ],
          },
          contents: [
            { role: 'user', parts: [{ text: JSON.stringify({ order_id: orderId, question }) }] },
          ],
          tools: [
            {
              functionDeclarations: [
                {
                  name: 'get_order_status',
                  description: 'Read the current order and rider tracking state',
                  parameters: {
                    type: 'OBJECT',
                    properties: { order_id: { type: 'STRING' } },
                    required: ['order_id'],
                  },
                },
                {
                  name: 'classify_delay',
                  description: 'Read the order and classify its current delay reason',
                  parameters: {
                    type: 'OBJECT',
                    properties: { order_id: { type: 'STRING' } },
                    required: ['order_id'],
                  },
                },
              ],
            },
          ],
          toolConfig: {
            functionCallingConfig: {
              mode: 'ANY',
              allowedFunctionNames: ['get_order_status', 'classify_delay'],
            },
          },
          generationConfig: { temperature: 0, maxOutputTokens: 1024 },
        }),
      },
    );
    if (!response.ok) {
      process.stderr.write(`Gemini support unavailable (${response.status})\n`);
      return fallback;
    }
    const parsed = functionResponse.safeParse(await response.json());
    const call = parsed.data?.candidates[0]?.content.parts.find(
      (part) => part.functionCall,
    )?.functionCall;
    if (!call || call.args.order_id !== orderId) {
      return fallback;
    }
    return { name: call.name, source: 'gemini' };
  } catch {
    process.stderr.write('Gemini support request failed\n');
    return fallback;
  }
}

function classify(order: OrderResponse, location: unknown): z.infer<typeof delays> {
  if (order.status === 'DELIVERED') {
    return 'DELIVERED';
  }
  if (order.status === 'CANCELLED') {
    return 'CANCELLED';
  }
  if (order.payment_status !== 'PAID') {
    return 'PAYMENT_PENDING';
  }
  if (order.status === 'PLACED' || order.status === 'ACCEPTED' || order.status === 'PREPARING') {
    return 'RESTAURANT_PREPARATION';
  }
  if (!order.rider_id) {
    return 'WAITING_FOR_RIDER';
  }
  if (!location) {
    return 'RIDER_OFFLINE';
  }
  return order.status === 'READY' ? 'AWAITING_PICKUP' : 'IN_TRANSIT';
}

const detail: Record<z.infer<typeof delays>, string> = {
  PAYMENT_PENDING: 'Payment has not succeeded yet.',
  RESTAURANT_PREPARATION: 'The restaurant is still preparing or accepting the order.',
  WAITING_FOR_RIDER: 'Food is ready and dispatch is looking for a rider.',
  RIDER_OFFLINE: 'The assigned rider has no recent location heartbeat.',
  AWAITING_PICKUP: 'A rider is assigned and pickup is still pending.',
  IN_TRANSIT: 'The assigned rider has picked up the order and is delivering it.',
  DELIVERED: 'The order was delivered.',
  CANCELLED: 'The order was cancelled.',
};

export async function answerSupport(
  redis: Redis,
  actor: Actor,
  input: z.infer<typeof supportRequestSchema>,
) {
  // Check ownership before any provider request, then read authoritative state in the selected tool.
  await getOrder(actor, input.order_id);
  const tool = await selectSupportTool(input.question, input.order_id);
  const order = await getOrder(actor, input.order_id);
  const snapshot = await trackingSnapshot(redis, order);
  const delayReason = classify(order, snapshot.location);
  const eta =
    snapshot.eta_seconds === null
      ? 'A live ETA is currently unavailable.'
      : `Estimated remaining time is ${Math.ceil(snapshot.eta_seconds / 60)} minutes.`;
  const answer =
    tool.name === 'classify_delay'
      ? `${detail[delayReason]} ${eta}`
      : `Order status: ${order.status}. ${detail[delayReason]} ${eta}`;
  return {
    order_id: order.id,
    status: order.status,
    delay_reason: delayReason,
    eta_seconds: snapshot.eta_seconds,
    answer,
    tool,
  };
}
