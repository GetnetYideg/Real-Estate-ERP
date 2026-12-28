import {
  buildMonthRangeKeys,
  classifyAgingBucket,
  computeAverageDays,
  computeAverageVacancyDays,
  computeCollectionRate,
  computeEconomicOccupancyRate,
  computeNetToOwner,
  computeNoi,
  computeOnTimePaymentRate,
  computePhysicalOccupancyRate,
  computeRenewalRate,
} from './kpi-definitions';

describe('kpi-definitions', () => {
  it('handles division by zero cleanly by returning null (never NaN)', () => {
    expect(computePhysicalOccupancyRate(0, 0, 0)).toBeNull();
    expect(computePhysicalOccupancyRate(0, 2, 2)).toBeNull();
    expect(computeEconomicOccupancyRate(0, 0)).toBeNull();
    expect(computeCollectionRate(0, 0)).toBeNull();
    expect(computeAverageVacancyDays([])).toBeNull();
    expect(computeOnTimePaymentRate(0, 0)).toBeNull();
    expect(computeAverageDays([])).toBeNull();
    expect(computeRenewalRate(0, 0)).toBeNull();
  });

  it('computes hand-verified percentages with BigInt half-up rounding to 2dp', () => {
    // 2 / (6 - 1 maintenance) = 2 / 5 = 40.00%
    expect(computePhysicalOccupancyRate(2, 6, 1)).toBe(40);
    // 1 / 3 = 33.33%
    expect(computeCollectionRate(10000, 30000)).toBe(33.33);
    // 2 / 3 = 66.67%
    expect(computeOnTimePaymentRate(2, 3)).toBe(66.67);
    expect(computeEconomicOccupancyRate(150000, 200000)).toBe(75);
    expect(computeRenewalRate(3, 4)).toBe(75);
    expect(computeAverageVacancyDays([10, 15, 20])).toBe(15);
    expect(computeAverageDays([1, 2, 2])).toBe(1.67);
    expect(computeNoi(200000, 30000)).toBe(170000);
    expect(computeNetToOwner(200000, 30000, 5000, 20000)).toBe(155000);
  });

  it('classifies aging buckets and builds zero-gap month ranges across year boundaries', () => {
    expect(classifyAgingBucket(0)).toBe('current');
    expect(classifyAgingBucket(1)).toBe('days1To30');
    expect(classifyAgingBucket(30)).toBe('days1To30');
    expect(classifyAgingBucket(31)).toBe('days31To60');
    expect(classifyAgingBucket(61)).toBe('days61To90');
    expect(classifyAgingBucket(91)).toBe('days90Plus');

    expect(buildMonthRangeKeys('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
  });
});
