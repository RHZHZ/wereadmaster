import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Compass,
  Loader2,
  RefreshCw,
  Search,
  X
} from "lucide-react";
import { CredentialSetupCard } from "../components/CredentialSetupCard";
import { RecommendationList } from "../components/RecommendationList";
import { SearchResults } from "../components/SearchResults";
import { SkillUpgradeNotice } from "../components/SkillUpgradeNotice";
import { useToast } from "../components/ToastProvider";
import {
  appendRecentSearchKeyword,
  chooseSearchScope
} from "../lib/business-rules";
import {
  getCommandErrorInfo,
  getCommandErrorMessage,
  getRecommendations,
  getSimilarBooks,
  listReadingItemStates,
  patchReadingItemState,
  searchBooks,
  type BookshelfResponse,
  type CommandErrorInfo,
  type ReadingStatsResponse
} from "../lib/reading-api";
import type {
  CredentialStatus,
  Recommendation,
  RecommendationResult,
  SearchBooksResult,
  SearchResult,
  SearchScope,
  SimilarBooksResult
} from "../lib/types";
import {
  buildCandidateMap,
  isSavedCandidateState
} from "./candidate-books";
import {
  getLatestReadingStatsResponse,
  type ReadingStatsCache
} from "./reading-stats-period";

type DiscoveryPageProps = {
  mobileNavigation?: ReactNode;
  credentialStatus?: CredentialStatus;
  bookshelf?: BookshelfResponse;
  readingStatsCache: ReadingStatsCache;
  seedBook?: SearchResult;
  initialQuery?: { keyword: string; nonce: number };
  onOpenSettings: () => void;
  onOpenBookDetail: (book: SearchResult) => void;
  onOpenCandidateShelf: () => void;
  onClearSeedBook?: () => void;
  onClearInitialQuery?: () => void;
};

type SearchActivity = {
  request: { keyword: string; scope: SearchScope };
  result?: SearchBooksResult;
  error?: CommandErrorInfo;
  isLoading: boolean;
  isPaging: boolean;
};

type ShelfSeedAction = "search" | "similar";

type ShelfSeedSection = {
  title: string;
  description: string;
  action: ShelfSeedAction;
  items: SearchResult[];
};

const scopeOptions: Array<{ scope: SearchScope; label: string; description: string }> = [
  { scope: 0, label: "综合", description: "自动分组" },
  { scope: 10, label: "电子书", description: "找书优先" },
  { scope: 14, label: "听书", description: "有声内容" },
  { scope: 6, label: "作者", description: "作家名" },
  { scope: 12, label: "全文", description: "正文命中" },
  { scope: 16, label: "网文", description: "网络小说" },
  { scope: 13, label: "书单", description: "主题清单" },
  { scope: 2, label: "公众号", description: "公众号" },
  { scope: 4, label: "文章", description: "文章内容" }
];

const primaryScopeCount = 5;
const RECENT_SEARCHES_KEY = "wxreadmaster.discoveryRecentSearches";
const themeSuggestions = ["AI", "心理学", "时间管理", "科幻", "历史", "听书"];

function normalizeBookId(bookId: string | number | null | undefined): string {
  return bookId == null ? "" : String(bookId);
}

