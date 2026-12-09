// The parts of Hisaab a person can turn on or off in Settings, Features (version 2.1). Groups, the Overview, Month and Add are always
// there. Kept apart from features.ts so goals.ts can check stored values without importing the rules (no import cycle).
export const FEATURES = ['plan', 'worth', 'goals', 'due', 'udhaar', 'insights'] as const;
// 2.5: goals and the due list are tabs of Plan, on unless turned off. They are kept as "no-goals" / "no-due" when off, so an account that
// chose its parts before 2.5 (and a device on an older version, which keeps names it does not know) still has both.
export const ON_UNLESS_OFF = ['goals', 'due'] as const;
export type Feature = (typeof FEATURES)[number];

export const isFeature = (v: unknown): v is Feature => typeof v === 'string' && (FEATURES as readonly string[]).includes(v);
