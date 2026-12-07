import {
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent as ReactCompositionEvent,
  type ReactNode
} from "react";
import {
  AlertCircle,
  BookOpen,
  Bookmark,
  ChevronRight,
  Download,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  SearchX,
  Sparkles,
  X
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import emptyNotes from "../assets/empty-notes.png";
import { AppDialog } from "../components/AppDialog";
import { CredentialSetupCard } from "../components/CredentialSetupCard";
import { ExportFailurePanel } from "../components/ExportFailurePanel";
import { SkillUpgradeNotice } from "../components/SkillUpgradeNotice";
import { calculateTotalNotes } from "../lib/business-rules";
import { copyTextToClipboard } from "../lib/clipboard";
import { getExportAssetBoundary } from "../lib/export-asset-boundaries";
import {
  getOrganizeQueue,
  type OrganizeCandidate
} from "../lib/reading-selectors";
import {
  buildMultiTargetExportRequest,
  exportTargetLabel,
  exportTargetsFromDestination,
  type ExportDestination
} from "../lib/export-targets";
import { formatProgress } from "../lib/formatters";
import {
  cancelBulkExport,
  exportBulkNotes,
  getCommandErrorInfo,
  getCommandErrorMessage,
  getNotebookOverview,
  listenBulkExportProgress,
  listBookNotesSummaries,
  listReadingItemStates,
  preflightBulkExport,
  resolveImaUnknownAttempt,
  retryImaExportAttempt,
  type CommandErrorInfo,
  type NotebookOverviewResponse
} from "../lib/reading-api";
import type {
  BookAiSummaryListItem,
  BulkExportPreflight,
  BulkExportPreflightItem,
  BulkExportProgress,
  BulkExportResponse,
  BulkExportStrategy,
  CredentialStatus,
  ExportTargetResult,
  ImaUnknownResolution,
  MultiTargetExportRequest,
  NotebookBook,
  ReadingItemState
} from "../lib/types";
import { useToast } from "../components/ToastProvider";
import "./notes-bulk-export.css";

type NotesPageProps = {
  mobileNavigation?: ReactNode;
  credentialStatus?: CredentialStatus;
  overview?: NotebookOverviewResponse;
  onOverviewChange: (overview: NotebookOverviewResponse | undefined) => void;
  onOpenSettings: () => void;
  onOpenBookNotes: (book: NotebookBook) => void;
};

type BulkPreflightState =
  | { status: "loading" }
  | { status: "ready"; data: BulkExportPreflight }
  | { status: "error"; message: string };

type BulkExportRun = { kind: "batch" } | { kind: "retryBook"; title: string } | { kind: "recoverIma" };
type BulkStopState = { status: "requesting" | "requested" } | { status: "error"; message: string };

export function NotesPage({
  mobileNavigation,
  credentialStatus,
  overview,
  onOverviewChange,
  onOpenSettings,
  onOpenBookNotes
}: NotesPageProps) {
  const [query, setQuery] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const deferredQuery = useDeferredValue(committedQuery);
  const isQueryComposingRef = useRef(false);
  const [summaryItems, setSummaryItems] = useState<BookAiSummaryListItem[]>();
  const [readingStates, setReadingStates] = useState<ReadingItemState[]>();
  const [isLoadingSummaries, setIsLoadingSummaries] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<CommandErrorInfo>();
  const [isBulkWizardOpen, setIsBulkWizardOpen] = useState(false);
  const [bulkPreflight, setBulkPreflight] = useState<BulkPreflightState>({ status: "loading" });
  const bulkPreflightRequestRef = useRef(0);
  const [bulkResult, setBulkResult] = useState<BulkExportResponse>();
  const [bulkExportError, setBulkExportError] = useState<string>();
  const [bulkRun, setBulkRun] = useState<BulkExportRun>();
  const bulkRunRef = useRef<BulkExportRun>();
  const [bulkStop, setBulkStop] = useState<BulkStopState>();
  const bulkStopRequestRef = useRef<Promise<void>>();
  const [bulkProgressError, setBulkProgressError] = useState<string>();
  const [bulkStrategy, setBulkStrategy] = useState<BulkExportStrategy>("localCachedOnly");
  const [bulkDestination, setBulkDestination] = useState<ExportDestination>("markdown");
  const [bulkImaBodyExportConfirmed, setBulkImaBodyExportConfirmed] = useState(false);
  const [bulkConcurrency, setBulkConcurrency] = useState(2);
  const [selectedBookIds, setSelectedBookIds] = useState<string[]>([]);
  const [bulkSearchQuery, setBulkSearchQuery] = useState("");
  const [excludeWithoutExportableNotes, setExcludeWithoutExportableNotes] = useState(true);
  const [bulkProgress, setBulkProgress] = useState<BulkExportProgress>();
  const bulkProgressReadyRef = useRef<Promise<void>>();
  const hasCredential = credentialStatus?.hasCredential === true;
  const { showToast } = useToast();
  const books = overview?.books ?? [];
  const hasBooks = books.length > 0;
  const isFiltering = deferredQuery.trim().length > 0;
  const filteredBooks = filterBooks(books, deferredQuery);
  const reviewCandidates = readingStates
    ? getOrganizeQueue({
        items: readingStates,
        notebooks: summaryItems ? books : [],
        reviewedBookIds: new Set(summaryItems?.map((item) => item.bookId) ?? []),
        limit: 3
      })
    : [];
  const totalHighlights = books.reduce((total, book) => total + book.noteCount, 0);
  const totalThoughts = books.reduce((total, book) => total + book.reviewCount, 0);
  const totalBookmarks = books.reduce((total, book) => total + book.bookmarkCount, 0);

  useEffect(() => {
    if (!hasCredential || overview || isLoading) {
      return;
    }

    void loadOverview();
  }, [hasCredential, overview, isLoading]);

  useEffect(() => {
    if (!hasCredential || summaryItems) {
      return;
    }

    let isMounted = true;

    async function loadSummaries() {
      setIsLoadingSummaries(true);
      setError(undefined);

      try {
        const response = await listBookNotesSummaries();
        if (isMounted) {
          setSummaryItems(response);
        }
      } catch (summaryError) {
        if (isMounted) {
          setError(getCommandErrorInfo(summaryError));
        }
      } finally {
        if (isMounted) {
          setIsLoadingSummaries(false);
        }
      }
    }

    void loadSummaries();

    return () => {
      isMounted = false;
    };
  }, [hasCredential, summaryItems]);

  useEffect(() => {
    if (!hasCredential || readingStates) {
      return;
    }

    let isMounted = true;

    async function loadReadingStates() {
      try {
        const response = await listReadingItemStates();
        if (isMounted) {
          setReadingStates(response);
        }
      } catch (readingStateError) {
        if (isMounted) {
          setReadingStates(undefined);
          setError(getCommandErrorInfo(readingStateError));
        }
      }
    }

    void loadReadingStates();

    return () => {
      isMounted = false;
    };
  }, [hasCredential, readingStates]);

  useEffect(() => {
    if (!isBulkWizardOpen) {
      return;
    }

    let isMounted = true;
    let unlisten: (() => void) | undefined;

    const ready = listenBulkExportProgress((progress) => {
      if (isMounted && bulkRunRef.current && bulkRunRef.current.kind !== "recoverIma") {
        setBulkProgress(progress);
      }
    })
      .then((cleanup) => {
        if (isMounted) {
          unlisten = cleanup;
        } else {
          cleanup();
        }
      })
      .catch((listenError) => {
        if (isMounted) {
          setBulkProgressError(getCommandErrorMessage(listenError));
        }
      });
    bulkProgressReadyRef.current = ready;

    return () => {
      isMounted = false;
      bulkProgressReadyRef.current = undefined;
      unlisten?.();
    };
  }, [isBulkWizardOpen]);

  useEffect(() => () => {
    bulkPreflightRequestRef.current += 1;
  }, []);

  async function loadOverview() {
    if (!hasCredential) {
      return;
    }

    setIsLoading(true);
    setError(undefined);

    try {
      const response = await getNotebookOverview();
      onOverviewChange(response);
    } catch (loadError) {
      setError(getCommandErrorInfo(loadError));
    } finally {
      setIsLoading(false);
    }
  }

  function handleQueryInputChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setQuery(value);

    if (!isQueryComposingRef.current && !isNativeInputComposing(event.nativeEvent)) {
      setCommittedQuery(value);
    }
  }

  function handleQueryCompositionStart() {
    isQueryComposingRef.current = true;
  }

  function handleQueryCompositionEnd(event: ReactCompositionEvent<HTMLInputElement>) {
    const value = event.currentTarget.value;
    isQueryComposingRef.current = false;
    setQuery(value);
    setCommittedQuery(value);
  }

  function handleClearQuery() {
    isQueryComposingRef.current = false;
    setQuery("");
    setCommittedQuery("");
  }

  function handleOpenBulkWizard() {
    if (isBulkWizardOpen || bulkRunRef.current) {
      return;
    }
    setIsBulkWizardOpen(true);
    setBulkProgress(undefined);
    setBulkProgressError(undefined);
    setBulkSearchQuery("");
    setExcludeWithoutExportableNotes(true);
    setBulkImaBodyExportConfirmed(false);
    void runBulkPreflight(true);
  }

  function handleCloseBulkWizard() {
    if (bulkRunRef.current) {
      return;
    }
    bulkPreflightRequestRef.current += 1;
    setIsBulkWizardOpen(false);
  }

  function handleBulkDestinationChange(destination: ExportDestination) {
    setBulkDestination(destination);
    if (destination !== "ima") {
      setBulkImaBodyExportConfirmed(false);
    }
  }

  async function runBulkPreflight(excludeFilter = excludeWithoutExportableNotes) {
    if (bulkRunRef.current) {
      return;
    }
    const requestId = ++bulkPreflightRequestRef.current;
    setBulkPreflight({ status: "loading" });
    setBulkResult(undefined);
    setBulkExportError(undefined);

    try {
      const response = await preflightBulkExport(undefined, excludeFilter);
      if (requestId !== bulkPreflightRequestRef.current) {
        return;
      }
      setBulkPreflight({ status: "ready", data: response });
      const exportableIds = getBulkExportableIds(response);
      setSelectedBookIds((current) =>
        bulkStrategy !== "selectedBooksOnly" && current.length === 0
          ? exportableIds
          : current.filter((id) => exportableIds.includes(id))
      );
    } catch (preflightError) {
      if (requestId === bulkPreflightRequestRef.current) {
        setBulkPreflight({ status: "error", message: getCommandErrorMessage(preflightError) });
      }
    }
  }

  function beginBulkRun(run: BulkExportRun) {
    bulkRunRef.current = run;
    setBulkRun(run);
    setBulkStop(undefined);
    setBulkExportError(undefined);
    setBulkProgress(undefined);
  }

  async function finishBulkRun() {
    if (bulkStopRequestRef.current) {
      // 停止命令使用后端共享标记，避免未返回的停止请求影响下一批。
      await bulkStopRequestRef.current;
      bulkStopRequestRef.current = undefined;
    }
    bulkRunRef.current = undefined;
    setBulkRun(undefined);
  }

  async function handleRunBulkExport() {
    const selectedIds = bulkStrategy === "selectedBooksOnly" ? selectedBookIds : undefined;
    if (
      bulkRunRef.current ||
      bulkPreflight.status !== "ready" ||
      bulkPreflight.data.items.length === 0 ||
      selectedIds?.length === 0 ||
      (bulkDestination === "ima" && !bulkImaBodyExportConfirmed)
    ) {
      return;
    }

    beginBulkRun({ kind: "batch" });
    setBulkResult(undefined);

    try {
      await bulkProgressReadyRef.current;
      const response = await exportBulkNotes({
        strategy: bulkStrategy,
        selectedBookIds: selectedIds,
        concurrency: bulkStrategy === "syncMissingNotes" ? bulkConcurrency : 2,
        excludeWithoutExportableNotes,
        targets: bulkTargetsRequest(bulkDestination, bulkImaBodyExportConfirmed)
      });
      setBulkResult(response);
      showToast({
        message: `批量导出完成：${response.report.items.filter((item) => item.status === "exported").length} 本已导出。`,
        tone: "success"
      });
    } catch (exportError) {
      const message = getCommandErrorMessage(exportError);
      setBulkExportError(message);
      showToast({ message, tone: "error" });
    } finally {
      await finishBulkRun();
    }
  }

  async function handleRetryBulkExportItem(bookId: string) {
    const item = bulkResult?.report.items.find((entry) => entry.bookId === bookId);
    if (!item || bulkRunRef.current || bulkPreflight.status !== "ready") {
      return;
    }

    beginBulkRun({ kind: "retryBook", title: item.title });

    try {
      await bulkProgressReadyRef.current;
      const response = await exportBulkNotes({
        strategy: "syncMissingNotes",
        selectedBookIds: [bookId],
        concurrency: 1,
        excludeWithoutExportableNotes,
        targets: bulkTargetsRequest(bulkDestination, bulkImaBodyExportConfirmed)
      });
      setBulkResult(response);
      showToast({
        message: `已重试 ${response.report.items[0]?.title ?? "失败书籍"}。`,
        tone: response.report.items.some((item) => item.status === "failed") ? "warning" : "success"
      });
    } catch (retryError) {
      const message = getCommandErrorMessage(retryError);
      setBulkExportError(message);
      showToast({ message, tone: "error" });
    } finally {
      await finishBulkRun();
    }
  }

  async function handleRecoverBulkImaTarget(
    bookId: string,
    target: ExportTargetResult,
    action?: ImaUnknownResolution,
  ) {
    if (!target.operationId || bulkRunRef.current) {
      return;
    }
    if (action) {
      const label = action === "confirmSucceeded"
        ? "确认远端已成功"
        : action === "abandon"
          ? "放弃本次恢复"
          : "创建新的完整快照";
      if (!window.confirm(`${label}？此操作只处理《${bulkResult?.report.items.find((item) => item.bookId === bookId)?.title ?? "当前书籍"}》的 Ima 导出。`)) {
        return;
      }
    }
    beginBulkRun({ kind: "recoverIma" });
    try {
      const next = action
        ? await resolveImaUnknownAttempt({
            operationId: target.operationId,
            action,
            confirm: true,
          })
        : await retryImaExportAttempt(target.operationId);
      const resolved = next ?? {
        ...target,
        status: "skipped" as const,
        warning: "已放弃本次 Ima 导出恢复。",
        operationStage: undefined,
        error: undefined,
      };
      setBulkResult((current) => current ? {
        ...current,
        report: {
          ...current.report,
          items: current.report.items.map((item) => item.bookId === bookId ? {
            ...item,
            targets: (item.targets ?? []).map((itemTarget) =>
              itemTarget.target === "ima" ? resolved : itemTarget
            ),
          } : item),
        },
      } : current);
      showToast({
        message: resolved.status === "succeeded" ? "Ima 导出已恢复完成。" : resolved.warning ?? resolved.error?.message ?? "Ima 导出状态已更新。",
        tone: resolved.status === "succeeded" ? "success" : "warning",
      });
    } catch (recoveryError) {
      setBulkExportError(getCommandErrorMessage(recoveryError));
    } finally {
      await finishBulkRun();
    }
  }

  function handleStopBulkSync() {
    if (
      bulkRunRef.current?.kind !== "batch" ||
      bulkStrategy !== "syncMissingNotes" ||
      bulkStopRequestRef.current
    ) {
      return;
    }

    setBulkStop({ status: "requesting" });
    bulkStopRequestRef.current = (async () => {
      try {
        await bulkProgressReadyRef.current;
        await cancelBulkExport();
        setBulkStop({ status: "requested" });
      } catch (stopError) {
        bulkStopRequestRef.current = undefined;
        setBulkStop({ status: "error", message: getCommandErrorMessage(stopError) });
      }
    })();
  }

  function handleClearBulkExportError() {
    setBulkExportError(undefined);
  }

  async function handleOpenBulkTargetLink(url: string, fallbackLabel: string) {
    try {
      await openUrl(url);
    } catch {
      try {
        await copyTextToClipboard(url);
        showToast({
          message: `外部浏览器打开失败，已复制${fallbackLabel}链接。`,
          tone: "warning"
        });
      } catch {
        showToast({
          message: `外部浏览器打开失败，请手动访问${fallbackLabel}链接。`,
          tone: "error"
        });
      }
    }
  }

  function toggleSelectedBook(bookId: string) {
    setSelectedBookIds((current) =>
      current.includes(bookId) ? current.filter((id) => id !== bookId) : [...current, bookId]
    );
  }

  function handleBulkStrategyChange(nextStrategy: BulkExportStrategy) {
    setBulkStrategy(nextStrategy);
    setBulkExportError(undefined);
    if (nextStrategy === "selectedBooksOnly") {
      setSelectedBookIds([]);
    } else if (bulkPreflight.status === "ready") {
      setSelectedBookIds(getBulkExportableIds(bulkPreflight.data));
    }
  }

  function handleExcludeWithoutExportableNotesChange(checked: boolean) {
    setExcludeWithoutExportableNotes(checked);
    void runBulkPreflight(checked);
  }

  return (
    <section className="notes-page" aria-label="笔记中心">
      <header className="notes-hero browse-page-header">
        <div className="browse-page-heading">
          {mobileNavigation}
          <h2>笔记中心</h2>
        </div>
        {hasCredential && (hasBooks || isLoading) ? (
          <div className="notes-hero-actions" role="group" aria-label="笔记操作">
            {hasBooks ? (
              <button
                className="notes-secondary-action"
                type="button"
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  handleOpenBulkWizard();
                }}
                disabled={isLoading}
              >
                <Download aria-hidden="true" size={18} />
                批量导出
              </button>
            ) : null}
            <button
              className="notes-primary-action"
              type="button"
              onClick={() => void loadOverview()}
              disabled={isLoading}
            >
              {isLoading ? (
                <Loader2 aria-hidden="true" size={18} className="spin" />
              ) : (
                <RefreshCw aria-hidden="true" size={18} />
              )}
              {isLoading ? "同步中" : "同步笔记"}
            </button>
          </div>
        ) : null}
      </header>

      {hasBooks ? (
        <label className="search-field notes-search-field">
          <Search aria-hidden="true" size={18} />
          <input
            aria-label="按书名或作者筛选笔记"
            value={query}
            onChange={handleQueryInputChange}
            onCompositionStart={handleQueryCompositionStart}
            onCompositionEnd={handleQueryCompositionEnd}
            placeholder="按书名或作者筛选笔记"
          />
        </label>
      ) : null}

      {!hasCredential ? (
        <CredentialSetupCard
          title="先保存 API Key"
          description="保存凭据后可同步笔记。"
          onOpenSettings={onOpenSettings}
        />
      ) : null}

      {error?.code === "upgrade_required" ? (
        <SkillUpgradeNotice error={error} onRetry={() => void loadOverview()} />
      ) : error ? (
        <div className="status-message status-message--error">
          <AlertCircle aria-hidden="true" size={18} />
          <span>{getCommandErrorMessage(error)}</span>
        </div>
      ) : null}

      {isLoading && books.length === 0 ? <NotesLoading /> : null}

      {!isLoading && hasCredential && !hasBooks ? (
        <section className="empty-state notes-empty-state" aria-label="笔记为空">
          <img src={emptyNotes} alt="" />
          <div>
            <h3>还没有同步笔记</h3>
            <p>同步后可按书查看划线、想法和书签。</p>
            <button className="notes-primary-action" type="button" onClick={() => void loadOverview()}>
              <RefreshCw aria-hidden="true" size={18} />
              同步笔记
            </button>
          </div>
        </section>
      ) : null}

      {books.length > 0 && filteredBooks.length === 0 ? (
        <section className="empty-inline" aria-label="筛选无结果">
          <SearchX aria-hidden="true" size={28} />
          <h3>没有匹配的笔记书籍</h3>
          <p>换一个关键词，或清空搜索后继续浏览。</p>
          <button className="secondary-action" type="button" onClick={handleClearQuery}>
            清空搜索
          </button>
        </section>
      ) : null}

      {filteredBooks.length > 0 ? (
        <section className="notes-library" aria-label="有笔记的书">
          <div className="notes-section-heading">
            <h3>{isFiltering ? "匹配的笔记书籍" : "全部笔记书籍"}</h3>
            <span>共 {filteredBooks.length} 本</span>
          </div>
          <div className="notebook-grid">
            {filteredBooks.map((book) => (
              <NotebookBookCard key={book.bookId} book={book} onOpen={onOpenBookNotes} />
            ))}
          </div>
        </section>
      ) : null}

      {hasCredential && hasBooks ? (
        <section className="shelf-summary-row notes-summary-row" aria-label="笔记统计">
          <SummaryPill label="有笔记书籍" value={overview?.summary.totalBookCount ?? books.length} />
          <SummaryPill label="总笔记" value={overview?.summary.totalNoteCount ?? 0} />
          <SummaryPill label="划线" value={totalHighlights} />
          <SummaryPill label="想法" value={totalThoughts} />
          <SummaryPill label="书签" value={totalBookmarks} />
        </section>
      ) : null}

      {reviewCandidates.length > 0 ? (
        <section className="notes-review-panel" aria-label="建议复盘">
          <div className="notes-review-heading">
            <div>
              <h3>建议复盘</h3>
              <p>按本机笔记数量和已生成报告排序。</p>
            </div>
            <span>{reviewCandidates.length} 本</span>
          </div>
          <div className="notes-review-grid">
            {reviewCandidates.map((candidate) => (
              <ReviewSuggestionCard
                key={candidate.book.bookId}
                candidate={candidate}
                onOpen={onOpenBookNotes}
              />
            ))}
          </div>
        </section>
      ) : null}

      {isBulkWizardOpen ? (
        <BulkExportWizard
          preflight={bulkPreflight}
          result={bulkResult}
          exportError={bulkExportError}
          run={bulkRun}
          stop={bulkStop}
          progress={bulkProgress}
          progressError={bulkProgressError}
          strategy={bulkStrategy}
          destination={bulkDestination}
          imaBodyExportConfirmed={bulkImaBodyExportConfirmed}
          concurrency={bulkConcurrency}
          excludeWithoutExportableNotes={excludeWithoutExportableNotes}
          selectedBookIds={selectedBookIds}
          searchQuery={bulkSearchQuery}
          onStrategyChange={handleBulkStrategyChange}
          onDestinationChange={handleBulkDestinationChange}
          onImaBodyExportConfirmedChange={setBulkImaBodyExportConfirmed}
          onOpenTargetLink={(url, label) => void handleOpenBulkTargetLink(url, label)}
          onConcurrencyChange={setBulkConcurrency}
          onExcludeWithoutExportableNotesChange={handleExcludeWithoutExportableNotesChange}
          onSearchQueryChange={setBulkSearchQuery}
          onToggleBook={toggleSelectedBook}
          onRefresh={() => void runBulkPreflight()}
          onExport={() => void handleRunBulkExport()}
          onClearExportError={handleClearBulkExportError}
          onRetryItem={(bookId) => void handleRetryBulkExportItem(bookId)}
          onRecoverImaTarget={(bookId, target, action) =>
            void handleRecoverBulkImaTarget(bookId, target, action)
          }
          onStopSync={handleStopBulkSync}
          onClose={handleCloseBulkWizard}
        />
      ) : null}
    </section>
  );
}

