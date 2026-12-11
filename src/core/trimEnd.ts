// Cutting characters off the end of a text without a regex like /x+$/, which SonarJS flags: such a regex is tried from every position,
// so a long run of the character that is not at the end costs time that grows with the square of its length.

/** The text without any of `chars` at its end: trimTrailing('a//', '/') is 'a'. */
export function trimTrailing(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}
