import { describe, expect, it } from "vitest";
import { createBookSearchIndex, searchBookIndex } from "./book-search";
import type { LocalBook } from "./local-reader-types";
import type { ShelfEntry } from "./types";

const localBook = (id: string, title: string, author?: string): LocalBook => ({
  id, source: "local", title, author, format: "epub", fileHash: `${id}-hash`, fileSize: 1,
  storagePath: `/books/${id}`, importedAt: "2026-01-01", updatedAt: "2026-01-01",
});
const shelfBook = (id: string, title: string, author?: string): ShelfEntry => ({
  id, type: "book", title, author, isTop: false, isSecret: false,
});

describe("book search", () => {
  it("matches NFKC, case-insensitive title/author queries with title-first ranking", () => {
    const index = createBookSearchIndex([
      localBook("author", "A quiet book", "Ａｌｉｃｅ Smith"),
      localBook("partial", "Quiet mornings"),
      localBook("exact", "Ａｌｉｃｅ"),
    ], []);
    expect(searchBookIndex(index, "alice").results.map(({ book }) => book.id)).toEqual(["exact", "author"]);
    expect(searchBookIndex(index, "quiet morning").results.map(({ book }) => book.id)).toEqual(["partial"]);
  });

  it("preserves same-title books across sources and excludes non-book shelf entries", () => {
    const index = createBookSearchIndex([localBook("same", "三体")], [
      shelfBook("same", "三体"),
      { ...shelfBook("audio", "三体有声书"), type: "album" },
    ]);
    expect(searchBookIndex(index, "三体").results.map(({ source }) => source)).toEqual(["local", "shelf"]);
  });

  it("returns total counts and caps visible rows at 50", () => {
    const books = Array.from({ length: 54 }, (_, id) => localBook(`book-${id}`, `搜索书 ${id}`));
    const result = searchBookIndex(createBookSearchIndex(books, []), "搜索书");
    expect(result.total).toBe(54);
    expect(result.results).toHaveLength(50);
    expect(searchBookIndex(createBookSearchIndex(books, []), " ").results).toHaveLength(0);
  });
});
