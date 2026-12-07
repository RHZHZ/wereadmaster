import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  check,
  type DownloadEvent,
  type Update
} from "@tauri-apps/plugin-updater";
import type {
  AiCachedOutputRecord,
  AIAssetDetail,
  AIAssetVersionDetail,
  AIAssetVersionSummary,
  AIAssetSummary,
  AiCredentialValidationResult,
  AiProviderCapabilityProbe,
  AiProviderModelListResponse,
  AiProviderPresetId,
  AiResponseFormatPolicy,
  AiSettingsState,
  AiReviewFeedbackExport,
  AiReviewFeedbackFeature,
  BookDecisionRequest,
  BookDecisionResponse,
  BookAiSummaryUpdateContext,
  BookAiSummaryVariants,
  BookAiSummaryListItem,
  BookAiSummaryResponse,
  NoteSynthesisJob,
  NoteSynthesisJobSummary,
  NoteSynthesisPreview,
  StartNoteSynthesisResult,
  BookNotesSummariesExportOptions,
  BookNotesSummariesTargetExportRequest,
  BookNotesSummariesTargetExportResponse,
  BulkExportPreflight,
  BulkExportPreflightItem,
  BulkExportItemStatus,
  BulkExportProgress,
  BulkExportReport,
  BulkExportRequest,
  BulkExportResponse,
  BulkExportResultItem,
  BulkExportStrategy,
  ChooseDataDirectoryResult,
  ChooseObsidianVaultDirectoryResult,
  BookDetail,
  BookNotes,
  BookshelfSummary,
  ChapterNoteGroup,
  Chapter,
  CreateNotionReadingLibraryTemplateResult,
  CreateNotionReadingWorkspaceTemplateResult,
  CredentialStatus,
  CredentialValidationResult,
  ClearAiOutputCacheResult,
  ClearLocalCacheResult,
  ExportBackupResult,
  ChooseExportDirectoryResult,
  ExportDiagnosticsResult,
  ExportImageResult,
  ExportAiBulkMarkdownResponse,
  ExportAiMarkdownResponse,
  ExportTargetResult,
  EmbeddingConnectionProbe,
  EmbeddingIndexProfile,
  EmbeddingIndexState,
  EmbeddingProviderSettings,
  EmbeddingSettingsState,
  ExportSourceKind,
  SaveEmbeddingSettingsRequest,
  Highlight,
  ImaCredentialStatus,
  ImaAssetRoute,
  ImaKnowledgeBase,
  ImaKnowledgeList,
  ImaNoteFolder,
  ImaRemoteDriftReport,
  ImaUnknownResolution,
  LocalDataState,
  AnalyzeNotionDatabaseResult,
  CreateNotionStandardDatabaseResult,
  NotionCoverMode,
  NotionCoverBackfillItemResult,
  NotionCoverBackfillItemStatus,
  NotionCoverBackfillPhase,
  NotionCoverBackfillPreflight,
  NotionCoverBackfillProgress,
  NotionCoverBackfillReport,
  NotionCoverPropertyAction,
  RunNotionCoverBackfillRequest,
  NotionDatabaseConnection,
  NotionDefaultViewResult,
  NotionDefaultViewStatus,
  NotionLogicalField,
  NotionParentType,
  NotionPropertyMapping,
  NotionPropertySummary,
  NotionStandardProvisioningPhase,
  NotionStandardProvisioningResolution,
  NotionStandardProvisioningStatus,
  NotionStandardViewKey,
  NotionViewInitializationStatus,
  ObsidianAttachmentMode,
  MigrateDataDirectoryResult,
  MultiTargetExportRequest,
  MultiTargetExportResponse,
  NotebookBook,
  OpenWereadSourceResult,
  PublicReview,
  PublicReviewAuthor,
  PublicReviewBook,
  PublicReviewsResult,
  ReadingItem,
  ReadingItemCandidateSource,
  ReadingItemFinishedSource,
  ReadingItemKind,
  ReadingItemLifeStatus,
  ReadingItemMeta,
  ReadingItemOrganizeStatus,
  ReadingItemPatch,
  ReadingItemSourceMeta,
  ReadingItemState,
  ReadingItemStateType,
  ReadingItemStatus,
  ReadingCategory,
  ReadingAssistantActionOutput,
  ReadingAssistantAnswer,
  ReadingAssistantBookCatalogDiagnostics,
  ReadingAssistantBookCatalogItem,
  ReadingAssistantCategoryBookItem,
  ReadingAssistantNoteSearchOutput,
  ReadingAssistantNoteSearchRequest,
  ReadingAssistantNoteSyncCoverage,
  NoteSyncCancelResponse,
  NoteSyncJob,
  NoteSyncJobResponse,
  NoteSyncStartResponse,
  StartNoteSyncRequest,
  ReadingAssistantMessage,
  ReadingAssistantUsedContext,
  RetrievalDiagnostic,
  ReadingAssistantMessageOutput,
  ReadingAssistantPreferences,
  ReadingAssistantRecommendedBook,
  ReadingAssistantStatsCategory,
  ReadingAssistantWereadSearchResult,
  ReadingAssistantRequest,
  ReadingAssistantStreamEvent,
  ReadingAssistantThreadDetail,
  ReadingAssistantThreadSummary,
  ReadReview,
  ReadReviewsResult,
  ReadingRouteRequest,
  ReadingRouteResponse,
  ReadingRouteUpdateContext,
  ReadingPersonaPatch,
  ReadingStatsAiReviewResponse,
  Recommendation,
  RecommendationResult,
  ReadingRankItem,
  ReadingStats,
  ReadingStatsMode,
  ReadingTimeBucket,
  ReadingProgress,
  SearchBooksResult,
  SearchGroup,
  SearchResult,
  SearchScope,
  SettingsCredentialError,
  SettingsState,
  SaveExportDirectoryResult,
  ShelfArchive,
  ShelfEntry,
  ShelfEntryType,
  SimilarBooksResult,
  SyncState,
  SyncStatus,
  RestoreBackupResult,
  ResetExportDirectoryResult,
  ResetWereadProxyResult,
  AppUpdateRuntime,
  AppUpdateStatus,
  BestBookmark,
  BestBookmarksResult,
  SaveWereadProxyResult,
  Thought,
  WereadSourceLocation
} from "./types";
import { calculateTotalNotes } from "./business-rules";
import type {
  LocalReaderAiQuestionRequest,
  LocalReaderAiQuestionResponse
} from "./local-reader-ai-requests";

const SETTINGS_COMMAND_TIMEOUT_MS = 15_000;
const NOTION_DATABASE_ANALYSIS_TIMEOUT_MS = 45_000;
const NOTION_PROVISIONING_COMMAND_TIMEOUT_MS = 120_000;
const NOTION_COVER_PREFLIGHT_TIMEOUT_MS = 120_000;
const NOTION_COVER_BACKFILL_TIMEOUT_MS = 30 * 60_000;

const DEFAULT_READING_ASSISTANT_PREFERENCES: ReadingAssistantPreferences = {
  usePersonalizedContext: true,
  useReadingMemory: true,
  allowRawBookNotes: false,
  saveConversationHistory: true
};

type ShelfEntryRecord = {
  id?: unknown;
  type?: unknown;
  title?: unknown;
  author?: unknown;
  cover?: unknown;
  category?: unknown;
  isTop?: unknown;
  isSecret?: unknown;
  isFinished?: unknown;
  lastReadAt?: unknown;
  rawJson?: unknown;
};

type BookshelfSummaryRecord = {
  totalVisibleEntries?: unknown;
  bookCount?: unknown;
  albumCount?: unknown;
  mpCount?: unknown;
  publicCount?: unknown;
  secretCount?: unknown;
};

type ShelfArchiveRecord = {
  id?: unknown;
  name?: unknown;
  bookIds?: unknown;
  matchedEntryCount?: unknown;
  missingBookCount?: unknown;
  rawJson?: unknown;
};

type BookshelfResponseRecord = {
  snapshot?: {
    entries?: ShelfEntryRecord[];
    archives?: ShelfArchiveRecord[];
    summary?: BookshelfSummaryRecord;
  };
  syncState?: SyncState;
};

type BookDetailRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  translator?: unknown;
  cover?: unknown;
  intro?: unknown;
  category?: unknown;
  publisher?: unknown;
  publishTime?: unknown;
  isbn?: unknown;
  wordCount?: unknown;
  ratingPercent?: unknown;
  ratingCount?: unknown;
};

type ReadingProgressRecord = {
  bookId?: unknown;
  chapterUid?: unknown;
  chapterOffset?: unknown;
  progressPercent?: unknown;
  updatedAt?: unknown;
  recordReadingTimeSeconds?: unknown;
  finishTime?: unknown;
  isStarted?: unknown;
  isFinished?: unknown;
};

type ChapterRecord = {
  bookId?: unknown;
  chapterUid?: unknown;
  chapterIdx?: unknown;
  title?: unknown;
  wordCount?: unknown;
  level?: unknown;
  price?: unknown;
  paid?: unknown;
  isMpChapter?: unknown;
  isMPChapter?: unknown;
};

type BookDetailResponseRecord = {
  detail?: BookDetailRecord;
  progress?: ReadingProgressRecord;
  chapters?: ChapterRecord[];
  deepLink?: unknown;
};

type NotebookBookRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  cover?: unknown;
  reviewCount?: unknown;
  noteCount?: unknown;
  bookmarkCount?: unknown;
  totalNoteCount?: unknown;
  readingProgress?: unknown;
  markedStatus?: unknown;
  sort?: unknown;
  rawJson?: unknown;
};

type NotebookOverviewResponseRecord = {
  books?: NotebookBookRecord[];
  summary?: {
    totalBookCount?: unknown;
    totalNoteCount?: unknown;
  };
  syncState?: SyncState;
};

type HighlightRecord = {
  bookmarkId?: unknown;
  bookId?: unknown;
  chapterUid?: unknown;
  chapterTitle?: unknown;
  markText?: unknown;
  createTime?: unknown;
  range?: unknown;
  deepLink?: unknown;
};

type ThoughtRecord = {
  reviewId?: unknown;
  bookId?: unknown;
  content?: unknown;
  abstractText?: unknown;
  createTime?: unknown;
  star?: unknown;
  chapterName?: unknown;
  chapterUid?: unknown;
  range?: unknown;
  deepLink?: unknown;
  isFinish?: unknown;
};

type ChapterNoteGroupRecord = {
  chapterUid?: unknown;
  title?: unknown;
  highlights?: HighlightRecord[];
  thoughts?: ThoughtRecord[];
};

type BookNotesResponseRecord = {
  bookId?: unknown;
  book?: NotebookBookRecord;
  highlights?: HighlightRecord[];
  thoughts?: ThoughtRecord[];
  chapters?: ChapterRecord[];
  chapterGroups?: ChapterNoteGroupRecord[];
  bookmarkCount?: unknown;
  exportableCount?: unknown;
  bookmarkContentNotice?: unknown;
};

type BulkExportPreflightItemRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  totalNoteCount?: unknown;
  cachedExportableCount?: unknown;
  hasCachedNotes?: unknown;
  hasCachedAiReview?: unknown;
  status?: unknown;
  reason?: unknown;
};

type BulkExportPreflightRecord = {
  totalBooks?: unknown;
  readyCount?: unknown;
  needsSyncCount?: unknown;
  noContentCount?: unknown;
  cachedAiReviewCount?: unknown;
  items?: BulkExportPreflightItemRecord[];
};

type BulkExportResultItemRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  status?: unknown;
  notesFile?: unknown;
  aiReviewFile?: unknown;
  targets?: unknown;
  reason?: unknown;
};

type BulkExportReportRecord = {
  exportedAt?: unknown;
  strategy?: unknown;
  concurrency?: unknown;
  items?: BulkExportResultItemRecord[];
};

type BulkExportResponseRecord = {
  exportId?: unknown;
  path?: unknown;
  exportedAt?: unknown;
  files?: unknown[];
  report?: BulkExportReportRecord;
};

type ReadingTimeBucketRecord = {
  startTime?: unknown;
  readTimeSeconds?: unknown;
};

type ReadingRankItemRecord = {
  id?: unknown;
  title?: unknown;
  author?: unknown;
  cover?: unknown;
  type?: unknown;
  readTimeSeconds?: unknown;
  tags?: unknown[];
};

type ReadingCategoryRecord = {
  categoryId?: unknown;
  title?: unknown;
  parentTitle?: unknown;
  value?: unknown;
  readingTimeSeconds?: unknown;
  readingCount?: unknown;
};

type ReadingStatsRecord = {
  mode?: unknown;
  baseTime?: unknown;
  readDays?: unknown;
  totalReadTimeSeconds?: unknown;
  dayAverageReadTimeSeconds?: unknown;
  compare?: unknown;
  buckets?: ReadingTimeBucketRecord[];
  longestItems?: ReadingRankItemRecord[];
  categories?: ReadingCategoryRecord[];
  raw?: unknown;
};

type ReadingStatsResponseRecord = {
  stats?: ReadingStatsRecord;
  syncState?: SyncState;
  source?: unknown;
};

type WebReadingPreviewStatsRowRecord = {
  mode?: unknown;
  baseTime?: unknown;
  rawJson?: unknown;
  updatedAt?: unknown;
};

type WebReadingPreviewReviewRowRecord = {
  scopeId?: unknown;
  promptVersion?: unknown;
  inputHash?: unknown;
  outputJson?: unknown;
  sourceCount?: unknown;
  providerModel?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type WebReadingPreviewDataRecord = {
  exportedAt?: unknown;
  dbPath?: unknown;
  statsSyncState?: unknown;
  statsRows?: unknown[];
  reviewRows?: unknown[];
};

type DiscoveryBookRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  cover?: unknown;
  intro?: unknown;
  category?: unknown;
  publisher?: unknown;
  ratingPercent?: unknown;
  ratingCount?: unknown;
  ratingTitle?: unknown;
  readingCount?: unknown;
  soldout?: unknown;
  searchIdx?: unknown;
  readerLink?: unknown;
  deepLink?: unknown;
  reason?: unknown;
};

type SearchGroupRecord = {
  title?: unknown;
  scope?: unknown;
  scopeCount?: unknown;
  currentCount?: unknown;
  books?: DiscoveryBookRecord[];
};

type SearchBooksRecord = {
  sid?: unknown;
  scope?: unknown;
  hasMore?: unknown;
  nextMaxIdx?: unknown;
  groups?: SearchGroupRecord[];
  results?: DiscoveryBookRecord[];
};

type SearchBooksResponseRecord = {
  result?: SearchBooksRecord;
  syncState?: SyncState;
};

type RecommendationsRecord = {
  books?: DiscoveryBookRecord[];
  hasMore?: unknown;
  nextMaxIdx?: unknown;
};

type RecommendationsResponseRecord = {
  result?: RecommendationsRecord;
  syncState?: SyncState;
};

type SimilarBooksRecord = RecommendationsRecord & {
  sessionId?: unknown;
};

type SimilarBooksResponseRecord = {
  result?: SimilarBooksRecord;
  syncState?: SyncState;
};

type PublicReviewAuthorRecord = {
  userVid?: unknown;
  name?: unknown;
  avatar?: unknown;
};

type PublicReviewBookRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
};

type PublicReviewRecord = {
  idx?: unknown;
  reviewId?: unknown;
  content?: unknown;
  star?: unknown;
  starLevel?: unknown;
  isFinish?: unknown;
  createTime?: unknown;
  chapterName?: unknown;
  author?: PublicReviewAuthorRecord;
  book?: PublicReviewBookRecord;
};

type PublicReviewsRecord = {
  bookId?: unknown;
  reviewListType?: unknown;
  totalCount?: unknown;
  recentTotalCount?: unknown;
  hasMore?: unknown;
  has5Star?: unknown;
  has1Star?: unknown;
  hasRecent?: unknown;
  friendCommentCount?: unknown;
  friendUniqueCount?: unknown;
  synckey?: unknown;
  nextMaxIdx?: unknown;
  reviews?: PublicReviewRecord[];
};

type PublicReviewsResponseRecord = {
  result?: PublicReviewsRecord;
  syncState?: SyncState;
};

type BestBookmarkRecord = {
  bookmarkId?: unknown;
  bookId?: unknown;
  chapterUid?: unknown;
  chapterTitle?: unknown;
  markText?: unknown;
  totalCount?: unknown;
  range?: unknown;
  userVid?: unknown;
};

type BestBookmarksRecord = {
  bookId?: unknown;
  chapterUid?: unknown;
  synckey?: unknown;
  totalCount?: unknown;
  items?: BestBookmarkRecord[];
};

type BestBookmarksResponseRecord = {
  result?: BestBookmarksRecord;
  syncState?: SyncState;
};

type ReadReviewRecord = {
  reviewId?: unknown;
  content?: unknown;
  abstractText?: unknown;
  createTime?: unknown;
  range?: unknown;
  author?: PublicReviewAuthorRecord;
};

type ReadReviewsRecord = {
  bookId?: unknown;
  chapterUid?: unknown;
  range?: unknown;
  totalCount?: unknown;
  hasMore?: unknown;
  maxIdx?: unknown;
  synckey?: unknown;
  reviews?: ReadReviewRecord[];
};

type ReadReviewsResponseRecord = {
  result?: ReadReviewsRecord;
  syncState?: SyncState;
};

type SettingsStateResponseRecord = {
  credential?: CredentialStatus;
  credentialError?: Partial<SettingsCredentialError>;
  syncStates?: SyncState[];
  localData?: Partial<LocalDataState>;
  exportData?: {
    exportDir?: unknown;
    defaultExportDir?: unknown;
    isCustomExportDir?: unknown;
  };
  integrationData?: {
    obsidian?: {
      vaultDir?: unknown;
      hasConfiguredVault?: unknown;
      attachmentMode?: unknown;
      openAfterExport?: unknown;
    };
    notion?: {
      credential?: CredentialStatus;
      parentId?: unknown;
      parentType?: unknown;
      coverMode?: unknown;
      databaseConnection?: unknown;
    };
    ima?: {
      credential?: ImaCredentialStatus;
      noteFolderId?: unknown;
      knowledgeBaseId?: unknown;
      knowledgeBaseFolderId?: unknown;
      publishToKnowledgeBase?: unknown;
      assetRoutes?: unknown;
      adapterVersion?: unknown;
      checkedAdapterVersion?: unknown;
      latestVersion?: unknown;
      releaseDesc?: unknown;
      updateInstruction?: unknown;
      updateCheckedDate?: unknown;
      lastAttemptAt?: unknown;
      lastSuccessAt?: unknown;
      compatibilityStatus?: unknown;
      canAttemptWrite?: unknown;
      isWriteCompatible?: unknown;
    };
  };
  network?: {
    wereadProxyUrl?: unknown;
    isCustomWereadProxy?: unknown;
  };
  appVersion?: unknown;
  supportsNativeUpdater?: unknown;
};

type RemoteAppUpdateManifestResponseRecord = {
  version?: unknown;
  notes?: unknown;
  publishedAt?: unknown;
};

type ClearLocalCacheResponseRecord = {
  deletedRows?: unknown;
  state?: SettingsStateResponseRecord;
};

type ClearAiOutputCacheResponseRecord = {
  deletedRows?: unknown;
  state?: SettingsStateResponseRecord;
};

type ExportDiagnosticsResponseRecord = {
  fileName?: unknown;
  path?: unknown;
  exportedAt?: unknown;
};

type ExportImageResponseRecord = {
  fileName?: unknown;
  path?: unknown;
  exportedAt?: unknown;
};

type ExportBackupResponseRecord = {
  backupId?: unknown;
  path?: unknown;
  exportedAt?: unknown;
  files?: unknown[];
};

type RestoreBackupResponseRecord = {
  restoredFrom?: unknown;
  restoredAt?: unknown;
  state?: SettingsStateResponseRecord;
};

type ChooseDataDirectoryResponseRecord = {
  path?: unknown;
  state?: SettingsStateResponseRecord;
};

type MigrateDataDirectoryResponseRecord = {
  previousDataDir?: unknown;
  dataDir?: unknown;
  migratedAt?: unknown;
  files?: unknown[];
  state?: SettingsStateResponseRecord;
  restartRequired?: unknown;
};

type ChooseExportDirectoryResponseRecord = {
  path?: unknown;
};

type SaveExportDirectoryResponseRecord = {
  path?: unknown;
  state?: SettingsStateResponseRecord;
};

type ResetExportDirectoryResponseRecord = {
  state?: SettingsStateResponseRecord;
};

type SaveWereadProxyResponseRecord = {
  state?: SettingsStateResponseRecord;
};

type ResetWereadProxyResponseRecord = {
  state?: SettingsStateResponseRecord;
};

type ReadingItemStateRecord = {
  itemId?: unknown;
  itemType?: unknown;
  status?: unknown;
  itemKind?: unknown;
  isCandidate?: unknown;
  candidateSource?: unknown;
  lifeStatus?: unknown;
  finishedSource?: unknown;
  organizeStatus?: unknown;
  userNote?: unknown;
  sourceMeta?: unknown;
  title?: unknown;
  author?: unknown;
  cover?: unknown;
  category?: unknown;
  note?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type ReadingItemPatchCommand = Omit<ReadingItemPatch, "sourceMeta"> & {
  sourceMeta?: string;
};

type NormalizedReadingItemState = ReadingItem &
  Pick<ReadingItemState, "itemType" | "status" | "note">;

type ReadingAssistantRecommendedBookRecord = {
  title?: unknown;
  author?: unknown;
  reason?: unknown;
  fit?: unknown;
  risk?: unknown;
};

type ReadingAssistantWereadSearchResultRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  cover?: unknown;
  category?: unknown;
  intro?: unknown;
  searchIdx?: unknown;
  localStatus?: unknown;
  localLabel?: unknown;
  canAddToCandidate?: unknown;
};

type ReadingAssistantStatsCategoryRecord = {
  title?: unknown;
  readingTimeText?: unknown;
  readingCount?: unknown;
};

type ReadingAssistantBookReviewActionRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  message?: unknown;
  ctaLabel?: unknown;
};

type ReadingAssistantCategoryBookItemRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  category?: unknown;
  progressPercent?: unknown;
  isFinished?: unknown;
  hasReadingEvidence?: unknown;
  readingTimeText?: unknown;
  source?: unknown;
};

type ReadingAssistantCategoryBooksActionRecord = {
  categoryLabel?: unknown;
  matchedCategoryTitles?: unknown;
  queryStatus?: unknown;
  totalStatCount?: unknown;
  totalStatReadingTimeText?: unknown;
  listedCount?: unknown;
  message?: unknown;
  books?: unknown;
};

type ReadingAssistantBookCatalogItemRecord = {
  bookId?: unknown;
  title?: unknown;
  author?: unknown;
  category?: unknown;
  matchReason?: unknown;
  readStatus?: unknown;
  progressPercent?: unknown;
  totalNoteCount?: unknown;
  highlightCount?: unknown;
  thoughtCount?: unknown;
  sources?: unknown;
};

type ReadingAssistantBookCatalogActionRecord = {
  queryKind?: unknown;
  queryText?: unknown;
  queryStatus?: unknown;
  matchedMetadataCount?: unknown;
  matchedReadingCount?: unknown;
  listedCount?: unknown;
  truncated?: unknown;
  message?: unknown;
  books?: unknown;
  unconfirmedBooks?: unknown;
  diagnostics?: unknown;
};

type ReadingAssistantNoteCountActionRecord = {
  bookId?: unknown;
  title?: unknown;
  totalCount?: unknown;
  highlightCount?: unknown;
  thoughtCount?: unknown;
  message?: unknown;
};

type ReadingAssistantNoteSearchItemRecord = {
  documentId?: unknown;
  sourceId?: unknown;
  bookId?: unknown;
  bookTitle?: unknown;
  noteType?: unknown;
  chapterUid?: unknown;
  chapterTitle?: unknown;
  text?: unknown;
  createdAt?: unknown;
};