function BulkExportWizard({
  preflight: preflightState,
  result,
  exportError,
  run,
  stop,
  progress,
  progressError,
  strategy,
  destination,
  imaBodyExportConfirmed,
  concurrency,
  excludeWithoutExportableNotes,
  selectedBookIds,
  searchQuery,
  onStrategyChange,
  onDestinationChange,
  onImaBodyExportConfirmedChange,
  onOpenTargetLink,
  onConcurrencyChange,
  onExcludeWithoutExportableNotesChange,
  onSearchQueryChange,
  onToggleBook,
  onRefresh,
  onExport,
  onClearExportError,
  onRetryItem,
  onRecoverImaTarget,
  onStopSync,
  onClose
}: {
  preflight: BulkPreflightState;
  result?: BulkExportResponse;
  exportError?: string;
  run?: BulkExportRun;
  stop?: BulkStopState;
  progress?: BulkExportProgress;
  progressError?: string;
  strategy: BulkExportStrategy;
  destination: ExportDestination;
  imaBodyExportConfirmed: boolean;
  concurrency: number;
  excludeWithoutExportableNotes: boolean;
  selectedBookIds: string[];
  searchQuery: string;
  onStrategyChange: (strategy: BulkExportStrategy) => void;
  onDestinationChange: (destination: ExportDestination) => void;
  onImaBodyExportConfirmedChange: (confirmed: boolean) => void;
  onOpenTargetLink: (url: string, fallbackLabel: string) => void;
  onConcurrencyChange: (concurrency: number) => void;
  onExcludeWithoutExportableNotesChange: (checked: boolean) => void;
  onSearchQueryChange: (query: string) => void;
  onToggleBook: (bookId: string) => void;
  onRefresh: () => void;
  onExport: () => void;
  onClearExportError: () => void;
  onRetryItem: (bookId: string) => void;
  onRecoverImaTarget: (
    bookId: string,
    target: ExportTargetResult,
    action?: ImaUnknownResolution,
  ) => void;
  onStopSync: () => void;
  onClose: () => void;
}) {
  const isSearchComposingRef = useRef(false);
  const [searchDraft, setSearchDraft] = useState(searchQuery);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const exportBoundary = getExportAssetBoundary("bulkNotes");
  const selectedCount = selectedBookIds.length;
  const preflight = preflightState.status === "ready" ? preflightState.data : undefined;
  const exportDisabled =
    !preflight ||
    preflight.items.length === 0 ||
    (destination === "ima" && !imaBodyExportConfirmed) ||
    (strategy === "selectedBooksOnly" && selectedCount === 0);
  const stage = run ? "running" : result ? "result" : exportError ? "exportError" : preflightState.status;
  const showRunProgress = stage === "running" && run?.kind !== "recoverIma";
  const canStopSync = run?.kind === "batch" && strategy === "syncMissingNotes";
  const statusTitle = run?.kind === "retryBook"
    ? `正在重试《${run.title}》`
    : run?.kind === "recoverIma"
      ? "正在处理 Ima 导出恢复"
      : run
        ? bulkExportProgressTitle(strategy)
        : "正在预检本地缓存";
  const statusDescription = run?.kind === "batch"
    ? bulkExportProgressDescription(strategy, concurrency, selectedCount)
    : run
      ? "正在处理当前书籍，请等待结果。"
      : "正在读取本地笔记概览、单本笔记缓存和已生成复盘缓存，不会请求远端内容。";
  const visiblePreflightItems = preflight
    ? filterBulkPreflightItems(preflight.items, strategy === "selectedBooksOnly" ? searchQuery : "")
    : [];

  useEffect(() => {
    const target = stage === "ready" ? closeButtonRef.current : scrollBodyRef.current;
    target?.focus({ preventScroll: true });
  }, [stage]);

  useEffect(() => {
    if (!isSearchComposingRef.current) {
      setSearchDraft(searchQuery);
    }
  }, [searchQuery]);

  function handleSearchQueryInputChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setSearchDraft(value);

    if (!isSearchComposingRef.current && !isNativeInputComposing(event.nativeEvent)) {
      onSearchQueryChange(value);
    }
  }

  function handleSearchQueryCompositionStart() {
    isSearchComposingRef.current = true;
  }

  function handleSearchQueryCompositionEnd(event: ReactCompositionEvent<HTMLInputElement>) {
    const value = event.currentTarget.value;
    isSearchComposingRef.current = false;
    setSearchDraft(value);
    onSearchQueryChange(value);
  }

  return (
    <AppDialog
      open
      onClose={onClose}
      className={stage === "ready" ? "bulk-export-dialog" : "bulk-export-dialog notes-bulk-export-dialog--scrollable"}
      backdropClassName="bulk-export-backdrop"
      ariaLabel="批量导出向导"
      disableEscape={!!run}
      disableBackdropClose
      initialFocusRef={scrollBodyRef}
    >
        <div className="bulk-export-heading">
          <div>
            <p className="section-kicker">批量导出</p>
            <h3>导出笔记与已生成复盘</h3>
            <p>{exportBoundary.summary}</p>
          </div>
          <button
            ref={closeButtonRef}
            className="dialog-close"
            type="button"
            onClick={onClose}
            disabled={!!run}
            aria-label="关闭批量导出向导"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        {stage === "ready" && preflight ? (
          <section className="bulk-export-summary" aria-label="批量导出预检结果">
            <SummaryPill label="可直接导出" value={preflight.readyCount} />
            <SummaryPill label="需要同步" value={preflight.needsSyncCount} />
            <SummaryPill label="无可导出" value={preflight.noContentCount} />
            <SummaryPill label="已有复盘" value={preflight.cachedAiReviewCount} />
          </section>
        ) : null}

        {stage === "ready" && preflight ? (
          <>
            <section className="bulk-export-setup" aria-label="导出设置">
              <section className="bulk-export-boundary" aria-label="批量导出边界">
                <strong>{exportBoundary.title}</strong>
                <p>{exportBoundary.behavior}</p>
                <ul className="asset-boundary-list">
                  <li>来源：{exportBoundary.source}</li>
                  <li>包含：{exportBoundary.includes.join("；")}</li>
                  <li>不包含：{exportBoundary.excludes.join("；")}</li>
                </ul>
              </section>
              <section className="bulk-export-strategies" aria-label="导出策略">
                <StrategyOption
                  value="localCachedOnly"
                  checked={strategy === "localCachedOnly"}
                  title="仅导出本地已缓存内容"
                  description="不会读取微信读书远端；未缓存书籍会在报告中标记需要同步。"
                  onChange={onStrategyChange}
                />
                <StrategyOption
                  value="syncMissingNotes"
                  checked={strategy === "syncMissingNotes"}
                  title="先同步缺失笔记再导出"
                  description="只在本次确认后按有界队列读取缺失书籍，单本失败不阻断整体导出。"
                  onChange={onStrategyChange}
                />
                <StrategyOption
                  value="selectedBooksOnly"
                  checked={strategy === "selectedBooksOnly"}
                  title="只导出选中的书"
                  description="适合先缩小范围；仍遵守当前缓存边界，不自动生成书籍复盘。"
                  onChange={onStrategyChange}
                />
              </section>

              <div className="bulk-export-toolbar">
                <label className="bulk-export-concurrency bulk-export-target-select">
                  <span>导出到</span>
                  <select
                    value={destination}
                    onChange={(event) => onDestinationChange(event.target.value as ExportDestination)}
                  >
                    <option value="markdown">仅 Markdown</option>
                    <option value="obsidian">Markdown + Obsidian</option>
                    <option value="notion">Markdown + Notion</option>
                    <option value="ima">Markdown + Ima</option>
                    <option value="obsidianNotion">Markdown + Obsidian + Notion</option>
                  </select>
                </label>

                {strategy === "syncMissingNotes" ? (
                  <label className="bulk-export-concurrency">
                    <span>同步并发</span>
                    <select
                      value={concurrency}
                      onChange={(event) => onConcurrencyChange(Number(event.target.value))}
                    >
                      <option value={1}>1</option>
                      <option value={2}>2（推荐）</option>
                      <option value={3}>3（上限）</option>
                    </select>
                  </label>
                ) : null}

                <label
                  className="bulk-export-filter-option"
                  title="只处理可能导出 Markdown 的书；只有书签或同步后仍无可导出内容会跳过。"
                >
                  <input
                    type="checkbox"
                    checked={excludeWithoutExportableNotes}
                    onChange={(event) => onExcludeWithoutExportableNotesChange(event.target.checked)}
                  />
                  <strong>排除无划线/想法的书</strong>
                </label>

                {strategy === "selectedBooksOnly" ? (
                  <label className="search-field">
                    <Search aria-hidden="true" size={18} />
                    <input
                      value={searchDraft}
                      onChange={handleSearchQueryInputChange}
                      onCompositionStart={handleSearchQueryCompositionStart}
                      onCompositionEnd={handleSearchQueryCompositionEnd}
                      placeholder="按书名或作者筛选导出书籍"
                    />
                  </label>
                ) : null}

                {strategy === "selectedBooksOnly" ? (
                  <p className="bulk-export-selection-summary">已选择 {selectedCount} 本</p>
                ) : null}
              </div>

              {destination === "notion" || destination === "obsidianNotion" ? (
                <p className="bulk-export-selection-summary">
                  Notion 批量导入按书串行，可能较慢；单本失败不影响其他书，Markdown 始终保留在批量目录。
                </p>
              ) : null}
              {destination === "ima" ? (
                <>
                  <p className="bulk-export-selection-summary">
                    Ima 按书串行创建笔记，并使用设置页保存的默认笔记本和知识库。
                  </p>
                  <label className="asset-export-consent">
                    <input
                      type="checkbox"
                      checked={imaBodyExportConfirmed}
                      onChange={(event) => onImaBodyExportConfirmedChange(event.target.checked)}
                    />
                    <span>我确认：本批次所选书籍的划线、想法和相关元数据将发送到 Ima。</span>
                  </label>
                </>
              ) : null}
            </section>

            <section className="bulk-export-list" aria-label="批量导出书籍预检">
              {visiblePreflightItems.map((item) => (
                <BulkExportPreflightRow
                  key={item.bookId}
                  item={item}
                  strategy={strategy}
                  checked={selectedBookIds.includes(item.bookId)}
                  selectable={strategy === "selectedBooksOnly"}
                  onToggle={onToggleBook}
                />
              ))}
              {visiblePreflightItems.length === 0 ? (
                <p className="bulk-export-empty">没有匹配的导出书籍。</p>
              ) : null}
            </section>
          </>
        ) : null}

        {/* 设置页保持既有短窗布局；其他阶段让正文独立滚动，操作区留在底部。 */}
        {stage !== "ready" ? (
          <div
            key={stage}
            ref={scrollBodyRef}
            className="notes-bulk-export-body"
            role="region"
            aria-label={stage === "result" ? "导出结果明细" : "批量导出详情"}
            tabIndex={0}
          >
            {stage === "loading" || stage === "running" ? (
              <>
                <section className="bulk-export-status" aria-label="批量导出状态">
                  <Loader2 aria-hidden="true" size={20} className="spin" />
                  <div aria-live="polite">
                    <h4>{statusTitle}</h4>
                    <p>{statusDescription}</p>
                    {run ? <p>任务完成前不能关闭此弹窗。</p> : null}
                    {canStopSync && stop?.status === "requested" ? <p>已请求停止，正在等待任务收尾。</p> : null}
                    {canStopSync && stop?.status === "error" ? <p role="alert">停止请求失败：{stop.message}</p> : null}
                    {showRunProgress && progressError ? (
                      <p role="alert">无法接收实时进度：{progressError}。导出仍在运行，请等待最终结果。</p>
                    ) : null}
                  </div>
                  {canStopSync ? (
                    <button
                      className="text-button notes-bulk-export-stop"
                      type="button"
                      onClick={onStopSync}
                      aria-disabled={stop?.status === "requesting" || stop?.status === "requested"}
                    >
                      {stop?.status === "requesting" ? "正在请求停止…" : "停止后续同步"}
                    </button>
                  ) : null}
                </section>
                {run?.kind === "batch" && preflight ? (
                  <section className="bulk-export-run-summary" aria-label="本次导出摘要">
                    <SummaryPill label="导出策略" value={bulkStrategySummaryValue(strategy, selectedCount)} />
                    <SummaryPill label="可直接导出" value={preflight.readyCount} />
                    <SummaryPill label="需要同步" value={preflight.needsSyncCount} />
                    <SummaryPill label="已有复盘" value={preflight.cachedAiReviewCount} />
                  </section>
                ) : null}
                {showRunProgress && progress ? <BulkExportProgressPanel progress={progress} /> : null}
              </>
            ) : null}

            {stage === "error" && preflightState.status === "error" ? (
              <section className="bulk-export-result bulk-export-result--error" role="alert">
                <div>
                  <h3>批量导出预检失败</h3>
                  <p>{preflightState.message}</p>
                  <p>导出尚未开始。可按当前筛选设置重试预检。</p>
                </div>
              </section>
            ) : null}

            {stage === "result" && result ? (
              <section className="bulk-export-result" aria-label="批量导出报告">
                <div>
                  <h3>导出完成</h3>
                  <p>{result.path}</p>
                  <p>共 {result.report.items.length} 本，以下为全部书籍明细。</p>
                  {exportError ? <p role="alert">书籍导出操作失败：{exportError}</p> : null}
                </div>
                <span>{result.files.length} 个文件</span>
                <div className="bulk-export-result-list">
                  {sortBulkResultItemsFailedFirst(result.report.items).map((item) => (
                    <article className="bulk-export-result-item" key={item.bookId}>
                      <div className="notes-bulk-export-item-details">
                        <p>
                          <strong>{item.title}</strong>
                          {item.author ? <small>{item.author}</small> : null}
                          <span>{bulkStatusLabel(item.status)} · {item.reason}</span>
                          {item.notesFile ? <small>笔记文件：{item.notesFile}</small> : null}
                          {item.aiReviewFile ? <small>复盘文件：{item.aiReviewFile}</small> : null}
                        </p>
                        {(item.targets ?? []).map((target) => (
                          <BulkExportTargetLine
                            key={`${item.bookId}-${target.target}`}
                            target={target}
                            onOpenLink={onOpenTargetLink}
                            onRetryIma={() => onRecoverImaTarget(item.bookId, target)}
                            onResolveIma={(action) => onRecoverImaTarget(item.bookId, target, action)}
                          />
                        ))}
                      </div>
                      {item.status === "failed" ||
                      (item.targets ?? []).some((target) =>
                        target.status === "failed" && !(target.target === "ima" && target.operationId)
                      ) ? (
                        <button
                          className="text-button"
                          type="button"
                          onClick={() => onRetryItem(item.bookId)}
                        >
                          重试 {item.title}
                        </button>
                      ) : null}
                    </article>
                  ))}
                </div>
              </section>
            ) : null}

            {stage === "exportError" && exportError ? (
              <ExportFailurePanel
                ariaLabel="批量导出报告"
                error={exportError}
                contextTitle="当前不会丢失预检结果和导出设置"
                contextDescription="可以直接重试，也可以返回设置调整策略。"
              />
            ) : null}
          </div>
        ) : null}

        <div className="bulk-export-actions">
          {stage === "error" ? (
            <button className="secondary-action" type="button" onClick={onRefresh}>重试预检</button>
          ) : null}
          {stage === "exportError" ? (
            <>
              <button className="text-button" type="button" onClick={onClearExportError}>
                返回设置
              </button>
              <button className="secondary-action" type="button" onClick={onExport} disabled={exportDisabled}>
                重试导出
              </button>
            </>
          ) : null}
          {stage === "ready" || stage === "result" ? (
            <>
              <button className="text-button" type="button" onClick={onRefresh}>重新预检</button>
              {stage === "result" ? (
                <button className="secondary-action" type="button" onClick={onClose}>完成</button>
              ) : (
                <button className="secondary-action" type="button" onClick={onExport} disabled={exportDisabled}>
                  开始导出
                </button>
              )}
            </>
          ) : null}
        </div>
    </AppDialog>
  );
}

