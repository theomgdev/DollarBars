import { describe, expect, it } from 'vitest';
import { axisTimeToBucket, bucketToAxisTime } from './volumeAxis';

describe('ordinal volume-bucket axis mapping', () => {
  it('round-trips a bucket index through the axis coordinate', () => {
    for (const bucket of [1, 2, 57, 220, 10_000]) {
      expect(axisTimeToBucket(bucketToAxisTime(bucket))).toBe(bucket);
    }
  });

  it('spaces consecutive buckets by one uniform stride, so no calendar gap can appear', () => {
    const strides = [1, 2, 3, 4].map((bucket) => bucketToAxisTime(bucket + 1) - bucketToAxisTime(bucket));
    expect(new Set(strides).size).toBe(1);
  });

  it('keeps bucket order strictly increasing on the axis', () => {
    const axisTimes = [1, 5, 9, 120].map(bucketToAxisTime);
    expect(axisTimes).toEqual([...axisTimes].sort((a, b) => a - b));
  });
});
