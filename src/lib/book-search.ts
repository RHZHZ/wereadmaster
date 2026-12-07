import type { LocalBook } from "./local-reader-types";
import type { ShelfEntry } from "./types";

export type BookSearchResult =
  | { source: "local"; book: LocalBook }
  | { source: "shelf"; book: ShelfEntry };

export const BOOK_SEARCH_LIMIT = 50;

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

export function createBookSearchIndex(localBooks: readonly LocalBook[], shelf: readonly ShelfEntry[]) {
  const results: BookSearchResult[] = [
    ...localBooks.map((book) => ({ source: "local" as const, book })),
    ...shelf.filter((book) => book.type === "book").map((book) => ({ source: "shelf" as const, book })),
  ];
  return results.map((result) => ({
    result,
    title: normalize(result.book.title),
    author: normalize(result.book.author ?? ""),
  }));
}

export function searchBookIndex(index: ReturnType<typeof createBookSearchIndex>, value: string) {
  const query = normalize(value);
  if (!query) return { total: 0, results: [] };
  const words = query.split(" ");
  const matches = index.flatMap(({ result, title, author }) => {
    if (!words.every((word) => title.includes(word) || author.includes(word))) return [];
    const rank = title === query ? 0 : title.startsWith(query) ? 1 : title.includes(query) ? 2 : 3;
    return [{ rank, result }];
  });
  matches.sort((a, b) => a.rank - b.rank);
  return { total: matches.length, results: matches.slice(0, BOOK_SEARCH_LIMIT).map(({ result }) => result) };
}