function bulkTargetsRequest(
  destination: ExportDestination,
  confirmImaBodyExport = false
): MultiTargetExportRequest | undefined {
  if (destination === "markdown") {
    return undefined;
  }
  const targets = exportTargetsFromDestination(destination);
  return buildMultiTargetExportRequest(targets, confirmImaBodyExport);
}

function sortBulkResultItemsFailedFirst(items: BulkExportResponse["report"]["items"]) {
  return [...items].sort((left, right) => {
    const leftFailed =
      left.status === "failed" ||
      (left.targets ?? []).some((target) =>
        target.status === "failed" || target.status === "partial" || target.status === "unknown"
      );
    const rightFailed =
      right.status === "failed" ||
      (right.targets ?? []).some((target) =>
        target.status === "failed" || target.status === "partial" || target.status === "unknown"
      );
    return Number(rightFailed) - Number(leftFailed);
  });
}

function BulkExportTargetLine({
  target,
  onOpenLink,
  onRetryIma,
  onResolveIma
}: {
  target: ExportTargetResult;
  onOpenLink: (url: string, fallbackLabel: string) => void;
  onRetryIma: () => void;
  onResolveIma: (action: ImaUnknownResolution) => void;
}) {
  const label = exportTargetLabel(target.target);
  return (
    <p className="bulk-export-target-line">
      <strong>{label}：</strong>
      {target.status === "succeeded" ? (
        target.url ? (
          <button
            className="text-button"
            type="button"
            onClick={() => onOpenLink(target.url!, `${label} 页面`)}
          >
            打开 {label} 页面
          </button>
        ) : (
          <span>{target.path ?? "已完成"}</span>
        )
      ) : target.status === "failed" || target.status === "partial" || target.status === "unknown" ? (
        <span>{target.error?.message ?? "失败"}</span>
      ) : (
        <span>已跳过</span>
      )}
      {target.warning ? <small>{target.warning}</small> : null}
      {target.target === "ima" && target.operationId && (target.status === "failed" || target.status === "partial") ? (
        <button className="text-button" type="button" onClick={onRetryIma}>精确重试</button>
      ) : null}
      {target.target === "ima" && target.operationId && target.status === "unknown" ? (
        <span className="bulk-export-target-actions">
          <button className="text-button" type="button" onClick={() => onResolveIma("confirmSucceeded")}>确认成功</button>
          <button className="text-button" type="button" onClick={() => onResolveIma("createNewSnapshot")}>创建新版本</button>
          <button className="text-button" type="button" onClick={() => onResolveIma("abandon")}>放弃</button>
        </span>
      ) : null}
    </p>
  );
}