type ReadingAssistantNoteSearchActionRecord = {
  scope?: unknown;
  bookId?: unknown;
  title?: unknown;
  searchedBookCount?: unknown;
  diagnostic?: unknown;
  queryText?: unknown;
  mode?: unknown;
  coverage?: unknown;
  availableItemCount?: unknown;
  matchedItemCount?: unknown;
  matchedCountMeaning?: unknown;
  includedItemCount?: unknown;
  truncated?: unknown;
  hasMore?: unknown;
  nextCursor?: unknown;
  noteTypes?: unknown;
  items?: unknown;
  syncCoverage?: unknown;
  coverageRevision?: unknown;
  searchCorpusRevision?: unknown;
  lastSyncAt?: unknown;
};

type ReadingAssistantNoteSyncCoverageRecord = {
  scope?: unknown;
  knownBookCount?: unknown;
  syncedBookCount?: unknown;
  partialBookCount?: unknown;
  localNoteCount?: unknown;
  retrievableNoteCount?: unknown;
  sourceCoverage?: unknown;
  lastSuccessfulSyncAt?: unknown;
  coverageRevision?: unknown;
  remoteCompleteness?: unknown;
  indexState?: {
    lexical?: unknown;
    embedding?: unknown;
    embeddingFreshness?: unknown;
  };
  syncState?: SyncState;
};

type NoteSyncBookProgressRecord = {
  bookId?: unknown;
  title?: unknown;
  status?: unknown;
  pageIndex?: unknown;
  receivedNotes?: unknown;
  committedNotes?: unknown;
  errorCode?: unknown;
  errorMessage?: unknown;
  updatedAt?: unknown;
};

type NoteSyncJobRecord = {
  id?: unknown;
  accountScope?: unknown;
  scope?: unknown;
  requestedBookId?: unknown;
  reason?: unknown;
  status?: unknown;
  confirmedByUser?: unknown;
  willSearchAfterCompletion?: unknown;
  totalBooks?: unknown;
  completedBooks?: unknown;
  receivedNotes?: unknown;
  committedNotes?: unknown;
  failedBooks?: unknown;
  coverageRevision?: unknown;
  errorCode?: unknown;
  errorMessage?: unknown;
  cancelRequestedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  finishedAt?: unknown;
};

type NoteSyncStartResponseRecord = {
  created?: unknown;
  job?: unknown;
};

type NoteSyncJobResponseRecord = {
  job?: unknown;
  books?: unknown;
};

type NoteSyncCancelResponseRecord = {
  accepted?: unknown;
  jobId?: unknown;
  status?: unknown;
};

type ReadingAssistantUsedContextRecord = {
  contextType?: unknown;
  label?: unknown;
  sourceRefs?: unknown;
  itemCount?: unknown;
  availableItemCount?: unknown;
  matchedItemCount?: unknown;
  coverage?: unknown;
  truncated?: unknown;
  diagnostic?: unknown;
};

type ReadingAssistantActionOutputRecord = {
  type?: unknown;
  payload?: unknown;
};

type ReadingAssistantAnswerRecord = Omit<
  ReadingAssistantAnswer,
  "recommendedBooks" | "action" | "usedContext"
> & {
  recommendedBooks?: unknown;
  action?: unknown;
  usedContext?: unknown;
};

type ReadingAssistantMessageOutputRecord = Omit<
  ReadingAssistantMessageOutput,
  "recommendedBooks" | "suggestions" | "basisNotice" | "action"
> & {
  suggestions?: unknown;
  recommendedBooks?: unknown;
  basisNotice?: unknown;
  action?: unknown;
};

type ReadingAssistantMessageRecord = Omit<ReadingAssistantMessage, "output" | "usedContext"> & {
  output?: unknown;
  usedContext?: unknown;
};

type ReadingAssistantThreadDetailRecord = Omit<ReadingAssistantThreadDetail, "messages"> & {
  messages?: unknown;
};

export type BookshelfSnapshot = {
  entries: ShelfEntry[];
  archives: ShelfArchive[];
  summary: BookshelfSummary;
};

export type BookshelfResponse = {
  snapshot: BookshelfSnapshot;
  syncState?: SyncState;
};

export type BookDetailResponse = {
  detail: BookDetail;
  progress: ReadingProgress;
  chapters: Chapter[];
  deepLink: string;
};

export type NotebookOverviewResponse = {
  books: NotebookBook[];
  summary: {
    totalBookCount: number;
    totalNoteCount: number;
  };
  syncState?: SyncState;
};

export type OpenBookLinkResult = {
  opened: boolean;
  deepLink: string;
  message?: string;
};

export type CommandErrorInfo = {
  code?: string;
  message: string;
  detail?: string;
};

export type ExportBookNotesMarkdownResponse = {
  bookId: string;
  fileName: string;
  path: string;
  exportableCount: number;
  bookmarkContentNotice: string;
};

export type ReadingStatsResponse = {
  stats: ReadingStats;
  syncState?: SyncState;
  source?: ReadingStatsResponseSource;
};

export type ReadingStatsResponseSource = "cache" | "synced" | "empty";

export type SearchBooksResponse = {
  result: SearchBooksResult;
  syncState?: SyncState;
};

export type RecommendationsResponse = {
  result: RecommendationResult;
  syncState?: SyncState;
};

export type SimilarBooksResponse = {
  result: SimilarBooksResult;
  syncState?: SyncState;
};

export type PublicReviewsResponse = {
  result: PublicReviewsResult;
  syncState?: SyncState;
};

export type BestBookmarksResponse = {
  result: BestBookmarksResult;
  syncState?: SyncState;
};

export type ReadReviewsResponse = {
  result: ReadReviewsResult;
  syncState?: SyncState;
};

export async function getAiSettingsState(): Promise<AiSettingsState> {
  const preview = await loadWebReadingPreviewData();
  if (preview) {
    return buildWebPreviewAiSettingsState(preview.exportedAt);
  }

  if (!hasTauriRuntime()) {
    return {
      credential: {
        hasCredential: false
      },
      provider: {
        baseUrl: "",
        model: ""
      }
    };
  }

  return invokeSettingsCommand<AiSettingsState>("get_ai_settings_state");
}

export async function canAskLocalReaderSelectionQuestion(): Promise<boolean> {
  if (!hasTauriRuntime()) {
    return false;
  }

  const settings = await getAiSettingsState();
  return settings.credential.hasCredential;
}

export async function askLocalReaderSelectionQuestion(
  request: LocalReaderAiQuestionRequest
): Promise<LocalReaderAiQuestionResponse> {
  if (!hasTauriRuntime()) {
    throw new Error("本地阅读器 AI 提问需要在桌面应用中使用。");
  }

  return invoke<LocalReaderAiQuestionResponse>("ask_local_reader_selection_question", {
    request
  });
}

export async function validateAiCredential({
  apiKey,
  baseUrl,
  model,
  presetId,
  responseFormatPolicy
}: {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  presetId?: AiProviderPresetId;
  responseFormatPolicy?: AiResponseFormatPolicy;
}): Promise<AiCredentialValidationResult> {
  return invokeSettingsCommand<AiCredentialValidationResult>("validate_ai_credential", {
    apiKey,
    baseUrl,
    model,
    presetId,
    responseFormatPolicy
  });
}

export async function saveAiCredential({
  apiKey,
  baseUrl,
  model,
  presetId,
  responseFormatPolicy
}: {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  presetId?: AiProviderPresetId;
  responseFormatPolicy?: AiResponseFormatPolicy;
}): Promise<AiSettingsState> {
  return invokeSettingsCommand<AiSettingsState>("save_ai_credential", {
    apiKey,
    baseUrl,
    model,
    presetId,
    responseFormatPolicy
  });
}

export async function saveAiSettings({
  apiKey,
  baseUrl,
  model,
  presetId,
  responseFormatPolicy
}: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  presetId?: AiProviderPresetId;
  responseFormatPolicy?: AiResponseFormatPolicy;
}): Promise<AiSettingsState> {
  return invokeSettingsCommand<AiSettingsState>("save_ai_settings", {
    apiKey,
    baseUrl,
    model,
    presetId,
    responseFormatPolicy
  });
}

export async function testAiConnection({
  apiKey,
  baseUrl,
  model,
  presetId,
  responseFormatPolicy
}: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  presetId?: AiProviderPresetId;
  responseFormatPolicy?: AiResponseFormatPolicy;
}): Promise<AiCredentialValidationResult> {
  return invoke<AiCredentialValidationResult>("test_ai_connection", {
    apiKey,
    baseUrl,
    model,
    presetId,
    responseFormatPolicy
  });
}

export async function probeAiProviderCapabilities({
  apiKey,
  baseUrl,
  model,
  presetId,
  responseFormatPolicy
}: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  presetId?: AiProviderPresetId;
  responseFormatPolicy?: AiResponseFormatPolicy;
}): Promise<AiProviderCapabilityProbe> {
  return invoke<AiProviderCapabilityProbe>("probe_ai_provider_capabilities", {
    apiKey,
    baseUrl,
    model,
    presetId,
    responseFormatPolicy
  });
}

export async function listAiProviderModels({
  apiKey,
  baseUrl
}: {
  apiKey?: string;
  baseUrl?: string;
}): Promise<AiProviderModelListResponse> {
  return invoke<AiProviderModelListResponse>("list_ai_provider_models", {
    apiKey,
    baseUrl
  });
}

export async function removeAiCredential(confirm: boolean): Promise<AiSettingsState> {
  return invokeSettingsCommand<AiSettingsState>("remove_ai_credential", { confirm });
}

export async function getEmbeddingSettingsState(): Promise<EmbeddingSettingsState> {
  return invokeSettingsCommand<EmbeddingSettingsState>("get_embedding_settings_state");
}

export async function saveEmbeddingSettings(
  request: SaveEmbeddingSettingsRequest
): Promise<EmbeddingSettingsState> {
  return invokeSettingsCommand<EmbeddingSettingsState>("save_embedding_settings", { request });
}

export async function testEmbeddingConnection({
  apiKey,
  settings
}: {
  apiKey?: string;
  settings?: EmbeddingProviderSettings;
}): Promise<EmbeddingConnectionProbe> {
  return invoke<EmbeddingConnectionProbe>("test_embedding_connection", { apiKey, settings });
}

export async function removeEmbeddingCredential(
  confirm: boolean
): Promise<EmbeddingSettingsState> {
  return invokeSettingsCommand<EmbeddingSettingsState>("remove_embedding_credential", { confirm });
}

export async function getEmbeddingIndexState(): Promise<EmbeddingIndexState> {
  return invoke<EmbeddingIndexState>("get_embedding_index_state");
}

export async function startEmbeddingIndex(): Promise<EmbeddingIndexProfile> {
  return invoke<EmbeddingIndexProfile>("start_embedding_index");
}

export async function resumeEmbeddingIndex(profileId: string): Promise<EmbeddingIndexProfile> {
  return invoke<EmbeddingIndexProfile>("resume_embedding_index", { profileId });
}

export async function cancelEmbeddingIndex(profileId: string): Promise<EmbeddingIndexProfile> {
  return invoke<EmbeddingIndexProfile>("cancel_embedding_index", { profileId });
}

export async function clearEmbeddingIndex(
  profileId: string | undefined,
  confirm: boolean
): Promise<EmbeddingIndexState> {
  return invoke<EmbeddingIndexState>("clear_embedding_index", { profileId, confirm });
}

export async function getAiCachedOutput({
  feature,
  scopeId,
  promptVersion,
  inputHash
}: {
  feature: string;
  scopeId: string;
  promptVersion: string;
  inputHash: string;
}): Promise<AiCachedOutputRecord | undefined> {
  const response = await invoke<AiCachedOutputRecord | null>("get_ai_cached_output", {
    feature,
    scopeId,
    promptVersion,
    inputHash
  });

  return response ?? undefined;
}

export async function searchReadingAssistantNotes(
  request: ReadingAssistantNoteSearchRequest
): Promise<ReadingAssistantNoteSearchOutput> {
  if (!hasTauriRuntime()) {
    throw new Error("笔记检索需要在桌面应用中使用。");
  }
  const response = await invoke<unknown>("search_reading_assistant_notes", { request });
  const mapped = mapReadingAssistantNoteSearchPayload(response);
  if (!mapped) {
    throw new Error("本地笔记检索返回了无效结果。");
  }
  return mapped;
}

export async function getReadingAssistantNoteSyncCoverage(
  scope: "book" | "knownBooks" | "library",
  bookId?: string
): Promise<ReadingAssistantNoteSyncCoverage> {
  if (!hasTauriRuntime()) {
    throw new Error("笔记覆盖摘要需要在桌面应用中使用。");
  }
  const response = await invoke<unknown>("get_note_sync_coverage", {
    scope,
    ...(bookId ? { bookId } : {})
  });
  const mapped = mapReadingAssistantNoteSyncCoverage(response);
  if (!mapped) {
    throw new Error("本地笔记覆盖摘要返回了无效结果。");
  }
  return mapped;
}

export async function startNoteSync(
  request: StartNoteSyncRequest
): Promise<NoteSyncStartResponse> {
  if (!hasTauriRuntime()) {
    throw new Error("笔记同步需要在桌面应用中使用。");
  }
  const response = await invoke<unknown>("start_note_sync", { request });
  const mapped = mapNoteSyncStartResponse(response);
  if (!mapped) {
    throw new Error("笔记同步任务创建返回了无效结果。");
  }
  return mapped;
}

export async function getNoteSyncJob(jobId: string): Promise<NoteSyncJobResponse> {
  if (!hasTauriRuntime()) {
    throw new Error("笔记同步需要在桌面应用中使用。");
  }
  const response = await invoke<unknown>("get_note_sync_job", { jobId });
  const mapped = mapNoteSyncJobResponse(response);
  if (!mapped) {
    throw new Error("笔记同步任务返回了无效结果。");
  }
  return mapped;
}

export async function cancelNoteSync(jobId: string): Promise<NoteSyncCancelResponse> {
  if (!hasTauriRuntime()) {
    throw new Error("笔记同步需要在桌面应用中使用。");
  }
  const response = await invoke<unknown>("cancel_note_sync", { jobId });
  const mapped = mapNoteSyncCancelResponse(response);
  if (!mapped) {
    throw new Error("取消笔记同步返回了无效结果。");
  }
  return mapped;
}

export async function askReadingAssistant(
  request: ReadingAssistantRequest
): Promise<ReadingAssistantAnswer> {
  if (!hasTauriRuntime()) {
    throw new Error("AI 阅读助手需要在桌面应用中使用。");
  }

  const response = await invoke<ReadingAssistantAnswerRecord>("ask_reading_assistant", { request });
  return mapReadingAssistantAnswer(response);
}

export async function askReadingAssistantStream(
  streamId: string,
  request: ReadingAssistantRequest
): Promise<ReadingAssistantAnswer> {
  if (!hasTauriRuntime()) {
    throw new Error("AI 阅读助手需要在桌面应用中使用。");
  }

  const response = await invoke<ReadingAssistantAnswerRecord>("ask_reading_assistant_stream", {
    request: {
      streamId,
      request
    }
  });
  return mapReadingAssistantAnswer(response);
}

export async function listenReadingAssistantStream(
  handler: (event: ReadingAssistantStreamEvent) => void
): Promise<() => void> {
  if (!hasTauriRuntime()) {
    return () => undefined;
  }

  return listen<ReadingAssistantStreamEvent>("reading-assistant-stream", (event) => {
    handler(event.payload);
  });
}

export async function cancelReadingAssistantStream(streamId: string): Promise<void> {
  if (!hasTauriRuntime()) {
    return;
  }

  await invoke("cancel_reading_assistant_stream", { streamId });
}

export async function getReadingAssistantPreferences(): Promise<ReadingAssistantPreferences> {
  if (!hasTauriRuntime()) {
    return DEFAULT_READING_ASSISTANT_PREFERENCES;
  }

  return invoke<ReadingAssistantPreferences>("get_reading_assistant_preferences");
}

export async function saveReadingAssistantPreferences(
  preferences: ReadingAssistantPreferences
): Promise<ReadingAssistantPreferences> {
  if (!hasTauriRuntime()) {
    return preferences;
  }

  return invoke<ReadingAssistantPreferences>("save_reading_assistant_preferences", {
    preferences
  });
}

export async function listReadingAssistantThreads(): Promise<ReadingAssistantThreadSummary[]> {
  if (!hasTauriRuntime()) {
    return [];
  }

  return invoke<ReadingAssistantThreadSummary[]>("list_reading_assistant_threads");
}

export async function getReadingAssistantThread(
  threadId: string
): Promise<ReadingAssistantThreadDetail | undefined> {
  if (!hasTauriRuntime()) {
    return undefined;
  }

  const response = await invoke<ReadingAssistantThreadDetailRecord | null>(
    "get_reading_assistant_thread",
    { threadId }
  );

  return response ? mapReadingAssistantThreadDetail(response) : undefined;
}

export async function deleteReadingAssistantThread(threadId: string): Promise<void> {
  if (!hasTauriRuntime()) {
    return;
  }

  await invoke<void>("delete_reading_assistant_thread", { threadId });
}

export async function clearReadingAssistantHistory(): Promise<void> {
  if (!hasTauriRuntime()) {
    return;
  }

  await invoke<void>("clear_reading_assistant_history");
}

export async function summarizeBookNotes({
  bookId,
  regenerate = false,
  updateFrom
}: {
  bookId: string;
  regenerate?: boolean;
  updateFrom?: BookAiSummaryUpdateContext;
}): Promise<BookAiSummaryResponse> {
  return invoke<BookAiSummaryResponse>("summarize_book_notes", { bookId, regenerate, updateFrom });
}

export async function getLatestBookNotesSummary(
  bookId: string,
  reviewKind?: "quick" | "full"
): Promise<BookAiSummaryResponse | undefined> {
  const response = await invoke<BookAiSummaryResponse | null>("get_latest_book_notes_summary", {
    bookId,
    reviewKind
  });

  return response ?? undefined;
}

export async function getBookNotesSummaryVariants(bookId: string): Promise<BookAiSummaryVariants> {
  const [quick, full] = await Promise.all([
    getLatestBookNotesSummary(bookId, "quick"),
    getLatestBookNotesSummary(bookId, "full")
  ]);

  return { quick, full };
}

export async function previewNoteSynthesis(bookId: string): Promise<NoteSynthesisPreview> {
  return invoke<NoteSynthesisPreview>("preview_note_synthesis", { bookId });
}

export async function startNoteSynthesis(
  bookId: string,
  consentConfirmedAt: string
): Promise<StartNoteSynthesisResult> {
  return invoke<StartNoteSynthesisResult>("start_note_synthesis", { bookId, consentConfirmedAt });
}

export async function getNoteSynthesisJob(jobId: string): Promise<NoteSynthesisJob> {
  return invoke<NoteSynthesisJob>("get_note_synthesis_job", { jobId });
}

export async function getActiveNoteSynthesisJob(bookId: string): Promise<NoteSynthesisJob | undefined> {
  const response = await invoke<NoteSynthesisJob | null>("get_active_note_synthesis_job", { bookId });
  return response ?? undefined;
}

export async function getNoteSynthesisJobSummary(bookId: string): Promise<NoteSynthesisJobSummary> {
  return invoke<NoteSynthesisJobSummary>("get_note_synthesis_job_summary", { bookId });
}

export async function continueNoteSynthesis(jobId: string): Promise<NoteSynthesisJob> {
  return invoke<NoteSynthesisJob>("continue_note_synthesis", { jobId });
}

export async function retryFailedNoteSynthesisBatches(jobId: string): Promise<NoteSynthesisJob> {
  return invoke<NoteSynthesisJob>("retry_failed_note_synthesis_batches", { jobId });
}

export async function cancelNoteSynthesis(jobId: string): Promise<NoteSynthesisJob> {
  return invoke<NoteSynthesisJob>("cancel_note_synthesis", { jobId });
}

export async function exportBookNotesSummaryMarkdown(
  bookId: string,
  reviewFeedback?: AiReviewFeedbackExport
): Promise<ExportAiMarkdownResponse> {
  return invoke<ExportAiMarkdownResponse>("export_book_notes_summary_markdown", { bookId, reviewFeedback });
}

export async function exportBookNotesSummaryTargets(
  bookId: string,
  reviewFeedback: AiReviewFeedbackExport | undefined,
  request: MultiTargetExportRequest,
  reviewKind?: "quick" | "full",
  inputHash?: string
): Promise<MultiTargetExportResponse> {
  if (!hasTauriRuntime()) {
    throw new Error("外部知识库导出需要在桌面应用中使用。");
  }
  return invoke<MultiTargetExportResponse>("export_book_notes_summary_targets", {
    bookId,
    reviewFeedback,
    request,
    reviewKind,
    inputHash
  });
}

export async function getAiReviewFeedback({
  feature,
  scopeId,
  inputHash
}: {
  feature: AiReviewFeedbackFeature;
  scopeId: string;
  inputHash: string;
}): Promise<AiReviewFeedbackExport> {
  return invoke<AiReviewFeedbackExport>("get_ai_review_feedback", {
    feature,
    scopeId,
    inputHash
  });
}

export async function saveAiReviewFeedback({
  feature,
  scopeId,
  inputHash,
  feedback
}: {
  feature: AiReviewFeedbackFeature;
  scopeId: string;
  inputHash: string;
  feedback: AiReviewFeedbackExport;
}): Promise<AiReviewFeedbackExport> {
  return invoke<AiReviewFeedbackExport>("save_ai_review_feedback", {
    feature,
    scopeId,
    inputHash,
    feedback
  });
}

export async function exportBookNotesSummariesMarkdown(
  bookIds?: string[],
  options?: BookNotesSummariesExportOptions
): Promise<ExportAiBulkMarkdownResponse> {
  return invoke<ExportAiBulkMarkdownResponse>("export_book_notes_summaries_markdown", {
    bookIds,
    options
  });
}

export async function exportBookNotesSummariesTargets(
  request: BookNotesSummariesTargetExportRequest
): Promise<BookNotesSummariesTargetExportResponse> {
  if (!hasTauriRuntime()) {
    throw new Error("批量知识库导出需要在桌面应用中使用。");
  }

  return invoke<BookNotesSummariesTargetExportResponse>(
    "export_book_notes_summaries_targets",
    { request }
  );
}

export async function listBookNotesSummaries(): Promise<BookAiSummaryListItem[]> {
  return invoke<BookAiSummaryListItem[]>("list_book_notes_summaries");
}

export async function listAIAssetSummaries(): Promise<AIAssetSummary[]> {
  return invoke<AIAssetSummary[]>("list_ai_asset_summaries");
}

export async function getAIAssetDetail(bookId: string): Promise<AIAssetDetail | undefined> {
  const response = await invoke<AIAssetDetail | null>("get_ai_asset_detail", { bookId });
  return response ?? undefined;
}

export async function getAIAssetVersionDetail({
  feature,
  scopeId,
  inputHash
}: {
  feature: "reading-route" | "book-review";
  scopeId: string;
  inputHash: string;
}): Promise<AIAssetVersionDetail | undefined> {
  const response = await invoke<AIAssetVersionDetail | null>("get_ai_asset_version_detail", {
    feature,
    scopeId,
    inputHash
  });
  return response ?? undefined;
}

export async function getAIAssetVersionHistory({
  feature,
  scopeId
}: {
  feature: "reading-route" | "book-review";
  scopeId: string;
}): Promise<AIAssetVersionSummary[]> {
  return invoke<AIAssetVersionSummary[]>("get_ai_asset_version_history", {
    feature,
    scopeId
  });
}

