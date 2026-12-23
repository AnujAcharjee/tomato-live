export type Coordinates = { lat: number; lng: number };
export type RouteOrder = { id: string; status: string; pickup: Coordinates; dropoff: Coordinates };

export function distanceKm(from: Coordinates, to: Coordinates) {
  const radians = Math.PI / 180;
  const latitude = (to.lat - from.lat) * radians;
  const longitude = (to.lng - from.lng) * radians;
  const value =
    Math.sin(latitude / 2) ** 2 +
    Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(longitude / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, value)));
}

// Greedily choose the nearest feasible stop, preserving pickup-before-dropoff for every order.
export function planRoute(origin: Coordinates, orders: Array<RouteOrder>) {
  const remaining = orders.flatMap((order) =>
    order.status === 'PICKED_UP'
      ? [{ orderId: order.id, type: 'dropoff' as const, coordinates: order.dropoff }]
      : [
          { orderId: order.id, type: 'pickup' as const, coordinates: order.pickup },
          { orderId: order.id, type: 'dropoff' as const, coordinates: order.dropoff },
        ],
  );
  const picked = new Set(
    orders.flatMap((order) => (order.status === 'PICKED_UP' ? [order.id] : [])),
  );
  const stops = [];
  let current = origin;
  let total = 0;
  while (remaining.length) {
    const eligible = remaining.filter((stop) => stop.type === 'pickup' || picked.has(stop.orderId));
    eligible.sort(
      (left, right) =>
        distanceKm(current, left.coordinates) - distanceKm(current, right.coordinates) ||
        left.orderId.localeCompare(right.orderId),
    );
    const next = eligible[0];
    total += distanceKm(current, next.coordinates);
    current = next.coordinates;
    if (next.type === 'pickup') {
      picked.add(next.orderId);
    }
    remaining.splice(remaining.indexOf(next), 1);
    stops.push({ ...next, distanceKm: total });
  }
  return { stops, total };
}

export function batchDetour(origin: Coordinates, existing: Array<RouteOrder>, order: RouteOrder) {
  if (!existing.length) {
    return null;
  }
  const aligned = existing.every((route) => {
    const ax = route.dropoff.lng - route.pickup.lng,
      ay = route.dropoff.lat - route.pickup.lat;
    const bx = order.dropoff.lng - order.pickup.lng,
      by = order.dropoff.lat - order.pickup.lat;
    const cosine = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
    return (
      distanceKm(route.pickup, order.pickup) <= 0.5 &&
      (cosine >= 0.5 || distanceKm(route.dropoff, order.dropoff) <= 0.5)
    );
  });
  if (!aligned) {
    return null;
  }
  const baseline = planRoute(origin, existing).total;
  const added = planRoute(origin, [...existing, order]).total - baseline;
  return added <= Math.max(2, baseline * 0.5) ? Math.max(0, added) : null;
}
