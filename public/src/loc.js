// Location: real GPS, or a simulated position in demo mode so desktop testers can confirm drops.
import { settings } from './settings.js';

export function realPosition(timeout = 8000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 10000 }
    );
  });
}

/** Current location for the app. `bins` is needed to place the demo position. */
export async function currentLocation(bins) {
  if (!settings.get('demo')) return realPosition();
  const id = settings.get('demoBin');
  if (id === 'far') return { lat: 23.1, lng: 76.9, accuracy: 5, simulated: true };
  const b = bins.find((x) => x.id === id) || bins[0];
  return { lat: b.lat + 0.00004, lng: b.lng + 0.00004, accuracy: 5, simulated: true };
}