export async function summarizeReadingStats({
  mode,
  baseTime,
  regenerate = false
}: {
  mode: ReadingStatsMode;
  baseTime?: number;
  regenerate?: boolean;
}): Promise<ReadingStatsAiReviewResponse> {
  const preview = await loadWebReadingPreviewData(regenerate);
  if (preview) {
    const cached = findWebPreviewReadingStatsReview(preview, mode, baseTime);
    if (cached) {
      return cached;
    }

    throw new Error("Web 预览只支持查看已缓存复盘；当前周期请在桌面应用中生成。");
  }

  return invoke<ReadingStatsAiReviewResponse>("summarize_reading_stats", {
    mode,
    baseTime,
    regenerate
  });
}

export async function getLatestReadingStatsReview({
  mode,
  baseTime
}: {
  mode: ReadingStatsMode;
  baseTime?: number;
}): Promise<ReadingStatsAiReviewResponse | undefined> {
  const preview = await loadWebReadingPreviewData();
  if (preview) {
    return findWebPreviewReadingStatsReview(preview, mode, baseTime);
  }

  const response = await invoke<ReadingStatsAiReviewResponse | null>(
    "get_latest_reading_stats_review",
    { mode, baseTime }
  );

  return response ?? undefined;
}

export async function exportReadingStatsReviewMarkdown({
  mode,
  baseTime
}: {
  mode: ReadingStatsMode;
  baseTime?: number;
}): Promise<ExportAiMarkdownResponse> {
  if (await loadWebReadingPreviewData()) {
    throw new Error("Web 预览只支持查看已缓存复盘，导出请在桌面应用中执行。");
  }

  return invoke<ExportAiMarkdownResponse>("export_reading_stats_review_markdown", {
    mode,
    baseTime
  });
}

export async function exportReadingStatsReviewTargets({
  mode,
  baseTime,
  request
}: {
  mode: ReadingStatsMode;
  baseTime?: number;
  request: MultiTargetExportRequest;
}): Promise<MultiTargetExportResponse> {
  if (await loadWebReadingPreviewData()) {
    throw new Error("Web 预览只支持查看已缓存复盘，导出请在桌面应用中执行。");
  }

  return invoke<MultiTargetExportResponse>("export_reading_stats_review_targets", {
    mode,
    baseTime,
    request
  });
}

export async function summarizeReadingRoute({
  request,
  regenerate = false,
  updateFrom
}: {
  request: ReadingRouteRequest;
  regenerate?: boolean;
  updateFrom?: ReadingRouteUpdateContext;
}): Promise<ReadingRouteResponse> {
  return invoke<ReadingRouteResponse>("summarize_reading_route", { request, regenerate, updateFrom });
}

export async function getLatestReadingRoute(
  request: ReadingRouteRequest
): Promise<ReadingRouteResponse | undefined> {
  const response = await invoke<ReadingRouteResponse | null>("get_latest_reading_route", {
    request
  });

  return response ?? undefined;
}

export async function exportReadingRouteMarkdown(
  request: ReadingRouteRequest
): Promise<ExportAiMarkdownResponse> {
  return invoke<ExportAiMarkdownResponse>("export_reading_route_markdown", { request });
}

export async function exportReadingRouteTargets(
  routeRequest: ReadingRouteRequest,
  targetRequest: MultiTargetExportRequest
): Promise<MultiTargetExportResponse> {
  return invoke<MultiTargetExportResponse>("export_reading_route_targets", {
    request: routeRequest,
    targetRequest
  });
}

export async function summarizeBookDecision({
  candidates,
  goal,
  referenceFactors,
  recentReadingWindowDays,
  recentReadingContext,
  regenerate = false
}: BookDecisionRequest & { regenerate?: boolean }): Promise<BookDecisionResponse> {
  return invoke<BookDecisionResponse>("summarize_book_decision", {
    candidates,
    goal,
    referenceFactors,
    recentReadingWindowDays,
    recentReadingContext,
    regenerate
  });
}

export async function getLatestBookDecision({
  candidates,
  goal,
  referenceFactors,
  recentReadingWindowDays,
  recentReadingContext
}: BookDecisionRequest): Promise<BookDecisionResponse | undefined> {
  const response = await invoke<BookDecisionResponse | null>("get_latest_book_decision", {
    candidates,
    goal,
    referenceFactors,
    recentReadingWindowDays,
    recentReadingContext
  });

  return response ?? undefined;
}

export async function exportBookDecisionMarkdown({
  candidates,
  goal,
  referenceFactors,
  recentReadingWindowDays,
  recentReadingContext
}: BookDecisionRequest): Promise<ExportAiMarkdownResponse> {
  return invoke<ExportAiMarkdownResponse>("export_book_decision_markdown", {
    candidates,
    goal,
    referenceFactors,
    recentReadingWindowDays,
    recentReadingContext
  });
}

export async function exportBookDecisionTargets(
  decisionRequest: BookDecisionRequest,
  request: MultiTargetExportRequest
): Promise<MultiTargetExportResponse> {
  return invoke<MultiTargetExportResponse>("export_book_decision_targets", {
    ...decisionRequest,
    request
  });
}

export async function getCredentialStatus(): Promise<CredentialStatus> {
  const preview = await loadWebReadingPreviewData();
  if (preview) {
    return {
      hasCredential: true,
      lastValidatedAt: preview.exportedAt
    };
  }

  if (!hasTauriRuntime()) {
    return {
      hasCredential: false
    };
  }

  return invokeSettingsCommand<CredentialStatus>("get_credential_status");
}

export async function validateCredential(apiKey: string): Promise<CredentialValidationResult> {
  return invokeSettingsCommand<CredentialValidationResult>("validate_credential", { apiKey });
}

export async function saveCredential(apiKey: string): Promise<CredentialStatus> {
  return invokeSettingsCommand<CredentialStatus>("save_credential", { apiKey });
}

export async function removeCredential(confirm: boolean): Promise<CredentialStatus> {
  return invokeSettingsCommand<CredentialStatus>("remove_credential", { confirm });
}

export async function getBookshelf(): Promise<BookshelfResponse> {
  const preview = await loadWebReadingPreviewData();
  if (preview) {
    if (!supportsWebPreviewDashboardData(preview)) {
      throw createMissingWebPreviewDataError("总览");
    }

    return buildWebPreviewBookshelfResponse(preview);
  }

  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("总览");
  }

  const response = await invoke<BookshelfResponseRecord>("get_bookshelf");
  return mapBookshelfResponse(response);
}

export async function syncShelf(): Promise<BookshelfResponse> {
  const preview = await loadWebReadingPreviewData(true);
  if (preview) {
    if (!supportsWebPreviewDashboardData(preview)) {
      throw createMissingWebPreviewDataError("总览");
    }

    return buildWebPreviewBookshelfResponse(preview);
  }

  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("总览");
  }

  const response = await invoke<BookshelfResponseRecord>("sync_shelf");
  return mapBookshelfResponse(response);
}

export async function getBookDetail(bookId: string): Promise<BookDetailResponse> {
  const response = await invoke<BookDetailResponseRecord>("get_book_detail", { bookId });
  return mapBookDetailResponse(bookId, response);
}

export async function openBookInWeread(
  bookId: string,
  chapterUid?: number
): Promise<OpenBookLinkResult> {
  return invoke<OpenBookLinkResult>("open_book_in_weread", { bookId, chapterUid });
}

export async function openWereadNoteSource(
  location: WereadSourceLocation
): Promise<OpenWereadSourceResult> {
  if (!hasTauriRuntime()) {
    throw new Error("定位微信读书原文需要在桌面应用中使用。");
  }

  return invoke<OpenWereadSourceResult>("open_weread_note_source", { location });
}

export async function listReadingItemStates(): Promise<ReadingItemState[]> {
  const preview = await loadWebReadingPreviewData();
  if (preview) {
    if (!supportsWebPreviewDashboardData(preview)) {
      throw createMissingWebPreviewDataError("本地队列");
    }

    return buildWebPreviewReadingItemStates(preview);
  }

  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("本地队列");
  }

  const response = await invoke<ReadingItemStateRecord[]>("list_reading_item_states");
  return response.map(mapReadingItemState).filter(isDefined);
}

export async function getReadingItemState(itemId: string): Promise<ReadingItemState | undefined> {
  const response = await invoke<ReadingItemStateRecord | null>("get_reading_item_state", { itemId });
  return response ? mapReadingItemState(response) : undefined;
}

export async function patchReadingItemState(
  itemId: string,
  patch: ReadingItemPatch,
  meta?: ReadingItemMeta
): Promise<ReadingItem & Pick<ReadingItemState, "itemType" | "status" | "note">> {
  if (!hasTauriRuntime()) {
    throw createWebPreviewReadonlyError();
  }

  const commandPatch: ReadingItemPatchCommand = {
    ...patch,
    sourceMeta: encodeReadingItemSourceMeta(patch.sourceMeta)
  };
  const response = await invoke<ReadingItemStateRecord>("patch_reading_item_state", {
    itemId,
    patch: commandPatch,
    meta
  });
  const state = mapReadingItemState(response);
  if (!state) {
    throw new Error("本地阅读状态返回缺少 itemId，无法完成更新。");
  }

  return state;
}

export async function removeReadingItemState(itemId: string): Promise<ReadingItemState | undefined> {
  if (!hasTauriRuntime()) {
    throw createWebPreviewReadonlyError();
  }

  const response = await invoke<ReadingItemStateRecord | null>("remove_reading_item_state", { itemId });
  return response ? mapReadingItemState(response) : undefined;
}

export async function getNotebookOverview(count = 100): Promise<NotebookOverviewResponse> {
  const preview = await loadWebReadingPreviewData(true);
  if (preview) {
    if (!supportsWebPreviewDashboardData(preview)) {
      throw createMissingWebPreviewDataError("笔记");
    }

    return buildWebPreviewNotebookOverviewResponse(preview);
  }

  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("笔记");
  }

  const response = await invoke<NotebookOverviewResponseRecord>("get_notebook_overview", {
    count
  });
  return mapNotebookOverviewResponse(response);
}

export async function getBookNotes(bookId: string): Promise<BookNotes> {
  const response = await invoke<BookNotesResponseRecord>("get_book_notes", { bookId });
  return mapBookNotesResponse(bookId, response);
}

export async function exportBookNotesMarkdown(
  bookId: string
): Promise<ExportBookNotesMarkdownResponse> {
  return invoke<ExportBookNotesMarkdownResponse>("export_book_notes_markdown", { bookId });
}

export async function exportBookNotesTargets(
  bookId: string,
  request: MultiTargetExportRequest
): Promise<MultiTargetExportResponse> {
  if (!hasTauriRuntime()) {
    throw new Error("外部知识库导出需要在桌面应用中使用。");
  }
  return invoke<MultiTargetExportResponse>("export_book_notes_targets", { bookId, request });
}

export async function preflightBulkExport(
  selectedBookIds?: string[],
  excludeWithoutExportableNotes = true
): Promise<BulkExportPreflight> {
  const response = await invoke<BulkExportPreflightRecord>("preflight_bulk_export", {
    selectedBookIds,
    excludeWithoutExportableNotes
  });
  return mapBulkExportPreflight(response);
}

export async function exportBulkNotes(request: BulkExportRequest): Promise<BulkExportResponse> {
  const response = await invoke<BulkExportResponseRecord>("export_bulk_notes", { request });
  return mapBulkExportResponse(request.strategy, response);
}

export async function cancelBulkExport(): Promise<void> {
  await invoke("cancel_bulk_export");
}

export async function listenBulkExportProgress(
  handler: (progress: BulkExportProgress) => void
): Promise<() => void> {
  return listen<BulkExportProgress>("bulk-export-progress", (event) => {
    handler(event.payload);
  });
}

export async function getReadingStats(
  mode: ReadingStatsMode = "monthly",
  baseTime?: number
): Promise<ReadingStatsResponse> {
  const preview = await loadWebReadingPreviewData();
  if (preview) {
    return buildWebPreviewReadingStatsResponse(preview, mode, baseTime);
  }

  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("统计");
  }

  const response = await invoke<ReadingStatsResponseRecord>("get_reading_stats", {
    mode,
    baseTime
  });
  return mapReadingStatsResponse(mode, response);
}

export async function syncReadingStats(
  mode: ReadingStatsMode = "monthly",
  baseTime?: number
): Promise<ReadingStatsResponse> {
  const preview = await loadWebReadingPreviewData(true);
  if (preview) {
    return buildWebPreviewReadingStatsResponse(preview, mode, baseTime);
  }

  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("统计");
  }

  const response = await invoke<ReadingStatsResponseRecord>("sync_reading_stats", {
    mode,
    baseTime
  });
  return mapReadingStatsResponse(mode, response);
}

export async function withSyncTiming<T>(label: string, operation: () => Promise<T>): Promise<T> {
  const startedAt = performance.now();

  try {
    return await operation();
  } finally {
    const duration = Math.round(performance.now() - startedAt);
    console.debug(`[sync] ${label}: ${duration}ms`);
  }
}

export async function searchBooks({
  keyword,
  scope,
  maxIdx,
  count = 20
}: {
  keyword: string;
  scope?: SearchScope;
  maxIdx?: number;
  count?: number;
}): Promise<SearchBooksResponse> {
  const response = await invoke<SearchBooksResponseRecord>("search_books", {
    keyword,
    scope,
    maxIdx,
    count
  });
  return mapSearchBooksResponse(scope ?? 0, response);
}

export async function getRecommendations({
  count = 20,
  maxIdx
}: {
  count?: number;
  maxIdx?: number;
} = {}): Promise<RecommendationsResponse> {
  const response = await invoke<RecommendationsResponseRecord>("get_recommendations", {
    count,
    maxIdx
  });
  return mapRecommendationsResponse(response);
}

export async function getSimilarBooks({
  bookId,
  count = 12,
  maxIdx,
  sessionId
}: {
  bookId: string;
  count?: number;
  maxIdx?: number;
  sessionId?: string;
}): Promise<SimilarBooksResponse> {
  const response = await invoke<SimilarBooksResponseRecord>("get_similar_books", {
    bookId,
    count,
    maxIdx,
    sessionId
  });
  return mapSimilarBooksResponse(response);
}

export async function getPublicReviews({
  bookId,
  reviewListType = 0,
  count = 5,
  maxIdx,
  synckey
}: {
  bookId: string;
  reviewListType?: number;
  count?: number;
  maxIdx?: number;
  synckey?: number;
}): Promise<PublicReviewsResponse> {
  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("公开点评");
  }

  const response = await invoke<PublicReviewsResponseRecord>("get_public_reviews", {
    bookId,
    reviewListType,
    count,
    maxIdx,
    synckey
  });
  return mapPublicReviewsResponse(bookId, reviewListType, response);
}

export async function getBestBookmarks({
  bookId,
  chapterUid = 0,
  synckey
}: {
  bookId: string;
  chapterUid?: number;
  synckey?: number;
}): Promise<BestBookmarksResponse> {
  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("热门划线");
  }

  const response = await invoke<BestBookmarksResponseRecord>("get_best_bookmarks", {
    bookId,
    chapterUid,
    synckey
  });
  return mapBestBookmarksResponse(bookId, chapterUid, response);
}

export async function getReadReviews({
  bookId,
  chapterUid,
  range,
  count = 5,
  maxIdx,
  synckey
}: {
  bookId: string;
  chapterUid: number;
  range: string;
  count?: number;
  maxIdx?: number;
  synckey?: number;
}): Promise<ReadReviewsResponse> {
  if (!hasTauriRuntime()) {
    throw createMissingWebPreviewDataError("共读想法");
  }

  const response = await invoke<ReadReviewsResponseRecord>("get_read_reviews", {
    bookId,
    chapterUid,
    range,
    count,
    maxIdx,
    synckey
  });
  return mapReadReviewsResponse(bookId, chapterUid, range, response);
}

export async function getSettingsState(): Promise<SettingsState> {
  const response = await invokeSettingsCommand<SettingsStateResponseRecord>("get_settings_state");
  return mapSettingsState(response);
}

export async function chooseObsidianVaultDirectory(): Promise<ChooseObsidianVaultDirectoryResult> {
  return invokeSettingsCommand<ChooseObsidianVaultDirectoryResult>(
    "choose_obsidian_vault_directory"
  );
}

export async function saveObsidianExportSettings({
  vaultDir,
  attachmentMode,
  openAfterExport
}: {
  vaultDir: string;
  attachmentMode: ObsidianAttachmentMode;
  openAfterExport: boolean;
}): Promise<SettingsState> {
  const response = await invokeSettingsCommand<SettingsStateResponseRecord>(
    "save_obsidian_export_settings",
    { vaultDir, attachmentMode, openAfterExport }
  );
  return mapSettingsState(response);
}

export async function saveNotionExportSettings({
  parentId,
  parentType,
  coverMode
}: {
  parentId?: string;
  parentType?: NotionParentType;
  coverMode: NotionCoverMode;
}): Promise<SettingsState> {
  const response = await invokeSettingsCommand<SettingsStateResponseRecord>(
    "save_notion_export_settings",
    { parentId, parentType, coverMode }
  );
  return mapSettingsState(response);
}

export async function saveImaExportSettings({
  noteFolderId,
  knowledgeBaseId,
  knowledgeBaseFolderId,
  publishToKnowledgeBase,
  assetRoutes
}: {
  noteFolderId?: string;
  knowledgeBaseId?: string;
  knowledgeBaseFolderId?: string;
  publishToKnowledgeBase: boolean;
  assetRoutes?: Partial<Record<ExportSourceKind, ImaAssetRoute>>;
}): Promise<SettingsState> {
  const args: {
    noteFolderId?: string;
    knowledgeBaseId?: string;
    knowledgeBaseFolderId?: string;
    publishToKnowledgeBase: boolean;
    assetRoutes?: Partial<Record<ExportSourceKind, ImaAssetRoute>>;
  } = { noteFolderId, knowledgeBaseId, knowledgeBaseFolderId, publishToKnowledgeBase };
  if (assetRoutes !== undefined) {
    args.assetRoutes = assetRoutes;
  }
  const response = await invokeSettingsCommand<SettingsStateResponseRecord>(
    "save_ima_export_settings",
    args
  );
  return mapSettingsState(response);
}

export async function analyzeNotionDatabase(
  databaseId: string
): Promise<AnalyzeNotionDatabaseResult> {
  const response = await invokeSettingsCommand<Record<string, unknown>>(
    "analyze_notion_database",
    { databaseId },
    NOTION_DATABASE_ANALYSIS_TIMEOUT_MS,
    "检查 Notion 数据库超时，请检查网络、系统代理或 VPN 后重试。"
  );
  const properties = (Array.isArray(response.properties) ? response.properties : [])
    .map(mapNotionPropertySummary)
    .filter(isDefined);
  const titleProperty = mapNotionPropertySummary(response.titleProperty);
  const suggestedMappings = (
    Array.isArray(response.suggestedMappings) ? response.suggestedMappings : []
  )
    .map(mapNotionPropertyMapping)
    .filter(isDefined);
  const compatibility =
    response.compatibility === "full"
      ? "full"
      : response.compatibility === "basic"
        ? "basic"
        : "invalid";

  return {
    compatibility,
    databaseId: stringValue(response.databaseId) || databaseId,
    databaseName: stringValue(response.databaseName),
    databaseUrl: stringValue(response.databaseUrl),
    titleProperty,
    properties,
    suggestedMappings,
    issues: (Array.isArray(response.issues) ? response.issues : []).flatMap((issue) => {
      const record = asUnknownRecord(issue);
      const code = stringValue(record?.code);
      const message = stringValue(record?.message);
      if (!code || !message) {
        return [];
      }
      return [{
        code,
        message,
        logicalField: notionLogicalFieldValue(record?.logicalField),
        propertyId: stringValue(record?.propertyId)
      }];
    }),
    schemaCheckedAt: stringValue(response.schemaCheckedAt) || "",
    schemaFingerprint: stringValue(response.schemaFingerprint)
  };
}

export async function saveNotionDatabaseConnection(
  connection: NotionDatabaseConnection
): Promise<SettingsState> {
  const response = await invokeSettingsCommand<SettingsStateResponseRecord>(
    "save_notion_database_connection",
    { connection }
  );
  return mapSettingsState(response);
}

export async function preflightNotionCoverBackfill(): Promise<NotionCoverBackfillPreflight> {
  const response = await invokeSettingsCommand<Record<string, unknown>>(
    "preflight_notion_cover_backfill",
    undefined,
    NOTION_COVER_PREFLIGHT_TIMEOUT_MS
  );
  return mapNotionCoverBackfillPreflight(response);
}

export async function runNotionCoverBackfill(
  request: RunNotionCoverBackfillRequest
): Promise<NotionCoverBackfillReport> {
  const response = await invokeSettingsCommand<Record<string, unknown>>(
    "run_notion_cover_backfill",
    { request },
    NOTION_COVER_BACKFILL_TIMEOUT_MS
  );
  return mapNotionCoverBackfillReport(response);
}

export async function cancelNotionCoverBackfill(operationId: string): Promise<void> {
  await invoke("cancel_notion_cover_backfill", { operationId });
}

export async function listenNotionCoverBackfillProgress(
  handler: (progress: NotionCoverBackfillProgress) => void
): Promise<() => void> {
  return listen<unknown>("notion-cover-backfill-progress", (event) => {
    handler(mapNotionCoverBackfillProgress(event.payload));
  });
}

export async function createNotionStandardOutcomesDatabase(
  parentPageId: string
): Promise<CreateNotionStandardDatabaseResult> {
  const response = await invokeSettingsCommand<Record<string, unknown>>(
    "create_notion_standard_outcomes_database",
    { parentPageId },
    NOTION_PROVISIONING_COMMAND_TIMEOUT_MS
  );
  return mapNotionStandardProvisioningResult(response);
}

export async function getNotionStandardDatabaseProvisioning(): Promise<
  CreateNotionStandardDatabaseResult | undefined
> {
  const response = await invokeSettingsCommand<Record<string, unknown> | null>(
    "get_notion_standard_database_provisioning"
  );
  return response ? mapNotionStandardProvisioningResult(response) : undefined;
}

export async function continueNotionStandardDatabaseProvisioning(
  provisioningId: string
): Promise<CreateNotionStandardDatabaseResult> {
  const response = await invokeSettingsCommand<Record<string, unknown>>(
    "continue_notion_standard_database_provisioning",
    { provisioningId },
    NOTION_PROVISIONING_COMMAND_TIMEOUT_MS
  );
  return mapNotionStandardProvisioningResult(response);
}

export async function resolveNotionStandardDatabaseProvisioning({
  provisioningId,
  resolution,
  confirm
}: {
  provisioningId: string;
  resolution: NotionStandardProvisioningResolution;
  confirm: boolean;
}): Promise<CreateNotionStandardDatabaseResult | undefined> {
  const response = await invokeSettingsCommand<Record<string, unknown> | null>(
    "resolve_notion_standard_database_provisioning",
    { provisioningId, resolution, confirm },
    NOTION_PROVISIONING_COMMAND_TIMEOUT_MS
  );
  return response ? mapNotionStandardProvisioningResult(response) : undefined;
}