function StrategyOption({
  value,
  checked,
  title,
  description,
  onChange
}: {
  value: BulkExportStrategy;
  checked: boolean;
  title: string;
  description: string;
  onChange: (strategy: BulkExportStrategy) => void;
}) {
  return (
    <label className="bulk-export-strategy">
      <input
        type="radio"
        name="bulk-export-strategy"
        checked={checked}
        onChange={() => onChange(value)}
      />
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
    </label>
  );
}

function BulkExportProgressPanel({ progress }: { progress: BulkExportProgress }) {
  const percentage = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;
  const activeTitles = progress.active.map((book) => book.title).join("、") || "等待下一个任务";

  return (
    <section className="bulk-export-progress" aria-label="批量导出同步进度" aria-live="polite">
      <div className="bulk-export-progress-heading">
        <div>
          <span>同步进度</span>
          <strong>
            {progress.completed} / {progress.total}
          </strong>
        </div>
        <p>{bulkExportPhaseLabel(progress.phase)}</p>
      </div>
      <div className="bulk-export-progress-track" aria-hidden="true">
        <span style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }} />
      </div>
      <div className="bulk-export-progress-body">
        <p>当前：{activeTitles}</p>
        <p>{progress.message}</p>
      </div>
      <div className="bulk-export-progress-stats">
        <span>已导出 {progress.exported}</span>
        <span>失败 {progress.failed}</span>
        <span>跳过 {progress.skipped}</span>
        <span>未同步 {progress.canceled}</span>
      </div>
      {progress.latest ? (
        <p className="bulk-export-progress-latest">
          最近完成：{progress.latest.title} · {bulkStatusLabel(progress.latest.status)}
        </p>
      ) : null}
    </section>
  );
}

