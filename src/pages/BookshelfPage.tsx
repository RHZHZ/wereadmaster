import {
  forwardRef,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  startTransition,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject
} from "react";
import {
  AlertCircle,
  BookOpen,
  Copy,
  ExternalLink,
  Compass,
  Headphones,
  LayoutGrid,
  List,
  MoreHorizontal,
  Newspaper,
  RefreshCw,
  Search,
  SearchX,
  X
} from "lucide-react";
import emptyShelf from "../assets/empty-shelf.png";
import { CredentialSetupCard } from "../components/CredentialSetupCard";
import { SkillUpgradeNotice } from "../components/SkillUpgradeNotice";
import { useToast } from "../components/ToastProvider";
import { copyTextToClipboard } from "../lib/clipboard";
import {
  getCommandErrorMessage,
  openBookInWeread,
  patchReadingItemState,
  type BookshelfResponse,
  type CommandErrorInfo
} from "../lib/reading-api";
import type { CredentialStatus, ShelfArchive, ShelfEntry } from "../lib/types";
import {
  ARCHIVE_PREVIEW_LIMIT,
  CATEGORY_PREVIEW_LIMIT,
  filterEntries,
  filterLabels,
  getCategoryEntries,
  getCategoryOptions,
  getUnarchivedBookCount,
  getVisibleArchiveOptions,
  getVisibleCategoryOptions,
  type ShelfFilter
} from "./bookshelf-filter";

type BookshelfPageProps = {
  isActive?: boolean;
  allowSplitPreview?: boolean;
  mobileNavigation?: ReactNode;
  credentialStatus?: CredentialStatus;
  bookshelf?: BookshelfResponse;
  isLoading: boolean;
  isSyncing: boolean;
  error?: CommandErrorInfo;
  onSync: () => void;
  onOpenSettings: () => void;
  onOpenDetail: (entry: ShelfEntry) => void;
  onSearchInDiscovery: (entry: ShelfEntry) => void;
};

type ShelfEntryCardProps = {
  entry: ShelfEntry;
  previewSelected?: boolean;
  onOpenDetail: (entry: ShelfEntry, trigger: HTMLButtonElement) => void;
  onSearchInDiscovery: (entry: ShelfEntry) => void;
  onCopyTitle: (entry: ShelfEntry) => void;
  onSaveCandidate: (entry: ShelfEntry) => void;
};

type ShelfView = "grid" | "list";

const SHELF_VIEWS = [
  { id: "grid", label: "网格", icon: LayoutGrid },
  { id: "list", label: "列表", icon: List }
] as const;

const BOOKSHELF_INITIAL_VISIBLE_COUNT = 96;
const BOOKSHELF_VISIBLE_COUNT_STEP = 96;
const BOOKSHELF_LOAD_MORE_THRESHOLD = 120;

const SHELF_PREVIEW_QUERY = "(min-width: 1220px)";