function mapNotionStandardProvisioningResult(
  response: Record<string, unknown>
): CreateNotionStandardDatabaseResult {
  const provisioningId = stringValue(response.provisioningId);
  const phase = notionStandardProvisioningPhaseValue(response.phase);
  const status = notionStandardProvisioningStatusValue(response.status);
  if (!provisioningId || !phase || !status) {
    throw new Error("标准阅读成果库初始化状态不完整，已停止自动重试以避免重复创建。");
  }

  const connection = mapNotionDatabaseConnection(response.connection);
  const stateRecord = asUnknownRecord(response.state);
  const errorRecord = asUnknownRecord(response.lastError);
  const errorMessage = stringValue(errorRecord?.message);
  const viewInitialization = notionViewInitializationStatusValue(response.viewInitialization);
  if (!viewInitialization) {
    throw new Error("标准阅读成果库视图初始化状态无效，已停止自动重试。");
  }
  const views = Array.isArray(response.views)
    ? response.views.map(mapNotionDefaultViewResult)
    : [];
  if (status === "complete" && (viewInitialization !== "complete" || !completeViewSet(views))) {
    throw new Error("标准阅读成果库完成状态缺少完整的四个推荐视图，已停止自动重试。");
  }
  return {
    provisioningId,
    phase,
    status,
    databaseId: stringValue(response.databaseId) || connection?.databaseId,
    dataSourceId: stringValue(response.dataSourceId),
    url: stringValue(response.url) || connection?.databaseUrl,
    title: stringValue(response.title) || connection?.databaseName || "阅读成果库",
    connection,
    state: stateRecord ? mapSettingsState(stateRecord) : undefined,
    views,
    viewInitialization,
    warnings: toStringArray(response.warnings),
    lastError: errorRecord && errorMessage
      ? {
          step: stringValue(errorRecord.step) || "unknown",
          code: stringValue(errorRecord.code) || "notion_provisioning_failed",
          message: errorMessage,
          retryable: booleanValue(errorRecord.retryable),
          resultUnknown: booleanValue(errorRecord.resultUnknown)
        }
      : undefined
  };
}

function notionStandardProvisioningPhaseValue(
  value: unknown
): NotionStandardProvisioningPhase | undefined {
  return value === "creatingDatabase" ||
    value === "databaseCreateUnknown" ||
    value === "databaseCreated" ||
    value === "connectionSaved" ||
    value === "viewsInitializing" ||
    value === "partial" ||
    value === "complete"
    ? value
    : undefined;
}

function notionStandardProvisioningStatusValue(
  value: unknown
): NotionStandardProvisioningStatus | undefined {
  return value === "complete" ||
    value === "partial" ||
    value === "recoveryRequired" ||
    value === "unknown"
    ? value
    : undefined;
}

function notionViewInitializationStatusValue(
  value: unknown
): NotionViewInitializationStatus | undefined {
  return value === "notStarted" ||
    value === "initializing" ||
    value === "partial" ||
    value === "complete"
    ? value
    : undefined;
}

function mapNotionDefaultViewResult(value: unknown): NotionDefaultViewResult {
  const record = asUnknownRecord(value);
  const key = notionStandardViewKeyValue(record?.key);
  const status = notionDefaultViewStatusValue(record?.status);
  const name = stringValue(record?.name);
  if (!record || !key || !status || !name || record.type !== "table") {
    throw new Error("标准阅读成果库推荐视图状态不完整，已停止自动重试。");
  }
  return {
    key,
    name,
    type: "table",
    status,
    viewId: stringValue(record.viewId),
    url: stringValue(record.url),
    managedConfigFingerprint: stringValue(record.managedConfigFingerprint),
    warning: stringValue(record.warning)
  };
}

function notionStandardViewKeyValue(value: unknown): NotionStandardViewKey | undefined {
  return value === "recent" || value === "notes" || value === "reviewQueue" || value === "reviews"
    ? value
    : undefined;
}

function notionDefaultViewStatusValue(value: unknown): NotionDefaultViewStatus | undefined {
  return value === "created" ||
    value === "updated" ||
    value === "reused" ||
    value === "skipped" ||
    value === "conflict" ||
    value === "failed" ||
    value === "unknown"
    ? value
    : undefined;
}

function completeViewSet(views: NotionDefaultViewResult[]): boolean {
  const readyStatuses: NotionDefaultViewStatus[] = ["created", "updated", "reused"];
  return (
    views.length === 4 &&
    new Set(views.map((view) => view.key)).size === 4 &&
    views.every((view) => readyStatuses.includes(view.status))
  );
}

export async function createNotionReadingLibraryTemplate(
  parentPageId: string
): Promise<CreateNotionReadingLibraryTemplateResult> {
  const response = await invokeSettingsCommand<{
    databaseId: string;
    url: string;
    title: string;
    state: SettingsStateResponseRecord;
  }>("create_notion_reading_library_template", { parentPageId });
  return {
    databaseId: response.databaseId,
    url: response.url,
    title: response.title,
    state: mapSettingsState(response.state)
  };
}

export async function createNotionReadingWorkspaceTemplate(
  parentPageId: string
): Promise<CreateNotionReadingWorkspaceTemplateResult> {
  const response = await invokeSettingsCommand<{
    homePageId: string;
    homePageUrl: string;
    databaseId: string;
    databaseUrl: string;
    title: string;
    warning?: string;
    state: SettingsStateResponseRecord;
  }>("create_notion_reading_workspace_template", { parentPageId });
  return {
    homePageId: response.homePageId,
    homePageUrl: response.homePageUrl,
    databaseId: response.databaseId,
    databaseUrl: response.databaseUrl,
    title: response.title,
    warning: stringValue(response.warning),
    state: mapSettingsState(response.state)
  };
}

export async function getNotionCredentialStatus(): Promise<CredentialStatus> {
  return invokeSettingsCommand<CredentialStatus>("get_notion_credential_status");
}

export async function saveNotionCredential(token: string): Promise<CredentialStatus> {
  return invokeSettingsCommand<CredentialStatus>("save_notion_credential", { token });
}

export async function removeNotionCredential(confirm: boolean): Promise<CredentialStatus> {
  return invokeSettingsCommand<CredentialStatus>("remove_notion_credential", { confirm });
}

export async function validateNotionCredential(): Promise<CredentialStatus> {
  return invokeSettingsCommand<CredentialStatus>("validate_notion_credential");
}

export async function getImaCredentialStatus(): Promise<ImaCredentialStatus> {
  return invokeSettingsCommand<ImaCredentialStatus>("get_ima_credential_status");
}

export async function saveImaCredential(
  clientId: string,
  apiKey: string
): Promise<ImaCredentialStatus> {
  return invokeSettingsCommand<ImaCredentialStatus>("save_ima_credential", {
    clientId,
    apiKey
  });
}

export async function removeImaCredential(confirm: boolean): Promise<ImaCredentialStatus> {
  return invokeSettingsCommand<ImaCredentialStatus>("remove_ima_credential", { confirm });
}

export async function validateImaCredential(): Promise<ImaCredentialStatus> {
  return invokeSettingsCommand<ImaCredentialStatus>("validate_ima_credential");
}

export async function refreshImaAdapterCompatibility(): Promise<SettingsState> {
  const response = await invokeSettingsCommand<SettingsStateResponseRecord>(
    "refresh_ima_adapter_compatibility"
  );
  return mapSettingsState(response);
}

export async function listImaNoteFolders(): Promise<ImaNoteFolder[]> {
  return invokeSettingsCommand<ImaNoteFolder[]>("list_ima_note_folders");
}

export async function listImaAddableKnowledgeBases(): Promise<ImaKnowledgeBase[]> {
  return invokeSettingsCommand<ImaKnowledgeBase[]>("list_ima_addable_knowledge_bases");
}

export async function listImaKnowledgeItems(
  knowledgeBaseId: string,
  folderId?: string
): Promise<ImaKnowledgeList> {
  return invokeSettingsCommand<ImaKnowledgeList>("list_ima_knowledge_items", {
    knowledgeBaseId,
    folderId
  });
}

export async function retryImaExportAttempt(operationId: string): Promise<ExportTargetResult> {
  return invokeSettingsCommand<ExportTargetResult>("retry_ima_export_attempt", { operationId });
}

export async function retargetImaKnowledgeAssociation({
  operationId,
  knowledgeBaseId,
  knowledgeBaseFolderId,
  confirm
}: {
  operationId: string;
  knowledgeBaseId: string;
  knowledgeBaseFolderId?: string;
  confirm: boolean;
}): Promise<ExportTargetResult> {
  return invokeSettingsCommand<ExportTargetResult>("retarget_ima_knowledge_association", {
    operationId,
    knowledgeBaseId,
    knowledgeBaseFolderId,
    confirm
  });
}

export async function checkImaExportDrift(
  operationId: string
): Promise<ImaRemoteDriftReport> {
  return invokeSettingsCommand<ImaRemoteDriftReport>("check_ima_export_drift", { operationId });
}

export async function resolveImaUnknownAttempt({
  operationId,
  action,
  confirm
}: {
  operationId: string;
  action: ImaUnknownResolution;
  confirm: boolean;
}): Promise<ExportTargetResult | undefined> {
  return invokeSettingsCommand<ExportTargetResult | null>("resolve_ima_unknown_attempt", {
    operationId,
    action,
    confirm
  }).then((result) => result ?? undefined);
}

export async function getAppUpdateRuntime(): Promise<AppUpdateRuntime> {
  const currentState = await getSettingsState();
  return {
    currentVersion: currentState.appVersion,
    supportsNativeUpdater: currentState.supportsNativeUpdater
  };
}

export async function prepareAppUpdate(
  runtime?: AppUpdateRuntime
): Promise<{ status: AppUpdateStatus; update: Update | null }> {
  const currentRuntime = runtime ?? (await getAppUpdateRuntime());

  if (!currentRuntime.supportsNativeUpdater) {
    const manifest = await fetchAppUpdateManifest();
    const latestVersion = manifest.version;

    return {
      status: {
        available: compareAppVersions(latestVersion, currentRuntime.currentVersion) > 0,
        currentVersion: currentRuntime.currentVersion,
        supportsNativeUpdater: false,
        latestVersion,
        notes: manifest.notes,
        publishedAt: manifest.publishedAt
      },
      update: null
    };
  }

  const update = await check();

  if (!update) {
    return {
      status: {
        available: false,
        currentVersion: currentRuntime.currentVersion,
        supportsNativeUpdater: true
      },
      update: null
    };
  }

  return {
    status: {
      available: true,
      currentVersion: currentRuntime.currentVersion,
      supportsNativeUpdater: true,
      latestVersion: update.version,
      notes: update.body,
      publishedAt: update.date
    },
    update
  };
}

export async function checkForAppUpdate(): Promise<AppUpdateStatus> {
  const prepared = await prepareAppUpdate();
  return prepared.status;
}

export async function downloadPreparedAppUpdate(
  update: Update,
  onEvent?: (event: DownloadEvent) => void
): Promise<void> {
  await update.downloadAndInstall(onEvent);
}

export async function downloadAndInstallAppUpdate(): Promise<void> {
  const prepared = await prepareAppUpdate();
  const update = prepared.update;

  if (!update) {
    return;
  }

  await downloadPreparedAppUpdate(update);
}

async function fetchAppUpdateManifest(): Promise<{
  version: string;
  notes?: string;
  publishedAt?: string;
}> {
  const payload = await invoke<RemoteAppUpdateManifestResponseRecord>(
    "get_remote_app_update_manifest"
  );
  const version = stringValue(payload.version);

  if (!version) {
    throw new Error("更新源缺少版本号。");
  }

  return {
    version,
    notes: stringValue(payload.notes),
    publishedAt: stringValue(payload.publishedAt)
  };
}

function compareAppVersions(left: string, right: string): number {
  const leftSegments = parseAppVersionSegments(left);
  const rightSegments = parseAppVersionSegments(right);
  const maxLength = Math.max(leftSegments.length, rightSegments.length);

  for (let index = 0; index < maxLength; index += 1) {
    const leftValue = leftSegments[index] ?? 0;
    const rightValue = rightSegments[index] ?? 0;

    if (leftValue > rightValue) {
      return 1;
    }

    if (leftValue < rightValue) {
      return -1;
    }
  }

  return 0;
}

function parseAppVersionSegments(version: string): number[] {
  return normalizeAppVersion(version)
    .split(/[+-]/, 1)[0]
    .split(".")
    .map((segment) => {
      const matched = segment.match(/\d+/);
      return matched ? Number.parseInt(matched[0], 10) : 0;
    });
}

function normalizeAppVersion(version: string): string {
  return version.trim().replace(/^[vV]/, "");
}

export async function clearLocalCache(confirm: boolean): Promise<ClearLocalCacheResult> {
  const response = await invoke<ClearLocalCacheResponseRecord>("clear_local_cache", { confirm });
  return {
    deletedRows: numberValue(response.deletedRows) ?? 0,
    state: mapSettingsState(response.state ?? {})
  };
}

export async function clearAiOutputCache(confirm: boolean): Promise<ClearAiOutputCacheResult> {
  const response = await invoke<ClearAiOutputCacheResponseRecord>("clear_ai_output_cache", { confirm });
  return {
    deletedRows: numberValue(response.deletedRows) ?? 0,
    state: mapSettingsState(response.state ?? {})
  };
}

export async function exportDiagnostics(): Promise<ExportDiagnosticsResult> {
  const response = await invoke<ExportDiagnosticsResponseRecord>("export_diagnostics");

  return {
    fileName: stringValue(response.fileName) || "wxreadmaster-diagnostics.md",
    path: stringValue(response.path) || "",
    exportedAt: stringValue(response.exportedAt) || ""
  };
}

export async function exportReportImage(fileName: string, pngBase64: string): Promise<ExportImageResult> {
  const response = await invoke<ExportImageResponseRecord>("export_report_image", {
    fileName,
    pngBase64
  });

  return {
    fileName: stringValue(response.fileName) || fileName,
    path: stringValue(response.path) || "",
    exportedAt: stringValue(response.exportedAt) || ""
  };
}

export async function exportLocalDataBackup(): Promise<ExportBackupResult> {
  const response = await invoke<ExportBackupResponseRecord>("export_local_data_backup");

  return {
    backupId: stringValue(response.backupId) || "wxreadmaster-backup",
    path: stringValue(response.path) || "",
    exportedAt: stringValue(response.exportedAt) || "",
    files: (response.files ?? []).map(stringValue).filter(isDefined)
  };
}

export async function restoreLocalDataBackup(
  backupPath: string,
  confirm: boolean
): Promise<RestoreBackupResult> {
  const response = await invoke<RestoreBackupResponseRecord>("restore_local_data_backup", {
    backupPath,
    confirm
  });

  return {
    restoredFrom: stringValue(response.restoredFrom) || backupPath,
    restoredAt: stringValue(response.restoredAt) || "",
    state: mapSettingsState(response.state ?? {})
  };
}

export async function chooseCustomDataDirectory(targetDir?: string): Promise<ChooseDataDirectoryResult> {
  const response = await invoke<ChooseDataDirectoryResponseRecord>("choose_custom_data_directory", {
    targetDir
  });

  return {
    path: stringValue(response.path),
    state: mapSettingsState(response.state ?? {})
  };
}

export async function migrateLocalDataDirectory(
  targetDir: string,
  confirm: boolean
): Promise<MigrateDataDirectoryResult> {
  const response = await invoke<MigrateDataDirectoryResponseRecord>("migrate_local_data_directory", {
    targetDir,
    confirm
  });

  return {
    previousDataDir: stringValue(response.previousDataDir) || "",
    dataDir: stringValue(response.dataDir) || targetDir,
    migratedAt: stringValue(response.migratedAt) || "",
    files: (response.files ?? []).map(stringValue).filter(isDefined),
    state: mapSettingsState(response.state ?? {}),
    restartRequired: booleanValue(response.restartRequired)
  };
}

export async function chooseCustomExportDirectory(): Promise<ChooseExportDirectoryResult> {
  const response = await invoke<ChooseExportDirectoryResponseRecord>("choose_custom_export_directory");

  return {
    path: stringValue(response.path)
  };
}

export async function saveCustomExportDirectory(targetDir: string): Promise<SaveExportDirectoryResult> {
  const response = await invokeSettingsCommand<SaveExportDirectoryResponseRecord>(
    "save_custom_export_directory",
    { targetDir }
  );

  return {
    path: stringValue(response.path) || targetDir,
    state: mapSettingsState(response.state ?? {})
  };
}

export async function resetCustomExportDirectory(): Promise<ResetExportDirectoryResult> {
  const response = await invokeSettingsCommand<ResetExportDirectoryResponseRecord>(
    "reset_custom_export_directory"
  );

  return {
    state: mapSettingsState(response.state ?? {})
  };
}

export async function saveWereadProxyUrl(proxyUrl: string): Promise<SaveWereadProxyResult> {
  const response = await invokeSettingsCommand<SaveWereadProxyResponseRecord>(
    "save_weread_proxy_url",
    { proxyUrl }
  );

  return {
    state: mapSettingsState(response.state ?? {})
  };
}

export async function resetWereadProxyUrl(): Promise<ResetWereadProxyResult> {
  const response = await invokeSettingsCommand<ResetWereadProxyResponseRecord>(
    "reset_weread_proxy_url"
  );

  return {
    state: mapSettingsState(response.state ?? {})
  };
}

const WEB_READING_PREVIEW_DATA_URL = "/.codex-temp/reading-preview-data.json";

let webReadingPreviewDataPromise: Promise<WebReadingPreviewData | undefined> | undefined;

type WebReadingPreviewData = {
  schemaVersion?: number;
  exportedAt?: string;
  statsSyncState?: SyncState;
  shelfSyncState?: SyncState;
  notesSyncState?: SyncState;
  shelfEntries: ShelfEntryRecord[];
  shelfArchives: ShelfArchiveRecord[];
  readingItemStates: ReadingItemStateRecord[];
  notebookBooks: NotebookBookRecord[];
  statsRows: WebReadingPreviewStatsRow[];
  reviewRows: WebReadingPreviewReviewRow[];
};

type WebReadingPreviewStatsRow = {
  mode: ReadingStatsMode;
  baseTime: number;
  rawJson: string;
  updatedAt?: string;
};

type WebReadingPreviewReviewRow = {
  scopeId: string;
  promptVersion: string;
  inputHash: string;
  outputJson: string;
  sourceCount?: number;
  providerModel?: string;
  createdAt?: string;
  updatedAt?: string;
};

async function loadWebReadingPreviewData(
  forceRefresh = false
): Promise<WebReadingPreviewData | undefined> {
  if (hasTauriRuntime() || typeof fetch !== "function") {
    return undefined;
  }

  if (!forceRefresh && webReadingPreviewDataPromise) {
    return webReadingPreviewDataPromise;
  }

  webReadingPreviewDataPromise = fetchWebReadingPreviewData(forceRefresh);
  return webReadingPreviewDataPromise;
}

async function fetchWebReadingPreviewData(
  forceRefresh: boolean
): Promise<WebReadingPreviewData | undefined> {
  const cacheBuster = forceRefresh ? `?t=${Date.now()}` : "";

  try {
    const response = await fetch(`${WEB_READING_PREVIEW_DATA_URL}${cacheBuster}`, {
      cache: "no-store"
    });

    if (!response.ok) {
      return undefined;
    }

    return normalizeWebReadingPreviewData(await response.json());
  } catch {
    return undefined;
  }
}

export function normalizeWebReadingPreviewData(value: unknown): WebReadingPreviewData | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  return {
    schemaVersion: numberValue(record.schemaVersion),
    exportedAt: stringValue(record.exportedAt),
    statsSyncState: normalizePreviewSyncState(record.statsSyncState),
    shelfSyncState: normalizePreviewSyncState(record.shelfSyncState),
    notesSyncState: normalizePreviewSyncState(record.notesSyncState),
    shelfEntries: (Array.isArray(record.shelfEntries) ? record.shelfEntries : [])
      .map(normalizeWebPreviewShelfEntryRecord)
      .filter(isDefined),
    shelfArchives: (Array.isArray(record.shelfArchives) ? record.shelfArchives : [])
      .map(normalizeWebPreviewShelfArchiveRecord)
      .filter(isDefined),
    readingItemStates: (Array.isArray(record.readingItemStates) ? record.readingItemStates : [])
      .map(normalizeWebPreviewReadingItemStateRecord)
      .filter(isDefined),
    notebookBooks: (Array.isArray(record.notebookBooks) ? record.notebookBooks : [])
      .map(normalizeWebPreviewNotebookBookRecord)
      .filter(isDefined),
    statsRows: (Array.isArray(record.statsRows) ? record.statsRows : [])
      .map(normalizeWebReadingPreviewStatsRow)
      .filter(isDefined),
    reviewRows: (Array.isArray(record.reviewRows) ? record.reviewRows : [])
      .map(normalizeWebReadingPreviewReviewRow)
      .filter(isDefined)
  };
}

function normalizeWebPreviewShelfEntryRecord(value: unknown): ShelfEntryRecord | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const id = stringValue(record.id);
  const type = stringValue(record.type);
  const title = stringValue(record.title);
  const rawJson = stringValue(record.rawJson ?? record.raw_json);
  if (!id || !type || !title || !rawJson) {
    return undefined;
  }

  return {
    id,
    type,
    title,
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    category: stringValue(record.category),
    isTop: record.isTop ?? record.is_top,
    isSecret: record.isSecret ?? record.is_secret,
    isFinished: record.isFinished ?? record.is_finished,
    lastReadAt: numberValue(record.lastReadAt ?? record.last_read_at),
    rawJson
  };
}

function normalizeWebPreviewShelfArchiveRecord(value: unknown): ShelfArchiveRecord | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const id = stringValue(record.id);
  if (!id) {
    return undefined;
  }

  return {
    id,
    name: stringValue(record.name),
    bookIds: parseStringArrayJson(record.bookIds ?? record.bookIdsJson ?? record.book_ids_json),
    matchedEntryCount: numberValue(record.matchedEntryCount ?? record.matched_entry_count),
    missingBookCount: numberValue(record.missingBookCount ?? record.missing_book_count),
    rawJson: stringValue(record.rawJson ?? record.raw_json)
  };
}

function normalizeWebPreviewReadingItemStateRecord(
  value: unknown
): ReadingItemStateRecord | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const itemId = stringValue(record.itemId ?? record.item_id);
  const itemType = stringValue(record.itemType ?? record.item_type);
  const status = stringValue(record.status);
  if (!itemId || !itemType || !status) {
    return undefined;
  }

  return {
    itemId,
    itemType,
    status,
    itemKind: record.itemKind ?? record.item_kind,
    isCandidate: record.isCandidate ?? record.is_candidate,
    candidateSource: record.candidateSource ?? record.candidate_source,
    lifeStatus: record.lifeStatus ?? record.life_status,
    finishedSource: record.finishedSource ?? record.finished_source,
    organizeStatus: record.organizeStatus ?? record.organize_status,
    userNote: record.userNote ?? record.user_note,
    sourceMeta: record.sourceMeta ?? record.source_meta,
    title: stringValue(record.title),
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    category: stringValue(record.category),
    note: stringValue(record.note),
    createdAt: stringValue(record.createdAt ?? record.created_at),
    updatedAt: stringValue(record.updatedAt ?? record.updated_at)
  };
}

function normalizeWebPreviewNotebookBookRecord(value: unknown): NotebookBookRecord | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const bookId = stringValue(record.bookId ?? record.book_id);
  const title = stringValue(record.title);
  const rawJson = stringValue(record.rawJson ?? record.raw_json);
  if (!bookId || !title || !rawJson) {
    return undefined;
  }

  return {
    bookId,
    title,
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    reviewCount: numberValue(record.reviewCount ?? record.review_count),
    noteCount: numberValue(record.noteCount ?? record.note_count),
    bookmarkCount: numberValue(record.bookmarkCount ?? record.bookmark_count),
    totalNoteCount: numberValue(record.totalNoteCount ?? record.total_note_count),
    readingProgress: numberValue(record.readingProgress ?? record.reading_progress),
    markedStatus: numberValue(record.markedStatus ?? record.marked_status),
    sort: numberValue(record.sort),
    rawJson
  };
}

function normalizeWebReadingPreviewStatsRow(
  value: unknown
): WebReadingPreviewStatsRow | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const mode = normalizeStatsMode(record.mode);
  const rawJson = stringValue(record.rawJson);
  const baseTime = Math.trunc(numberValue(record.baseTime) ?? Number.NaN);
  if (!mode || !rawJson || !Number.isFinite(baseTime)) {
    return undefined;
  }

  return {
    mode,
    baseTime,
    rawJson,
    updatedAt: stringValue(record.updatedAt)
  };
}