export function DiscoveryPage({
  mobileNavigation,
  credentialStatus,
  bookshelf,
  readingStatsCache,
  seedBook,
  initialQuery,
  onOpenSettings,
  onOpenBookDetail,
  onOpenCandidateShelf,
  onClearSeedBook,
  onClearInitialQuery
}: DiscoveryPageProps) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>(0);
  const [search, setSearch] = useState<SearchActivity>();
  const [similarSearch, setSimilarSearch] = useState<SearchActivity>();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusSearchOnReturn = useRef(false);
  const [recommendations, setRecommendations] = useState<RecommendationResult>();
  const [recommendationError, setRecommendationError] = useState<CommandErrorInfo>();
  const [similarBooks, setSimilarBooks] = useState<SimilarBooksResult>();
  const [similarSeed, setSimilarSeed] = useState(seedBook);
  const similarRequestRef = useRef(0);
  const [showAllScopes, setShowAllScopes] = useState(false);
  const [isLoadingRecommendations, setIsLoadingRecommendations] = useState(false);
  const [isRecommendationPaging, setIsRecommendationPaging] = useState(false);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState(false);
  const [isSimilarPaging, setIsSimilarPaging] = useState(false);
  const [candidateMap, setCandidateMap] = useState<Map<string, SearchResult>>(() => new Map());
  const [savingCandidateIds, setSavingCandidateIds] = useState<Set<string>>(() => new Set());
  const [recentSearches, setRecentSearches] = useState<string[]>(getInitialRecentSearches);
  const [error, setError] = useState<CommandErrorInfo>();
  const [similarNotice, setSimilarNotice] = useState<string>();
  const { showToast } = useToast();
  const hasCredential = credentialStatus?.hasCredential === true;
  const visibleScopeOptions = showAllScopes ? scopeOptions : scopeOptions.slice(0, primaryScopeCount);
  const currentScopeIsHidden = !visibleScopeOptions.some((option) => option.scope === scope);
  const shelfSeedSections = buildShelfSeedSections(bookshelf, readingStatsCache);
  const searchAssistSeeds = [...new Map(shelfSeedSections.flatMap(({ items, action }) => (
    items.map((seed) => [normalizeBookId(seed.bookId), { seed, action }] as const)
  ))).values()];
  const shelfItemIds = new Set((bookshelf?.snapshot.entries ?? []).map((entry) => normalizeBookId(entry.id)));
  const candidateIds = new Set([...candidateMap.keys()].map((bookId) => normalizeBookId(bookId)));
  const candidateBooks = [...candidateMap.values()].slice(0, 4);
  const isSimilarMode = Boolean(similarSeed);
  const submittedScopeLabel = scopeOptions.find((option) => option.scope === search?.request.scope)?.label;

  useEffect(() => {
    let isMounted = true;

    async function loadCandidateStates() {
      try {
        const states = await listReadingItemStates();
        if (isMounted) {
          setCandidateMap(buildCandidateMap(states.filter(isSavedCandidateState)));
        }
      } catch (candidateError) {
        if (isMounted) {
          setError(getCommandErrorInfo(candidateError));
        }
      }
    }

    void loadCandidateStates();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    const normalized = initialQuery?.keyword.trim();
    if (!normalized) {
      return;
    }

    setQuery(normalized);
    setScope(chooseSearchScope(normalized));
    setSearch(undefined);
    resetSimilar();
    onClearInitialQuery?.();
  }, [initialQuery?.nonce, onClearInitialQuery]);

  useEffect(() => {
    if (!hasCredential || recommendations || recommendationError || isLoadingRecommendations) {
      return;
    }

    void loadRecommendations();
  }, [hasCredential, recommendations, recommendationError, isLoadingRecommendations]);

  useEffect(() => {
    if (!seedBook || !hasCredential) {
      if (seedBook) setSimilarSeed(seedBook);
      return;
    }

    void loadSimilar(seedBook);
  }, [hasCredential, seedBook]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recentSearches));
  }, [recentSearches]);

  useEffect(() => {
    if (!isSimilarMode && focusSearchOnReturn.current) {
      focusSearchOnReturn.current = false;
      searchInputRef.current?.focus();
    }
  }, [isSimilarMode]);

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!search?.isLoading) void performSearch(query, scope);
  }

  async function performSearch(keyword: string, searchScope: SearchScope, isSimilar = false) {
    const normalizedKeyword = keyword.trim();
    if (!normalizedKeyword) return;

    if (!hasCredential) {
      onOpenSettings();
      return;
    }

    const setActivity = isSimilar ? setSimilarSearch : setSearch;
    const request = { keyword: normalizedKeyword, scope: searchScope };
    setActivity({ request, isLoading: true, isPaging: false });

    try {
      const response = await searchBooks({ ...request, count: 20 });
      setActivity((current) => current?.request === request
        ? { ...current, result: response.result, isLoading: false }
        : current);
      setRecentSearches((current) => appendRecentSearchKeyword(current, normalizedKeyword));
    } catch (searchError) {
      setActivity((current) => current?.request === request
        ? { ...current, error: getCommandErrorInfo(searchError), isLoading: false }
        : current);
    }
  }

  async function handleLoadMoreSearch(isSimilar = false) {
    const activity = isSimilar ? similarSearch : search;
    const maxIdx = activity?.result?.nextMaxIdx;
    if (!activity || activity.isPaging || maxIdx === undefined) return;

    const { request } = activity;
    const setActivity = isSimilar ? setSimilarSearch : setSearch;
    setActivity({ ...activity, isPaging: true, error: undefined });

    try {
      const response = await searchBooks({ ...request, maxIdx, count: 20 });
      setActivity((current) => current?.request === request
        ? { ...current, result: mergeSearchResults(current.result, response.result), isPaging: false }
        : current);
    } catch (searchError) {
      setActivity((current) => current?.request === request
        ? { ...current, error: getCommandErrorInfo(searchError), isPaging: false }
        : current);
    }
  }

  async function loadRecommendations(maxIdx?: number) {
    if (!hasCredential) {
      return;
    }

    const isPaging = maxIdx !== undefined;
    if (isPaging) {
      setIsRecommendationPaging(true);
    } else {
      setIsLoadingRecommendations(true);
    }
    setRecommendationError(undefined);

    try {
      const response = await getRecommendations({ count: 6, maxIdx });
      setRecommendations((current) =>
        isPaging && current ? mergeRecommendationResults(current, response.result) : response.result
      );
    } catch (recommendError) {
      setRecommendationError(getCommandErrorInfo(recommendError));
    } finally {
      setIsLoadingRecommendations(false);
      setIsRecommendationPaging(false);
    }
  }

  async function loadSimilar(book: SearchResult, maxIdx?: number) {
    if (!hasCredential) {
      setError(messageError("请先在设置中保存微信读书 API Key，再获取相似推荐。"));
      onOpenSettings();
      return;
    }

    const isPaging = maxIdx !== undefined;
    const requestId = ++similarRequestRef.current;
    setSimilarSeed(book);
    if (isPaging) {
      setIsSimilarPaging(true);
    } else {
      setIsLoadingSimilar(true);
      setIsSimilarPaging(false);
      setSimilarBooks(undefined);
      setSimilarSearch(undefined);
      setSimilarNotice(undefined);
    }
    setError(undefined);

    try {
      const response = await getSimilarBooks({
        bookId: book.bookId,
        count: 12,
        maxIdx,
        sessionId: isPaging ? similarBooks?.sessionId : undefined
      });
      if (similarRequestRef.current !== requestId) return;

      setSimilarBooks((current) =>
        isPaging && current ? mergeSimilarResults(current, response.result) : response.result
      );
      setSimilarNotice(undefined);
    } catch (similarError) {
      if (similarRequestRef.current !== requestId) return;

      const info = getCommandErrorInfo(similarError);
      if (info.code === "upgrade_required") {
        setError(info);
        return;
      }

      const fallbackKeyword = book.title.trim();
      if (fallbackKeyword && !isPaging) {
        setSimilarNotice("相似推荐接口暂时不可用，已改用书名搜索兜底。");
        setIsLoadingSimilar(false);
        await performSearch(fallbackKeyword, chooseSearchScope(fallbackKeyword), true);
      } else {
        setSimilarNotice(getCommandErrorMessage(similarError));
      }
    } finally {
      if (similarRequestRef.current === requestId) {
        setIsLoadingSimilar(false);
        setIsSimilarPaging(false);
      }
    }
  }

  function handleClearSearch() {
    setQuery("");
    setScope(0);
    setSearch(undefined);
    searchInputRef.current?.focus();
  }

  function handleSuggestion(keyword: string) {
    setQuery(keyword);
    setScope(chooseSearchScope(keyword));
    searchInputRef.current?.focus();
  }

  function handleShelfSeedClick(book: SearchResult, action: ShelfSeedAction) {
    if (action === "search") {
      handleSuggestion(book.title);
      void performSearch(book.title, chooseSearchScope(book.title));
    } else {
      void loadSimilar(book);
    }
  }

  async function handleSaveCandidate(book: SearchResult) {
    const normalizedBookId = normalizeBookId(book.bookId);

    if (candidateIds.has(normalizedBookId) || shelfItemIds.has(normalizedBookId)) {
      return;
    }

    setSavingCandidateIds((current) => new Set(current).add(normalizedBookId));
    setError(undefined);

    try {
      await patchReadingItemState(
        normalizedBookId,
        {
          isCandidate: true,
          candidateSource: "weread",
          sourceMeta: { savedFrom: "discovery" }
        },
        {
          itemKind: "book",
          title: book.title,
          author: book.author,
          cover: book.cover,
          category: book.category
        }
      );
      setCandidateMap((current) => new Map(current).set(normalizedBookId, mapBookToCandidate(book)));
      showToast({ message: `已保存《${book.title}》到本地候选`, tone: "success" });
    } catch (candidateError) {
      const info = getCommandErrorInfo(candidateError);
      const message = getCommandErrorMessage(candidateError);
      setError(info);
      showToast({ message, tone: "error" });
    } finally {
      setSavingCandidateIds((current) => {
        const next = new Set(current);
        next.delete(normalizedBookId);
        return next;
      });
    }
  }

  function resetSimilar() {
    similarRequestRef.current += 1;
    setSimilarSeed(undefined);
    setSimilarBooks(undefined);
    setSimilarSearch(undefined);
    setSimilarNotice(undefined);
    setIsLoadingSimilar(false);
    setIsSimilarPaging(false);
    setError(undefined);
  }

  function handleReturnToDiscovery() {
    focusSearchOnReturn.current = true;
    resetSimilar();
    onClearSeedBook?.();
  }

  return (
    <section className="discovery-page" aria-labelledby="discovery-title">
      <header className="discovery-header browse-page-header">
        <div className="browse-page-heading">
          {mobileNavigation}
          <h2 id="discovery-title">{isSimilarMode ? "相似探索" : "发现"}</h2>
        </div>
        {isSimilarMode ? (
          <button className="text-button discovery-back-button" type="button" onClick={handleReturnToDiscovery}>
            <ArrowLeft aria-hidden="true" size={18} />
            返回发现
          </button>
        ) : null}
      </header>

      {!isSimilarMode ? (
        <section className="discovery-search-panel" aria-label="搜索">
          <form className="discovery-search-form" onSubmit={handleSearchSubmit}>
            <div className="discovery-search-field">
              <label>
                <Search aria-hidden="true" size={18} />
                <input
                  ref={searchInputRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label="搜索书名、作者或主题"
                  placeholder="输入书名、作者、主题，或试试“听书/网文/全文”"
                />
              </label>
              <button
                type="button"
                className="text-button discovery-clear-search"
                aria-label="清空搜索"
                onClick={handleClearSearch}
                disabled={!query && !search}
              >
                <X aria-hidden="true" size={18} />
              </button>
            </div>
            <button type="button" className="text-button" onClick={() => setScope(chooseSearchScope(query))}>
              智能范围
            </button>
            <button className="secondary-action discovery-search-submit" type="submit" disabled={!hasCredential || !query.trim() || search?.isLoading}>
              {search?.isLoading ? <Loader2 aria-hidden="true" size={18} className="spin" /> : <Search aria-hidden="true" size={18} />}
              {search?.isLoading ? "搜索中" : "搜索"}
            </button>
          </form>

          <div className="scope-tabs" role="group" aria-label="搜索范围">
            {visibleScopeOptions.map((option) => (
              <button
                key={option.scope}
                type="button"
                aria-pressed={scope === option.scope}
                className={scope === option.scope ? "is-active" : ""}
                title={option.description}
                onClick={() => setScope(option.scope)}
              >
                <strong>{option.label}</strong>
              </button>
            ))}
            <button
              type="button"
              className={currentScopeIsHidden ? "is-active scope-more-button" : "scope-more-button"}
              onClick={() => setShowAllScopes((current) => !current)}
              aria-expanded={showAllScopes}
              aria-label={currentScopeIsHidden ? `更多范围，当前为${scopeOptions.find((option) => option.scope === scope)?.label}` : undefined}
            >
              <strong>{showAllScopes ? "收起范围" : currentScopeIsHidden ? scopeOptions.find((option) => option.scope === scope)?.label : "更多范围"}</strong>
            </button>
          </div>
        </section>
      ) : null}

      {!hasCredential ? (
        <CredentialSetupCard
          title="先保存 API Key"
          description="保存凭据后可搜索和获取推荐。"
          onOpenSettings={onOpenSettings}
        />
      ) : null}

      {error ? <DiscoveryError error={error} /> : null}

      {similarSeed ? (
        <div className="discovery-similar-view">
          <section className="discovery-card discovery-similar-hero">
            <div className="discovery-similar-copy">
              <h3>围绕《{similarSeed.title}》继续找</h3>
              <p>相似推荐不可用时，改用书名搜索。</p>
            </div>
            <article className="similar-seed-card" aria-label="种子书">
              <div className="similar-seed-cover">
                {similarSeed.cover ? <img src={similarSeed.cover} alt="" /> : <Compass aria-hidden="true" size={28} />}
              </div>
              <div>
                <p className="section-kicker">种子书</p>
                <h4>{similarSeed.title}</h4>
                <p>{similarSeed.author || similarSeed.category || "微信读书条目"}</p>
              </div>
            </article>
          </section>

          {similarNotice ? <p className="recommendation-notice discovery-similar-notice">{similarNotice}</p> : null}

          {similarBooks || isLoadingSimilar ? (
            <RecommendationList
              kicker="相似推荐"
              title="相似书结果"
              description="根据这本书继续探索。"
              books={similarBooks?.books ?? []}
              isLoading={isLoadingSimilar}
              isLoadingMore={isSimilarPaging}
              hasMore={similarBooks?.hasMore === true}
              emptyTitle="暂无相似书"
              emptyDescription="微信读书相似接口没有返回可展示内容，可以返回发现页改用主题搜索。"
              onOpenBook={onOpenBookDetail}
              onFindSimilar={(book) => void loadSimilar(book)}
              candidateIds={candidateIds}
              savingCandidateIds={savingCandidateIds}
              shelfItemIds={shelfItemIds}
              onSaveCandidate={(book) => void handleSaveCandidate(book)}
              onLoadMore={() => void loadSimilar(similarSeed, similarBooks?.nextMaxIdx)}
            />
          ) : null}

          {similarSearch?.error ? <DiscoveryError error={similarSearch.error} /> : null}
          {similarSearch && (similarSearch.isLoading || similarSearch.result) ? (
            <SearchResults
              result={similarSearch.result}
              isLoading={similarSearch.isLoading}
              isLoadingMore={similarSearch.isPaging}
              onOpenBook={onOpenBookDetail}
              onFindSimilar={(book) => void loadSimilar(book)}
              candidateIds={candidateIds}
              savingCandidateIds={savingCandidateIds}
              shelfItemIds={shelfItemIds}
              onSaveCandidate={(book) => void handleSaveCandidate(book)}
              onLoadMore={() => void handleLoadMoreSearch(true)}
              onUseSuggestion={handleSuggestion}
              kicker="搜索兜底"
              heading={similarSearch.result ? `${similarSearch.result.results.length} 条搜索兜底结果` : undefined}
            />
          ) : null}
        </div>
      ) : (
        <>
          {search ? (
            <div className="discovery-search-activity">
              <p className="discovery-search-summary" role="status">已提交：{search.request.keyword} · {submittedScopeLabel}</p>
              {search.error ? <DiscoveryError error={search.error} /> : null}
              {search.isLoading || search.result ? (
                <SearchResults
                  result={search.result}
                  isLoading={search.isLoading}
                  isLoadingMore={search.isPaging}
                  onOpenBook={onOpenBookDetail}
                  onFindSimilar={(book) => void loadSimilar(book)}
                  candidateIds={candidateIds}
                  savingCandidateIds={savingCandidateIds}
                  shelfItemIds={shelfItemIds}
                  onSaveCandidate={(book) => void handleSaveCandidate(book)}
                  onLoadMore={() => void handleLoadMoreSearch()}
                  onUseSuggestion={handleSuggestion}
                />
              ) : null}
            </div>
          ) : (
            <>
              <section className="discovery-card discovery-shelf-seeds" aria-label="从我的书架出发">
                <div className="discovery-card-heading">
                  <h3>从我的书架出发</h3>
                </div>
                {shelfSeedSections.length > 0 ? (
                  <div className="shelf-seed-sections">
                    {shelfSeedSections.map((section) => (
                      <section key={section.title} className="shelf-seed-section">
                        <div className="shelf-seed-section-head">
                          <strong>{section.title}</strong>
                          <small>{section.description}</small>
                        </div>
                        <div className="shelf-seed-grid">
                          {section.items.map((seed) => (
                            <button
                              key={`${section.title}-${normalizeBookId(seed.bookId)}-${seed.title}`}
                              type="button"
                              className="shelf-seed-card"
                              onClick={() => handleShelfSeedClick(seed, section.action)}
                            >
                              <strong>{seed.title}</strong>
                              <small>{seed.author || seed.category || "书架条目"}</small>
                            </button>
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : <p className="discovery-helper-empty">同步书架后，可从最近阅读和书架分类继续找书。</p>}
              </section>

              {recommendationError ? <DiscoveryError error={recommendationError} /> : null}
              <RecommendationList
                kicker="为你推荐"
                title="个性化推荐"
                description="根据微信读书返回的理由挑选下一本书。"
                books={recommendations?.books ?? []}
                isLoading={isLoadingRecommendations}
                isLoadingMore={isRecommendationPaging}
                hasMore={recommendations?.hasMore === true}
                emptyTitle="还没有推荐缓存"
                emptyDescription="点击刷新推荐，获取微信读书的个性化推荐。"
                headingAction={(
                  <button
                    className="text-button discovery-recommendation-refresh"
                    type="button"
                    onClick={() => void loadRecommendations()}
                    disabled={!hasCredential || isLoadingRecommendations || isRecommendationPaging}
                  >
                    <RefreshCw aria-hidden="true" size={16} className={isLoadingRecommendations ? "spin" : undefined} />
                    刷新推荐
                  </button>
                )}
                onOpenBook={onOpenBookDetail}
                onFindSimilar={(book) => void loadSimilar(book)}
                candidateIds={candidateIds}
                savingCandidateIds={savingCandidateIds}
                shelfItemIds={shelfItemIds}
                onSaveCandidate={(book) => void handleSaveCandidate(book)}
                onLoadMore={() => void loadRecommendations(recommendations?.nextMaxIdx)}
                maxVisible={6}
                layout="rail"
              />
            </>
          )}

          <section className="discovery-card discovery-search-assist" aria-label={search ? "搜索辅助入口" : "发现辅助入口"}>
            {candidateBooks.length > 0 ? (
              <CandidateDecisionBlock
                candidateBooks={candidateBooks}
                onOpenBook={onOpenBookDetail}
                onOpenCandidateShelf={onOpenCandidateShelf}
              />
            ) : null}

            {search && searchAssistSeeds.length > 0 ? (
              <div className="discovery-assist-block">
                <h3>从书架继续探索</h3>
                <div className="starter-tags">
                  {searchAssistSeeds.map(({ seed, action }) => (
                    <button
                      key={normalizeBookId(seed.bookId)}
                      type="button"
                      onClick={() => handleShelfSeedClick(seed, action)}
                    >
                      {seed.title}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="discovery-assist-block">
              <h3>主题和最近搜索</h3>
              <div className="discovery-assist-tag-groups">
                <div className="starter-tags" aria-label="主题 chips">
                  {themeSuggestions.slice(0, search ? 4 : 6).map((keyword) => (
                    <button key={keyword} type="button" onClick={() => handleSuggestion(keyword)}>
                      {keyword}
                    </button>
                  ))}
                </div>
                {recentSearches.length > 0 ? (
                  <div className="starter-tags" aria-label="最近搜索关键词">
                    {recentSearches.slice(0, search ? 4 : 6).map((keyword) => (
                      <button key={keyword} type="button" onClick={() => handleSuggestion(keyword)}>
                        {keyword}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        </>
      )}
    </section>
  );
}

function DiscoveryError({ error }: { error: CommandErrorInfo }) {
  return error.code === "upgrade_required" ? (
    <SkillUpgradeNotice error={error} />
  ) : (
    <div className="status-message status-message--error" role="alert">
      <AlertCircle aria-hidden="true" size={18} />
      <span>{formatCommandErrorInfo(error)}</span>
    </div>
  );
}

function getInitialRecentSearches(): string[] {
  if (typeof window === "undefined") {
    return [];
  }

  const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((item): item is string => typeof item === "string").slice(0, 6);
  } catch {
    return [];
  }
}

function mapBookToCandidate(book: SearchResult): SearchResult {
  return {
    bookId: normalizeBookId(book.bookId),
    title: book.title,
    author: book.author,
    cover: book.cover,
    intro: book.intro,
    category: book.category,
    publisher: book.publisher,
    ratingPercent: book.ratingPercent,
    ratingCount: book.ratingCount,
    ratingTitle: book.ratingTitle,
    readingCount: book.readingCount,
    soldout: book.soldout
  };
}

function CandidateDecisionBlock({
  candidateBooks,
  onOpenBook,
  onOpenCandidateShelf
}: {
  candidateBooks: SearchResult[];
  onOpenBook: (book: SearchResult) => void;
  onOpenCandidateShelf: () => void;
}) {
  return (
    <div className="discovery-assist-block discovery-assist-candidates" aria-label="本地候选">
      <p className="section-kicker">本地候选</p>
      <h3>已保存的下一批书</h3>
      <div className="discovery-assist-list">
        {candidateBooks.slice(0, 4).map((book) => (
          <button key={normalizeBookId(book.bookId)} type="button" onClick={() => onOpenBook(book)}>
            <strong>{book.title}</strong>
            <small>{book.author || book.category || "本地候选"}</small>
          </button>
        ))}
      </div>

      <div className="discovery-candidate-jump">
        <p>发现页负责扩充候选，候选书架负责做取舍决策。</p>
        <button className="secondary-action" type="button" onClick={onOpenCandidateShelf}>
          去候选书架决策
        </button>
      </div>
    </div>
  );
}

function buildShelfSeedSections(
  bookshelf?: BookshelfResponse,
  readingStatsCache: ReadingStatsCache = {}
): ShelfSeedSection[] {
  const entries = bookshelf?.snapshot.entries ?? [];
  const books = entries.filter((entry) => entry.type === "book");
  const recent = books
    .slice()
    .sort((left, right) => (right.lastReadAt ?? 0) - (left.lastReadAt ?? 0))
    .slice(0, 2);
  const monthlyStats =
    getLatestReadingStatsResponse(readingStatsCache, "monthly")?.stats ??
    getLatestReadingStatsResponse(readingStatsCache, "overall")?.stats;
  const longest = (monthlyStats?.longestItems ?? [])
    .map((item) => ({
      bookId: normalizeBookId(item.id),
      title: item.title,
      author: item.author,
      cover: item.cover,
      category: item.tags?.[0]
    }))
    .slice(0, 2);
  const categoryMap = new Map<string, string>();
  books.forEach((entry) => {
    if (!entry.category || categoryMap.has(entry.category)) {
      return;
    }

    categoryMap.set(entry.category, entry.title);
  });
  const categoryEntries = [...categoryMap.entries()].slice(0, 2).map(([category, title], index) => ({
    bookId: `category-${index}-${category}`,
    title: category,
    author: title,
    category
  }));

  const sections = [
    {
      title: "最近阅读",
      description: "从最近打开的书继续扩展",
      action: "similar" as const,
      items: recent.map(mapShelfEntryToSearchResult)
    },
    {
      title: "最长阅读",
      description: "来自本地统计缓存里的重点内容",
      action: "similar" as const,
      items: longest
    },
    {
      title: "分类入口",
      description: "先按主题打开搜索，再决定是否找相似",
      action: "search" as const,
      items: categoryEntries
    }
  ];

  return sections.filter((section) => section.items.length > 0);
}

function mapShelfEntryToSearchResult(entry: BookshelfResponse["snapshot"]["entries"][number]): SearchResult {
  return {
    bookId: normalizeBookId(entry.id),
    title: entry.title,
    author: entry.author,
    cover: entry.cover,
    category: entry.category
  };
}

function mergeSearchResults(
  current: SearchBooksResult | undefined,
  next: SearchBooksResult
): SearchBooksResult {
  if (!current) {
    return next;
  }

  return {
    ...next,
    groups: mergeSearchGroups(current.groups, next.groups),
    results: mergeBooks(current.results, next.results)
  };
}

function mergeSearchGroups(
  current: SearchBooksResult["groups"],
  next: SearchBooksResult["groups"]
): SearchBooksResult["groups"] {
  const merged = [...current];

  next.forEach((nextGroup) => {
    const index = merged.findIndex(
      (group) => group.scope === nextGroup.scope && group.title === nextGroup.title
    );

    if (index === -1) {
      merged.push(nextGroup);
      return;
    }

    merged[index] = {
      ...nextGroup,
      books: mergeBooks(merged[index].books, nextGroup.books)
    };
  });

  return merged;
}

function mergeRecommendationResults(
  current: RecommendationResult,
  next: RecommendationResult
): RecommendationResult {
  return {
    ...next,
    books: mergeBooks(current.books, next.books) as Recommendation[]
  };
}

function mergeSimilarResults(
  current: SimilarBooksResult,
  next: SimilarBooksResult
): SimilarBooksResult {
  return {
    ...next,
    sessionId: next.sessionId ?? current.sessionId,
    books: mergeBooks(current.books, next.books) as Recommendation[]
  };
}

function messageError(message: string): CommandErrorInfo {
  return { message };
}

function formatCommandErrorInfo(error: CommandErrorInfo): string {
  return error.detail && error.detail !== error.message
    ? `${error.message} 诊断：${error.detail}`
    : error.message;
}

function mergeBooks<T extends SearchResult>(current: T[], next: T[]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];

  [...current, ...next].forEach((book) => {
    const key = `${normalizeBookId(book.bookId)}-${book.searchIdx ?? ""}`;
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    merged.push(book);
  });

  return merged;
}
