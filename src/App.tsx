import { Suspense, lazy, startTransition, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  BarChart3,
  BookOpen,
  Bookmark,
  Compass,
  ChevronDown,
  type LucideIcon,
  FileText,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Library,
  NotebookPen,
  Search,
  Settings,
  ShieldCheck,
  Waypoints,
  X,
} from "lucide-react";
import { AppTitleBar } from "./components/AppTitleBar";
import { AppUpdateDialog } from "./components/AppUpdateDialog";
import {
  BottomNavigation,
  type BottomNavigationId,
} from "./components/BottomNavigation";
import { ReadingAssistantLauncher } from "./components/ReadingAssistantLauncher";
import { useToast } from "./components/ToastProvider";
import { BookSearchDialog } from "./components/BookSearchDialog";
import type { BookSearchResult } from "./lib/book-search";
import type { SettingsCategoryId } from "./pages/SettingsPage";
import type { BookDecisionSession } from "./pages/book-decision-input-model";
import {
  type ReadingStatsCache,
  upsertReadingStatsCache,
} from "./pages/reading-stats-period";
import {
  getBookDetail,
  getBookshelf,
  getCommandErrorInfo,
  getCommandErrorMessage,
  getCredentialStatus,
  getAppUpdateRuntime,
  openBookInWeread,
  prepareAppUpdate,
  downloadPreparedAppUpdate,
  withSyncTiming,
  syncShelf,
  type BookDetailResponse,
  type BookshelfResponse,
  type CommandErrorInfo,
  type NotebookOverviewResponse,
  type ReadingStatsResponse,
} from "./lib/reading-api";
import {
  readUserPreferences,
  writeUserPreferences,
  type UserPreferences,
} from "./lib/preferences";
import { APP_UPDATE_RELEASE_PAGE_URL } from "./lib/app-update-config";
import type {
  AppUpdateNoticeState,
  AppUpdateRuntime,
  AppUpdateStatus,
  AssistantContextScope,
  BookNotes,
  CredentialStatus,
  NotebookBook,
  ReadingStatsMode,
  SearchResult,
  ShelfEntry,
  AIAssetVersionDetail,
  PreparedAssetUpdate,
} from "./lib/types";
import {
  markAppUpdateChecked,
  markAppUpdateDismissed,
  markAppUpdateReviewed,
  pruneAppUpdateNoticeState,
  readAppUpdateNoticeState,
  shouldAutoCheckForAppUpdate,
  shouldAutoShowAppUpdateDialog,
  shouldShowAppUpdateBadge,
  writeAppUpdateNoticeState
} from "./lib/app-updates";

const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((module) => ({ default: module.DashboardPage })),
);
const BookshelfPage = lazy(() =>
  import("./pages/BookshelfPage").then((module) => ({ default: module.BookshelfPage })),
);
const CandidateBookshelfPage = lazy(() =>
  import("./pages/CandidateBookshelfPage").then((module) => ({ default: module.CandidateBookshelfPage })),
);
const LocalLibraryPage = lazy(() =>
  import("./pages/LocalLibraryPage").then((module) => ({ default: module.LocalLibraryPage })),
);
const LocalReaderPage = lazy(() =>
  import("./pages/LocalReaderPage").then((module) => ({ default: module.LocalReaderPage })),
);
const BookDecisionPage = lazy(() =>
  import("./pages/BookDecisionPage").then((module) => ({ default: module.BookDecisionPage })),
);
const BookDetailPage = lazy(() =>
  import("./pages/BookDetailPage").then((module) => ({ default: module.BookDetailPage })),
);
const NotesPage = lazy(() =>
  import("./pages/NotesPage").then((module) => ({ default: module.NotesPage })),
);
const BookNotesPage = lazy(() =>
  import("./pages/BookNotesPage").then((module) => ({ default: module.BookNotesPage })),
);
const BookAiSummaryPage = lazy(() =>
  import("./pages/BookAiSummaryPage").then((module) => ({ default: module.BookAiSummaryPage })),
);
const ReadingRoutePage = lazy(() =>
  import("./pages/ReadingRoutePage").then((module) => ({ default: module.ReadingRoutePage })),
);
const StatisticsPage = lazy(() =>
  import("./pages/StatisticsPage").then((module) => ({ default: module.StatisticsPage })),
);
const ReadingHubPage = lazy(() =>
  import("./pages/ReadingHubPage").then((module) => ({ default: module.ReadingHubPage })),
);
const DiscoveryPage = lazy(() =>
  import("./pages/DiscoveryPage").then((module) => ({ default: module.DiscoveryPage })),
);
const MinePage = lazy(() =>
  import("./pages/MinePage").then((module) => ({ default: module.MinePage })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })),
);
const ReadingAssistantPanel = lazy(() =>
  import("./components/ReadingAssistantPanel").then((module) => ({ default: module.ReadingAssistantPanel })),
);

type ReadingHubTab = "books" | "guides" | "report";
type ShelfTab = "wechat" | "candidate" | "local";

type ViewId =
  | "dashboard"
  | "shelf"
  | "candidateShelf"
  | "localLibrary"
  | "localReader"
  | "bookDecision"
  | "bookDetail"
  | "notes"
  | "bookNotes"
  | "bookAiSummary"
  | "readingRoute"
  | "stats"
  | "readingReview"
  | "discovery"
  | "mine";

type NavigationId = ViewId | "settings";

type NavigationItem = {
  id: NavigationId;
  label: string;
  description: string;
  icon: LucideIcon;
};

type ReadingReviewSubItem = {
  id: ReadingHubTab;
  label: string;
  description: string;
  icon: LucideIcon;
};

type ShelfSubItem = {
  id: ShelfTab;
  viewId: Extract<ViewId, "shelf" | "candidateShelf" | "localLibrary">;
  label: string;
  description: string;
  icon: LucideIcon;
};

type SidebarMenuId = "shelf" | "readingReview";

type SidebarMenuState = {
  shelf: boolean;
  readingReview: boolean;
};

const navigationItems: NavigationItem[] = [
  { id: "dashboard", label: "总览", description: "阅读状态", icon: BookOpen },
  { id: "shelf", label: "书架", description: "书籍和听书", icon: Library },
  { id: "notes", label: "笔记", description: "划线和想法", icon: Bookmark },
  { id: "stats", label: "统计", description: "时间和偏好", icon: BarChart3 },
  {
    id: "readingReview",
    label: "复盘",
    description: "AI 阅读报告",
    icon: NotebookPen,
  },
  { id: "discovery", label: "发现", description: "搜索和推荐", icon: Compass },
  { id: "settings", label: "设置", description: "本地数据", icon: Settings },
];

const shelfSubItems: ShelfSubItem[] = [
  {
    id: "wechat",
    viewId: "shelf",
    label: "微信书架",
    description: "同步资产",
    icon: Library,
  },
  {
    id: "candidate",
    viewId: "candidateShelf",
    label: "候选书架",
    description: "本地候选",
    icon: Compass,
  },
  {
    id: "local",
    viewId: "localLibrary",
    label: "本地书库",
    description: "EPUB/TXT/MD",
    icon: FileText,
  },
];

const readingReviewSubItems: ReadingReviewSubItem[] = [
  { id: "books", label: "书籍复盘", description: "单本复盘", icon: BookOpen },
  { id: "guides", label: "阅读指南", description: "路线资产", icon: Waypoints },
  { id: "report", label: "阅读报告", description: "周期画像", icon: BarChart3 },
];

type BottomNavigationContext = {
  detailBackView?: "dashboard" | "shelf" | "candidateShelf" | "bookDecision" | "discovery";
  bookAiBackView?: "bookDetail" | "bookNotes" | "readingReview";
};

const SIDEBAR_COLLAPSED_KEY = "wxreadmaster.sidebarCollapsed";
const MOBILE_SHELL_MEDIA_QUERY = "(max-width: 980px)";

type PreparedAssetBook = {
  bookId: string;
  title: string;
  author?: string;
  cover?: string;
  category?: string;
};

type AppUpdateInstallProgress = {
  phase: "downloading" | "installing";
  downloadedBytes: number;
  totalBytes?: number;
};

function extractPreparedRouteCandidateBookIds(detail: AIAssetVersionDetail): string[] | undefined {
  if (detail.feature !== "reading-route") {
    return undefined;
  }

  const currentBookId = detail.readingRoute?.books[0]?.bookId ?? detail.scopeId.match(/^book:([^:]+)/)?.[1];
  const candidateIds = (detail.readingRoute?.books ?? [])
    .map((book) => book.bookId)
    .filter((bookId) => bookId && bookId !== currentBookId);

  return candidateIds.length > 0 ? Array.from(new Set(candidateIds)) : undefined;
}