function normalizeWebReadingPreviewReviewRow(
  value: unknown
): WebReadingPreviewReviewRow | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const scopeId = stringValue(record.scopeId);
  const promptVersion = stringValue(record.promptVersion);
  const inputHash = stringValue(record.inputHash);
  const outputJson = stringValue(record.outputJson);
  if (!scopeId || !promptVersion || !inputHash || !outputJson) {
    return undefined;
  }

  return {
    scopeId,
    promptVersion,
    inputHash,
    outputJson,
    sourceCount: numberValue(record.sourceCount),
    providerModel: stringValue(record.providerModel),
    createdAt: stringValue(record.createdAt),
    updatedAt: stringValue(record.updatedAt)
  };
}

function buildWebPreviewAiSettingsState(exportedAt?: string): AiSettingsState {
  return {
    credential: {
      hasCredential: true,
      lastValidatedAt: exportedAt
    },
    provider: {
      baseUrl: "web-preview",
      model: "preview-readonly",
      presetId: "custom",
      responseFormatPolicy: "auto"
    }
  };
}

function supportsWebPreviewDashboardData(preview: WebReadingPreviewData): boolean {
  return (preview.schemaVersion ?? 0) >= 2;
}

function buildWebPreviewBookshelfResponse(preview: WebReadingPreviewData): BookshelfResponse {
  const entries = preview.shelfEntries.map(mapShelfEntry);

  return {
    snapshot: {
      entries,
      archives: preview.shelfArchives.map(mapShelfArchive),
      summary: mapSummary(undefined, entries)
    },
    syncState: preview.shelfSyncState
  };
}

function buildWebPreviewReadingItemStates(preview: WebReadingPreviewData): ReadingItemState[] {
  return preview.readingItemStates.map(mapReadingItemState).filter(isDefined);
}

export function normalizeWebReadingPreviewItemStates(value: unknown): ReadingItemState[] {
  const preview = normalizeWebReadingPreviewData(value);
  return preview ? buildWebPreviewReadingItemStates(preview) : [];
}

function buildWebPreviewNotebookOverviewResponse(
  preview: WebReadingPreviewData
): NotebookOverviewResponse {
  const books = preview.notebookBooks.map((book, index) => mapNotebookBook(book, index));

  return {
    books,
    summary: {
      totalBookCount: books.length,
      totalNoteCount: books.reduce((total, book) => total + book.totalNoteCount, 0)
    },
    syncState: preview.notesSyncState
  };
}

function buildWebPreviewReadingStatsResponse(
  preview: WebReadingPreviewData,
  mode: ReadingStatsMode,
  baseTime?: number
): ReadingStatsResponse {
  const row = findWebReadingPreviewStatsRow(preview.statsRows, mode, baseTime);

  return {
    stats: row ? mapWebPreviewReadingStats(row) : createEmptyReadingStats(mode, baseTime),
    syncState: preview.statsSyncState,
    source: row ? "cache" : "empty"
  };
}

function findWebReadingPreviewStatsRow(
  rows: WebReadingPreviewStatsRow[],
  mode: ReadingStatsMode,
  baseTime?: number
): WebReadingPreviewStatsRow | undefined {
  const normalizedBaseTime = normalizePreviewBaseTime(mode, baseTime);
  if (mode === "overall") {
    return rows.find((row) => row.mode === "overall" && row.baseTime === 0);
  }

  if (normalizedBaseTime > 0) {
    const exact = rows.find((row) => row.mode === mode && row.baseTime === normalizedBaseTime);
    if (exact) {
      return exact;
    }

    const targetIdentity = buildPreviewPeriodIdentity(mode, normalizedBaseTime);
    return rows.find(
      (row) =>
        row.mode === mode && buildPreviewPeriodIdentity(row.mode, row.baseTime) === targetIdentity
    );
  }

  const currentAnchor = currentPreviewAnchor(mode);
  let matched: WebReadingPreviewStatsRow | undefined;

  for (const row of rows) {
    if (row.mode !== mode || row.baseTime > currentAnchor) {
      continue;
    }

    if (!matched || row.baseTime > matched.baseTime) {
      matched = row;
    }
  }

  return matched;
}

function mapWebPreviewReadingStats(row: WebReadingPreviewStatsRow): ReadingStats {
  const raw = parseRawJson(row.rawJson);
  const record = asUnknownRecord(raw);

  return {
    mode: row.mode,
    baseTime: Math.trunc(numberValue(record?.baseTime) ?? row.baseTime),
    readDays: nonNegativeNumberValue(record?.readDays),
    totalReadTimeSeconds: nonNegativeNumberValue(record?.totalReadTime),
    dayAverageReadTimeSeconds: nonNegativeNumberValue(record?.dayAverageReadTime),
    compare: numberValue(record?.compare),
    buckets: mapWebPreviewReadingBuckets(record?.readTimes),
    longestItems: mapWebPreviewReadingRankItems(record?.readLongest),
    categories: mapWebPreviewReadingCategories(record?.preferCategory),
    raw
  };
}

function mapWebPreviewReadingBuckets(value: unknown): ReadingTimeBucket[] {
  const record = asUnknownRecord(value);
  if (!record) {
    return [];
  }

  return Object.entries(record)
    .map(([startTime, seconds]) => {
      const parsedStartTime = numberValue(startTime);
      const readTimeSeconds = nonNegativeNumberValue(seconds);
      if (!parsedStartTime || readTimeSeconds === undefined) {
        return undefined;
      }

      return {
        startTime: parsedStartTime,
        readTimeSeconds
      };
    })
    .filter(isDefined)
    .sort((left, right) => left.startTime - right.startTime);
}

function mapWebPreviewReadingRankItems(value: unknown): ReadingRankItem[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map(mapWebPreviewReadingRankItem).filter(isDefined);
}

function mapWebPreviewReadingRankItem(value: unknown): ReadingRankItem | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const album = asUnknownRecord(record.albumInfo);
  const book = asUnknownRecord(record.book);
  const source = album ?? book ?? record;
  const type: "album" | "book" = album ? "album" : "book";
  const title =
    firstDefinedString(source, ["title", "name", "albumName", "bookName"]) ??
    firstDefinedString(record, ["title", "name", "albumName", "bookName"]) ??
    (type === "album" ? "有声内容" : "未命名书籍");

  return {
    id:
      (type === "album"
        ? firstDefinedString(source, ["albumId", "id", "bookId"]) ??
          firstDefinedString(record, ["albumId", "id", "bookId"])
        : firstDefinedString(source, ["bookId", "id"]) ??
          firstDefinedString(record, ["bookId", "id"])) ?? title,
    title,
    author:
      firstDefinedString(source, ["author", "authorName"]) ??
      firstDefinedString(record, ["author", "authorName"]),
    cover:
      firstDefinedString(source, ["cover", "coverUrl"]) ??
      firstDefinedString(record, ["cover", "coverUrl"]),
    type,
    readTimeSeconds: nonNegativeNumberValue(record.readTime) ?? 0,
    tags: toStringArray(record.tags)
  };
}

function mapWebPreviewReadingCategories(value: unknown): ReadingCategory[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map(mapWebPreviewReadingCategory).filter(isDefined);
}

function mapWebPreviewReadingCategory(value: unknown): ReadingCategory | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const title = firstDefinedString(record, ["categoryTitle", "title", "name"]);
  if (!title) {
    return undefined;
  }

  return {
    categoryId: stringValue(record.categoryId),
    title,
    parentTitle: firstDefinedString(record, ["parentCategoryTitle", "parentTitle"]),
    value: numberValue(record.val) ?? numberValue(record.value),
    readingTimeSeconds:
      nonNegativeNumberValue(record.readingTime) ??
      nonNegativeNumberValue(record.readingTimeSeconds),
    readingCount: nonNegativeNumberValue(record.readingCount)
  };
}

function createEmptyReadingStats(mode: ReadingStatsMode, baseTime?: number): ReadingStats {
  return {
    mode,
    baseTime: mode === "overall" ? 0 : normalizePreviewBaseTime(mode, baseTime),
    buckets: [],
    longestItems: [],
    categories: []
  };
}

function findWebPreviewReadingStatsReview(
  preview: WebReadingPreviewData,
  mode: ReadingStatsMode,
  baseTime?: number
): ReadingStatsAiReviewResponse | undefined {
  const normalizedBaseTime = normalizePreviewBaseTime(mode, baseTime);
  const scopeId = mode === "overall" ? "overall:0" : `${mode}:${normalizedBaseTime}`;
  const row =
    preview.reviewRows.find((review) => review.scopeId === scopeId) ??
    (normalizedBaseTime <= 0 ? selectLatestWebPreviewReviewRow(preview.reviewRows, mode) : undefined);
  if (!row) {
    return undefined;
  }

  const output = asUnknownRecord(parseRawJson(row.outputJson));
  const scope = parseWebPreviewScopeId(row.scopeId);
  const resolvedMode = scope?.mode ?? mode;
  const resolvedBaseTime = scope?.baseTime ?? normalizePreviewBaseTime(resolvedMode, baseTime);

  return {
    mode: resolvedMode,
    baseTime: resolvedBaseTime,
    promptVersion: row.promptVersion,
    inputHash: row.inputHash,
    providerModel: row.providerModel,
    source: "cache",
    review: {
      overview: stringValue(output?.overview) || "",
      rhythmInsights: toStringArray(output?.rhythmInsights),
      preferenceInsights: toStringArray(output?.preferenceInsights),
      focusItems: toStringArray(output?.focusItems),
      nextActions: toStringArray(output?.nextActions),
      readingPersona: normalizeReadingPersonaPatch(output?.readingPersona),
      sourceStats: normalizeWebPreviewReviewSourceStats(output?.sourceStats, resolvedMode, resolvedBaseTime),
      generatedAt: stringValue(output?.generatedAt) ?? row.createdAt ?? row.updatedAt ?? preview.exportedAt ?? "",
      promptVersion: stringValue(output?.promptVersion) ?? row.promptVersion,
      responseFormat: normalizeAiResponseFormat(output?.responseFormat),
      basisNotice: stringValue(output?.basisNotice) || "基于已导出的统计缓存，仅供 Web 预览。"
    },
    cachedUpdatedAt: row.updatedAt
  };
}

function selectLatestWebPreviewReviewRow(
  rows: WebReadingPreviewReviewRow[],
  mode: ReadingStatsMode
): WebReadingPreviewReviewRow | undefined {
  const currentAnchor = currentPreviewAnchor(mode);
  let matched: WebReadingPreviewReviewRow | undefined;
  let matchedBaseTime = Number.NEGATIVE_INFINITY;

  for (const row of rows) {
    const scope = parseWebPreviewScopeId(row.scopeId);
    if (!scope || scope.mode !== mode || scope.baseTime > currentAnchor) {
      continue;
    }

    if (!matched || scope.baseTime > matchedBaseTime) {
      matched = row;
      matchedBaseTime = scope.baseTime;
    }
  }

  return matched;
}

function normalizeWebPreviewReviewSourceStats(
  value: unknown,
  mode: ReadingStatsMode,
  baseTime: number
) {
  const record = asUnknownRecord(value);

  return {
    mode: normalizeStatsMode(record?.mode) ?? mode,
    baseTime: Math.trunc(numberValue(record?.baseTime) ?? baseTime),
    readDays: nonNegativeNumberValue(record?.readDays),
    totalReadTimeSeconds: nonNegativeNumberValue(record?.totalReadTimeSeconds),
    dayAverageReadTimeSeconds: nonNegativeNumberValue(record?.dayAverageReadTimeSeconds),
    bucketCount: nonNegativeNumberValue(record?.bucketCount) ?? 0,
    longestItemCount: nonNegativeNumberValue(record?.longestItemCount) ?? 0,
    categoryCount: nonNegativeNumberValue(record?.categoryCount) ?? 0
  };
}

function parseWebPreviewScopeId(scopeId: string): { mode: ReadingStatsMode; baseTime: number } | undefined {
  const [rawMode, rawBaseTime] = scopeId.split(":");
  const mode = normalizeStatsMode(rawMode);
  const baseTime = Math.trunc(numberValue(rawBaseTime) ?? Number.NaN);
  if (!mode || !Number.isFinite(baseTime)) {
    return undefined;
  }

  return {
    mode,
    baseTime
  };
}

function normalizePreviewBaseTime(mode: ReadingStatsMode, baseTime?: number): number {
  if (mode === "overall") {
    return 0;
  }

  const value = Math.trunc(numberValue(baseTime) ?? 0);
  return value > 0 ? value : 0;
}

function currentPreviewAnchor(mode: ReadingStatsMode): number {
  if (mode === "overall") {
    return 0;
  }

  const now = new Date();
  if (mode === "annually") {
    return Math.floor(new Date(now.getFullYear(), 0, 1).getTime() / 1000);
  }

  if (mode === "monthly") {
    return Math.floor(new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000);
  }

  const weekDay = now.getDay();
  const mondayOffset = weekDay === 0 ? -6 : 1 - weekDay;
  return Math.floor(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + mondayOffset).getTime() / 1000
  );
}

function buildPreviewPeriodIdentity(mode: ReadingStatsMode, baseTime: number): string {
  if (mode === "overall" || baseTime <= 0) {
    return `${mode}:0`;
  }

  const date = new Date(baseTime * 1000);
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();

  if (mode === "annually") {
    return `${mode}:${year}`;
  }

  if (mode === "monthly") {
    return `${mode}:${year}-${month}`;
  }

  return `${mode}:${year}-${month}-${day}`;
}

function normalizePreviewSyncState(value: unknown): SyncState | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const section = stringValue(record.section);
  if (!section) {
    return undefined;
  }

  return normalizeSyncState({
    section: section as SyncState["section"],
    status: (stringValue(record.status) || "idle") as SyncState["status"],
    lastSuccessAt: stringValue(record.lastSuccessAt),
    lastAttemptAt: stringValue(record.lastAttemptAt),
    errorCode: stringValue(record.errorCode),
    errorMessage: stringValue(record.errorMessage)
  });
}

function normalizeAiResponseFormat(value: unknown): "json_schema" | "json_object" | undefined {
  if (value === "json_schema" || value === "json_object") {
    return value;
  }

  return undefined;
}

function normalizeReadingPersonaPatch(value: unknown): ReadingPersonaPatch | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const summary = stringValue(record.summary);
  const suggestion = stringValue(record.suggestion);
  if (!summary && !suggestion) {
    return undefined;
  }

  return {
    summary,
    suggestion
  };
}

function hasTauriRuntime(): boolean {
  const runtime = globalThis as Record<string, unknown>;
  return Boolean(runtime.__TAURI__ || runtime.__TAURI_INTERNALS__);
}

function createMissingWebPreviewDataError(section: string): Error {
  return new Error(`Web 预览未找到${section}预览数据，请先运行 npm run export:reading-preview-data。`);
}

function createWebPreviewReadonlyError(): Error {
  return new Error("Web 预览为只读模式，状态修改请在桌面或移动应用中执行。");
}

export function getCommandErrorMessage(error: unknown): string {
  const info = getCommandErrorInfo(error);
  const hideDiagnosticInUserMessage =
    info.code === "gateway_network_error" &&
    info.message.toLowerCase().includes("notion");
  return info.detail && info.detail !== info.message && !hideDiagnosticInUserMessage
    ? `${info.message} 诊断：${info.detail}`
    : info.message;
}

export function getCommandErrorInfo(error: unknown): CommandErrorInfo {
  if (typeof error === "string" && error.trim()) {
    return { message: error };
  }

  if (isObject(error)) {
    const code = stringValue(error.code);
    const message = error.message;
    if (typeof message === "string" && message.trim()) {
      if (isTauriRuntimeMessage(message)) {
        return {
          code,
          message: "本地命令调用失败，请确认应用在桌面环境中运行。"
        };
      }

      const detail = stringValue((error as { detail?: unknown }).detail);
      return {
        code,
        message,
        detail: detail || undefined
      };
    }
  }

  return { message: "本地命令调用失败，请确认应用在桌面环境中运行。" };
}

export function isUpgradeRequiredError(error: unknown): boolean {
  return getCommandErrorInfo(error).code === "upgrade_required";
}

function isTauriRuntimeMessage(message: string): boolean {
  return (
    message.includes("__TAURI__") ||
    message.includes("__TAURI_INTERNALS__") ||
    message.includes("reading 'invoke'") ||
    message.includes("window.__TAURI__")
  );
}

function mapBookshelfResponse(response: BookshelfResponseRecord): BookshelfResponse {
  const snapshot = response.snapshot ?? {};
  const entries = (snapshot.entries ?? []).map(mapShelfEntry);

  return {
    snapshot: {
      entries,
      archives: (snapshot.archives ?? []).map(mapShelfArchive),
      summary: mapSummary(snapshot.summary, entries)
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

function mapReadingItemState(record: ReadingItemStateRecord): NormalizedReadingItemState | undefined {
  const itemId = stringValue(record.itemId);
  if (!itemId) {
    return undefined;
  }

  const itemType = normalizeReadingItemStateType(record.itemType);
  const status = normalizeReadingItemStatus(record.status);
  const itemKind = normalizeReadingItemKind(record.itemKind, itemType);
  const isCandidate = normalizeReadingItemCandidateFlag(record.isCandidate, itemType, status);

  return {
    itemId,
    itemType,
    status,
    itemKind,
    isCandidate,
    candidateSource: normalizeReadingItemCandidateSource(record.candidateSource, isCandidate, itemKind),
    lifeStatus: normalizeReadingItemLifeStatus(record.lifeStatus, itemType, status),
    finishedSource: normalizeReadingItemFinishedSource(record.finishedSource),
    organizeStatus: normalizeReadingItemOrganizeStatus(record.organizeStatus, status),
    userNote: stringValue(record.userNote),
    sourceMeta: decodeReadingItemSourceMeta(record.sourceMeta),
    title: stringValue(record.title),
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    category: stringValue(record.category),
    note: stringValue(record.note),
    createdAt: stringValue(record.createdAt) || "",
    updatedAt: stringValue(record.updatedAt) || ""
  };
}

function encodeReadingItemSourceMeta(value: ReadingItemSourceMeta | undefined): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value);
}

function decodeReadingItemSourceMeta(value: unknown): ReadingItemSourceMeta | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return undefined;
    }
  }

  if (!isPlainObject(parsed)) {
    return undefined;
  }

  return parsed as ReadingItemSourceMeta;
}

function mapReadingAssistantAnswer(record: ReadingAssistantAnswerRecord): ReadingAssistantAnswer {
  return {
    ...record,
    recommendedBooks: Array.isArray(record.recommendedBooks)
      ? record.recommendedBooks.map(mapReadingAssistantRecommendedBook).filter(isDefined)
      : [],
    action: mapReadingAssistantActionOutput(record.action),
    usedContext: mapReadingAssistantUsedContexts(record.usedContext)
  };
}

function mapReadingAssistantThreadDetail(
  record: ReadingAssistantThreadDetailRecord
): ReadingAssistantThreadDetail {
  return {
    ...record,
    messages: Array.isArray(record.messages)
      ? record.messages.map(mapReadingAssistantMessage).filter(isDefined)
      : []
  };
}

function mapReadingAssistantMessage(record: unknown): ReadingAssistantMessage | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantMessageRecord;
  return {
    ...candidate,
    usedContext: mapReadingAssistantUsedContexts(candidate.usedContext),
    output: mapReadingAssistantMessageOutput(candidate.output)
  };
}

function mapReadingAssistantUsedContexts(record: unknown): ReadingAssistantUsedContext[] {
  if (!Array.isArray(record)) {
    return [];
  }

  return record.map(mapReadingAssistantUsedContext).filter(isDefined);
}

function mapReadingAssistantUsedContext(record: unknown): ReadingAssistantUsedContext | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantUsedContextRecord;
  const contextType = stringValue(candidate.contextType);
  const label = stringValue(candidate.label);
  const itemCount = numberValue(candidate.itemCount);
  if (!contextType || !label || itemCount === undefined || itemCount < 0) {
    return undefined;
  }

  const allowedContextTypes: ReadingAssistantUsedContext["contextType"][] = [
    "currentBook",
    "bookNotesSummary",
    "rawBookNotes",
    "bookCatalog",
    "readingStats",
    "readingPersona",
    "candidateBooks",
    "bookExclusionList",
    "aiAssetSummary",
    "conversationHistory",
    "readingMemory"
  ];
  if (!allowedContextTypes.includes(contextType as ReadingAssistantUsedContext["contextType"])) {
    return undefined;
  }

  const availableItemCount = numberValue(candidate.availableItemCount);
  const matchedItemCount = numberValue(candidate.matchedItemCount);
  const coverageValue = stringValue(candidate.coverage);
  const coverage = ["sampled", "exhaustiveMatch", "fullSnapshot"].includes(coverageValue ?? "")
    ? (coverageValue as ReadingAssistantUsedContext["coverage"])
    : undefined;
  const diagnostic = mapRetrievalDiagnostic(candidate.diagnostic);

  return {
    contextType: contextType as ReadingAssistantUsedContext["contextType"],
    label,
    sourceRefs: toStringArray(candidate.sourceRefs),
    itemCount,
    ...(availableItemCount !== undefined && availableItemCount >= 0
      ? { availableItemCount }
      : {}),
    ...(matchedItemCount !== undefined && matchedItemCount >= 0 ? { matchedItemCount } : {}),
    ...(coverage ? { coverage } : {}),
    ...(typeof candidate.truncated === "boolean" ? { truncated: candidate.truncated } : {}),
    ...(diagnostic ? { diagnostic } : {})
  };
}

function mapRetrievalDiagnostic(value: unknown): RetrievalDiagnostic | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const candidate = value as Record<string, unknown>;
  const scope = candidate.scope === "library" ? "library" : candidate.scope === "book" ? "book" : undefined;
  const strategy = candidate.strategy;
  const allowedStrategies: RetrievalDiagnostic["strategy"][] = [
    "structured",
    "recent",
    "lexical",
    "likeFallback",
    "hybrid",
    "hybridFallback",
    "notRequested"
  ];
  if (!scope || !allowedStrategies.includes(strategy as RetrievalDiagnostic["strategy"])) {
    return undefined;
  }

  const coverage =
    candidate.coverage === "exhaustiveMatch" || candidate.coverage === "sampled"
      ? candidate.coverage
      : undefined;
  const indexStatus = ["ready", "missing", "building", "failed", "cancelled", "superseded"].includes(
    String(candidate.indexStatus)
  )
    ? (candidate.indexStatus as RetrievalDiagnostic["indexStatus"])
    : undefined;
  const reasons: RetrievalDiagnostic["reason"][] = [
    "structuredCatalogQuery",
    "noNoteIntent",
    "globalScopeNoNoteSearch",
    "indexUnavailable",
    "providerSettingsChanged",
    "embeddingQueryFailed"
  ];
  const reason = reasons.includes(candidate.reason as RetrievalDiagnostic["reason"])
    ? (candidate.reason as RetrievalDiagnostic["reason"])
    : undefined;
  const availableItemCount = nonNegativeNumberValue(candidate.availableItemCount);
  const matchedItemCount = nonNegativeNumberValue(candidate.matchedItemCount);
  const includedItemCount = nonNegativeNumberValue(candidate.includedItemCount);
  const matchedCountMeaning =
    candidate.matchedCountMeaning === "exactLexicalMatches" ||
    candidate.matchedCountMeaning === "lexicalCandidates" ||
    candidate.matchedCountMeaning === "hybridCandidates" ||
    candidate.matchedCountMeaning === "semanticCandidates" ||
    candidate.matchedCountMeaning === "recentCandidates" ||
    candidate.matchedCountMeaning === "unknown"
      ? candidate.matchedCountMeaning
      : undefined;

  return {
    scope,
    strategy: strategy as RetrievalDiagnostic["strategy"],
    ...(availableItemCount !== undefined ? { availableItemCount } : {}),
    ...(matchedItemCount !== undefined ? { matchedItemCount } : {}),
    ...(includedItemCount !== undefined ? { includedItemCount } : {}),
    ...(matchedCountMeaning ? { matchedCountMeaning } : {}),
    ...(coverage ? { coverage } : {}),
    ...(indexStatus ? { indexStatus } : {}),
    ...(reason ? { reason } : {})
  };
}

