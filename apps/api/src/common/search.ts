/**
 * Prisma's `contains` becomes SQL `ILIKE '%' || $1 || '%'`. The value is a bound parameter (no SQL
 * injection), but `%`, `_` and `\` inside it still act as LIKE wildcards / escapes, so a search
 * for "%" would match everyone. Escape them so user input is always matched literally.
 */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => '\\' + ch);
}
