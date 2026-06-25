/**
 * Pricing Service — calculates trip fare
 * 
 * Formula: max(baseFare + distanceKm * perKmRate, minimumFare)
 * 
 * Trade-off note: This uses straight-line (Haversine) distance estimation.
 * For production, integrate Google Maps / OSRM for road distance.
 */

import { config } from '../config/env';

const EARTH_RADIUS_KM = 6371;

/**
 * Calculate distance between two coordinates using Haversine formula
 */
export function haversineDistance(
  lat1: number, lng1: number,
  lat2: number, lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

/**
 * Estimate trip duration in minutes (average speed 30 km/h in city)
 */
export function estimateDuration(distanceKm: number): number {
  const AVERAGE_SPEED_KMH = 30;
  return Math.ceil((distanceKm / AVERAGE_SPEED_KMH) * 60);
}

/**
 * Calculate fare based on distance
 */
export function calculateFare(distanceKm: number): number {
  const { baseFare, perKmRate, minimumFare } = config.pricing;
  const calculatedFare = baseFare + (distanceKm * perKmRate);
  return Math.max(calculatedFare, minimumFare);
}