function mapReadingAssistantMessageOutput(
  record: unknown
): ReadingAssistantMessageOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantMessageOutputRecord;
  const suggestions = toStringArray(candidate.suggestions).slice(0, 3);
  const recommendedBooks = Array.isArray(candidate.recommendedBooks)
    ? candidate.recommendedBooks.map(mapReadingAssistantRecommendedBook).filter(isDefined)
    : [];
  const basisNotice = stringValue(candidate.basisNotice) ?? "";
  const action = mapReadingAssistantActionOutput(candidate.action);

  if (suggestions.length === 0 && recommendedBooks.length === 0 && !basisNotice && !action) {
    return undefined;
  }

  return {
    suggestions,
    recommendedBooks,
    basisNotice,
    action
  };
}

function mapReadingAssistantActionOutput(record: unknown): ReadingAssistantActionOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantActionOutputRecord;
  const type = stringValue(candidate.type);
  if (!isObject(candidate.payload)) {
    return undefined;
  }

  if (type === "wereadSearch") {
    const payload = candidate.payload as {
      keyword?: unknown;
      status?: unknown;
      message?: unknown;
      results?: unknown;
    };
    const keyword = stringValue(payload.keyword);
    if (!keyword) {
      return undefined;
    }

    return {
      type: "wereadSearch",
      payload: {
        keyword,
        status: stringValue(payload.status) === "notFound" ? "notFound" : "found",
        message: stringValue(payload.message) ?? "",
        results: Array.isArray(payload.results)
          ? payload.results.map(mapReadingAssistantWereadSearchResult).filter(isDefined)
          : []
      }
    };
  }

  if (type === "statsAggregate") {
    return mapReadingAssistantStatsAggregateAction(candidate.payload);
  }

  if (type === "bookReview") {
    return mapReadingAssistantBookReviewAction(candidate.payload);
  }

  if (type === "bookCatalog") {
    return mapReadingAssistantBookCatalogAction(candidate.payload);
  }

  if (type === "categoryBooks") {
    return mapReadingAssistantCategoryBooksAction(candidate.payload);
  }

  if (type === "noteSearch") {
    const payload = mapReadingAssistantNoteSearchPayload(candidate.payload);
    return payload ? { type: "noteSearch", payload } : undefined;
  }

  if (type === "noteCount") {
    return mapReadingAssistantNoteCountAction(candidate.payload);
  }

  return undefined;
}

function mapReadingAssistantWereadSearchResult(
  record: unknown
): ReadingAssistantWereadSearchResult | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantWereadSearchResultRecord;
  const bookId = stringValue(candidate.bookId);
  const title = stringValue(candidate.title);
  if (!bookId || !title) {
    return undefined;
  }

  return {
    bookId,
    title,
    author: stringValue(candidate.author),
    cover: stringValue(candidate.cover),
    category: stringValue(candidate.category),
    intro: stringValue(candidate.intro),
    searchIdx: numberValue(candidate.searchIdx),
    localStatus: normalizeReadingAssistantSearchLocalStatus(candidate.localStatus),
    localLabel: stringValue(candidate.localLabel) ?? "可加入候选",
    canAddToCandidate: booleanValue(candidate.canAddToCandidate)
  };
}

function normalizeReadingAssistantSearchLocalStatus(
  value: unknown
): ReadingAssistantWereadSearchResult["localStatus"] {
  if (value === "inLibrary" || value === "inCandidate") {
    return value;
  }

  return "available";
}

function mapReadingAssistantStatsAggregateAction(
  record: unknown
): ReadingAssistantActionOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const payload = record as {
    rangeLabel?: unknown;
    dataStatus?: unknown;
    message?: unknown;
    totalReadingTimeText?: unknown;
    readDays?: unknown;
    shelfBookCount?: unknown;
    finishedBookCount?: unknown;
    readingBookCount?: unknown;
    candidateBookCount?: unknown;
    updatedAt?: unknown;
    topCategories?: unknown;
  };
  const rangeLabel = stringValue(payload.rangeLabel);
  if (!rangeLabel) {
    return undefined;
  }

  return {
    type: "statsAggregate",
    payload: {
      rangeLabel,
      dataStatus: normalizeReadingAssistantStatsDataStatus(payload.dataStatus),
      message: stringValue(payload.message) ?? "",
      totalReadingTimeText: stringValue(payload.totalReadingTimeText) ?? "0分钟",
      readDays: numberValue(payload.readDays),
      shelfBookCount: nonNegativeNumberValue(payload.shelfBookCount) ?? 0,
      finishedBookCount: nonNegativeNumberValue(payload.finishedBookCount) ?? 0,
      readingBookCount: nonNegativeNumberValue(payload.readingBookCount) ?? 0,
      candidateBookCount: nonNegativeNumberValue(payload.candidateBookCount) ?? 0,
      updatedAt: stringValue(payload.updatedAt),
      topCategories: Array.isArray(payload.topCategories)
        ? payload.topCategories.map(mapReadingAssistantStatsCategory).filter(isDefined)
        : []
    }
  };
}

function mapReadingAssistantStatsCategory(
  record: unknown
): ReadingAssistantStatsCategory | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantStatsCategoryRecord;
  const title = stringValue(candidate.title);
  if (!title) {
    return undefined;
  }

  return {
    title,
    readingTimeText: stringValue(candidate.readingTimeText) ?? "0分钟",
    readingCount: numberValue(candidate.readingCount)
  };
}

function normalizeReadingAssistantStatsDataStatus(
  value: unknown
): "complete" | "partial" | "empty" {
  if (value === "complete" || value === "partial" || value === "empty") {
    return value;
  }

  return "partial";
}

function mapReadingAssistantBookReviewAction(
  record: unknown
): ReadingAssistantActionOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const payload = record as ReadingAssistantBookReviewActionRecord;
  const bookId = stringValue(payload.bookId);
  const title = stringValue(payload.title);
  if (!bookId || !title) {
    return undefined;
  }

  return {
    type: "bookReview",
    payload: {
      bookId,
      title,
      author: stringValue(payload.author),
      message:
        stringValue(payload.message) ?? "这类笔记总结应进入书籍复盘，不走阅读指南。",
      ctaLabel: stringValue(payload.ctaLabel) ?? "生成书籍复盘"
    }
  };
}

function mapReadingAssistantBookCatalogAction(
  record: unknown
): ReadingAssistantActionOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const payload = record as ReadingAssistantBookCatalogActionRecord;
  const queryText = stringValue(payload.queryText);
  const matchedMetadataCount = nonNegativeNumberValue(payload.matchedMetadataCount);
  const matchedReadingCount = nonNegativeNumberValue(payload.matchedReadingCount);
  const listedCount = nonNegativeNumberValue(payload.listedCount);
  if (
    !queryText ||
    matchedMetadataCount === undefined ||
    matchedReadingCount === undefined ||
    listedCount === undefined
  ) {
    return undefined;
  }

  const diagnostics = mapReadingAssistantBookCatalogDiagnostics(payload.diagnostics);
  if (!diagnostics) {
    return undefined;
  }

  return {
    type: "bookCatalog",
    payload: {
      queryKind: payload.queryKind === "author" ? "author" : "title",
      queryText,
      queryStatus: normalizeReadingAssistantBookCatalogStatus(payload.queryStatus),
      matchedMetadataCount,
      matchedReadingCount,
      listedCount,
      truncated: booleanValue(payload.truncated),
      message: stringValue(payload.message) ?? "本机书目查询结果。",
      books: Array.isArray(payload.books)
        ? payload.books.map(mapReadingAssistantBookCatalogItem).filter(isDefined)
        : [],
      ...(Array.isArray(payload.unconfirmedBooks)
        ? {
            unconfirmedBooks: payload.unconfirmedBooks
              .map(mapReadingAssistantBookCatalogItem)
              .filter(isDefined)
          }
        : {}),
      diagnostics
    }
  };
}

function mapReadingAssistantBookCatalogDiagnostics(
  record: unknown
): ReadingAssistantBookCatalogDiagnostics | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as Record<string, unknown>;
  const catalogCoverage =
    candidate.catalogCoverage === "complete" ||
    candidate.catalogCoverage === "unavailable" ||
    candidate.catalogCoverage === "partial"
      ? candidate.catalogCoverage
      : undefined;
  if (!catalogCoverage) {
    return undefined;
  }

  const allowedReasons = [
    "bookMetadataNotSynced",
    "readingStateMissing",
    "noteSummaryMissing",
    "progressNotSynced",
    "queryAmbiguous"
  ] as const;
  const sourceUpdatedAt = isObject(candidate.sourceUpdatedAt)
    ? {
        catalog: stringValue(candidate.sourceUpdatedAt.catalog),
        progress: stringValue(candidate.sourceUpdatedAt.progress),
        noteSummary: stringValue(candidate.sourceUpdatedAt.noteSummary)
      }
    : undefined;
  const hasSourceUpdatedAt = Boolean(
    sourceUpdatedAt?.catalog || sourceUpdatedAt?.progress || sourceUpdatedAt?.noteSummary
  );

  return {
    catalogCoverage,
    missingReasons: toStringArray(candidate.missingReasons).filter((reason) =>
      allowedReasons.includes(reason as (typeof allowedReasons)[number])
    ) as Array<(typeof allowedReasons)[number]>,
    ...(hasSourceUpdatedAt ? { sourceUpdatedAt } : {})
  };
}

function normalizeReadingAssistantBookCatalogStatus(
  value: unknown
): "found" | "partial" | "empty" | "ambiguous" {
  if (value === "found" || value === "partial" || value === "empty" || value === "ambiguous") {
    return value;
  }

  return "partial";
}

function mapReadingAssistantBookCatalogItem(
  record: unknown
): ReadingAssistantBookCatalogItem | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantBookCatalogItemRecord;
  const bookId = stringValue(candidate.bookId);
  const title = stringValue(candidate.title);
  const matchReason = candidate.matchReason;
  if (
    !bookId ||
    !title ||
    !["exactTitle", "titlePrefix", "titleToken", "author"].includes(String(matchReason))
  ) {
    return undefined;
  }

  const readStatus =
    candidate.readStatus === "finished" || candidate.readStatus === "started"
      ? candidate.readStatus
      : "unknown";
  const allowedSources = ["shelf", "detail", "progress", "localState", "notebookBooks"] as const;
  return {
    bookId,
    title,
    author: stringValue(candidate.author),
    category: stringValue(candidate.category),
    matchReason: matchReason as ReadingAssistantBookCatalogItem["matchReason"],
    readStatus,
    progressPercent: nonNegativeNumberValue(candidate.progressPercent),
    totalNoteCount: nonNegativeNumberValue(candidate.totalNoteCount),
    highlightCount: nonNegativeNumberValue(candidate.highlightCount),
    thoughtCount: nonNegativeNumberValue(candidate.thoughtCount),
    sources: toStringArray(candidate.sources).filter((source) =>
      allowedSources.includes(source as (typeof allowedSources)[number])
    ) as ReadingAssistantBookCatalogItem["sources"]
  };
}

function mapReadingAssistantCategoryBooksAction(
  record: unknown
): ReadingAssistantActionOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const payload = record as ReadingAssistantCategoryBooksActionRecord;
  const categoryLabel = stringValue(payload.categoryLabel);
  if (!categoryLabel) {
    return undefined;
  }

  return {
    type: "categoryBooks",
    payload: {
      categoryLabel,
      matchedCategoryTitles: Array.isArray(payload.matchedCategoryTitles)
        ? payload.matchedCategoryTitles.map(stringValue).filter(isDefined)
        : [],
      queryStatus: normalizeReadingAssistantCategoryBooksStatus(payload.queryStatus),
      totalStatCount: numberValue(payload.totalStatCount),
      totalStatReadingTimeText: stringValue(payload.totalStatReadingTimeText),
      listedCount: nonNegativeNumberValue(payload.listedCount) ?? 0,
      message: stringValue(payload.message) ?? "",
      books: Array.isArray(payload.books)
        ? payload.books.map(mapReadingAssistantCategoryBookItem).filter(isDefined)
        : []
    }
  };
}

function mapReadingAssistantNoteSearchPayload(
  record: unknown
): ReadingAssistantNoteSearchOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const payload = record as ReadingAssistantNoteSearchActionRecord;
  const scope = payload.scope === "library" ? "library" : "book";
  const bookId = stringValue(payload.bookId);
  const searchedBookCount =
    nonNegativeNumberValue(payload.searchedBookCount) ?? (scope === "book" ? 1 : 0);
  const diagnostic = mapRetrievalDiagnostic(payload.diagnostic) ?? stringValue(payload.diagnostic);
  const queryText = stringValue(payload.queryText);
  const availableItemCount = nonNegativeNumberValue(payload.availableItemCount);
  const matchedItemCount = nonNegativeNumberValue(payload.matchedItemCount);
  const matchedCountMeaning =
    payload.matchedCountMeaning === "exactLexicalMatches" ||
    payload.matchedCountMeaning === "lexicalCandidates" ||
    payload.matchedCountMeaning === "hybridCandidates" ||
    payload.matchedCountMeaning === "semanticCandidates" ||
    payload.matchedCountMeaning === "recentCandidates" ||
    payload.matchedCountMeaning === "unknown"
      ? payload.matchedCountMeaning
      : undefined;
  const includedItemCount = nonNegativeNumberValue(payload.includedItemCount);
  const mode = payload.mode;
  const coverage = payload.coverage;
  if (
    (scope === "book" && !bookId) ||
    queryText === undefined ||
    matchedItemCount === undefined ||
    includedItemCount === undefined ||
    (mode !== "recent" &&
      mode !== "lexical" &&
      mode !== "likeFallback" &&
      mode !== "hybrid" &&
      mode !== "hybridFallback") ||
    (coverage !== "sampled" && coverage !== "exhaustiveMatch")
  ) {
    return undefined;
  }
  const items = Array.isArray(payload.items)
    ? payload.items
        .map((item) => mapReadingAssistantNoteSearchItem(item, bookId))
        .filter(isDefined)
    : [];
  const hasMore = booleanValue(payload.hasMore) && Boolean(stringValue(payload.nextCursor));
  return {
    scope,
    bookId,
    title: stringValue(payload.title),
    searchedBookCount,
    queryText,
    mode,
    coverage,
    ...(availableItemCount !== undefined ? { availableItemCount } : {}),
    matchedItemCount,
    ...(matchedCountMeaning ? { matchedCountMeaning } : {}),
    includedItemCount: items.length,
    truncated: booleanValue(payload.truncated) || items.length < matchedItemCount,
    hasMore,
    nextCursor: hasMore ? stringValue(payload.nextCursor) : undefined,
    noteTypes: Array.isArray(payload.noteTypes)
      ? payload.noteTypes.filter(
          (value): value is "highlight" | "thought" =>
            value === "highlight" || value === "thought"
        )
      : [],
    items,
    ...(diagnostic ? { diagnostic } : {}),
    ...(payload.syncCoverage === "complete" || payload.syncCoverage === "partial"
      ? { syncCoverage: payload.syncCoverage }
      : {}),
    ...(stringValue(payload.coverageRevision)
      ? { coverageRevision: stringValue(payload.coverageRevision) }
      : {}),
    ...(stringValue(payload.searchCorpusRevision)
      ? { searchCorpusRevision: stringValue(payload.searchCorpusRevision) }
      : {}),
    ...(stringValue(payload.lastSyncAt)
      ? { lastSyncAt: stringValue(payload.lastSyncAt) }
      : {})
  };
}

function mapReadingAssistantNoteSyncCoverage(
  record: unknown
): ReadingAssistantNoteSyncCoverage | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const payload = record as ReadingAssistantNoteSyncCoverageRecord;
  const rawScope = stringValue(payload.scope);
  const scope =
    rawScope === "knownBooks" || rawScope === "library"
      ? rawScope
      : rawScope === "book" || rawScope?.startsWith("book:")
        ? "book"
        : undefined;
  const coverageRevision = stringValue(payload.coverageRevision);
  if (!scope || !coverageRevision) {
    return undefined;
  }
  const indexState = isObject(payload.indexState) ? payload.indexState : {};
  const lexical =
    indexState.lexical === "ready" || indexState.lexical === "likeFallback" || indexState.lexical === "missing"
      ? indexState.lexical
      : "missing";
  const embedding =
    indexState.embedding === "ready" ||
    indexState.embedding === "building" ||
    indexState.embedding === "failed" ||
    indexState.embedding === "notConfigured"
      ? indexState.embedding
      : "notConfigured";
  const embeddingFreshness =
    indexState.embeddingFreshness === "fresh" ||
    indexState.embeddingFreshness === "stale" ||
    indexState.embeddingFreshness === "unknown"
      ? indexState.embeddingFreshness
      : "unknown";
  const sourceCoverage =
    payload.sourceCoverage === "unknown" ||
    payload.sourceCoverage === "localOnly" ||
    payload.sourceCoverage === "partial" ||
    payload.sourceCoverage === "complete" ||
    payload.sourceCoverage === "localSyncedOnly"
      ? payload.sourceCoverage
      : "unknown";
  const remoteCompleteness =
    payload.remoteCompleteness === "complete" ||
    payload.remoteCompleteness === "partial" ||
    payload.remoteCompleteness === "unknown"
      ? payload.remoteCompleteness
      : "unknown";
  return {
    scope,
    knownBookCount: nonNegativeNumberValue(payload.knownBookCount) ?? 0,
    syncedBookCount: nonNegativeNumberValue(payload.syncedBookCount) ?? 0,
    partialBookCount: nonNegativeNumberValue(payload.partialBookCount) ?? 0,
    localNoteCount: nonNegativeNumberValue(payload.localNoteCount) ?? 0,
    retrievableNoteCount: nonNegativeNumberValue(payload.retrievableNoteCount) ?? 0,
    sourceCoverage,
    lastSuccessfulSyncAt: stringValue(payload.lastSuccessfulSyncAt),
    coverageRevision,
    remoteCompleteness,
    indexState: { lexical, embedding, embeddingFreshness },
    syncState: normalizeSyncState(payload.syncState)
  };
}

function mapNoteSyncStartResponse(record: unknown): NoteSyncStartResponse | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const payload = record as NoteSyncStartResponseRecord;
  const job = mapNoteSyncJob(payload.job);
  if (!job) {
    return undefined;
  }
  return { created: booleanValue(payload.created), job };
}

function mapNoteSyncJobResponse(record: unknown): NoteSyncJobResponse | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const payload = record as NoteSyncJobResponseRecord;
  const job = mapNoteSyncJob(payload.job);
  if (!job) {
    return undefined;
  }
  const books = Array.isArray(payload.books)
    ? payload.books.map(mapNoteSyncBookProgress).filter(isDefined)
    : [];
  return { job, books };
}

function mapNoteSyncCancelResponse(record: unknown): NoteSyncCancelResponse | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const payload = record as NoteSyncCancelResponseRecord;
  const jobId = stringValue(payload.jobId);
  const status = payload.status;
  if (
    !jobId ||
    (status !== "queued" &&
      status !== "running" &&
      status !== "indexing" &&
      status !== "completed" &&
      status !== "partial" &&
      status !== "failed" &&
      status !== "cancel_requested" &&
      status !== "cancelled")
  ) {
    return undefined;
  }
  return { accepted: booleanValue(payload.accepted), jobId, status };
}

function mapNoteSyncJob(record: unknown): NoteSyncJob | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const payload = record as NoteSyncJobRecord;
  const id = stringValue(payload.id);
  const scope = payload.scope;
  const reason = stringValue(payload.reason);
  const status = payload.status;
  const createdAt = stringValue(payload.createdAt);
  const updatedAt = stringValue(payload.updatedAt);
  if (
    !id ||
    (scope !== "book" && scope !== "knownBooks" && scope !== "library") ||
    !reason ||
    !isNoteSyncJobStatus(status) ||
    !createdAt ||
    !updatedAt
  ) {
    return undefined;
  }
  return {
    id,
    accountScope: stringValue(payload.accountScope),
    scope,
    requestedBookId: stringValue(payload.requestedBookId),
    reason,
    status,
    confirmedByUser: booleanValue(payload.confirmedByUser),
    willSearchAfterCompletion: booleanValue(payload.willSearchAfterCompletion),
    totalBooks: nonNegativeNumberValue(payload.totalBooks) ?? 0,
    completedBooks: nonNegativeNumberValue(payload.completedBooks) ?? 0,
    receivedNotes: nonNegativeNumberValue(payload.receivedNotes) ?? 0,
    committedNotes: nonNegativeNumberValue(payload.committedNotes) ?? 0,
    failedBooks: nonNegativeNumberValue(payload.failedBooks) ?? 0,
    coverageRevision: stringValue(payload.coverageRevision),
    errorCode: stringValue(payload.errorCode),
    errorMessage: stringValue(payload.errorMessage),
    cancelRequestedAt: stringValue(payload.cancelRequestedAt),
    createdAt,
    updatedAt,
    finishedAt: stringValue(payload.finishedAt)
  };
}

function mapNoteSyncBookProgress(record: unknown): NoteSyncJobResponse["books"][number] | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const payload = record as NoteSyncBookProgressRecord;
  const bookId = stringValue(payload.bookId);
  const status = stringValue(payload.status);
  const updatedAt = stringValue(payload.updatedAt);
  if (!bookId || !status || !updatedAt) {
    return undefined;
  }
  return {
    bookId,
    title: stringValue(payload.title),
    status,
    pageIndex: nonNegativeNumberValue(payload.pageIndex) ?? 0,
    receivedNotes: nonNegativeNumberValue(payload.receivedNotes) ?? 0,
    committedNotes: nonNegativeNumberValue(payload.committedNotes) ?? 0,
    errorCode: stringValue(payload.errorCode),
    errorMessage: stringValue(payload.errorMessage),
    updatedAt
  };
}

function isNoteSyncJobStatus(value: unknown): value is NoteSyncJob["status"] {
  return (
    value === "queued" ||
    value === "running" ||
    value === "indexing" ||
    value === "completed" ||
    value === "partial" ||
    value === "failed" ||
    value === "cancel_requested" ||
    value === "cancelled"
  );
}

function mapReadingAssistantNoteSearchItem(
  record: unknown,
  fallbackBookId?: string
): ReadingAssistantNoteSearchOutput["items"][number] | undefined {
  if (!isObject(record)) {
    return undefined;
  }
  const candidate = record as ReadingAssistantNoteSearchItemRecord;
  const documentId = stringValue(candidate.documentId);
  const sourceId = stringValue(candidate.sourceId);
  const bookId = stringValue(candidate.bookId) ?? fallbackBookId;
  const noteType = candidate.noteType;
  if (
    !documentId ||
    !sourceId ||
    !bookId ||
    (noteType !== "highlight" && noteType !== "thought")
  ) {
    return undefined;
  }
  return {
    documentId,
    sourceId,
    bookId,
    bookTitle: stringValue(candidate.bookTitle),
    noteType,
    chapterUid: numberValue(candidate.chapterUid),
    chapterTitle: stringValue(candidate.chapterTitle),
    text: stringValue(candidate.text),
    createdAt: numberValue(candidate.createdAt)
  };
}

