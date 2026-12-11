// "Is it above zero?", for a guard that must also turn away NaN and a missing value: `!isPositive(x)` is true for 0, a negative,
// NaN and undefined alike, where `x <= 0` would let NaN and undefined through.
export const isPositive = (n: number): boolean => n > 0;
export const isZeroOrMore = (n: number): boolean => n >= 0;