function getInitialSystemPrefersDark(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function isAndroidRuntime(userAgent?: string): boolean {
  const runtimeUserAgent =
    userAgent ?? (typeof navigator === "undefined" ? "" : navigator.userAgent);

  return /Android/i.test(runtimeUserAgent);
}

export function getInitialIsMobileShell(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return isMobileShellViewport(window.matchMedia);
}

export function isMobileShellViewport(
  matchMedia: (query: string) => Pick<MediaQueryList, "matches">,
): boolean {
  return matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches;
}

function getInitialPreferences(): UserPreferences {
  return readUserPreferences();
}

function AppViewFallback() {
  return (
    <div className="app-view-loading" role="status" aria-live="polite">
      正在加载页面...
    </div>
  );
}

function getInitialSidebarCollapsed(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
}

export function createCollapsedSidebarMenuState(): SidebarMenuState {
  return {
    shelf: false,
    readingReview: false,
  };
}

export function openSidebarMenuState(menu: SidebarMenuId): SidebarMenuState {
  return {
    shelf: menu === "shelf",
    readingReview: menu === "readingReview",
  };
}

export function toggleSidebarMenuState(
  current: SidebarMenuState,
  menu: SidebarMenuId,
): SidebarMenuState {
  const nextOpen = !current[menu];

  if (!nextOpen) {
    return createCollapsedSidebarMenuState();
  }

  return openSidebarMenuState(menu);
}

function resolveReadingAssistantContext({
  activeView,
  detailEntry,
  selectedNotebookBook,
  readingHubTab,
}: {
  activeView: ViewId;
  detailEntry?: ShelfEntry;
  selectedNotebookBook?: NotebookBook;
  readingHubTab: ReadingHubTab;
}): { scope: AssistantContextScope; entityId?: string } {
  if (activeView === "bookDetail" || activeView === "readingRoute") {
    return {
      scope: "bookDetail",
      entityId: detailEntry?.id,
    };
  }

  if (activeView === "bookNotes" || activeView === "bookAiSummary") {
    return {
      scope: "bookNotes",
      entityId: selectedNotebookBook?.bookId,
    };
  }

  if (activeView === "stats") {
    return { scope: "readingStats" };
  }

  if (activeView === "candidateShelf" || activeView === "bookDecision") {
    return { scope: "candidateShelf" };
  }

  if (activeView === "readingReview" && readingHubTab === "report") {
    return { scope: "readingStats" };
  }

  return { scope: "global" };
}

export function resolveBottomNavigationId(
  activeView: ViewId,
  context: BottomNavigationContext = {},
): BottomNavigationId | undefined {
  if (activeView === "bookDetail") {
    if (context.detailBackView === "dashboard") {
      return "dashboard";
    }

    if (context.detailBackView === "discovery") {
      return "mine";
    }
  }

  if (
    activeView === "shelf" ||
    activeView === "candidateShelf" ||
    activeView === "localLibrary" ||
    activeView === "bookDecision" ||
    activeView === "bookDetail"
  ) {
    return "shelf";
  }

  if (activeView === "notes" || activeView === "bookNotes") {
    return "notes";
  }

  if (
    activeView === "readingReview" ||
    activeView === "readingRoute" ||
    (activeView === "bookAiSummary" &&
      context.bookAiBackView === "readingReview")
  ) {
    return "readingReview";
  }

  if (activeView === "dashboard") {
    return "dashboard";
  }

  if (activeView === "stats" || activeView === "discovery" || activeView === "mine") {
    return "mine";
  }

  if (activeView === "bookAiSummary") {
    return "notes";
  }

  return undefined;
}

export function App() {
  const [preferences, setPreferences] = useState(getInitialPreferences);
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    getInitialSystemPrefersDark,
  );
  const [isMobileShell, setIsMobileShell] = useState(getInitialIsMobileShell);
  const [activeView, setActiveView] = useState<ViewId>(
    preferences.defaultStartPage,
  );
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(
    getInitialSidebarCollapsed,
  );
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isBookSearchOpen, setIsBookSearchOpen] = useState(false);
  const searchOpenedFromDrawer = useRef(false);
  const [credentialStatus, setCredentialStatus] = useState<CredentialStatus>();
  const [bookshelf, setBookshelf] = useState<BookshelfResponse>();
  const [detailEntry, setDetailEntry] = useState<ShelfEntry>();
  const [detailBackView, setDetailBackView] = useState<
    "dashboard" | "shelf" | "candidateShelf" | "bookDecision" | "discovery"
  >("shelf");
  const [discoverySeedBook, setDiscoverySeedBook] = useState<SearchResult>();
  const [discoveryInitialQuery, setDiscoveryInitialQuery] = useState<{
    keyword: string;
    nonce: number;
  }>();
  const [bookDetailCache, setBookDetailCache] = useState<
    Record<string, BookDetailResponse>
  >({});
  const [notesOverview, setNotesOverview] =
    useState<NotebookOverviewResponse>();
  const [bookNotesCache, setBookNotesCache] = useState<
    Record<string, BookNotes>
  >({});
  const [readingStatsCache, setReadingStatsCache] =
    useState<ReadingStatsCache>({});
  const [bookDecisionSession, setBookDecisionSession] =
    useState<BookDecisionSession>();
  const [selectedLocalBookId, setSelectedLocalBookId] = useState<string>();
  const [selectedNotebookBook, setSelectedNotebookBook] =
    useState<NotebookBook>();
  const [bookNotesBackView, setBookNotesBackView] = useState<
    "bookDetail" | "notes"
  >("notes");
  const [bookAiBackView, setBookAiBackView] = useState<
    "bookDetail" | "bookNotes" | "readingReview"
  >("bookNotes");
  const [preparedAssetUpdateIntent, setPreparedAssetUpdateIntent] =
    useState<PreparedAssetUpdate>();
  const [readingHubTab, setReadingHubTab] = useState<ReadingHubTab>("books");
  const [sidebarMenuState, setSidebarMenuState] = useState(
    createCollapsedSidebarMenuState,
  );
  const [bookDetail, setBookDetail] = useState<BookDetailResponse>();
  const [bookReloadKey, setBookReloadKey] = useState(0);
  const [isBookLoading, setIsBookLoading] = useState(false);
  const [isOpeningBook, setIsOpeningBook] = useState(false);
  const [bookError, setBookError] = useState<CommandErrorInfo>();
  const [bookLinkMessage, setBookLinkMessage] = useState<string>();
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [commandError, setCommandError] = useState<CommandErrorInfo>();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [hasSettingsMounted, setHasSettingsMounted] = useState(false);
  const [settingsPreferredCategory, setSettingsPreferredCategory] =
    useState<SettingsCategoryId>();
  const [isReadingAssistantOpen, setIsReadingAssistantOpen] = useState(false);
  const [hasReadingAssistantMounted, setHasReadingAssistantMounted] =
    useState(false);
  const [readingAssistantOverrideContext, setReadingAssistantOverrideContext] = useState<{
    scope: AssistantContextScope;
    entityId?: string;
  }>();
  const [readingAssistantInitialDraft, setReadingAssistantInitialDraft] = useState<{
    text: string;
    nonce: number;
  }>();
  const [candidateShelfRefreshKey, setCandidateShelfRefreshKey] = useState(0);
  const [appUpdateRuntime, setAppUpdateRuntime] = useState<AppUpdateRuntime>();
  const [appUpdateStatus, setAppUpdateStatus] = useState<AppUpdateStatus>();
  const [isCheckingForAppUpdate, setIsCheckingForAppUpdate] = useState(false);
  const [isInstallingAppUpdate, setIsInstallingAppUpdate] = useState(false);
  const [isAppUpdateDialogOpen, setIsAppUpdateDialogOpen] = useState(false);
  const [appUpdateNoticeState, setAppUpdateNoticeState] =
    useState<AppUpdateNoticeState>(readAppUpdateNoticeState);
  const [appUpdateProgress, setAppUpdateProgress] =
    useState<AppUpdateInstallProgress>();
  const mobileSidebarTriggerRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const [hasShelfDetailReturn, setHasShelfDetailReturn] = useState(false);
  const shelfReturnScrollRef = useRef<number>();
  const shouldKeepShelfMounted = hasShelfDetailReturn && (
    activeView === "bookDetail" || activeView === "readingRoute" ||
    activeView === "bookNotes" || activeView === "bookAiSummary"
  );
  const pendingAppUpdateRef = useRef<
    Awaited<ReturnType<typeof prepareAppUpdate>>["update"]
  >(null);
  const { showToast } = useToast();
  const activeDetailEntry = detailEntry;
  const resolvedReadingAssistantContext = resolveReadingAssistantContext({
    activeView,
    detailEntry: activeDetailEntry,
    selectedNotebookBook,
    readingHubTab,
  });
  const readingAssistantContext =
    readingAssistantOverrideContext ?? resolvedReadingAssistantContext;
  const effectiveTheme =
    preferences.themeMode === "system"
      ? systemPrefersDark
        ? "dark"
        : "light"
      : preferences.themeMode;
  const activeItem =
    activeView === "bookDetail"
      ? {
          label: "书籍详情",
          description: activeDetailEntry?.title ?? "阅读进度",
          icon: BookOpen,
        }
      : activeView === "bookNotes" ||
          activeView === "bookAiSummary" ||
          activeView === "readingRoute"
        ? {
            label:
              activeView === "bookAiSummary"
                ? "书籍复盘"
                : activeView === "readingRoute"
                  ? "本书阅读指南"
                  : "单本笔记",
            description: selectedNotebookBook?.title ?? "划线和想法",
            icon: Bookmark,
          }
        : activeView === "readingReview"
          ? (readingReviewSubItems.find((item) => item.id === readingHubTab) ??
            readingReviewSubItems[0])
            : activeView === "candidateShelf"
              ? (shelfSubItems.find((item) => item.viewId === "candidateShelf") ??
                navigationItems[1])
            : activeView === "localLibrary"
              ? (shelfSubItems.find((item) => item.viewId === "localLibrary") ??
                navigationItems[1])
            : activeView === "localReader"
              ? {
                  label: "本地阅读",
                  description: "TXT 阅读器",
                  icon: FileText,
                }
            : activeView === "bookDecision"
              ? {
                  label: "选书决策",
                  description: "候选取舍",
                  icon: Compass,
                }
            : activeView === "mine"
              ? {
                  label: "我的",
                  description: "本机工作台",
                  icon: Settings,
                }
             : (navigationItems.find((item) => item.id === activeView) ??
               navigationItems[0]);
  const hasPendingAppUpdate = shouldShowAppUpdateBadge(
    appUpdateStatus,
    appUpdateNoticeState,
  );
  const appUpdateProgressLabel = formatAppUpdateProgress(appUpdateProgress);
  const isAndroidShell = isAndroidRuntime();
  const bottomNavigationActiveId = resolveBottomNavigationId(activeView, {
    detailBackView,
    bookAiBackView,
  });
  const shouldShowBottomNavigation =
    isMobileShell && activeView !== "localReader";

  useEffect(() => {
    if (activeView === "localReader") {
      return;
    }

    const shelfReturnTop = activeView === "shelf" ? shelfReturnScrollRef.current : undefined;
    workspaceRef.current?.scrollTo({ top: shelfReturnTop ?? 0, left: 0 });
    if (!shouldKeepShelfMounted) {
      shelfReturnScrollRef.current = undefined;
      setHasShelfDetailReturn(false);
    }
  }, [activeView, readingHubTab]);

  useEffect(() => {
    let isMounted = true;

    async function loadInitialState() {
      setIsLoading(true);
      setCommandError(undefined);

      const [credentialResult, bookshelfResult] = await Promise.allSettled([
        withSyncTiming("getCredentialStatus", () => getCredentialStatus()),
        withSyncTiming("getBookshelf", () => getBookshelf()),
      ]);

      if (!isMounted) {
        return;
      }

      if (credentialResult.status === "fulfilled") {
        setCredentialStatus(credentialResult.value);
      } else {
        setCommandError(getCommandErrorInfo(credentialResult.reason));
      }

      if (bookshelfResult.status === "fulfilled") {
        startTransition(() => {
          setBookshelf(bookshelfResult.value);
        });
      } else {
        setCommandError(getCommandErrorInfo(bookshelfResult.reason));
      }

      setIsLoading(false);
    }

    void loadInitialState();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem(
      SIDEBAR_COLLAPSED_KEY,
      String(isSidebarCollapsed),
    );
  }, [isSidebarCollapsed]);

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_SHELL_MEDIA_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobileShell(event.matches);
      if (!event.matches) {
        closeMobileSidebar();
      }
    };

    setIsMobileShell(mediaQuery.matches);
    mediaQuery.addEventListener("change", handleChange);

    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    const sidebar = sidebarRef.current;
    if (!isMobileShell || !isMobileSidebarOpen || !sidebar) {
      return;
    }

    const getFocusableElements = () =>
      Array.from(
        sidebar.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (element) =>
          element.getClientRects().length > 0 &&
          getComputedStyle(element).visibility === "visible",
      );
    const backgroundElements = Array.from(sidebar.parentElement?.children ?? [])
      .filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          element !== sidebar &&
          !element.classList.contains("sidebar-scrim"),
      )
      .map((element) => ({ element, wasInert: element.inert }));

    for (const { element } of backgroundElements) {
      element.inert = true;
    }

    const focusFrame = window.requestAnimationFrame(() => {
      (getFocusableElements()[0] ?? sidebar).focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobileSidebar({ restoreFocus: true });
        return;
      }
      if (event.key !== "Tab") {
        return;
      }

      const focusableElements = getFocusableElements();
      const first = focusableElements[0] ?? sidebar;
      const last = focusableElements[focusableElements.length - 1] ?? sidebar;
      const active = document.activeElement;
      if (!sidebar.contains(active) || active === sidebar) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", handleKeyDown);
      for (const { element, wasInert } of backgroundElements) {
        element.inert = wasInert;
      }
    };
  }, [isMobileShell, isMobileSidebarOpen]);

  useEffect(() => {
    if (isAndroidShell || activeView === "localLibrary" || isBookSearchOpen) return;
    function handleBookSearchShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      if (!isMobileSidebarOpen && document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      searchOpenedFromDrawer.current = isMobileSidebarOpen;
      setIsMobileSidebarOpen(false);
      setIsBookSearchOpen(true);
    }
    window.addEventListener("keydown", handleBookSearchShortcut);
    return () => window.removeEventListener("keydown", handleBookSearchShortcut);
  }, [activeView, isAndroidShell, isBookSearchOpen, isMobileSidebarOpen]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => setSystemPrefersDark(query.matches);

    handleChange();
    query.addEventListener("change", handleChange);

    return () => {
      query.removeEventListener("change", handleChange);
    };
  }, []);

  function handlePreferencesChange(nextPreferences: UserPreferences) {
    const normalized = writeUserPreferences(
      window.localStorage,
      nextPreferences,
    );
    setPreferences(normalized);
  }

  function persistAppUpdateNoticeState(nextState: AppUpdateNoticeState) {
    const normalized = writeAppUpdateNoticeState(
      window.localStorage,
      nextState,
    );
    setAppUpdateNoticeState(normalized);
    return normalized;
  }

  function closeMobileSidebar(options: { restoreFocus?: boolean } = {}) {
    setIsMobileSidebarOpen(false);

    if (options.restoreFocus) {
      window.requestAnimationFrame(() => {
        mobileSidebarTriggerRef.current?.focus();
      });
    }
  }

  useEffect(() => {
    let isMounted = true;

    async function loadAppUpdateRuntimeState() {
      try {
        const runtime = await getAppUpdateRuntime();
        if (!isMounted) {
          return;
        }

        setAppUpdateRuntime(runtime);
        setAppUpdateNoticeState((current) => {
          const next = pruneAppUpdateNoticeState(current, runtime.currentVersion);
          writeAppUpdateNoticeState(window.localStorage, next);
          return next;
        });
      } catch {
        // 更新能力读取失败时静默降级，避免影响主界面加载。
      }
    }

    void loadAppUpdateRuntimeState();

    return () => {
      isMounted = false;
    };
  }, []);

  async function handleCheckForAppUpdate({
    source = "manual",
    openDialogOnAvailable = false,
  }: {
    source?: "manual" | "auto";
    openDialogOnAvailable?: boolean;
  } = {}) {
    setIsCheckingForAppUpdate(true);

    try {
      const runtime = appUpdateRuntime ?? (await getAppUpdateRuntime());
      setAppUpdateRuntime(runtime);

      const prepared = await prepareAppUpdate(runtime);
      pendingAppUpdateRef.current = prepared.update;
      setAppUpdateStatus(prepared.status);
      persistAppUpdateNoticeState(
        markAppUpdateChecked(appUpdateNoticeState),
      );

      if (!prepared.status.available) {
        setIsAppUpdateDialogOpen(false);
        if (source === "manual") {
          showToast({
            message: `当前已是最新版本 ${prepared.status.currentVersion}。`,
            tone: "success",
          });
        }
        return prepared.status;
      }

      if (source === "manual") {
        showToast({
          message: prepared.status.supportsNativeUpdater
            ? `发现新版本 ${prepared.status.latestVersion || "未知版本"}，请先查看摘要后再安装。`
            : `发现新版本 ${prepared.status.latestVersion || "未知版本"}，请先查看摘要，再前往下载。`,
          tone: "warning",
        });
      }

      if (
        openDialogOnAvailable &&
        shouldAutoShowAppUpdateDialog(prepared.status, appUpdateNoticeState)
      ) {
        setIsAppUpdateDialogOpen(true);
      }

      return prepared.status;
    } finally {
      setIsCheckingForAppUpdate(false);
    }
  }

  async function handleInstallAppUpdate() {
    setIsInstallingAppUpdate(true);
    setAppUpdateProgress(undefined);

    try {
      const supportsNativeUpdater =
        appUpdateStatus?.supportsNativeUpdater ??
        appUpdateRuntime?.supportsNativeUpdater ??
        false;

      if (!supportsNativeUpdater) {
        await openUrl(APP_UPDATE_RELEASE_PAGE_URL);
        setIsAppUpdateDialogOpen(false);
        showToast({
          message: `已打开 ${appUpdateStatus?.latestVersion || "最新版本"} 发布页，请按系统提示下载安装包。`,
          tone: "success",
        });
        return;
      }

      let preparedUpdate = pendingAppUpdateRef.current;

      if (!preparedUpdate) {
        const prepared = await prepareAppUpdate(appUpdateRuntime);
        pendingAppUpdateRef.current = prepared.update;
        setAppUpdateStatus(prepared.status);
        preparedUpdate = prepared.update;

        if (!preparedUpdate) {
          throw new Error("请先检查更新，确认存在可安装的新版本。");
        }
      }

      showToast({
        message: `正在下载并安装 ${appUpdateStatus?.latestVersion || "新版本"}。`,
        tone: "warning",
      });
      setIsAppUpdateDialogOpen(false);

      await downloadPreparedAppUpdate(preparedUpdate, (event) => {
        if (event.event === "Started") {
          setAppUpdateProgress({
            phase: "downloading",
            downloadedBytes: 0,
            totalBytes: event.data.contentLength,
          });
          return;
        }

        if (event.event === "Progress") {
          setAppUpdateProgress((current) => ({
            phase: "downloading",
            downloadedBytes:
              (current?.downloadedBytes ?? 0) + event.data.chunkLength,
            totalBytes: current?.totalBytes,
          }));
          return;
        }

        setAppUpdateProgress((current) =>
          current
            ? {
                ...current,
                phase: "installing",
              }
            : {
                phase: "installing",
                downloadedBytes: 0,
              },
        );
      });

      setIsAppUpdateDialogOpen(false);
      showToast({
        message: "更新已下载并开始安装，完成后请重新启动应用。",
        tone: "success",
      });
    } finally {
      setIsInstallingAppUpdate(false);
    }
  }

  function handleViewAppUpdate() {
    handleOpenSettings("updates");
    setIsAppUpdateDialogOpen(false);
  }

  function handleDismissAppUpdateDialog() {
    persistAppUpdateNoticeState(
      markAppUpdateDismissed(
        appUpdateNoticeState,
        appUpdateStatus?.latestVersion,
      ),
    );
    setIsAppUpdateDialogOpen(false);
  }

  function handleReviewedAppUpdate() {
    persistAppUpdateNoticeState(
      markAppUpdateReviewed(
        appUpdateNoticeState,
        appUpdateStatus?.latestVersion,
      ),
    );
  }

  useEffect(() => {
    if (!appUpdateRuntime || !shouldAutoCheckForAppUpdate(appUpdateNoticeState)) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void handleCheckForAppUpdate({
        source: "auto",
        openDialogOnAvailable: true,
      }).catch(() => undefined);
    }, 5000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [appUpdateNoticeState, appUpdateRuntime]);

  useEffect(() => {
    let isMounted = true;

    async function loadBookDetail() {
      if (activeView !== "bookDetail" || activeDetailEntry?.type !== "book") {
        return;
      }

      setIsBookLoading(true);
      setBookError(undefined);
      setBookLinkMessage(undefined);

      const cached = bookDetailCache[activeDetailEntry.id];
      if (cached && bookReloadKey === 0) {
        setBookDetail(cached);
        setIsBookLoading(false);
        return;
      }

      setBookDetail(undefined);

      try {
        const response = await getBookDetail(activeDetailEntry.id);
        if (isMounted) {
          setBookDetail(response);
          setBookDetailCache((current) => ({
            ...current,
            [activeDetailEntry.id]: response,
          }));
          setBookReloadKey(0);
        }
      } catch (error) {
        if (isMounted) {
          setBookError(getCommandErrorInfo(error));
        }
      } finally {
        if (isMounted) {
          setIsBookLoading(false);
        }
      }
    }

    void loadBookDetail();

    return () => {
      isMounted = false;
    };
  }, [
    activeView,
    activeDetailEntry?.id,
    activeDetailEntry?.type,
    bookReloadKey,
    bookDetailCache,
  ]);

  function handleNavigate(nextView: ViewId) {
    if (nextView !== "bookAiSummary" && nextView !== "readingRoute") {
      setPreparedAssetUpdateIntent(undefined);
    }

    closeMobileSidebar();
    setSidebarMenuState(createCollapsedSidebarMenuState());
    startTransition(() => {
      setActiveView(nextView);
    });
  }

  function handleOpenSettings(preferredCategory?: SettingsCategoryId) {
    closeMobileSidebar();
    setSidebarMenuState(createCollapsedSidebarMenuState());
    setSettingsPreferredCategory(preferredCategory);
    setHasSettingsMounted(true);
    setIsSettingsOpen(true);
  }

  function handleOpenReadingAssistant() {
    setReadingAssistantOverrideContext(undefined);
    setReadingAssistantInitialDraft(undefined);
    setHasReadingAssistantMounted(true);
    setIsReadingAssistantOpen(true);
  }

  function handleCloseReadingAssistant() {
    setIsReadingAssistantOpen(false);
    setReadingAssistantOverrideContext(undefined);
    setReadingAssistantInitialDraft(undefined);
  }

  function handleAskInsight(
    draft: string,
    context?: { scope: AssistantContextScope; entityId?: string },
  ) {
    const normalizedDraft = draft.trim();
    if (!normalizedDraft) {
      return;
    }

    setReadingAssistantOverrideContext(context);
    setReadingAssistantInitialDraft({
      text: normalizedDraft,
      nonce: Date.now(),
    });
    setHasReadingAssistantMounted(true);
    setIsReadingAssistantOpen(true);
  }

  function handleOpenReadingReviewTab(tab: ReadingHubTab) {
    closeMobileSidebar();
    setSidebarMenuState(openSidebarMenuState("readingReview"));
    startTransition(() => {
      setReadingHubTab(tab);
      setActiveView("readingReview");
    });
  }

  function handleOpenShelfTab(tab: ShelfTab) {
    const item =
      shelfSubItems.find((subItem) => subItem.id === tab) ?? shelfSubItems[0];
    closeMobileSidebar();
    setSidebarMenuState(openSidebarMenuState("shelf"));
    startTransition(() => {
      setActiveView(item.viewId);
    });
  }

  function handleOpenLocalBook(bookId: string) {
    closeMobileSidebar();
    setSidebarMenuState(openSidebarMenuState("shelf"));
    setSelectedLocalBookId(bookId);
    startTransition(() => {
      setActiveView("localReader");
    });
  }

  function handleBottomNavigation(nextId: BottomNavigationId) {
    if (nextId === "readingReview") {
      handleOpenReadingReviewTab(readingHubTab);
      return;
    }

    handleNavigate(nextId);
  }

  async function handleSyncShelf() {
    if (credentialStatus?.hasCredential !== true) {
      setCommandError({ message: "请先在设置中保存微信读书 API Key，再同步书架。" });
      handleOpenSettings();
      return;
    }

    setIsSyncing(true);
    setCommandError(undefined);

    try {
      const response = await withSyncTiming("syncShelf", () => syncShelf());
      startTransition(() => {
        setBookshelf(response);
      });
    } catch (error) {
      setCommandError(getCommandErrorInfo(error));
    } finally {
      setIsSyncing(false);
    }
  }

  function handleOpenBookDetail(entry: ShelfEntry) {
    setDetailEntry(entry);
    setDetailBackView("shelf");
    if (entry.type !== "book") {
      return;
    }

    startTransition(() => {
      setActiveView("bookDetail");
    });
  }

  function closeBookSearch() {
    setIsBookSearchOpen(false);
    if (searchOpenedFromDrawer.current) {
      window.requestAnimationFrame(() => mobileSidebarTriggerRef.current?.focus());
    }
  }

  function handleSelectBookSearchResult(result: BookSearchResult) {
    setIsBookSearchOpen(false);
    if (result.source === "local") {
      handleOpenLocalBook(result.book.id);
    } else if (activeView === "shelf") {
      handleOpenDetailFromShelf(result.book);
    } else {
      shelfReturnScrollRef.current = undefined;
      setHasShelfDetailReturn(false);
      handleOpenBookDetail(result.book);
    }
  }

  function handleOpenDetailFromShelf(entry: ShelfEntry) {
    shelfReturnScrollRef.current = workspaceRef.current?.scrollTop;
    setHasShelfDetailReturn(true);
    handleOpenBookDetail(entry);
  }

  function findShelfBookEntry(bookId: string): ShelfEntry | undefined {
    return bookshelf?.snapshot.entries.find(
      (entry) => entry.type === "book" && entry.id === bookId,
    );
  }

  async function handleOpenBookDetailFromAssistant(bookId: string) {
    const entry = findShelfBookEntry(bookId);
    if (entry) {
      handleCloseReadingAssistant();
      handleOpenBookDetail(entry);
      return;
    }

    try {
      const response = await getBookDetail(bookId);
      const detail = response.detail;
      const archivedEntry: ShelfEntry = {
        id: detail.bookId,
        type: "book",
        title: detail.title,
        author: detail.author,
        cover: detail.cover,
        category: detail.category,
        isTop: false,
        isSecret: false,
        raw: detail
      };
      setBookDetailCache((current) => ({
        ...current,
        [detail.bookId]: response
      }));
      setBookDetail(response);
      setBookReloadKey(0);
      handleCloseReadingAssistant();
      handleOpenBookDetail(archivedEntry);
    } catch (error) {
      setCommandError(getCommandErrorInfo(error));
    }
  }

  function handleOpenReadingRouteForShelfEntry(entry: ShelfEntry) {
    if (entry.type !== "book") {
      return;
    }

    setDetailEntry(entry);
    setDetailBackView("dashboard");
    startTransition(() => {
      setActiveView("readingRoute");
    });
  }

  function handleOpenDiscoveredBook(book: SearchResult) {
    setDetailEntry({
      id: book.bookId,
      type: "book",
      title: book.title,
      author: book.author,
      cover: book.cover,
      category: book.category,
      isTop: false,
      isSecret: false,
      raw: book,
    });
    setDetailBackView("discovery");
    startTransition(() => {
      setActiveView("bookDetail");
    });
  }

  function handleOpenCandidateShelfBook(book: SearchResult) {
    setDetailEntry({
      id: book.bookId,
      type: "book",
      title: book.title,
      author: book.author,
      cover: book.cover,
      category: book.category,
      isTop: false,
      isSecret: false,
      raw: book,
    });
    setDetailBackView("candidateShelf");
    startTransition(() => {
      setActiveView("bookDetail");
    });
  }

  function handleBookDecisionGenerated(session: BookDecisionSession) {
    setBookDecisionSession(session);
    setSidebarMenuState(openSidebarMenuState("shelf"));
    startTransition(() => {
      setActiveView("bookDecision");
    });
  }

  function handleFindSimilarFromDetail() {
    if (!bookDetail?.detail.bookId) {
      return;
    }

    setDiscoverySeedBook({
      bookId: bookDetail.detail.bookId,
      title: bookDetail.detail.title,
      author: bookDetail.detail.author,
      cover: bookDetail.detail.cover,
      intro: bookDetail.detail.intro,
      category: bookDetail.detail.category,
      publisher: bookDetail.detail.publisher,
      ratingPercent: bookDetail.detail.ratingPercent,
      ratingCount: bookDetail.detail.ratingCount,
    });
    startTransition(() => {
      setActiveView("discovery");
    });
  }

  function handleSearchShelfEntryInDiscovery(entry: ShelfEntry) {
    setDiscoverySeedBook(undefined);
    setDiscoveryInitialQuery({ keyword: entry.title, nonce: Date.now() });
    startTransition(() => {
      setActiveView("discovery");
    });
  }

  function handleOpenBookNotes(book: NotebookBook) {
    setSelectedNotebookBook(book);
    setBookNotesBackView("notes");
    startTransition(() => {
      setActiveView("bookNotes");
    });
  }

  function handleOpenBookNotesFromDetail() {
    const detail = bookDetail?.detail;
    const bookId = detail?.bookId ?? activeDetailEntry?.id;
    if (!bookId) {
      return;
    }

    setSelectedNotebookBook({
      bookId,
      title: detail?.title ?? activeDetailEntry?.title ?? "未命名书籍",
      author: detail?.author ?? activeDetailEntry?.author,
      cover: detail?.cover ?? activeDetailEntry?.cover,
      reviewCount: 0,
      noteCount: 0,
      bookmarkCount: 0,
      totalNoteCount: 0,
      readingProgress: bookDetail?.progress.progressPercent,
    });
    setBookNotesBackView("bookDetail");
    startTransition(() => {
      setActiveView("bookNotes");
    });
  }

  function handleOpenBookAiSummary(bookId: string, notes: BookNotes) {
    setPreparedAssetUpdateIntent(undefined);
    setBookNotesCache((current) => ({
      ...current,
      [bookId]: notes,
    }));
    setSelectedNotebookBook(notes.book ?? selectedNotebookBook);
    setBookAiBackView("bookNotes");
    startTransition(() => {
      setActiveView("bookAiSummary");
    });
  }

  function handleOpenBookAiSummaryFromDetail() {
    setPreparedAssetUpdateIntent(undefined);
    const detail = bookDetail?.detail;
    const bookId = detail?.bookId ?? activeDetailEntry?.id;
    if (!bookId) {
      return;
    }

    setSelectedNotebookBook({
      bookId,
      title: detail?.title ?? activeDetailEntry?.title ?? "未命名书籍",
      author: detail?.author ?? activeDetailEntry?.author,
      cover: detail?.cover ?? activeDetailEntry?.cover,
      reviewCount: 0,
      noteCount: 0,
      bookmarkCount: 0,
      totalNoteCount: 0,
      readingProgress: bookDetail?.progress.progressPercent,
    });
    setBookAiBackView("bookDetail");
    startTransition(() => {
      setActiveView("bookAiSummary");
    });
  }

  function handleOpenBookReviewFromAssistant(
    bookId: string,
    title?: string,
    author?: string,
  ) {
    setPreparedAssetUpdateIntent(undefined);
    const detail = bookDetail?.detail;
    const detailBookId = detail?.bookId ?? activeDetailEntry?.id;
    const currentDetailBook =
      detailBookId === bookId
        ? {
            bookId,
            title: detail?.title ?? activeDetailEntry?.title ?? title ?? "未命名书籍",
            author: detail?.author ?? activeDetailEntry?.author ?? author,
            cover: detail?.cover ?? activeDetailEntry?.cover,
            reviewCount: 0,
            noteCount: 0,
            bookmarkCount: 0,
            totalNoteCount: 0,
            readingProgress: bookDetail?.progress.progressPercent,
          }
        : undefined;
    const cachedBook = bookNotesCache[bookId]?.book;
    const selectedBook =
      selectedNotebookBook?.bookId === bookId ? selectedNotebookBook : undefined;

    setSelectedNotebookBook(
      selectedBook ??
        cachedBook ??
        currentDetailBook ?? {
          bookId,
          title: title ?? "未命名书籍",
          author,
          reviewCount: 0,
          noteCount: 0,
          bookmarkCount: 0,
          totalNoteCount: 0,
        },
    );
    setBookAiBackView(activeView === "bookDetail" ? "bookDetail" : "bookNotes");
    handleCloseReadingAssistant();
    startTransition(() => {
      setActiveView("bookAiSummary");
    });
  }

  function handleOpenReadingRouteFromDetail() {
    setPreparedAssetUpdateIntent(undefined);
    if (!bookDetail?.detail.bookId && !activeDetailEntry?.id) {
      return;
    }

    startTransition(() => {
      setActiveView("readingRoute");
    });
  }

  function handleOpenBookAiSummaryFromHub(book: NotebookBook) {
    setPreparedAssetUpdateIntent(undefined);
    setSelectedNotebookBook(book);
    setBookAiBackView("readingReview");
    startTransition(() => {
      setActiveView("bookAiSummary");
    });
  }

  function handlePrepareAssetUpdate(detail: AIAssetVersionDetail, book: PreparedAssetBook) {
    setPreparedAssetUpdateIntent({
      feature: detail.feature,
      bookId: book.bookId,
      title: book.title,
      author: book.author,
      candidateBookIds: extractPreparedRouteCandidateBookIds(detail),
      versionTitle: detail.title,
      promptVersion: detail.promptVersion,
      generatedAt: detail.generatedAt,
      scopeId: detail.scopeId,
      inputHash: detail.inputHash,
    });

    setSelectedNotebookBook({
      bookId: book.bookId,
      title: book.title,
      author: book.author,
      cover: book.cover,
      reviewCount: 0,
      noteCount: 0,
      bookmarkCount: 0,
      totalNoteCount: 0,
      readingProgress: detail.progress,
    });

    setDetailEntry({
      id: book.bookId,
      type: "book",
      title: book.title,
      author: book.author,
      cover: book.cover,
      category: book.category,
      isTop: false,
      isSecret: false,
    });
    setBookAiBackView("readingReview");

    startTransition(() => {
      setActiveView(detail.feature === "book-review" ? "bookAiSummary" : "readingRoute");
    });
  }

  function handleCredentialChange(status: CredentialStatus) {
    setCredentialStatus(status);
    if (!status.hasCredential) {
      setBookDetailCache({});
      setNotesOverview(undefined);
      setBookNotesCache({});
      setReadingStatsCache({});
      setSelectedNotebookBook(undefined);
    }
  }

  function handleLocalCacheCleared() {
    setBookshelf(undefined);
    setDetailEntry(undefined);
    setBookDetail(undefined);
    setBookDetailCache({});
    setNotesOverview(undefined);
    setBookNotesCache({});
    setReadingStatsCache({});
    setSelectedNotebookBook(undefined);
  }

  function handleBookNotesChange(bookId: string, notes: BookNotes) {
    setBookNotesCache((current) => ({
      ...current,
      [bookId]: notes,
    }));
  }

  function handleReadingStatsChange(
    mode: ReadingStatsMode,
    response: ReadingStatsResponse,
  ) {
    void mode;
    setReadingStatsCache((current) =>
      upsertReadingStatsCache(current, response),
    );
  }

  async function handleOpenBookInWeread(chapterUid?: number) {
    const bookId = bookDetail?.detail.bookId ?? activeDetailEntry?.id;
    if (!bookId) {
      return;
    }

    setIsOpeningBook(true);
    setBookLinkMessage(undefined);

    try {
      const result = await openBookInWeread(bookId, chapterUid);
      if (!result.opened) {
        setBookLinkMessage(
          result.message ||
            "无法打开微信读书，请确认本机已安装微信读书客户端。",
        );
      }
    } catch (error) {
      setBookLinkMessage(getCommandErrorMessage(error));
    } finally {
      setIsOpeningBook(false);
    }
  }

  const hasIntegratedPageHeader = activeView === "shelf" || activeView === "candidateShelf" ||
    activeView === "localLibrary" || activeView === "notes" || activeView === "stats" ||
    activeView === "readingReview" || activeView === "discovery";
  const mobileNavigation = (
    <button
      ref={mobileSidebarTriggerRef}
      className="mobile-sidebar-trigger"
      type="button"
      aria-label="打开主导航"
      aria-controls="app-sidebar"
      aria-expanded={isMobileSidebarOpen}
      onClick={() => setIsMobileSidebarOpen(true)}
    >
      <Menu aria-hidden="true" size={20} />
    </button>
  );

  return (
    <div
      className={`app-frame ${isAndroidShell ? "android-shell" : ""} ${
        isMobileShell ? "mobile-shell" : ""
      } ${isSidebarCollapsed ? "sidebar-collapsed" : ""} ${
        isMobileSidebarOpen ? "mobile-sidebar-open" : ""
      }`}
      data-theme={preferences.themeMode}
      data-effective-theme={effectiveTheme}
      data-font-scale={preferences.fontScale}
      data-density={preferences.density}
    >
      {!isAndroidShell ? <AppTitleBar /> : null}
      <button
        className="sidebar-scrim"
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        aria-label="关闭主导航"
        onClick={() => closeMobileSidebar({ restoreFocus: true })}
      />
      <aside
        ref={sidebarRef}
        className="sidebar"
        id="app-sidebar"
        role={isMobileShell && isMobileSidebarOpen ? "dialog" : undefined}
        aria-modal={isMobileShell && isMobileSidebarOpen ? true : undefined}
        aria-label="主导航"
        tabIndex={-1}
      >
        <div className="brand-row">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <img src="/app-icon.png" alt="" />
            </div>
            <div className="brand-copy">
              <h1>WxReadMaster</h1>
              <p className="brand-kicker">阅读工作台</p>
            </div>
          </div>
          <button
            className="sidebar-toggle"
            type="button"
            onClick={() => setIsSidebarCollapsed((current) => !current)}
            aria-label={isSidebarCollapsed ? "展开侧边栏" : "折叠侧边栏"}
            title={isSidebarCollapsed ? "展开侧边栏" : "折叠侧边栏"}
          >
            {isSidebarCollapsed ? (
              <PanelLeftOpen aria-hidden="true" size={18} />
            ) : (
              <PanelLeftClose aria-hidden="true" size={18} />
            )}
          </button>
          <button
            className="mobile-sidebar-close"
            type="button"
            onClick={() => closeMobileSidebar({ restoreFocus: true })}
            aria-label="关闭主导航"
            title="关闭主导航"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <nav className="nav-list">
          {!isAndroidShell ? (
            <button type="button" className="nav-item nav-book-search" aria-label="全局找书"
              aria-haspopup="dialog" aria-keyshortcuts={activeView !== "localLibrary" ? "Control+K Meta+K" : undefined}
              title={activeView === "localLibrary" ? "全局找书" : "全局找书 (Ctrl/Cmd+K)"}
              onClick={() => {
                searchOpenedFromDrawer.current = isMobileShell && isMobileSidebarOpen;
                closeMobileSidebar();
                setIsBookSearchOpen(true);
              }}>
              <Search aria-hidden="true" size={20} strokeWidth={1.8} />
              <span>全局找书</span>
            </button>
          ) : null}
          {navigationItems.map((item) => {
            const Icon = item.icon;
            const isShelfContext =
              activeView === "shelf" ||
              activeView === "candidateShelf" ||
              activeView === "localLibrary" ||
              activeView === "localReader" ||
              activeView === "bookDecision" ||
              (activeView === "bookDetail" &&
                (detailBackView === "candidateShelf" ||
                  detailBackView === "bookDecision"));
            const showShelfSublist =
              item.id === "shelf" && sidebarMenuState.shelf;
            const isReadingReviewContext =
              activeView === "readingReview" ||
              (activeView === "bookAiSummary" &&
                bookAiBackView === "readingReview");
            const showReadingReviewSublist =
              item.id === "readingReview" &&
              sidebarMenuState.readingReview;
            const isActive =
              item.id === activeView ||
              (item.id === "shelf" && isShelfContext) ||
              (item.id === "notes" &&
                (activeView === "bookNotes" ||
                  (activeView === "bookAiSummary" &&
                    bookAiBackView === "bookNotes"))) ||
              (item.id === "readingReview" && isReadingReviewContext);

            return (
              <div
                key={item.id}
                className={`nav-group ${item.id === "readingReview" || item.id === "shelf" ? "has-children" : ""}`}
              >
                <button
                  type="button"
                  className={`nav-item ${isActive ? "is-active" : ""} ${
                    item.id === "readingReview" || item.id === "shelf"
                      ? "has-disclosure"
                      : ""
                  }`}
                  onClick={() => {
                    if (item.id === "shelf") {
                      setSidebarMenuState((current) =>
                        toggleSidebarMenuState(current, "shelf"),
                      );
                      return;
                    }

                    if (item.id === "readingReview") {
                      setSidebarMenuState((current) =>
                        toggleSidebarMenuState(current, "readingReview"),
                      );
                      return;
                    }

                    if (item.id === "settings") {
                      handleOpenSettings();
                      return;
                    }

                    handleNavigate(item.id);
                  }}
                  aria-current={isActive ? "page" : undefined}
                  aria-expanded={
                    item.id === "readingReview"
                      ? showReadingReviewSublist
                      : item.id === "shelf"
                        ? showShelfSublist
                        : undefined
                  }
                  aria-label={item.label}
                  title={item.label}
                >
                  <Icon aria-hidden="true" size={20} strokeWidth={1.8} />
                  <span>
                    <strong>
                      {item.label}
                      {item.id === "settings" && hasPendingAppUpdate ? (
                        <i className="app-update-badge" aria-hidden="true" />
                      ) : null}
                    </strong>
                    <small>{item.description}</small>
                  </span>
                  {item.id === "readingReview" || item.id === "shelf" ? (
                    <ChevronDown
                      aria-hidden="true"
                      className="nav-disclosure"
                      size={16}
                    />
                  ) : null}
                </button>

                {showShelfSublist ? (
                  <div className="nav-sublist" aria-label="书架子菜单">
                    {shelfSubItems.map((subItem) => {
                      const SubIcon = subItem.icon;
                      const isSubActive =
                        activeView === subItem.viewId ||
                        (activeView === "bookDetail" &&
                          detailBackView === subItem.viewId) ||
                        (subItem.viewId === "localLibrary" &&
                          activeView === "localReader") ||
                        (subItem.viewId === "candidateShelf" &&
                          activeView === "bookDecision");

                      return (
                        <button
                          key={subItem.id}
                          type="button"
                          className={`nav-subitem ${isSubActive ? "is-active" : ""}`}
                          onClick={() => handleOpenShelfTab(subItem.id)}
                          aria-current={isSubActive ? "page" : undefined}
                          aria-label={subItem.label}
                          title={subItem.label}
                        >
                          <SubIcon
                            aria-hidden="true"
                            size={17}
                            strokeWidth={1.8}
                          />
                          <span>
                            <strong>{subItem.label}</strong>
                            <small>{subItem.description}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {showReadingReviewSublist ? (
                  <div className="nav-sublist" aria-label="复盘子菜单">
                    {readingReviewSubItems.map((subItem) => {
                      const SubIcon = subItem.icon;
                      const isSubActive =
                        isReadingReviewContext &&
                        (activeView === "bookAiSummary"
                          ? subItem.id === "books"
                          : readingHubTab === subItem.id);

                      return (
                        <button
                          key={subItem.id}
                          type="button"
                          className={`nav-subitem ${isSubActive ? "is-active" : ""}`}
                          onClick={() => handleOpenReadingReviewTab(subItem.id)}
                          aria-current={isSubActive ? "page" : undefined}
                          aria-label={subItem.label}
                          title={subItem.label}
                        >
                          <SubIcon
                            aria-hidden="true"
                            size={17}
                            strokeWidth={1.8}
                          />
                          <span>
                            <strong>{subItem.label}</strong>
                            <small>{subItem.description}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>

        <div className="privacy-note">
          <ShieldCheck aria-hidden="true" size={18} />
          <span>API Key 和阅读数据只保存在本机。</span>
        </div>
      </aside>

      <main
        ref={workspaceRef}
        className={`workspace ${activeView === "localReader" ? "workspace--local-reader" : ""}`}
      >
        {activeView !== "localReader" && !hasIntegratedPageHeader ? (
          <header className={`topbar${activeView === "dashboard" ? " topbar--dashboard" : ""}`}>
            {mobileNavigation}
            <div className="topbar-title">
              {activeView !== "dashboard" ? (
                <p className="section-kicker">{activeItem.description}</p>
              ) : null}
              <h2>{activeView === "dashboard" ? "阅读总览" : activeItem.label}</h2>
            </div>
          </header>
        ) : null}

        <Suspense fallback={<AppViewFallback />}>
          {activeView === "dashboard" ? (
            <DashboardPage
            credentialStatus={credentialStatus}
            bookshelf={bookshelf}
            isLoading={isLoading}
            isSyncing={isSyncing}
            error={commandError}
            onSync={handleSyncShelf}
            onOpenBookshelf={() => handleNavigate("shelf")}
            onOpenNotes={() => handleNavigate("notes")}
            onOpenStats={() => handleNavigate("stats")}
            onOpenReadingReview={() => handleOpenReadingReviewTab("report")}
            onOpenBookSummary={handleOpenBookAiSummaryFromHub}
            onOpenDiscovery={() => handleNavigate("discovery")}
            onOpenShelfEntry={handleOpenBookDetail}
            onOpenBookNotes={handleOpenBookNotes}
            onOpenCandidateBook={handleOpenDiscoveredBook}
            onOpenSettings={handleOpenSettings}
            onOpenReadingRoute={handleOpenReadingRouteForShelfEntry}
            bookDecisionSession={bookDecisionSession}
            onOpenBookDecision={() => handleNavigate("bookDecision")}
            notesOverview={notesOverview}
            readingStatsCache={readingStatsCache}
            onReadingStatsCacheChange={handleReadingStatsChange}
          />
        ) : null}
          {activeView === "shelf" || shouldKeepShelfMounted ? (
          <div hidden={activeView !== "shelf"} style={activeView === "shelf" ? { display: "contents" } : undefined}>
            <BookshelfPage
              isActive={activeView === "shelf"}
              allowSplitPreview={!isAndroidShell}
              mobileNavigation={mobileNavigation}
              credentialStatus={credentialStatus}
              bookshelf={bookshelf}
              isLoading={isLoading}
              isSyncing={isSyncing}
              error={commandError}
              onSync={handleSyncShelf}
              onOpenSettings={handleOpenSettings}
              onOpenDetail={handleOpenDetailFromShelf}
              onSearchInDiscovery={handleSearchShelfEntryInDiscovery}
            />
          </div>
        ) : null}
          {activeView === "candidateShelf" ? (
          <CandidateBookshelfPage
            mobileNavigation={mobileNavigation}
            credentialStatus={credentialStatus}
            bookshelf={bookshelf}
            readingStatsCache={readingStatsCache}
            refreshKey={candidateShelfRefreshKey}
            onOpenSettings={handleOpenSettings}
            onOpenDiscovery={() => handleNavigate("discovery")}
            onOpenBookDetail={handleOpenCandidateShelfBook}
            onBookDecisionGenerated={handleBookDecisionGenerated}
          />
        ) : null}
          {activeView === "localLibrary" ? (
          <LocalLibraryPage
            mobileNavigation={mobileNavigation}
            onOpenBook={handleOpenLocalBook}
            wereadEntries={bookshelf?.snapshot.entries}
          />
        ) : null}
          {activeView === "localReader" && selectedLocalBookId ? (
          <LocalReaderPage
            bookId={selectedLocalBookId}
            onBack={() => handleNavigate("localLibrary")}
          />
        ) : null}
          {activeView === "bookDecision" ? (
          <BookDecisionPage
            bookshelf={bookshelf}
            readingStatsCache={readingStatsCache}
            session={bookDecisionSession}
            onSessionChange={handleBookDecisionGenerated}
            onOpenSettings={handleOpenSettings}
            onBack={() => handleNavigate("candidateShelf")}
          />
        ) : null}
          {activeView === "bookDetail" ? (
          <BookDetailPage
            shelfEntry={activeDetailEntry}
            detailResponse={bookDetail}
            isLoading={isBookLoading}
            isOpening={isOpeningBook}
            error={bookError}
            linkMessage={bookLinkMessage}
            backLabel={
              detailBackView === "discovery"
                ? "返回发现"
                : detailBackView === "candidateShelf"
                  ? "返回候选书架"
                  : detailBackView === "bookDecision"
                    ? "返回选书决策"
                    : detailBackView === "dashboard"
                      ? "返回总览"
                  : "返回书架"
            }
            onBack={() => handleNavigate(detailBackView)}
            onRetry={() => {
              setBookReloadKey((current) => current + 1);
            }}
            onOpenBook={() => void handleOpenBookInWeread()}
            onOpenChapter={(chapterUid) =>
              void handleOpenBookInWeread(chapterUid)
            }
            onOpenNotes={handleOpenBookNotesFromDetail}
            onOpenAiSummary={handleOpenBookAiSummaryFromDetail}
            onFindSimilar={handleFindSimilarFromDetail}
            onOpenReadingRoute={handleOpenReadingRouteFromDetail}
          />
        ) : null}
          {activeView === "notes" ? (
          <NotesPage
            mobileNavigation={mobileNavigation}
            credentialStatus={credentialStatus}
            overview={notesOverview}
            onOverviewChange={setNotesOverview}
            onOpenSettings={handleOpenSettings}
            onOpenBookNotes={handleOpenBookNotes}
          />
        ) : null}
          {activeView === "bookNotes" ? (
          <BookNotesPage
            book={selectedNotebookBook}
            bookId={selectedNotebookBook?.bookId}
            cachedNotes={
              selectedNotebookBook?.bookId
                ? bookNotesCache[selectedNotebookBook.bookId]
                : undefined
            }
            onNotesChange={handleBookNotesChange}
            onOpenAiSummary={handleOpenBookAiSummary}
            onOpenSettings={handleOpenSettings}
            onBack={() => handleNavigate(bookNotesBackView)}
            backLabel={
              bookNotesBackView === "bookDetail" ? "返回书籍详情" : undefined
            }
            defaultViewMode={preferences.defaultNotesView}
          />
        ) : null}
          {activeView === "bookAiSummary" ? (
          <BookAiSummaryPage
            book={selectedNotebookBook}
            bookId={selectedNotebookBook?.bookId}
            notes={
              selectedNotebookBook?.bookId
                ? bookNotesCache[selectedNotebookBook.bookId]
                : undefined
            }
            onNotesChange={handleBookNotesChange}
            onOpenSettings={handleOpenSettings}
            onBack={() => handleNavigate(bookAiBackView)}
            preparedUpdate={
              preparedAssetUpdateIntent?.feature === "book-review" ? preparedAssetUpdateIntent : undefined
            }
            onAskInsight={(draft) =>
              handleAskInsight(draft, {
                scope: "bookNotes",
                entityId: selectedNotebookBook?.bookId,
              })
            }
            backLabel={
              bookAiBackView === "readingReview"
                ? "返回成果"
                : bookAiBackView === "bookDetail"
                  ? "返回书籍详情"
                  : "返回单本笔记"
            }
          />
        ) : null}
          {activeView === "readingRoute" ? (
          <ReadingRoutePage
            shelfEntry={activeDetailEntry}
            detail={bookDetail?.detail}
            progress={bookDetail?.progress}
            preparedUpdate={
              preparedAssetUpdateIntent?.feature === "reading-route" ? preparedAssetUpdateIntent : undefined
            }
            onBack={() => handleNavigate("bookDetail")}
            onOpenSettings={handleOpenSettings}
            onOpenDiscovery={() => handleNavigate("discovery")}
          />
        ) : null}
          {activeView === "stats" ? (
          <StatisticsPage
            mobileNavigation={mobileNavigation}
            credentialStatus={credentialStatus}
            cache={readingStatsCache}
            onCacheChange={handleReadingStatsChange}
            onOpenSettings={handleOpenSettings}
            onOpenReview={() => {
              setReadingHubTab("report");
              handleNavigate("readingReview");
            }}
            defaultMode={preferences.defaultStatsPeriod}
          />
        ) : null}
          {activeView === "readingReview" ? (
          <ReadingHubPage
            mobileNavigation={mobileNavigation}
            credentialStatus={credentialStatus}
            cache={readingStatsCache}
            onCacheChange={handleReadingStatsChange}
            onOpenSettings={handleOpenSettings}
            activeTab={readingHubTab}
            onOpenBookSummary={handleOpenBookAiSummaryFromHub}
            onPrepareAssetUpdate={handlePrepareAssetUpdate}
            onOpenBookshelf={() => handleNavigate("shelf")}
            onOpenNotes={() => handleNavigate("notes")}
            onOpenReadingAssets={() => setReadingHubTab("guides")}
            onOpenReadingReport={() => setReadingHubTab("report")}
            onOpenCandidateShelf={() => handleNavigate("candidateShelf")}
            onAskInsight={handleAskInsight}
            notesOverview={notesOverview}
            onNotesOverviewChange={setNotesOverview}
          />
        ) : null}
          {activeView === "discovery" ? (
          <DiscoveryPage
            mobileNavigation={mobileNavigation}
            credentialStatus={credentialStatus}
            bookshelf={bookshelf}
            readingStatsCache={readingStatsCache}
            seedBook={discoverySeedBook}
            initialQuery={discoveryInitialQuery}
            onOpenSettings={handleOpenSettings}
            onOpenBookDetail={handleOpenDiscoveredBook}
            onOpenCandidateShelf={() => handleNavigate("candidateShelf")}
            onClearSeedBook={() => setDiscoverySeedBook(undefined)}
            onClearInitialQuery={() => setDiscoveryInitialQuery(undefined)}
          />
        ) : null}
          {activeView === "mine" ? (
          <MinePage
            credentialStatus={credentialStatus}
            bookshelf={bookshelf}
            isSyncing={isSyncing}
            onSync={() => void handleSyncShelf()}
            onOpenStats={() => handleNavigate("stats")}
            onOpenDiscovery={() => handleNavigate("discovery")}
            onOpenSettings={handleOpenSettings}
            onOpenLocalLibrary={() => handleNavigate("localLibrary")}
          />
          ) : null}
        </Suspense>
      </main>
      {shouldShowBottomNavigation ? (
        <BottomNavigation
          activeId={bottomNavigationActiveId}
          onNavigate={handleBottomNavigation}
        />
      ) : null}
      <ReadingAssistantLauncher
        onOpen={handleOpenReadingAssistant}
      />
      {hasReadingAssistantMounted ? (
        <Suspense fallback={null}>
          <ReadingAssistantPanel
            open={isReadingAssistantOpen}
            scope={readingAssistantContext.scope}
            entityId={readingAssistantContext.entityId}
            initialDraft={readingAssistantInitialDraft?.text}
            initialDraftNonce={readingAssistantInitialDraft?.nonce}
            onCandidateAdded={() => setCandidateShelfRefreshKey((current) => current + 1)}
            onOpenCandidateShelf={() => {
              handleCloseReadingAssistant();
              handleNavigate("candidateShelf");
            }}
            onOpenBookReview={handleOpenBookReviewFromAssistant}
            onOpenBookDetail={handleOpenBookDetailFromAssistant}
            canOpenBookDetail={() => true}
            onSyncShelf={() => void handleSyncShelf()}
            isSyncingShelf={isSyncing}
            onOpenAiSettings={() => {
              handleCloseReadingAssistant();
              handleOpenSettings("ai");
            }}
            onClose={handleCloseReadingAssistant}
          />
        </Suspense>
      ) : null}
      {hasSettingsMounted ? (
        <Suspense fallback={null}>
          <SettingsPage
            open={isSettingsOpen}
            credentialStatus={credentialStatus}
            onCredentialChange={handleCredentialChange}
            onLocalCacheCleared={handleLocalCacheCleared}
            preferences={preferences}
            onPreferencesChange={handlePreferencesChange}
            onClose={() => {
              setIsSettingsOpen(false);
              setSettingsPreferredCategory(undefined);
            }}
            preferredCategory={settingsPreferredCategory}
            appUpdateStatus={appUpdateStatus}
            hasPendingAppUpdate={hasPendingAppUpdate}
            isCheckingForAppUpdate={isCheckingForAppUpdate}
            isInstallingAppUpdate={isInstallingAppUpdate}
            appUpdateProgressLabel={appUpdateProgressLabel}
            onCheckForAppUpdate={async () => {
              await handleCheckForAppUpdate();
              return;
            }}
            onInstallAppUpdate={handleInstallAppUpdate}
            onViewAppUpdate={handleReviewedAppUpdate}
          />
        </Suspense>
      ) : null}
      {!isAndroidShell && isBookSearchOpen ? (
        <BookSearchDialog shelf={bookshelf?.snapshot.entries} onClose={closeBookSearch} onSelect={handleSelectBookSearchResult} />
      ) : null}
      <AppUpdateDialog
        open={isAppUpdateDialogOpen}
        status={appUpdateStatus}
        isInstalling={isInstallingAppUpdate}
        progressLabel={appUpdateProgressLabel}
        onClose={handleDismissAppUpdateDialog}
        onLater={handleDismissAppUpdateDialog}
        onViewDetails={handleViewAppUpdate}
        onInstall={() => {
          void handleInstallAppUpdate().catch((error) => {
            showToast({
              message: getCommandErrorMessage(error),
              tone: "warning",
            });
          });
        }}
      />
    </div>
  );
}

function formatAppUpdateProgress(
  progress?: AppUpdateInstallProgress,
): string | undefined {
  if (!progress) {
    return undefined;
  }

  if (progress.phase === "installing") {
    return "更新包已下载完成，正在启动安装。";
  }

  if (!progress.totalBytes || progress.totalBytes <= 0) {
    return `正在下载更新包，已接收 ${formatBytes(progress.downloadedBytes)}。`;
  }

  const percent = Math.min(
    100,
    Math.round((progress.downloadedBytes / progress.totalBytes) * 100),
  );
  return `正在下载更新包：${percent}%（${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)}）`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const digits = unitIndex === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unitIndex]}`;
}