function mapReadingAssistantNoteCountAction(
  record: unknown
): ReadingAssistantActionOutput | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const payload = record as ReadingAssistantNoteCountActionRecord;
  const bookId = stringValue(payload.bookId);
  const totalCount = numberValue(payload.totalCount);
  const highlightCount = numberValue(payload.highlightCount);
  const thoughtCount = numberValue(payload.thoughtCount);
  if (
    !bookId ||
    totalCount === undefined ||
    totalCount < 0 ||
    highlightCount === undefined ||
    highlightCount < 0 ||
    thoughtCount === undefined ||
    thoughtCount < 0
  ) {
    return undefined;
  }

  return {
    type: "noteCount",
    payload: {
      bookId,
      title: stringValue(payload.title),
      totalCount,
      highlightCount,
      thoughtCount,
      message: stringValue(payload.message) ?? "本地可验证笔记数量"
    }
  };
}

function normalizeReadingAssistantCategoryBooksStatus(
  value: unknown
): "found" | "partial" | "empty" {
  if (value === "found" || value === "partial" || value === "empty") {
    return value;
  }

  return "partial";
}

function mapReadingAssistantCategoryBookItem(
  record: unknown
): ReadingAssistantCategoryBookItem | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const candidate = record as ReadingAssistantCategoryBookItemRecord;
  const bookId = stringValue(candidate.bookId);
  const title = stringValue(candidate.title);
  if (!bookId || !title) {
    return undefined;
  }

  return {
    bookId,
    title,
    author: stringValue(candidate.author),
    category: stringValue(candidate.category),
    progressPercent: numberValue(candidate.progressPercent),
    isFinished: booleanValue(candidate.isFinished),
    hasReadingEvidence: booleanValue(candidate.hasReadingEvidence),
    readingTimeText: stringValue(candidate.readingTimeText),
    source: stringValue(candidate.source) ?? "本地缓存"
  };
}

function mapReadingAssistantRecommendedBook(
  record: unknown
): ReadingAssistantRecommendedBook | undefined {
  if (!record || typeof record !== "object") {
    return undefined;
  }

  const candidate = record as ReadingAssistantRecommendedBookRecord;
  const title = stringValue(candidate.title);
  if (!title) {
    return undefined;
  }

  return {
    title,
    author: stringValue(candidate.author) ?? "",
    reason: stringValue(candidate.reason) ?? "AI 未提供单独推荐理由。",
    fit: stringValue(candidate.fit) ?? "与当前阅读画像存在一定相关性。",
    risk: stringValue(candidate.risk) ?? "未确认微信读书可用，加入候选前仍需用户判断。"
  };
}

function mapShelfEntry(record: ShelfEntryRecord): ShelfEntry {
  const type = normalizeEntryType(record.type);

  return {
    id: stringValue(record.id) || `${type}-${crypto.randomUUID()}`,
    type,
    title: stringValue(record.title) || fallbackTitle(type),
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    category: stringValue(record.category),
    isTop: booleanValue(record.isTop),
    isSecret: booleanValue(record.isSecret),
    isFinished:
      record.isFinished === undefined || record.isFinished === null
        ? undefined
        : booleanValue(record.isFinished),
    lastReadAt: numberValue(record.lastReadAt),
    raw: parseRawJson(record.rawJson)
  };
}

function mapShelfArchive(record: ShelfArchiveRecord): ShelfArchive {
  return {
    id: stringValue(record.id) || `archive-${crypto.randomUUID()}`,
    name: stringValue(record.name) || "未命名书单",
    bookIds: toStringArray(record.bookIds),
    matchedEntryCount: Math.max(0, numberValue(record.matchedEntryCount) ?? 0),
    missingBookCount: Math.max(0, numberValue(record.missingBookCount) ?? 0),
    raw: parseRawJson(record.rawJson)
  };
}

function mapSummary(
  summary: BookshelfSummaryRecord | undefined,
  entries: ShelfEntry[]
): BookshelfSummary {
  const bookCount =
    numberValue(summary?.bookCount) ?? entries.filter((entry) => entry.type === "book").length;
  const albumCount =
    numberValue(summary?.albumCount) ?? entries.filter((entry) => entry.type === "album").length;
  const mpCount: 0 | 1 =
    (numberValue(summary?.mpCount) ??
      (entries.some((entry) => entry.type === "mp") ? 1 : 0)) > 0
      ? 1
      : 0;
  const secretCount =
    numberValue(summary?.secretCount) ?? entries.filter((entry) => entry.isSecret).length;

  return {
    totalVisibleEntries:
      numberValue(summary?.totalVisibleEntries) ?? bookCount + albumCount + mpCount,
    bookCount,
    albumCount,
    mpCount,
    publicCount: numberValue(summary?.publicCount) ?? entries.length - secretCount,
    secretCount
  };
}

function mapBookDetailResponse(bookId: string, response: BookDetailResponseRecord): BookDetailResponse {
  const detail = mapBookDetail(bookId, response.detail);
  const progress = mapReadingProgress(detail.bookId, response.progress);

  return {
    detail,
    progress,
    chapters: (response.chapters ?? []).map((chapter) => mapChapter(detail.bookId, chapter)),
    deepLink: stringValue(response.deepLink) || ""
  };
}

