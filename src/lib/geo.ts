/**
 * Geo helpers: haversine distance, city centroids (derived from restaurant data),
 * and delivery ETA computation (prep time + distance-based travel).
 */

import restaurants from "../../dataset/restaurants.json";

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

const centroids: Record<string, { lat: number; lng: number }> = {};
(function computeCentroids() {
  const acc: Record<string, { lat: number; lng: number; n: number }> = {};
  for (const r of restaurants as any[]) {
    const c = (acc[r.city] ??= { lat: 0, lng: 0, n: 0 });
    c.lat += r.lat;
    c.lng += r.lng;
    c.n++;
  }
  for (const [city, c] of Object.entries(acc)) {
    centroids[city] = { lat: c.lat / c.n, lng: c.lng / c.n };
  }
})();

export const CITY_CENTROIDS = centroids;

export function cityCentroid(city: string): { lat: number; lng: number } {
  return centroids[city] ?? { lat: 12.97, lng: 77.59 };
}

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Average city delivery speed ~ 22 km/h in traffic → ~2.7 min per km. */
export function travelMinutes(distKm: number): number {
  return Math.max(8, Math.min(75, Math.ceil(distKm * 2.7)));
}

export function etaMinutes(
  userLoc: { lat: number; lng: number },
  restLoc: { lat: number; lng: number },
  maxPrepMinutes: number,
): { travel: number; eta: number } {
  const dist = haversineKm(userLoc, restLoc);
  const travel = travelMinutes(dist);
  return { travel, eta: maxPrepMinutes + travel };
}
