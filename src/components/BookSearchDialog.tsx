import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, BookOpen, Library, Search, X } from "lucide-react";
import { BOOK_SEARCH_LIMIT, createBookSearchIndex, searchBookIndex, type BookSearchResult } from "../lib/book-search";
import { listLocalBooks } from "../lib/local-reader-api";
import type { LocalBook } from "../lib/local-reader-types";
import type { ShelfEntry } from "../lib/types";
import { AppDialog } from "./AppDialog";

const EMPTY_SHELF: readonly ShelfEntry[] = [];

type LocalSource = { status: "loading" | "error" } | { status: "ready"; books: LocalBook[] };

export function BookSearchDialog({ shelf, onClose, onSelect }: {
  shelf?: readonly ShelfEntry[];
  onClose: () => void;
  onSelect: (result: BookSearchResult) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const requestRef = useRef<Promise<LocalBook[]>>();
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [local, setLocal] = useState<LocalSource>({ status: "loading" });
  useEffect(() => {
    let active = true;
    const request = requestRef.current ??= listLocalBooks();
    void request.then(
      (books) => { if (active) setLocal({ status: "ready", books }); },
      () => { if (active) setLocal({ status: "error" }); },
    );
    return () => { active = false; };
  }, [attempt]);

  const index = useMemo(
    () => createBookSearchIndex(local.status === "ready" ? local.books : [], shelf ?? EMPTY_SHELF),
    [local, shelf],
  );
  const { results, total } = useMemo(() => searchBookIndex(index, query), [index, query]);
  const hasQuery = query.trim().length > 0;
  const resultStatus = !hasQuery ? "" : local.status === "loading"
    ? `正在读取本地图书…${total > 0 ? ` 已找到 ${total} 项微信书架结果。` : ""}`
    : total > BOOK_SEARCH_LIMIT
      ? `找到 ${total} 项，显示前 ${BOOK_SEARCH_LIMIT} 项，可继续缩小范围。`
      : total > 0 ? `找到 ${total} 项`
      : local.status === "error" || !shelf ? "已载入的来源中没有匹配。" : "没有找到匹配的书籍。";

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      if (event.key === "Escape") event.stopPropagation();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target === inputRef.current && event.key === "Enter" && results[0]) {
      event.preventDefault();
      onSelect(results[0]);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(resultsRef.current?.querySelectorAll("button") ?? []);
    const index = buttons.indexOf(target as HTMLButtonElement);
    if (!buttons.length || (index === -1 && target !== inputRef.current)) return;
    event.preventDefault();
    const next = index === -1
      ? buttons[event.key === "ArrowDown" ? 0 : buttons.length - 1]
      : buttons[index + (event.key === "ArrowDown" ? 1 : -1)] ?? inputRef.current;
    next?.focus();
  }

  return (
    <AppDialog open onClose={onClose} className="book-search-dialog" labelledBy="book-search-title"
      describedBy="book-search-help" initialFocusRef={inputRef}>
      <div className="book-search-content" onKeyDown={handleKeys}>
        <header className="book-search-header">
          <h2 id="book-search-title">全局找书</h2>
          <button type="button" className="book-search-close" aria-label="关闭全局找书" onClick={onClose}>
            <X aria-hidden="true" size={20} />
          </button>
        </header>
        <label className="book-search-field">
          <Search aria-hidden="true" size={19} />
          <input ref={inputRef} type="search" aria-label="书名或作者" placeholder="输入书名或作者" value={query}
            autoComplete="off" spellCheck={false} onChange={(event) => {
              setQuery(event.target.value);
              if (resultsRef.current) resultsRef.current.scrollTop = 0;
            }} />
        </label>
        <p id="book-search-help">搜索本地图书和已载入的微信书架；输入不会触发同步。</p>
        {local.status !== "ready" || !shelf ? (
          <div className="book-search-sources">
            {!shelf ? <p role="status">微信书架尚未载入。</p> : null}
            {local.status === "loading" && !hasQuery ? <p role="status">正在读取本地图书…</p> : null}
            {local.status === "error" ? <div className="book-search-recovery">
              <span role="status">本地图书读取失败。</span>
              <button type="button" onClick={() => {
                requestRef.current = undefined;
                setLocal({ status: "loading" });
                setAttempt((current) => current + 1);
                inputRef.current?.focus();
              }}>重试</button>
            </div> : null}
          </div>
        ) : null}
        <p className="book-search-status" role="status">{resultStatus}</p>
        {results.length ? <ul ref={resultsRef} className="book-search-results" aria-label="找书结果">
          {results.map((result) => {
            const { book, source } = result;
            const Icon = source === "local" ? Library : BookOpen;
            return <li key={`${source}:${book.id}`}>
              <button type="button" onClick={() => onSelect(result)}>
                <Icon className="book-search-result-icon" aria-hidden="true" size={19} />
                <span className="book-search-result-copy">
                  <strong>{book.title}</strong>
                  {book.author ? <small>{book.author}</small> : null}
                </span>
                <span className="book-search-badge">{source === "local" ? "本地图书" : "微信书架"}</span>
                <ArrowUpRight className="book-search-result-arrow" aria-hidden="true" size={16} />
              </button>
            </li>;
          })}
        </ul> : null}
        <footer className="book-search-footer">
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 打开</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </footer>
      </div>
    </AppDialog>
  );
}
