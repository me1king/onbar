export function getFreshRiderLocation({
  verificationStatus,
  status,
  latitude: latitudeValue,
  longitude: longitudeValue,
  updatedAt,
  now = Date.now()
}) {
  if (verificationStatus !== 'Verified' || !['Idle', 'Delivering'].includes(status)) return null;
  if (latitudeValue == null || longitudeValue == null || !updatedAt) return null;

  const updatedAtMs = new Date(updatedAt).getTime();
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (!Number.isFinite(updatedAtMs) || updatedAtMs > now || now - updatedAtMs > 2 * 60 * 1000
    || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;

  return {
    latitude: Math.round(latitude * 10000) / 10000,
    longitude: Math.round(longitude * 10000) / 10000,
    updatedAt: new Date(updatedAtMs).toISOString()
  };
}
