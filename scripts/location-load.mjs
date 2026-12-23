import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { expectStatus, request, updateLocation } from './api-client.mjs';

const { values } = parseArgs({
  options: {
    riders: { type: 'string', default: '500' },
    seconds: { type: 'string', default: '20' },
  },
});
const count = Number(values.riders),
  seconds = Number(values.seconds);
if (
  !Number.isSafeInteger(count) ||
  count < 1 ||
  count > 1000 ||
  !Number.isSafeInteger(seconds) ||
  seconds < 5
) {
  throw new Error('Use 1–1000 riders and at least five seconds');
}
const near = { lat: 22.5726, lng: 88.3639 };
const { riders } = expectStatus(
  await request('POST', '/api/eval/actors', {
    riders: count,
    restaurants: 0,
    customers: 0,
    near,
    rider_capacity: 2,
  }),
);
const started = Date.now(),
  deadline = started + seconds * 1000;
const latencies = [];
let failures = 0;
await Promise.all(
  riders.map(async (rider, index) => {
    await delay(Math.floor((index * 5000) / count));
    while (Date.now() < deadline) {
      const sent = Date.now();
      try {
        const offset = 0.002 * Math.sin((sent - started) / 5000 + index);
        expectStatus(
          await updateLocation(rider, { lat: near.lat + offset, lng: near.lng - offset }),
        );
        latencies.push(Date.now() - sent);
      } catch {
        failures += 1;
      }
      await delay(Math.max(0, Math.min(5000 - (Date.now() - sent), deadline - Date.now())));
    }
  }),
);
latencies.sort((left, right) => left - right);
process.stdout.write(
  `${JSON.stringify({ riders: count, seconds, updates: latencies.length, failures, updatesPerSecond: latencies.length / seconds, p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null }, null, 2)}\n`,
);
if (failures) {
  process.exitCode = 1;
}