function BulkExportPreflightRow({
  item,
  strategy,
  checked,
  selectable,
  onToggle
}: {
  item: BulkExportPreflightItem;
  strategy: BulkExportStrategy;
  checked: boolean;
  selectable: boolean;
  onToggle: (bookId: string) => void;
}) {
  const rowState = getBulkPreflightRowState(item, strategy, checked);

  return (
    <article className={`bulk-export-row is-${rowState.tone}`}>
      {selectable ? (
        <input
          type="checkbox"
          checked={checked}
          onChange={() => onToggle(item.bookId)}
          aria-label={`选择 ${item.title}`}
        />
      ) : null}
      <div>
        <strong>{item.title}</strong>
        <small>
          {item.author || "暂无作者信息"} · {item.totalNoteCount} 条笔记 · 本地可导出{" "}
          {item.cachedExportableCount} 条
        </small>
        <span>{rowState.reason}</span>
      </div>
      <em>{rowState.label}</em>
      {item.hasCachedAiReview ? <b>已有复盘</b> : null}
    </article>
  );
}

function NotebookBookCard({
  book,
  onOpen
}: {
  book: NotebookBook;
  onOpen: (book: NotebookBook) => void;
}) {
  const totalNotes = calculateTotalNotes(book);

  return (
    <button type="button" className="notebook-card" onClick={() => onOpen(book)}>
      <span className="cover-frame notebook-cover">
        {book.cover ? <img src={book.cover} alt="" /> : <BookOpen aria-hidden="true" size={30} />}
      </span>
      <span className="notebook-card-copy">
        <strong>{book.title}</strong>
        <small>{book.author || "暂无作者信息"}</small>
        <span className="note-count-row">
          <span>
            <Bookmark aria-hidden="true" size={14} />
            {book.noteCount} 划线
          </span>
          <span>
            <MessageSquareText aria-hidden="true" size={14} />
            {book.reviewCount} 想法
          </span>
        </span>
        <span className="notebook-card-footer">
          <b>{totalNotes}</b> 条笔记
          {book.readingProgress !== undefined ? ` · 进度 ${formatProgress(book.readingProgress)}` : ""}
          <ChevronRight aria-hidden="true" size={16} />
        </span>
      </span>
    </button>
  );
}

