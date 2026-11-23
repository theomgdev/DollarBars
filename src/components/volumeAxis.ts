/**
 * The library's numeric `time` field is interpreted as a UNIX timestamp, which
 * would insert calendar gaps between distant values. Volume buckets are purely
 * ordinal, so we map bucket N onto minute N of a fixed epoch: equal spacing,
 * no invented gaps, and the bucket index is recoverable for crosshair lookups.
 *
 * Kept in its own module (not VolumeChart.tsx) so Vite Fast Refresh only ever
 * sees component exports from that file.
 */
const BUCKET_EPOCH_SECONDS = 0;
const BUCKET_STRIDE_SECONDS = 60;

export function bucketToAxisTime(bucket: number): number {
  return BUCKET_EPOCH_SECONDS + (bucket * BUCKET_STRIDE_SECONDS);
}

export function axisTimeToBucket(axisTime: number): number {
  return Math.round((axisTime - BUCKET_EPOCH_SECONDS) / BUCKET_STRIDE_SECONDS);
}
