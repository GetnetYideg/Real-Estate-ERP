import { calculatePercentageBps, calculateProratedAmount, roundHalfUpRatio } from './money.util';

describe('money.util', () => {
  it('rounds half up exactly using BigInt arithmetic', () => {
    expect(roundHalfUpRatio(100, 1, 2)).toBe(50);
    expect(roundHalfUpRatio(101, 1, 2)).toBe(51); // 50.5 -> 51
    expect(roundHalfUpRatio(1000, 1, 3)).toBe(333); // 333.33 -> 333
    expect(roundHalfUpRatio(2000, 1, 3)).toBe(667); // 666.66 -> 667
  });

  it('calculates percentage fees from basis points accurately', () => {
    expect(calculatePercentageBps(150000, 500)).toBe(7500); // 5.00% of $1,500.00 = $75.00
    expect(calculatePercentageBps(10001, 500)).toBe(500); // 500.05 -> 500
    expect(calculatePercentageBps(10010, 500)).toBe(501); // 500.5 -> 501
  });

  it('calculates prorated rent including leap-year February', () => {
    // 14 of 28 days in non-leap Feb = 50%
    expect(calculateProratedAmount(140000, 14, 28)).toBe(70000);
    // 15 of 29 days in leap Feb: 150000 * 15 / 29 = 77586.206... -> 77586
    expect(calculateProratedAmount(150000, 15, 29)).toBe(77586);
    // 10 of 31 days: 185000 * 10 / 31 = 59677.419... -> 59677
    expect(calculateProratedAmount(185000, 10, 31)).toBe(59677);
  });
});