function ReviewSuggestionCard({
  candidate,
  onOpen
}: {
  candidate: OrganizeCandidate;
  onOpen: (book: NotebookBook) => void;
}) {
  const { book, source } = candidate;
  const totalNotes = calculateTotalNotes(book);

  return (
    <button type="button" className="notes-review-card" onClick={() => onOpen(book)}>
      <span className="notes-review-icon">
        <Sparkles aria-hidden="true" size={18} />
      </span>
      <span>
        <strong>{book.title}</strong>
        <small>{book.author || "暂无作者信息"}</small>
        <em>{source === "manual" ? "手动" : "建议"} · {book.reviewCount} 条想法 · {totalNotes} 条笔记</em>
      </span>
      <ChevronRight aria-hidden="true" size={17} />
    </button>
  );
}

function NotesLoading() {
  return (
    <div className="notes-loading" aria-label="正在读取笔记">
      {Array.from({ length: 6 }).map((_, index) => (
        <span key={index} />
      ))}
    </div>
  );
}

function SummaryPill({ label, value }: { label: string; value: number | string }) {
  return (
    <article className="summary-pill">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function isNativeInputComposing(event: Event): boolean {
  return (event as InputEvent).isComposing === true;
}

function bulkStatusLabel(status: BulkExportPreflightItem["status"]): string {
  switch (status) {
    case "ready":
      return "可导出";
    case "needsSync":
      return "需要同步";
    case "noContent":
      return "无内容";
    case "exported":
      return "已导出";
    case "failed":
      return "失败";
    case "canceled":
      return "未开始同步";
    case "skipped":
    default:
      return "已跳过";
  }
}

function getBulkExportableIds(preflight: BulkExportPreflight): string[] {
  return preflight.items
    .filter((item) => item.status === "ready" || item.status === "needsSync")
    .map((item) => item.bookId);
}

function filterBulkPreflightItems(
  items: BulkExportPreflightItem[],
  query: string
): BulkExportPreflightItem[] {
  const keyword = query.trim().toLowerCase();

  if (!keyword) {
    return items;
  }

  return items.filter((item) => {
    const title = item.title.toLowerCase();
    const author = item.author?.toLowerCase() ?? "";
    return title.includes(keyword) || author.includes(keyword);
  });
}

function getBulkPreflightRowState(
  item: BulkExportPreflightItem,
  strategy: BulkExportStrategy,
  checked: boolean
): { label: string; reason: string; tone: string } {
  if (strategy === "selectedBooksOnly") {
    return {
      label: checked ? "已选" : "未选",
      reason: checked ? item.reason : "不会包含在本次导出中。",
      tone: checked ? item.status : "unselected"
    };
  }

  if (strategy === "syncMissingNotes" && item.status === "needsSync") {
    return {
      label: "将同步",
      reason: "将按队列读取后导出。",
      tone: "willSync"
    };
  }

  return {
    label: bulkStatusLabel(item.status),
    reason: item.reason,
    tone: item.status
  };
}

function bulkExportProgressTitle(strategy: BulkExportStrategy): string {
  switch (strategy) {
    case "syncMissingNotes":
      return "正在同步缺失笔记并导出";
    case "selectedBooksOnly":
      return "正在导出选中的书";
    case "localCachedOnly":
    default:
      return "正在导出本地已缓存内容";
  }
}

function bulkExportPhaseLabel(phase: BulkExportProgress["phase"]): string {
  switch (phase) {
    case "preparing":
      return "准备导出";
    case "exportingCached":
      return "导出本地缓存";
    case "syncing":
      return "同步缺失笔记";
    case "writingReport":
      return "写入报告";
    case "completed":
    default:
      return "导出完成";
  }
}

function bulkStrategySummaryValue(strategy: BulkExportStrategy, selectedCount: number): string {
  switch (strategy) {
    case "syncMissingNotes":
      return "同步后导出";
    case "selectedBooksOnly":
      return `${selectedCount} 本选中`;
    case "localCachedOnly":
    default:
      return "仅本地缓存";
  }
}

function bulkExportProgressDescription(
  strategy: BulkExportStrategy,
  concurrency: number,
  selectedCount: number
): string {
  switch (strategy) {
    case "syncMissingNotes":
      return `当前同步并发 ${concurrency}。停止不等于取消导出：只停止未开始的同步和后续外部写入。进行中的任务不受影响，已完成的文件会保留，仍会生成报告。`;
    case "selectedBooksOnly":
      return `正在处理 ${selectedCount} 本选中书籍。`;
    case "localCachedOnly":
    default:
      return "只导出本地已缓存笔记和已有复盘，未缓存书籍会在报告中标记需要同步。";
  }
}

function filterBooks(books: NotebookBook[], query: string): NotebookBook[] {
  const keyword = query.trim().toLowerCase();

  if (!keyword) {
    return books;
  }

  return books.filter((book) => {
    const title = book.title.toLowerCase();
    const author = book.author?.toLowerCase() ?? "";
    return title.includes(keyword) || author.includes(keyword);
  });
}
