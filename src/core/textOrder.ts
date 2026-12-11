// Sorting text the way Array.prototype.sort() does with no compare function (by UTF-16 code unit), said out loud: ids, keys, ISO days
// and months, where the order must be the same on every phone and in every language (localeCompare would follow the phone's language).
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