export function BookshelfPage({
  isActive = true,
  allowSplitPreview = true,
  mobileNavigation,
  credentialStatus,
  bookshelf,
  isLoading,
  isSyncing,
  error,
  onSync,
  onOpenSettings,
  onOpenDetail,
  onSearchInDiscovery
}: BookshelfPageProps) {
  const [filter, setFilter] = useState<ShelfFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [archiveFilter, setArchiveFilter] = useState("all");
  const [isCategoryExpanded, setIsCategoryExpanded] = useState(false);
  const [isArchiveExpanded, setIsArchiveExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [shelfView, setShelfView] = useState<ShelfView>("grid");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [isWide, setIsWide] = useState(() =>
    typeof window !== "undefined" && window.matchMedia?.(SHELF_PREVIEW_QUERY).matches === true
  );
  const canPreview = allowSplitPreview && isWide;
  const [previewId, setPreviewId] = useState<string>();
  const previewRef = useRef<HTMLElement>(null);
  const previewTriggerRef = useRef<HTMLButtonElement>();
  const shouldRestoreShelfFocus = useRef(false);
  const shouldFocusPreview = useRef(false);
  const [visibleCount, setVisibleCount] = useState(BOOKSHELF_INITIAL_VISIBLE_COUNT);
  const deferredQuery = useDeferredValue(query);
  const firstResultRef = useRef<HTMLButtonElement | null>(null);
  const hasCredential = credentialStatus?.hasCredential === true;
  const entries = useMemo(() => bookshelf?.snapshot.entries ?? [], [bookshelf?.snapshot.entries]);
  const archives = useMemo(() => bookshelf?.snapshot.archives ?? [], [bookshelf?.snapshot.archives]);
  const summary = bookshelf?.snapshot.summary;
  const categoryEntries = useMemo(() => getCategoryEntries(entries, filter), [entries, filter]);
  const categoryOptions = useMemo(() => getCategoryOptions(categoryEntries), [categoryEntries]);
  const shouldShowCategoryPanel = filter !== "mp" && categoryOptions.length > 1;
  const shouldShowArchivePanel = (filter === "all" || filter === "book") && archives.length > 0;
  const visibleCategoryOptions = useMemo(
    () => getVisibleCategoryOptions(categoryOptions, categoryFilter, isCategoryExpanded),
    [categoryOptions, categoryFilter, isCategoryExpanded]
  );
  const visibleArchiveOptions = useMemo(
    () => getVisibleArchiveOptions(archives, archiveFilter, isArchiveExpanded),
    [archives, archiveFilter, isArchiveExpanded]
  );
  const hiddenCategoryCount = Math.max(0, categoryOptions.length - visibleCategoryOptions.length);
  const hiddenArchiveCount = Math.max(0, archives.length - visibleArchiveOptions.length);
  const unarchivedBookCount = useMemo(
    () => getUnarchivedBookCount(entries, archives),
    [entries, archives]
  );
  const selectedArchive = useMemo(
    () => (shouldShowArchivePanel ? archives.find((archive) => archive.id === archiveFilter) : undefined),
    [archives, archiveFilter, shouldShowArchivePanel]
  );
  const filteredEntries = useMemo(
    () => filterEntries(entries, filter, categoryFilter, deferredQuery, archiveFilter, archives),
    [entries, filter, categoryFilter, deferredQuery, archiveFilter, archives]
  );
  const shouldLimitVisibleEntries = filteredEntries.length > BOOKSHELF_LOAD_MORE_THRESHOLD;
  const visibleEntries = useMemo(
    () => (shouldLimitVisibleEntries ? filteredEntries.slice(0, visibleCount) : filteredEntries),
    [filteredEntries, shouldLimitVisibleEntries, visibleCount]
  );
  const visibleEntryCount = visibleEntries.length;
  const remainingEntryCount = Math.max(0, filteredEntries.length - visibleEntryCount);
  const nextLoadCount = Math.min(BOOKSHELF_VISIBLE_COUNT_STEP, remainingEntryCount);
  const hasQuery = deferredQuery.trim().length > 0;
  const { showToast } = useToast();
  const previewEntry = canPreview && previewId
    ? visibleEntries.find((entry) => entry.type === "book" && entry.id === previewId)
    : undefined;

  useEffect(() => {
    const media = window.matchMedia?.(SHELF_PREVIEW_QUERY);
    if (!media) return;
    const update = () => {
      if (!media.matches && previewRef.current?.contains(document.activeElement)) {
        const trigger = previewTriggerRef.current;
        (trigger?.isConnected ? trigger : searchInputRef.current)?.focus({ preventScroll: true });
      }
      setIsWide(media.matches);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (previewId && !previewEntry) {
      setPreviewId(undefined);
    }
  }, [previewId, previewEntry]);

  useEffect(() => {
    if (!isActive || !shouldRestoreShelfFocus.current) return;
    shouldRestoreShelfFocus.current = false;
    const trigger = previewTriggerRef.current;
    (trigger?.isConnected ? trigger : searchInputRef.current)?.focus({ preventScroll: true });
  }, [isActive]);

  function closePreview() {
    const trigger = previewTriggerRef.current;
    (trigger?.isConnected ? trigger : searchInputRef.current)?.focus({ preventScroll: true });
    setPreviewId(undefined);
  }

  function activateBook(entry: ShelfEntry, trigger: HTMLButtonElement) {
    previewTriggerRef.current = trigger;
    if (!canPreview) {
      shouldRestoreShelfFocus.current = true;
      onOpenDetail(entry);
      return;
    }
    if (previewEntry?.id === entry.id) {
      previewRef.current?.focus();
      return;
    }
    shouldFocusPreview.current = true;
    setPreviewId(entry.id);
  }

  useEffect(() => {
    if (isActive && previewEntry && shouldFocusPreview.current) {
      shouldFocusPreview.current = false;
      previewRef.current?.focus();
    }
  }, [isActive, previewEntry]);

  useEffect(() => {
    if (!shouldShowCategoryPanel) {
      if (categoryFilter !== "all") {
        setCategoryFilter("all");
      }

      if (isCategoryExpanded) {
        setIsCategoryExpanded(false);
      }

      return;
    }

    if (categoryFilter !== "all" && !categoryOptions.some((category) => category.label === categoryFilter)) {
      setCategoryFilter("all");
    }
  }, [categoryFilter, categoryOptions, isCategoryExpanded, shouldShowCategoryPanel]);

  useEffect(() => {
    setVisibleCount(BOOKSHELF_INITIAL_VISIBLE_COUNT);
  }, [entries, filter, categoryFilter, archiveFilter, deferredQuery]);

  useEffect(() => {
    if (!shouldShowArchivePanel) {
      if (archiveFilter !== "all") {
        setArchiveFilter("all");
      }

      if (isArchiveExpanded) {
        setIsArchiveExpanded(false);
      }

      return;
    }

    if (
      archiveFilter !== "all" &&
      archiveFilter !== "unarchived" &&
      !archives.some((archive) => archive.id === archiveFilter)
    ) {
      setArchiveFilter("all");
    }

    if (archiveFilter === "unarchived" && unarchivedBookCount === 0) {
      setArchiveFilter("all");
    }
  }, [archiveFilter, archives, isArchiveExpanded, shouldShowArchivePanel, unarchivedBookCount]);

  function handleFilterChange(nextFilter: ShelfFilter) {
    startTransition(() => {
      setFilter(nextFilter);
    });
  }

  function handleCategoryFilterChange(nextCategory: string) {
    startTransition(() => {
      setCategoryFilter(nextCategory);
    });
  }

  function handleArchiveFilterChange(nextArchive: string) {
    startTransition(() => {
      setArchiveFilter(nextArchive);
    });
  }

  function handleToggleCategoryExpanded() {
    startTransition(() => {
      setIsCategoryExpanded((current) => !current);
    });
  }

  function handleToggleArchiveExpanded() {
    startTransition(() => {
      setIsArchiveExpanded((current) => !current);
    });
  }

  function handleQueryChange(value: string) {
    setQuery(value);
  }

  function handleClearQuery() {
    startTransition(() => {
      setQuery("");
    });
    searchInputRef.current?.focus();
  }

  function handleResetFilters() {
    startTransition(() => {
      setFilter("all");
      setCategoryFilter("all");
      setArchiveFilter("all");
      setQuery("");
    });
  }

  function handleLoadMoreEntries() {
    startTransition(() => {
      setVisibleCount((current) =>
        Math.min(current + BOOKSHELF_VISIBLE_COUNT_STEP, filteredEntries.length)
      );
    });
  }

  function handleQueryKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) {
      return;
    }

    if (event.key === "Escape" && query) {
      event.preventDefault();
      handleClearQuery();
      return;
    }

    if (event.key === "Enter" && query === deferredQuery && filteredEntries.length > 0) {
      event.preventDefault();
      firstResultRef.current?.focus();
    }
  }

  async function handleCopyEntryTitle(entry: ShelfEntry) {
    try {
      await copyTextToClipboard(entry.title);
      showToast({ message: `已复制「${entry.title}」`, tone: "success" });
    } catch (copyError) {
      showToast({
        message: copyError instanceof Error ? copyError.message : "复制失败，请稍后重试。",
        tone: "warning"
      });
    }
  }

  async function handleSaveCandidate(entry: ShelfEntry) {
    if (entry.type === "book") {
      return;
    }

    try {
      await patchReadingItemState(
        entry.id,
        {
          isCandidate: true,
          candidateSource: "light",
          sourceMeta: { savedFrom: "bookshelf" }
        },
        {
          itemKind: entry.type,
          title: entry.title,
          author: entry.author,
          cover: entry.cover,
          category: entry.category
        }
      );
      showToast({ message: `已保存《${entry.title}》到本地候选`, tone: "success" });
    } catch (candidateError) {
      showToast({ message: getCommandErrorMessage(candidateError), tone: "error" });
    }
  }

  return (
    <section className="bookshelf-page" aria-label="书架">
      <header className="bookshelf-toolbar browse-page-header">
        <div className="browse-page-heading">
          {mobileNavigation}
          <h2>微信书架</h2>
        </div>
        {hasCredential && entries.length > 0 && error?.code !== "upgrade_required" ? (
          <button className="sync-button" type="button" onClick={onSync} disabled={isSyncing}>
            <RefreshCw aria-hidden="true" size={18} className={isSyncing ? "spin" : ""} />
            <span>{isSyncing ? "同步中" : "同步书架"}</span>
          </button>
        ) : null}
      </header>

      {!hasCredential && !isLoading ? (
        <CredentialSetupCard
          title="先保存 API Key"
          description="保存凭据后可同步书架。"
          onOpenSettings={onOpenSettings}
        />
      ) : null}

      {error?.code === "upgrade_required" ? (
        <SkillUpgradeNotice error={error} onRetry={hasCredential && !isSyncing ? onSync : undefined} retryLabel="升级后同步" />
      ) : error ? (
        <div className="status-message status-message--error" role="status">
          <AlertCircle aria-hidden="true" size={18} />
          <span>{getCommandErrorMessage(error)}</span>
        </div>
      ) : null}

      {entries.length > 0 ? (
        <div className="bookshelf-browse-tools">
          <div className="bookshelf-search-row">
            <label className="search-field">
              <Search aria-hidden="true" size={18} />
              <input
                ref={searchInputRef}
                aria-label="按书名、作者或分类筛选书架"
                value={query}
                onChange={(event) => handleQueryChange(event.target.value)}
                onKeyDown={handleQueryKeyDown}
                placeholder="按书名、作者或分类筛选书架"
              />
            </label>
            {query ? (
              <button className="text-button bookshelf-search-clear" type="button" onClick={handleClearQuery}>
                <X aria-hidden="true" size={16} />
                清空
              </button>
            ) : null}
          </div>
          <div className="bookshelf-view-switch" role="group" aria-label="书架视图">
            {SHELF_VIEWS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={shelfView === id} onClick={() => setShelfView(id)}>
                <Icon aria-hidden="true" size={16} />
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {entries.length > 0 && <section className="bookshelf-filter-stack" aria-label="书架筛选">
        <div className="bookshelf-filter-group">
          <span className="bookshelf-filter-label">类型</span>
          <div className="filter-tabs bookshelf-filter-tabs bookshelf-filter-tabs--type" role="tablist" aria-label="书架类型筛选">
            {(["all", "book", "album", "mp"] as ShelfFilter[]).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={filter === item}
                className={filter === item ? "is-active" : ""}
                onClick={() => handleFilterChange(item)}
              >
                {filterLabels[item]}
              </button>
            ))}
          </div>
        </div>

        {shouldShowCategoryPanel ? (
          <section className="bookshelf-filter-group category-filter-panel" aria-label="书架分类筛选">
            <span className="bookshelf-filter-label">分类</span>
            <div className="bookshelf-filter-row">
              <div className="filter-tabs bookshelf-filter-tabs bookshelf-filter-tabs--category category-filter-tabs" role="group" aria-label="书架父分类">
                <button
                  type="button"
                  aria-pressed={categoryFilter === "all"}
                  className={categoryFilter === "all" ? "is-active" : ""}
                  onClick={() => handleCategoryFilterChange("all")}
                >
                  全部
                </button>
                {visibleCategoryOptions.map((category) => (
                  <button
                    key={category.label}
                    type="button"
                    aria-pressed={categoryFilter === category.label}
                    className={categoryFilter === category.label ? "is-active" : ""}
                    onClick={() => handleCategoryFilterChange(category.label)}
                  >
                    {category.label}
                    <span>{category.count}</span>
                  </button>
                ))}
                {categoryOptions.length > CATEGORY_PREVIEW_LIMIT ? (
                  <button
                    className="category-filter-toggle"
                    type="button"
                    aria-expanded={isCategoryExpanded}
                    onClick={handleToggleCategoryExpanded}
                  >
                    {isCategoryExpanded ? "收起分类" : `展开更多${hiddenCategoryCount > 0 ? ` ${hiddenCategoryCount}` : ""}`}
                  </button>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}

        {shouldShowArchivePanel ? (
          <section className="bookshelf-filter-group archive-filter-panel" aria-label="微信书单筛选">
            <span className="bookshelf-filter-label">书单</span>
            <div className="bookshelf-filter-row">
              <div className="filter-tabs bookshelf-filter-tabs bookshelf-filter-tabs--category archive-filter-tabs" role="group" aria-label="微信书单">
                <button
                  type="button"
                  aria-pressed={archiveFilter === "all"}
                  className={archiveFilter === "all" ? "is-active" : ""}
                  onClick={() => handleArchiveFilterChange("all")}
                >
                  全部书单
                </button>
                {unarchivedBookCount > 0 || archiveFilter === "unarchived" ? (
                  <button
                    type="button"
                    aria-pressed={archiveFilter === "unarchived"}
                    className={archiveFilter === "unarchived" ? "is-active" : ""}
                    onClick={() => handleArchiveFilterChange("unarchived")}
                  >
                    未归入书单
                    <span>{unarchivedBookCount}</span>
                  </button>
                ) : null}
                {visibleArchiveOptions.map((archive) => (
                  <button
                    key={archive.id}
                    type="button"
                    aria-pressed={archiveFilter === archive.id}
                    className={archiveFilter === archive.id ? "is-active" : ""}
                    onClick={() => handleArchiveFilterChange(archive.id)}
                    title={archive.name}
                  >
                    {archive.name}
                    <span>{archive.matchedEntryCount}</span>
                  </button>
                ))}
                {archives.length > ARCHIVE_PREVIEW_LIMIT ? (
                  <button
                    className="category-filter-toggle"
                    type="button"
                    aria-expanded={isArchiveExpanded}
                    onClick={handleToggleArchiveExpanded}
                  >
                    {isArchiveExpanded ? "收起书单" : `展开更多${hiddenArchiveCount > 0 ? ` ${hiddenArchiveCount}` : ""}`}
                  </button>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}
      </section>}

      {entries.length > 0 && selectedArchive ? (
        <ArchiveNotice archive={selectedArchive} />
      ) : shouldShowArchivePanel && archiveFilter === "unarchived" ? (
        <div className="bookshelf-archive-notice" aria-label="未归入书单说明">
          <strong>未归入书单</strong>
          <span>当前有 {unarchivedBookCount} 本电子书未出现在微信书单中。</span>
        </div>
      ) : null}

      {isLoading && entries.length === 0 ? <ShelfLoading /> : null}

      {!isLoading && hasCredential && entries.length === 0 && error?.code !== "upgrade_required" ? (
        <EmptyShelf
          hasSynced={Boolean(bookshelf?.syncState?.lastSuccessAt) && !error}
          onSync={onSync}
          isSyncing={isSyncing}
        />
      ) : null}

      {entries.length > 0 && filteredEntries.length === 0 ? (
        <section className="empty-inline" aria-label="筛选无结果">
          <SearchX aria-hidden="true" size={28} />
          <h3>{emptyResultTitle(hasQuery, categoryFilter, archiveFilter)}</h3>
          <p>{emptyResultDescription(hasQuery, archiveFilter)}</p>
          <button className="secondary-action" type="button" onClick={hasQuery ? handleClearQuery : handleResetFilters}>
            {hasQuery ? "清空搜索" : "查看全部书架"}
          </button>
        </section>
      ) : null}

      {filteredEntries.length > 0 ? (
        <div className={previewEntry ? "bookshelf-results-layout has-preview" : "bookshelf-results-layout"}>
          <section className="bookshelf-results" aria-label="书架条目">
            <div className="bookshelf-results-bar" role="status">
              <span>
                {remainingEntryCount > 0
                  ? `已显示 ${visibleEntryCount} / 共 ${filteredEntries.length} 条`
                  : `共 ${filteredEntries.length} 条`}
              </span>
            </div>
            <div className="book-grid" data-view={shelfView} aria-label="书架条目列表">
              {visibleEntries.map((entry, index) => (
                <ShelfEntryCard
                  key={`${entry.type}-${entry.id}`}
                  entry={entry}
                  ref={index === 0 ? firstResultRef : undefined}
                  previewSelected={canPreview && entry.type === "book" ? previewEntry?.id === entry.id : undefined}
                  onOpenDetail={activateBook}
                  onSearchInDiscovery={onSearchInDiscovery}
                  onCopyTitle={(nextEntry) => void handleCopyEntryTitle(nextEntry)}
                  onSaveCandidate={(nextEntry) => void handleSaveCandidate(nextEntry)}
                />
              ))}
            </div>
            {remainingEntryCount > 0 ? (
              <div className="bookshelf-load-more" aria-label="书架加载更多">
                <p>还有 {remainingEntryCount} 条未显示</p>
                <button className="secondary-action" type="button" onClick={handleLoadMoreEntries}>
                  <span>加载更多</span>
                  <small>继续显示 {nextLoadCount} 条</small>
                </button>
              </div>
            ) : null}
          </section>
          {previewEntry ? (
            <ShelfBookPreview
              key={previewEntry.id}
              entry={previewEntry}
              panelRef={previewRef}
              onClose={closePreview}
              onOpenDetail={() => {
                shouldRestoreShelfFocus.current = true;
                onOpenDetail(previewEntry);
              }}
            />
          ) : null}
        </div>
      ) : null}
      {summary && entries.length > 0 ? (
        <section className="shelf-summary-row" aria-label="书架统计">
          <SummaryPill label="全部" value={summary.totalVisibleEntries} />
          <SummaryPill label="电子书" value={summary.bookCount} />
          <SummaryPill label="有声书" value={summary.albumCount} />
          <SummaryPill label="文章收藏" value={summary.mpCount} />
          <SummaryPill label="私密" value={summary.secretCount} />
          <SummaryPill label="微信书单" value={archives.length} />
        </section>
      ) : null}
    </section>
  );
}

function ArchiveNotice({ archive }: { archive: ShelfArchive }) {
  return (
    <div className="bookshelf-archive-notice" aria-label="微信书单说明">
      <strong>书单：{archive.name}</strong>
      <span>
        包含 {archive.bookIds.length} 本，当前书架可匹配 {archive.matchedEntryCount} 本。
        {archive.missingBookCount > 0
          ? `有 ${archive.missingBookCount} 本暂未出现在当前书架同步结果中。`
          : ""}
      </span>
    </div>
  );
}

function emptyResultTitle(hasQuery: boolean, categoryFilter: string, archiveFilter: string): string {
  if (hasQuery) {
    return "没有匹配的书架条目";
  }

  if (archiveFilter !== "all") {
    return "当前书单没有可显示条目";
  }

  return categoryFilter === "all" ? "当前类型没有条目" : "当前分类没有条目";
}

function emptyResultDescription(hasQuery: boolean, archiveFilter: string): string {
  if (hasQuery) {
    return "换一个关键词，或清空搜索后继续浏览。";
  }

  if (archiveFilter !== "all") {
    return "换一个书单、类型或分类，或同步后再查看。";
  }

  return "换一个类型或分类，或同步后再查看。";
}

function SummaryPill({ label, value }: { label: string; value: number }) {
  return (
    <article className="summary-pill">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function ShelfLoading() {
  return (
    <div className="shelf-loading" aria-label="正在读取书架">
      {Array.from({ length: 6 }).map((_, index) => (
        <span key={index} />
      ))}
    </div>
  );
}

function EmptyShelf({
  hasSynced,
  onSync,
  isSyncing
}: {
  hasSynced: boolean;
  onSync: () => void;
  isSyncing: boolean;
}) {
  return (
    <section className="empty-state" aria-label="书架为空">
      <img src={emptyShelf} alt="" />
      <div>
        <h3>{hasSynced ? "书架暂无条目" : "本机暂无书架条目"}</h3>
        <p>{hasSynced ? "最近一次同步没有可显示的条目，可再次同步检查更新。" : "同步后可在本机浏览电子书、有声书和文章收藏。"}</p>
        <button className="secondary-action bookshelf-empty-sync" type="button" onClick={onSync} disabled={isSyncing}>
          <RefreshCw aria-hidden="true" size={18} className={isSyncing ? "spin" : ""} />
          {isSyncing ? "同步中" : "同步书架"}
        </button>
      </div>
    </section>
  );
}

function ShelfBookPreview({ entry, panelRef, onClose, onOpenDetail }: {
  entry: ShelfEntry;
  panelRef: RefObject<HTMLElement>;
  onClose: () => void;
  onOpenDetail: () => void;
}) {
  const [isOpening, setIsOpening] = useState(false);
  const [openError, setOpenError] = useState<string>();

  async function openOriginal() {
    setIsOpening(true);
    setOpenError(undefined);
    try {
      const result = await openBookInWeread(entry.id);
      if (!result.opened) {
        setOpenError(result.message || "无法打开微信读书，请确认本机已安装微信读书客户端。");
      }
    } catch (error) {
      setOpenError(getCommandErrorMessage(error));
    } finally {
      setIsOpening(false);
    }
  }

  return (
    <aside
      ref={panelRef}
      className="bookshelf-preview"
      aria-label="书籍预览"
      id="bookshelf-book-preview"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className="bookshelf-preview-bar">
        <span>书籍预览</span>
        <button className="text-button" type="button" aria-label="关闭书籍预览" onClick={onClose}>
          <X aria-hidden="true" size={18} />
        </button>
      </div>
      <div className="bookshelf-preview-book">
        <span className="cover-frame">
          {entry.cover ? <img src={entry.cover} alt="" /> : <BookOpen aria-hidden="true" size={28} />}
        </span>
        <div>
          <h3>{entry.title}</h3>
          {entry.author ? <p>{entry.author}</p> : null}
          {entry.category ? <p>{entry.category}</p> : null}
        </div>
      </div>
      <p className="bookshelf-preview-meta">
        电子书{entry.isTop ? " · 置顶" : ""}{entry.isSecret ? " · 私密" : ""}{entry.isFinished ? " · 已读完" : ""}
      </p>
      <div className="bookshelf-preview-actions">
        <button className="btn-primary" type="button" onClick={onOpenDetail}>查看完整详情</button>
        <button className="btn-ghost" type="button" disabled={isOpening} onClick={() => void openOriginal()}>
          <ExternalLink aria-hidden="true" size={16} />
          {isOpening ? "正在打开" : "在微信读书打开"}
        </button>
      </div>
      {openError ? <p className="status-message status-message--error" role="status">{openError}</p> : null}
    </aside>
  );
}

const ShelfEntryCard = forwardRef<HTMLButtonElement, ShelfEntryCardProps>(({
  entry,
  previewSelected,
  onOpenDetail,
  onSearchInDiscovery,
  onCopyTitle,
  onSaveCandidate
}, ref) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const Icon = entry.type === "album" ? Headphones : entry.type === "mp" ? Newspaper : BookOpen;
  const isBook = entry.type === "book";

  function closeMenu() {
    setIsMenuOpen(false);
  }

  function toggleMenu() {
    setIsMenuOpen((current) => !current);
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && isMenuOpen) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.querySelector<HTMLButtonElement>(".shelf-card-menu-trigger")?.focus();
      closeMenu();
    }
  }

  function handleSearchInDiscovery() {
    closeMenu();
    onSearchInDiscovery(entry);
  }

  function handleCopyTitle() {
    closeMenu();
    onCopyTitle(entry);
  }

  function handleSaveCandidate() {
    closeMenu();
    onSaveCandidate(entry);
  }

  function renderCardContent() {
    return (
      <>
        <span className="cover-frame">
          {entry.cover ? <img src={entry.cover} alt="" /> : <Icon aria-hidden="true" size={32} />}
        </span>
        <span className="shelf-card-copy">
          <strong>{entry.title}</strong>
          {entry.author || entry.category ? <small>{entry.author || entry.category}</small> : null}
          <span className="shelf-card-meta">
            {filterLabels[entry.type]}
            {entry.isTop ? " · 置顶" : ""}
            {entry.isSecret ? " · 私密" : ""}
            {entry.isFinished ? " · 已读完" : ""}
          </span>
        </span>
      </>
    );
  }

  return (
    <article
      className={`shelf-card${isBook ? "" : " shelf-card--menu-card"}${previewSelected ? " is-preview-selected" : ""}`}
      aria-label={`${entry.title} ${filterLabels[entry.type]}`}
    >
      {isBook ? (
        <button
          ref={ref}
          type="button"
          className="shelf-card-main shelf-card-main--button"
          aria-expanded={previewSelected}
          aria-controls={previewSelected ? "bookshelf-book-preview" : undefined}
          onClick={(event) => onOpenDetail(entry, event.currentTarget)}
        >
          {renderCardContent()}
        </button>
      ) : (
        <>
          <div className="shelf-card-main">{renderCardContent()}</div>
          <div className="shelf-card-menu" onKeyDown={handleMenuKeyDown}>
            <button
              ref={ref}
              className="shelf-card-menu-trigger"
              type="button"
              aria-label={`${entry.title} 更多操作`}
              title={nonBookActionText()}
              aria-expanded={isMenuOpen}
              onClick={toggleMenu}
            >
              <MoreHorizontal aria-hidden="true" size={18} />
            </button>
            {isMenuOpen ? (
              <div className="shelf-card-menu-popover" role="menu" aria-label={`${entry.title} 操作菜单`}>
                <button type="button" role="menuitem" onClick={handleSearchInDiscovery}>
                  <Compass aria-hidden="true" size={16} />
                  去发现页搜索
                </button>
                <button type="button" role="menuitem" onClick={handleSaveCandidate}>
                  <BookOpen aria-hidden="true" size={16} />
                  保存候选
                </button>
                <button type="button" role="menuitem" onClick={handleCopyTitle}>
                  <Copy aria-hidden="true" size={16} />
                  复制标题
                </button>
              </div>
            ) : null}
          </div>
        </>
      )}
    </article>
  );
});

ShelfEntryCard.displayName = "ShelfEntryCard";

function nonBookActionText(): string {
  return "暂不支持详情";
}