function mapNotebookOverviewResponse(
  response: NotebookOverviewResponseRecord
): NotebookOverviewResponse {
  const books = (response.books ?? []).map((book, index) => mapNotebookBook(book, index));
  const totalNoteCount =
    numberValue(response.summary?.totalNoteCount) ??
    books.reduce((total, book) => total + book.totalNoteCount, 0);

  return {
    books,
    summary: {
      totalBookCount: numberValue(response.summary?.totalBookCount) ?? books.length,
      totalNoteCount
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

function mapBookNotesResponse(bookId: string, response: BookNotesResponseRecord): BookNotes {
  const normalizedBookId = stringValue(response.bookId) || bookId;
  const book = response.book ? mapNotebookBook(response.book, 0) : undefined;
  const highlights = (response.highlights ?? []).map((highlight) =>
    mapHighlight(normalizedBookId, highlight)
  );
  const thoughts = (response.thoughts ?? []).map((thought) =>
    mapThought(normalizedBookId, thought)
  );

  return {
    bookId: normalizedBookId,
    book,
    highlights,
    thoughts,
    chapters: (response.chapters ?? []).map((chapter) => mapChapter(normalizedBookId, chapter)),
    chapterGroups: (response.chapterGroups ?? []).map((group) =>
      mapChapterNoteGroup(normalizedBookId, group)
    ),
    bookmarkCount: numberValue(response.bookmarkCount) ?? book?.bookmarkCount ?? 0,
    exportableCount: numberValue(response.exportableCount) ?? highlights.length + thoughts.length,
    bookmarkContentNotice:
      stringValue(response.bookmarkContentNotice) ||
      "当前微信读书接口只提供书签数量，不提供书签内容；导出仅包含划线和想法/点评。"
  };
}

function mapBulkExportPreflight(response: BulkExportPreflightRecord): BulkExportPreflight {
  const items = (response.items ?? []).map(mapBulkExportPreflightItem);

  return {
    totalBooks: numberValue(response.totalBooks) ?? items.length,
    readyCount:
      numberValue(response.readyCount) ??
      items.filter((item) => item.status === "ready").length,
    needsSyncCount:
      numberValue(response.needsSyncCount) ??
      items.filter((item) => item.status === "needsSync").length,
    noContentCount:
      numberValue(response.noContentCount) ??
      items.filter((item) => item.status === "noContent").length,
    cachedAiReviewCount:
      numberValue(response.cachedAiReviewCount) ??
      items.filter((item) => item.hasCachedAiReview).length,
    items
  };
}

function mapBulkExportPreflightItem(
  record: BulkExportPreflightItemRecord
): BulkExportPreflightItem {
  const bookId = stringValue(record.bookId) || `bulk-export-${crypto.randomUUID()}`;

  return {
    bookId,
    title: stringValue(record.title) || "未命名书籍",
    author: stringValue(record.author),
    totalNoteCount: Math.max(0, numberValue(record.totalNoteCount) ?? 0),
    cachedExportableCount: Math.max(0, numberValue(record.cachedExportableCount) ?? 0),
    hasCachedNotes: booleanValue(record.hasCachedNotes),
    hasCachedAiReview: booleanValue(record.hasCachedAiReview),
    status: normalizeBulkExportItemStatus(record.status),
    reason: stringValue(record.reason) || "等待导出。"
  };
}

function mapBulkExportResponse(
  fallbackStrategy: BulkExportStrategy,
  response: BulkExportResponseRecord
): BulkExportResponse {
  const report = mapBulkExportReport(fallbackStrategy, response.report);

  return {
    exportId: stringValue(response.exportId) || "wxreadmaster-bulk-export",
    path: stringValue(response.path) || "",
    exportedAt: stringValue(response.exportedAt) || report.exportedAt,
    files: (response.files ?? []).map(stringValue).filter(isDefined),
    report
  };
}

function mapBulkExportReport(
  fallbackStrategy: BulkExportStrategy,
  record: BulkExportReportRecord = {}
): BulkExportReport {
  return {
    exportedAt: stringValue(record.exportedAt) || "",
    strategy: normalizeBulkExportStrategy(record.strategy) ?? fallbackStrategy,
    concurrency: Math.max(1, Math.min(3, numberValue(record.concurrency) ?? 2)),
    items: (record.items ?? []).map(mapBulkExportResultItem)
  };
}

function mapBulkExportResultItem(record: BulkExportResultItemRecord): BulkExportResultItem {
  return {
    bookId: stringValue(record.bookId) || `bulk-export-result-${crypto.randomUUID()}`,
    title: stringValue(record.title) || "未命名书籍",
    author: stringValue(record.author),
    status: normalizeBulkExportItemStatus(record.status),
    notesFile: stringValue(record.notesFile),
    aiReviewFile: stringValue(record.aiReviewFile),
    targets: Array.isArray(record.targets) ? (record.targets as ExportTargetResult[]) : [],
    reason: stringValue(record.reason) || "已记录导出结果。"
  };
}

function mapReadingStatsResponse(
  fallbackMode: ReadingStatsMode,
  response: ReadingStatsResponseRecord
): ReadingStatsResponse {
  return {
    stats: mapReadingStats(fallbackMode, response.stats),
    syncState: normalizeSyncState(response.syncState),
    source: normalizeReadingStatsResponseSource(response.source) ?? "cache"
  };
}

function normalizeReadingStatsResponseSource(value: unknown): ReadingStatsResponseSource | undefined {
  if (value === "cache" || value === "synced" || value === "empty") {
    return value;
  }

  return undefined;
}

function mapSearchBooksResponse(
  fallbackScope: SearchScope,
  response: SearchBooksResponseRecord
): SearchBooksResponse {
  const result = response.result ?? {};
  const groups = (result.groups ?? []).map(mapSearchGroup).filter(isDefined);
  const groupedResults = groups.flatMap((group) => group.books);
  const fallbackResults = (result.results ?? []).map(mapDiscoveryBook).filter(isDefined);
  const results = fallbackResults.length > 0 ? fallbackResults : groupedResults;

  return {
    result: {
      sid: stringValue(result.sid),
      scope: normalizeSearchScope(result.scope) ?? fallbackScope,
      hasMore: booleanValue(result.hasMore),
      nextMaxIdx: numberValue(result.nextMaxIdx) ?? nextSearchIndex(results),
      groups,
      results
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

function mapRecommendationsResponse(
  response: RecommendationsResponseRecord
): RecommendationsResponse {
  const result = response.result ?? {};
  const books = (result.books ?? []).map(mapDiscoveryBook).filter(isDefined);

  return {
    result: {
      books: books.map((book) => book as Recommendation),
      hasMore: booleanValue(result.hasMore),
      nextMaxIdx: numberValue(result.nextMaxIdx) ?? nextSearchIndex(books)
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

function mapSimilarBooksResponse(response: SimilarBooksResponseRecord): SimilarBooksResponse {
  const result = response.result ?? {};
  const books = (result.books ?? []).map(mapDiscoveryBook).filter(isDefined);

  return {
    result: {
      sessionId: stringValue(result.sessionId),
      books: books.map((book) => book as Recommendation),
      hasMore: booleanValue(result.hasMore),
      nextMaxIdx: numberValue(result.nextMaxIdx) ?? nextSearchIndex(books)
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

function mapPublicReviewsResponse(
  fallbackBookId: string,
  fallbackReviewListType: number,
  response: PublicReviewsResponseRecord
): PublicReviewsResponse {
  const result = response.result ?? {};

  return {
    result: {
      bookId: stringValue(result.bookId) || fallbackBookId,
      reviewListType: numberValue(result.reviewListType) ?? fallbackReviewListType,
      totalCount: numberValue(result.totalCount),
      recentTotalCount: numberValue(result.recentTotalCount),
      hasMore: booleanValue(result.hasMore),
      has5Star: booleanValue(result.has5Star),
      has1Star: booleanValue(result.has1Star),
      hasRecent: booleanValue(result.hasRecent),
      friendCommentCount: numberValue(result.friendCommentCount),
      friendUniqueCount: numberValue(result.friendUniqueCount),
      synckey: numberValue(result.synckey),
      nextMaxIdx: numberValue(result.nextMaxIdx),
      reviews: (result.reviews ?? []).map(mapPublicReview).filter(isDefined)
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

function mapBestBookmarksResponse(
  fallbackBookId: string,
  fallbackChapterUid: number,
  response: BestBookmarksResponseRecord
): BestBookmarksResponse {
  const result = response.result ?? {};

  return {
    result: {
      bookId: stringValue(result.bookId) || fallbackBookId,
      chapterUid: numberValue(result.chapterUid) ?? fallbackChapterUid,
      synckey: numberValue(result.synckey),
      totalCount: numberValue(result.totalCount),
      items: (result.items ?? []).map(mapBestBookmark).filter(isDefined)
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

function mapReadReviewsResponse(
  fallbackBookId: string,
  fallbackChapterUid: number,
  fallbackRange: string,
  response: ReadReviewsResponseRecord
): ReadReviewsResponse {
  const result = response.result ?? {};

  return {
    result: {
      bookId: stringValue(result.bookId) || fallbackBookId,
      chapterUid: numberValue(result.chapterUid) ?? fallbackChapterUid,
      range: stringValue(result.range) || fallbackRange,
      totalCount: numberValue(result.totalCount),
      hasMore: booleanValue(result.hasMore),
      maxIdx: numberValue(result.maxIdx),
      synckey: numberValue(result.synckey),
      reviews: (result.reviews ?? []).map(mapReadReview).filter(isDefined)
    },
    syncState: normalizeSyncState(response.syncState)
  };
}

async function invokeSettingsCommand<T>(
  command: string,
  args?: Record<string, unknown>,
  timeoutMs = SETTINGS_COMMAND_TIMEOUT_MS,
  timeoutMessage =
    "本地设置保存超时，请重试；如果在 Android 上反复出现，请完全退出应用后再打开。"
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });

  try {
    const commandPromise =
      args === undefined ? invoke<T>(command) : invoke<T>(command, args);
    return await Promise.race([commandPromise, timeoutPromise]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

function mapSettingsState(response: SettingsStateResponseRecord): SettingsState {
  const tableCounts = (response.localData?.tableCounts ?? []).map((record) => ({
    table: stringValue(record.table) || "unknown",
    rowCount: Math.max(0, numberValue(record.rowCount) ?? 0)
  }));

  return {
    credential: response.credential ?? {
      hasCredential: false
    },
    credentialError: mapSettingsCredentialError(response.credentialError),
    syncStates: (response.syncStates ?? []).map(normalizeSyncState).filter(isDefined),
    localData: {
      dataDir: stringValue(response.localData?.dataDir) || "",
      defaultDataDir: stringValue(response.localData?.defaultDataDir) || "",
      databasePath: stringValue(response.localData?.databasePath) || "",
      databaseSizeBytes: Math.max(0, numberValue(response.localData?.databaseSizeBytes) ?? 0),
      cacheRowCount:
        numberValue(response.localData?.cacheRowCount) ??
        tableCounts.reduce((total, item) => total + item.rowCount, 0),
      isCustomDataDir: booleanValue(response.localData?.isCustomDataDir),
      lastDataOperationError: stringValue(response.localData?.lastDataOperationError),
      tableCounts
    },
    exportData: {
      exportDir: stringValue(response.exportData?.exportDir) || "",
      defaultExportDir: stringValue(response.exportData?.defaultExportDir) || "",
      isCustomExportDir: booleanValue(response.exportData?.isCustomExportDir)
    },
    integrationData: {
      obsidian: {
        vaultDir: stringValue(response.integrationData?.obsidian?.vaultDir),
        hasConfiguredVault: booleanValue(
          response.integrationData?.obsidian?.hasConfiguredVault
        ),
        attachmentMode:
          response.integrationData?.obsidian?.attachmentMode === "centralAssets"
            ? "centralAssets"
            : "siblingAssets",
        openAfterExport: booleanValue(response.integrationData?.obsidian?.openAfterExport)
      },
      notion: {
        credential: response.integrationData?.notion?.credential ?? {
          hasCredential: false
        },
        parentId: stringValue(response.integrationData?.notion?.parentId),
        parentType:
          response.integrationData?.notion?.parentType === "database"
            ? "database"
            : response.integrationData?.notion?.parentType === "page"
              ? "page"
              : undefined,
        coverMode:
          response.integrationData?.notion?.coverMode === "contentImageOnly"
            ? "contentImageOnly"
            : "pageCover",
        databaseConnection: mapNotionDatabaseConnection(
          response.integrationData?.notion?.databaseConnection
        )
      },
      ima: {
        credential: response.integrationData?.ima?.credential ?? {
          hasCredential: false
        },
        noteFolderId: stringValue(response.integrationData?.ima?.noteFolderId),
        knowledgeBaseId: stringValue(response.integrationData?.ima?.knowledgeBaseId),
        knowledgeBaseFolderId: stringValue(
          response.integrationData?.ima?.knowledgeBaseFolderId
        ),
        publishToKnowledgeBase: booleanValue(
          response.integrationData?.ima?.publishToKnowledgeBase
        ),
        assetRoutes: mapImaAssetRoutes(response.integrationData?.ima?.assetRoutes),
        adapterVersion: stringValue(response.integrationData?.ima?.adapterVersion) || "1.1.9",
        checkedAdapterVersion: stringValue(
          response.integrationData?.ima?.checkedAdapterVersion
        ),
        latestVersion: stringValue(response.integrationData?.ima?.latestVersion),
        releaseDesc: stringValue(response.integrationData?.ima?.releaseDesc),
        updateInstruction: stringValue(response.integrationData?.ima?.updateInstruction),
        updateCheckedDate: stringValue(response.integrationData?.ima?.updateCheckedDate),
        lastAttemptAt: stringValue(response.integrationData?.ima?.lastAttemptAt),
        lastSuccessAt: stringValue(response.integrationData?.ima?.lastSuccessAt),
        compatibilityStatus:
          response.integrationData?.ima?.compatibilityStatus === "compatible"
            ? "compatible"
            : response.integrationData?.ima?.compatibilityStatus === "incompatible"
              ? "incompatible"
              : "unconfirmed",
        canAttemptWrite:
          response.integrationData?.ima?.compatibilityStatus === "compatible" &&
          booleanValue(response.integrationData?.ima?.canAttemptWrite) &&
          booleanValue(response.integrationData?.ima?.isWriteCompatible),
        isWriteCompatible:
          response.integrationData?.ima?.compatibilityStatus === "compatible" &&
          booleanValue(response.integrationData?.ima?.canAttemptWrite) &&
          booleanValue(response.integrationData?.ima?.isWriteCompatible)
      }
    },
    network: {
      wereadProxyUrl: stringValue(response.network?.wereadProxyUrl),
      isCustomWereadProxy: booleanValue(response.network?.isCustomWereadProxy)
    },
    appVersion: stringValue(response.appVersion) || "0.1.0",
    supportsNativeUpdater: booleanValue(response.supportsNativeUpdater)
  };
}

function mapImaAssetRoutes(value: unknown): Partial<Record<ExportSourceKind, ImaAssetRoute>> {
  const record = asUnknownRecord(value);
  if (!record) {
    return {};
  }

  const routes: Partial<Record<ExportSourceKind, ImaAssetRoute>> = {};
  for (const sourceKind of ["bookNotes", "bookReview", "readingStatsReview", "readingRoute", "bookDecision"] as const) {
    const route = asUnknownRecord(record[sourceKind]);
    if (!route) {
      continue;
    }
    routes[sourceKind] = {
      noteFolderId: stringValue(route.noteFolderId),
      knowledgeBaseId: stringValue(route.knowledgeBaseId),
      knowledgeBaseFolderId: stringValue(route.knowledgeBaseFolderId),
      publishToKnowledgeBase:
        typeof route.publishToKnowledgeBase === "boolean"
          ? route.publishToKnowledgeBase
          : undefined
    };
  }
  return routes;
}

function mapNotionDatabaseConnection(value: unknown): NotionDatabaseConnection | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const databaseId = stringValue(record.databaseId);
  const titlePropertyId = stringValue(record.titlePropertyId);
  const titlePropertyNameSnapshot = stringValue(record.titlePropertyNameSnapshot);
  const schemaCheckedAt = stringValue(record.schemaCheckedAt);
  if (!databaseId || !titlePropertyId || !titlePropertyNameSnapshot || !schemaCheckedAt) {
    return undefined;
  }

  const mappings = (Array.isArray(record.mappings) ? record.mappings : [])
    .map(mapNotionPropertyMapping)
    .filter(isDefined);

  return {
    databaseId,
    databaseName: stringValue(record.databaseName),
    databaseUrl: stringValue(record.databaseUrl),
    titlePropertyId,
    titlePropertyNameSnapshot,
    mappings,
    schemaCheckedAt,
    schemaFingerprint: stringValue(record.schemaFingerprint)
  };
}

function mapNotionPropertySummary(value: unknown): NotionPropertySummary | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }
  const id = stringValue(record.id);
  const name = stringValue(record.name);
  const type = stringValue(record.type) || stringValue(record.propertyType);
  if (!id || !name || !type) {
    return undefined;
  }
  return { id, name, type };
}

function mapNotionPropertyMapping(value: unknown): NotionPropertyMapping | undefined {
  const record = asUnknownRecord(value);
  if (!record) {
    return undefined;
  }

  const logicalField = notionLogicalFieldValue(record.logicalField);
  const propertyId = stringValue(record.propertyId);
  const propertyNameSnapshot = stringValue(record.propertyNameSnapshot);
  const propertyType = stringValue(record.propertyType);
  if (!logicalField || !propertyId || !propertyNameSnapshot || !propertyType) {
    return undefined;
  }

  return {
    logicalField,
    propertyId,
    propertyNameSnapshot,
    propertyType,
    enabled: record.enabled === undefined ? true : booleanValue(record.enabled)
  };
}

function mapNotionCoverBackfillPreflight(
  value: unknown
): NotionCoverBackfillPreflight {
  const record = requireRecord(value, "Notion 封面回填预检响应无效。");
  const cover = requireRecord(record.coverProperty, "Notion 封面字段预检响应无效。");
  const action = notionCoverPropertyActionValue(cover.action);
  const preflightId = stringValue(record.preflightId);
  const databaseId = stringValue(record.databaseId);
  const schemaFingerprint = stringValue(record.schemaFingerprint);
  if (!preflightId || !databaseId || !schemaFingerprint || !action) {
    throw new Error("Notion 封面回填预检缺少安全字段，已拒绝执行。");
  }
  return {
    preflightId,
    databaseId,
    databaseName: stringValue(record.databaseName),
    schemaFingerprint,
    connectionSchemaChanged: booleanValue(record.connectionSchemaChanged),
    coverProperty: {
      action,
      propertyId: stringValue(cover.propertyId),
      propertyName: stringValue(cover.propertyName),
      propertyType: stringValue(cover.propertyType),
      message: stringValue(cover.message) || "封面字段状态未知。"
    },
    bookIdPropertyId: stringValue(record.bookIdPropertyId),
    bookIdPropertyName: stringValue(record.bookIdPropertyName),
    totalPages: requiredCount(record.totalPages, "totalPages"),
    pagesWithBookId: requiredCount(record.pagesWithBookId, "pagesWithBookId"),
    pagesWithLocalCover: requiredCount(record.pagesWithLocalCover, "pagesWithLocalCover"),
    missingLocalCover: requiredCount(record.missingLocalCover, "missingLocalCover"),
    missingCoverProperty: requiredCount(record.missingCoverProperty, "missingCoverProperty"),
    missingPageCover: requiredCount(record.missingPageCover, "missingPageCover"),
    preservedCoverProperty: requiredCount(
      record.preservedCoverProperty,
      "preservedCoverProperty"
    ),
    preservedPageCover: requiredCount(record.preservedPageCover, "preservedPageCover"),
    eligiblePages: requiredCount(record.eligiblePages, "eligiblePages"),
    canRun: booleanValue(record.canRun),
    blockers: requiredStringArray(record.blockers, "blockers"),
    warnings: requiredStringArray(record.warnings, "warnings")
  };
}

function mapNotionCoverBackfillProgress(value: unknown): NotionCoverBackfillProgress {
  const record = requireRecord(value, "Notion 封面回填进度响应无效。");
  const operationId = stringValue(record.operationId);
  const phase = notionCoverBackfillPhaseValue(record.phase);
  if (!operationId || !phase) {
    throw new Error("Notion 封面回填进度缺少 operation ID 或 phase。");
  }
  return {
    operationId,
    phase,
    total: requiredCount(record.total, "total"),
    completed: requiredCount(record.completed, "completed"),
    updated: requiredCount(record.updated, "updated"),
    partial: requiredCount(record.partial, "partial"),
    preserved: requiredCount(record.preserved, "preserved"),
    skipped: requiredCount(record.skipped, "skipped"),
    failed: requiredCount(record.failed, "failed"),
    canceled: requiredCount(record.canceled, "canceled"),
    currentPageId: stringValue(record.currentPageId),
    currentTitle: stringValue(record.currentTitle),
    message: stringValue(record.message) || "正在回填 Notion 封面。"
  };
}

function mapNotionCoverBackfillReport(value: unknown): NotionCoverBackfillReport {
  const record = requireRecord(value, "Notion 封面回填报告响应无效。");
  const operationId = stringValue(record.operationId);
  const preflightId = stringValue(record.preflightId);
  const databaseId = stringValue(record.databaseId);
  const coverPropertyId = stringValue(record.coverPropertyId);
  const coverPropertyName = stringValue(record.coverPropertyName);
  const startedAt = stringValue(record.startedAt);
  const completedAt = stringValue(record.completedAt);
  if (
    !operationId ||
    !preflightId ||
    !databaseId ||
    !coverPropertyId ||
    !coverPropertyName ||
    !startedAt ||
    !completedAt
  ) {
    throw new Error("Notion 封面回填报告缺少关键字段，结果无法安全确认。");
  }
  const items = Array.isArray(record.items)
    ? record.items.map(mapNotionCoverBackfillItem)
    : (() => {
        throw new Error("Notion 封面回填报告缺少 items。");
      })();
  return {
    operationId,
    preflightId,
    databaseId,
    coverPropertyId,
    coverPropertyName,
    total: requiredCount(record.total, "total"),
    completed: requiredCount(record.completed, "completed"),
    updated: requiredCount(record.updated, "updated"),
    partial: requiredCount(record.partial, "partial"),
    preserved: requiredCount(record.preserved, "preserved"),
    skipped: requiredCount(record.skipped, "skipped"),
    failed: requiredCount(record.failed, "failed"),
    canceled: requiredCount(record.canceled, "canceled"),
    wasCanceled: booleanValue(record.wasCanceled),
    schemaUpgraded: booleanValue(record.schemaUpgraded),
    startedAt,
    completedAt,
    items,
    warnings: requiredStringArray(record.warnings, "warnings")
  };
}

function mapNotionCoverBackfillItem(value: unknown): NotionCoverBackfillItemResult {
  const record = requireRecord(value, "Notion 封面回填明细响应无效。");
  const pageId = stringValue(record.pageId);
  const title = stringValue(record.title);
  const status = notionCoverBackfillItemStatusValue(record.status);
  const reason = stringValue(record.reason);
  if (!pageId || !title || !status || !reason) {
    throw new Error("Notion 封面回填明细缺少关键字段。");
  }
  return {
    pageId,
    title,
    bookId: stringValue(record.bookId),
    status,
    propertyUpdated: booleanValue(record.propertyUpdated),
    pageCoverUpdated: booleanValue(record.pageCoverUpdated),
    reason
  };
}

function notionCoverPropertyActionValue(value: unknown): NotionCoverPropertyAction | undefined {
  return value === "reuse" || value === "create" || value === "conflict" ? value : undefined;
}

function notionCoverBackfillPhaseValue(value: unknown): NotionCoverBackfillPhase | undefined {
  return ["validating", "upgradingSchema", "updatingPages", "canceling", "completed"].includes(
    String(value)
  )
    ? (value as NotionCoverBackfillPhase)
    : undefined;
}

function notionCoverBackfillItemStatusValue(
  value: unknown
): NotionCoverBackfillItemStatus | undefined {
  return ["updated", "partial", "preserved", "skipped", "failed", "canceled"].includes(
    String(value)
  )
    ? (value as NotionCoverBackfillItemStatus)
    : undefined;
}

function requireRecord(value: unknown, message: string): Record<string, unknown> {
  const record = asUnknownRecord(value);
  if (!record) {
    throw new Error(message);
  }
  return record;
}

function requiredCount(value: unknown, field: string): number {
  const count = numberValue(value);
  if (count === undefined || count < 0 || !Number.isInteger(count)) {
    throw new Error(`Notion 封面回填响应中的 ${field} 无效。`);
  }
  return count;
}

function requiredStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`Notion 封面回填响应中的 ${field} 无效。`);
  }
  return value;
}

function notionLogicalFieldValue(value: unknown): NotionLogicalField | undefined {
  const fields: NotionLogicalField[] = [
    "title",
    "author",
    "cover",
    "bookId",
    "assetType",
    "source",
    "exportedAt",
    "importStatus",
    "readingStatus",
    "readingStage",
    "progress",
    "tags",
    "wereadUrl",
    "obsidianPath",
    "promptVersion",
    "inputHash",
    "scopeId",
    "period",
    "actionCount",
    "candidateCount",
    "highlightCount",
    "thoughtCount",
    "bookmarkCount",
    "exportableCount"
  ];
  return fields.find((field) => field === value);
}

function mapSettingsCredentialError(
  error: SettingsStateResponseRecord["credentialError"]
): SettingsCredentialError | undefined {
  if (!error) {
    return undefined;
  }

  const message = stringValue(error.message);
  if (!message) {
    return undefined;
  }

  return {
    code: stringValue(error.code) || "credential_storage_error",
    message,
    detail: stringValue(error.detail)
  };
}

function mapSearchGroup(record: SearchGroupRecord): SearchGroup | undefined {
  const books = (record.books ?? []).map(mapDiscoveryBook).filter(isDefined);

  if (books.length === 0) {
    return undefined;
  }

  return {
    title: stringValue(record.title) || "搜索结果",
    scope: normalizeSearchScope(record.scope),
    scopeCount: numberValue(record.scopeCount),
    currentCount: numberValue(record.currentCount) ?? books.length,
    books
  };
}

function mapDiscoveryBook(record: DiscoveryBookRecord): Recommendation | undefined {
  const bookId = stringValue(record.bookId);

  if (!bookId) {
    return undefined;
  }

  return {
    bookId,
    title: stringValue(record.title) || "未命名书籍",
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    intro: stringValue(record.intro),
    category: stringValue(record.category),
    publisher: stringValue(record.publisher),
    ratingPercent: numberValue(record.ratingPercent),
    ratingCount: numberValue(record.ratingCount),
    ratingTitle: stringValue(record.ratingTitle),
    readingCount: numberValue(record.readingCount),
    soldout:
      record.soldout === undefined || record.soldout === null
        ? undefined
        : booleanValue(record.soldout),
    searchIdx: numberValue(record.searchIdx),
    readerLink: stringValue(record.readerLink),
    deepLink: stringValue(record.deepLink),
    reason: stringValue(record.reason)
  };
}

function mapPublicReview(record: PublicReviewRecord): PublicReview | undefined {
  const reviewId = stringValue(record.reviewId);
  const content = stringValue(record.content);

  if (!reviewId || !content) {
    return undefined;
  }

  return {
    idx: numberValue(record.idx),
    reviewId,
    content,
    star: numberValue(record.star),
    starLevel: numberValue(record.starLevel),
    isFinish:
      record.isFinish === undefined || record.isFinish === null
        ? undefined
        : booleanValue(record.isFinish),
    createTime: numberValue(record.createTime),
    chapterName: stringValue(record.chapterName),
    author: mapPublicReviewAuthor(record.author),
    book: mapPublicReviewBook(record.book)
  };
}

function mapBestBookmark(record: BestBookmarkRecord): BestBookmark | undefined {
  const bookmarkId = stringValue(record.bookmarkId);
  const bookId = stringValue(record.bookId);
  const markText = stringValue(record.markText);

  if (!bookmarkId || !bookId || !markText) {
    return undefined;
  }

  return {
    bookmarkId,
    bookId,
    chapterUid: numberValue(record.chapterUid),
    chapterTitle: stringValue(record.chapterTitle),
    range: stringValue(record.range),
    markText,
    totalCount: nonNegativeNumberValue(record.totalCount)
  };
}

function mapReadReview(record: ReadReviewRecord): ReadReview | undefined {
  const reviewId = stringValue(record.reviewId);
  const content = stringValue(record.content);

  if (!reviewId || !content) {
    return undefined;
  }

  return {
    reviewId,
    content,
    abstractText: stringValue(record.abstractText),
    createTime: numberValue(record.createTime),
    range: stringValue(record.range),
    author: mapPublicDisplayAuthor(record.author)
  };
}

function mapPublicDisplayAuthor(record?: PublicReviewAuthorRecord): PublicReviewAuthor | undefined {
  if (!record) {
    return undefined;
  }

  const author = {
    name: stringValue(record.name),
    avatar: stringValue(record.avatar)
  };

  return author.name || author.avatar ? author : undefined;
}

function mapPublicReviewAuthor(record?: PublicReviewAuthorRecord): PublicReviewAuthor | undefined {
  if (!record) {
    return undefined;
  }

  const author = {
    userVid: stringValue(record.userVid),
    name: stringValue(record.name),
    avatar: stringValue(record.avatar)
  };

  return author.userVid || author.name || author.avatar ? author : undefined;
}

function mapPublicReviewBook(record?: PublicReviewBookRecord): PublicReviewBook | undefined {
  if (!record) {
    return undefined;
  }

  const book = {
    bookId: stringValue(record.bookId),
    title: stringValue(record.title),
    author: stringValue(record.author)
  };

  return book.bookId || book.title || book.author ? book : undefined;
}

function mapReadingStats(fallbackMode: ReadingStatsMode, record: ReadingStatsRecord = {}): ReadingStats {
  const mode = normalizeStatsMode(record.mode) ?? fallbackMode;
  const buckets = (record.buckets ?? []).map(mapReadingBucket).filter(isDefined);
  const longestItems = (record.longestItems ?? []).map(mapReadingRankItem).filter(isDefined);
  const categories = (record.categories ?? []).map(mapReadingCategory).filter(isDefined);

  return {
    mode,
    baseTime: numberValue(record.baseTime) ?? (mode === "overall" ? 0 : 0),
    readDays: numberValue(record.readDays),
    totalReadTimeSeconds: numberValue(record.totalReadTimeSeconds),
    dayAverageReadTimeSeconds: numberValue(record.dayAverageReadTimeSeconds),
    compare: numberValue(record.compare),
    buckets,
    longestItems,
    categories,
    raw: record.raw
  };
}

function mapReadingBucket(record: ReadingTimeBucketRecord): ReadingTimeBucket | undefined {
  const startTime = numberValue(record.startTime);
  const readTimeSeconds = numberValue(record.readTimeSeconds);

  if (startTime === undefined || readTimeSeconds === undefined) {
    return undefined;
  }

  return {
    startTime,
    readTimeSeconds: Math.max(0, readTimeSeconds)
  };
}

function mapReadingRankItem(record: ReadingRankItemRecord): ReadingRankItem | undefined {
  const title = stringValue(record.title);

  if (!title) {
    return undefined;
  }

  return {
    id: stringValue(record.id) || `${normalizeRankType(record.type)}-${title}`,
    title,
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    type: normalizeRankType(record.type),
    readTimeSeconds: Math.max(0, numberValue(record.readTimeSeconds) ?? 0),
    tags: (record.tags ?? []).map(stringValue).filter(isDefined)
  };
}

function mapReadingCategory(record: ReadingCategoryRecord): ReadingCategory | undefined {
  const title = stringValue(record.title);

  if (!title) {
    return undefined;
  }

  return {
    categoryId: stringValue(record.categoryId),
    title,
    parentTitle: stringValue(record.parentTitle),
    value: numberValue(record.value),
    readingTimeSeconds: numberValue(record.readingTimeSeconds),
    readingCount: numberValue(record.readingCount)
  };
}

function mapBookDetail(bookId: string, record: BookDetailRecord = {}): BookDetail {
  const normalizedBookId = stringValue(record.bookId) || bookId;

  return {
    bookId: normalizedBookId,
    title: stringValue(record.title) || "未命名书籍",
    author: stringValue(record.author),
    translator: stringValue(record.translator),
    cover: stringValue(record.cover),
    intro: stringValue(record.intro),
    category: stringValue(record.category),
    publisher: stringValue(record.publisher),
    publishTime: stringValue(record.publishTime),
    isbn: stringValue(record.isbn),
    wordCount: numberValue(record.wordCount),
    ratingPercent: numberValue(record.ratingPercent),
    ratingCount: numberValue(record.ratingCount)
  };
}

function mapReadingProgress(bookId: string, record: ReadingProgressRecord = {}): ReadingProgress {
  const progressPercent = clampPercent(numberValue(record.progressPercent) ?? 0);

  return {
    bookId: stringValue(record.bookId) || bookId,
    chapterUid: numberValue(record.chapterUid),
    chapterOffset: numberValue(record.chapterOffset),
    progressPercent,
    updatedAt: numberValue(record.updatedAt),
    recordReadingTimeSeconds: numberValue(record.recordReadingTimeSeconds),
    finishTime: numberValue(record.finishTime),
    isStarted: booleanValue(record.isStarted) || progressPercent > 0,
    isFinished: booleanValue(record.isFinished)
  };
}

function mapChapter(bookId: string, record: ChapterRecord): Chapter {
  return {
    bookId: stringValue(record.bookId) || bookId,
    chapterUid: numberValue(record.chapterUid) ?? 0,
    chapterIdx: numberValue(record.chapterIdx) ?? 0,
    title: stringValue(record.title) || "未命名章节",
    wordCount: numberValue(record.wordCount),
    level: numberValue(record.level) ?? 1,
    price: numberValue(record.price),
    paid:
      record.paid === undefined || record.paid === null ? undefined : booleanValue(record.paid),
    isMPChapter:
      record.isMPChapter === undefined && record.isMpChapter === undefined
        ? undefined
        : booleanValue(record.isMPChapter ?? record.isMpChapter)
  };
}

function mapNotebookBook(record: NotebookBookRecord, index: number): NotebookBook {
  const reviewCount = numberValue(record.reviewCount) ?? 0;
  const noteCount = numberValue(record.noteCount) ?? 0;
  const bookmarkCount = numberValue(record.bookmarkCount) ?? 0;

  return {
    bookId: stringValue(record.bookId) || `notebook-book-${index}`,
    title: stringValue(record.title) || "未命名书籍",
    author: stringValue(record.author),
    cover: stringValue(record.cover),
    reviewCount,
    noteCount,
    bookmarkCount,
    totalNoteCount:
      numberValue(record.totalNoteCount) ??
      calculateTotalNotes({ reviewCount, noteCount, bookmarkCount }),
    readingProgress: numberValue(record.readingProgress),
    markedStatus: numberValue(record.markedStatus),
    sort: numberValue(record.sort)
  };
}

function mapHighlight(bookId: string, record: HighlightRecord): Highlight {
  return {
    bookmarkId: stringValue(record.bookmarkId) || `${bookId}-highlight-${crypto.randomUUID()}`,
    bookId: stringValue(record.bookId) || bookId,
    chapterUid: numberValue(record.chapterUid),
    chapterTitle: stringValue(record.chapterTitle),
    markText: stringValue(record.markText) || "空划线",
    createTime: numberValue(record.createTime),
    range: stringValue(record.range),
    deepLink: stringValue(record.deepLink)
  };
}

function mapThought(bookId: string, record: ThoughtRecord): Thought {
  return {
    reviewId: stringValue(record.reviewId) || `${bookId}-thought-${crypto.randomUUID()}`,
    bookId: stringValue(record.bookId) || bookId,
    content: stringValue(record.content) || "空想法",
    abstractText: stringValue(record.abstractText),
    createTime: numberValue(record.createTime),
    star: numberValue(record.star),
    chapterName: stringValue(record.chapterName),
    chapterUid: numberValue(record.chapterUid),
    range: stringValue(record.range),
    deepLink: stringValue(record.deepLink),
    isFinish:
      record.isFinish === undefined || record.isFinish === null
        ? undefined
        : booleanValue(record.isFinish)
  };
}

function mapChapterNoteGroup(bookId: string, record: ChapterNoteGroupRecord): ChapterNoteGroup {
  return {
    chapterUid: numberValue(record.chapterUid),
    title: stringValue(record.title) || "未分章节",
    highlights: (record.highlights ?? []).map((highlight) => mapHighlight(bookId, highlight)),
    thoughts: (record.thoughts ?? []).map((thought) => mapThought(bookId, thought))
  };
}

function normalizeSyncState(syncState?: SyncState): SyncState | undefined {
  if (!syncState) {
    return undefined;
  }

  return {
    section: syncState.section,
    status: normalizeSyncStatus(syncState.status),
    lastSuccessAt: syncState.lastSuccessAt,
    lastAttemptAt: syncState.lastAttemptAt,
    errorCode: syncState.errorCode,
    errorMessage: syncState.errorMessage
  };
}

function normalizeSyncStatus(status: string): SyncStatus {
  if (status === "syncing" || status === "success" || status === "failed") {
    return status;
  }

  return "idle";
}

function normalizeStatsMode(value: unknown): ReadingStatsMode | undefined {
  if (value === "weekly" || value === "monthly" || value === "annually" || value === "overall") {
    return value;
  }

  return undefined;
}

function normalizeSearchScope(value: unknown): SearchScope | undefined {
  if (
    value === 0 ||
    value === 2 ||
    value === 4 ||
    value === 6 ||
    value === 10 ||
    value === 12 ||
    value === 13 ||
    value === 14 ||
    value === 16
  ) {
    return value;
  }

  return undefined;
}

function normalizeBulkExportStrategy(value: unknown): BulkExportStrategy | undefined {
  if (
    value === "localCachedOnly" ||
    value === "syncMissingNotes" ||
    value === "selectedBooksOnly"
  ) {
    return value;
  }

  return undefined;
}

function normalizeBulkExportItemStatus(value: unknown): BulkExportItemStatus {
  if (
    value === "ready" ||
    value === "needsSync" ||
    value === "noContent" ||
    value === "skipped" ||
    value === "failed" ||
    value === "exported" ||
    value === "canceled"
  ) {
    return value;
  }

  return "skipped";
}

function normalizeRankType(value: unknown): "book" | "album" {
  return value === "album" ? "album" : "book";
}

function normalizeEntryType(value: unknown): ShelfEntryType {
  if (value === "album" || value === "mp") {
    return value;
  }

  return "book";
}

function normalizeReadingItemStateType(value: unknown): ReadingItemStateType {
  if (value === "album" || value === "mp" || value === "candidate") {
    return value;
  }

  return "book";
}

function normalizeReadingItemStatus(value: unknown): ReadingItemStatus {
  if (value === "reading" || value === "reviewing" || value === "organized") {
    return value;
  }

  return "toRead";
}

function normalizeReadingItemKind(
  value: unknown,
  legacyType: ReadingItemStateType
): ReadingItemKind {
  if (value === "album" || value === "mp" || value === "localBook") {
    return value;
  }

  if (value === "book") {
    return "book";
  }

  return legacyType === "album" || legacyType === "mp" ? legacyType : "book";
}

function normalizeReadingItemCandidateFlag(
  value: unknown,
  legacyType: ReadingItemStateType,
  legacyStatus: ReadingItemStatus
): boolean {
  if (value !== undefined && value !== null) {
    return booleanValue(value);
  }

  return legacyType === "candidate" && legacyStatus === "toRead";
}

function normalizeReadingItemCandidateSource(
  value: unknown,
  isCandidate: boolean,
  itemKind: ReadingItemKind
): ReadingItemCandidateSource | undefined {
  if (
    value === "weread" ||
    value === "ai_unconfirmed" ||
    value === "ai_confirmed" ||
    value === "light"
  ) {
    return value;
  }

  if (!isCandidate) {
    return undefined;
  }

  return itemKind === "album" || itemKind === "mp" ? "light" : "weread";
}

function normalizeReadingItemLifeStatus(
  value: unknown,
  legacyType: ReadingItemStateType,
  legacyStatus: ReadingItemStatus
): ReadingItemLifeStatus {
  if (
    value === "want" ||
    value === "reading" ||
    value === "paused" ||
    value === "finished" ||
    value === "dropped"
  ) {
    return value;
  }

  if (value === "none") {
    return "none";
  }

  if (legacyStatus === "reading") {
    return "reading";
  }

  return legacyType === "candidate" && legacyStatus === "toRead" ? "want" : "none";
}

function normalizeReadingItemFinishedSource(value: unknown): ReadingItemFinishedSource | undefined {
  return value === "weread_auto" || value === "manual" ? value : undefined;
}

function normalizeReadingItemOrganizeStatus(
  value: unknown,
  legacyStatus: ReadingItemStatus
): ReadingItemOrganizeStatus {
  if (value === "to_organize" || value === "organized") {
    return value;
  }

  if (value === "none") {
    return "none";
  }

  if (legacyStatus === "reviewing") {
    return "to_organize";
  }

  return legacyStatus === "organized" ? "organized" : "none";
}

function fallbackTitle(type: ShelfEntryType): string {
  if (type === "album") {
    return "未命名有声书";
  }

  if (type === "mp") {
    return "文章收藏";
  }

  return "未命名书籍";
}

function parseRawJson(value: unknown): unknown {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function asUnknownRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function firstDefinedString(
  value: Record<string, unknown> | undefined,
  keys: string[]
): string | undefined {
  if (!value) {
    return undefined;
  }

  for (const key of keys) {
    const candidate = stringValue(value[key]);
    if (candidate) {
      return candidate;
    }
  }

  return undefined;
}

function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(stringValue).filter(isDefined) : [];
}

function parseStringArrayJson(value: unknown): string[] {
  if (Array.isArray(value)) {
    return toStringArray(value);
  }

  if (typeof value !== "string" || !value.trim()) {
    return [];
  }

  try {
    return toStringArray(JSON.parse(value));
  } catch {
    return [];
  }
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) {
    return value;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return undefined;
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function nonNegativeNumberValue(value: unknown): number | undefined {
  const parsed = numberValue(value);
  return parsed === undefined ? undefined : Math.max(0, parsed);
}

function booleanValue(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(100, Math.trunc(value)));
}

function nextSearchIndex(results: SearchResult[]): number | undefined {
  const indexes = results.map((result) => result.searchIdx).filter(isDefined);
  return indexes.length > 0 ? Math.max(...indexes) : undefined;
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
