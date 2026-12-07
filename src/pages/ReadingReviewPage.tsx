import { useEffect, useState, type ReactNode } from "react";
import { formatDuration } from "../lib/formatters";
import {
  AlertCircle,
  CalendarDays,
  Database,
  Loader2,
  Settings
} from "lucide-react";
import {
  AssetExportDialog,
  type AssetExportConfirmation
} from "../components/export/AssetExportDialog";
import { useToast } from "../components/ToastProvider";
import { ReadingStatsPeriodJumpPicker } from "../components/ReadingStatsPeriodJumpPicker";
import { ReadingStatsPeriodNavigator } from "../components/ReadingStatsPeriodNavigator";
import { SkillUpgradeNotice } from "../components/SkillUpgradeNotice";
import { ReviewActionsSection } from "../features/reading-review/components/ReviewActionsSection";
import { ReviewFocusBooksSection } from "../features/reading-review/components/ReviewFocusBooksSection";
import { ReviewHeroSection } from "../features/reading-review/components/ReviewHeroSection";
import { ReviewMetaSection } from "../features/reading-review/components/ReviewMetaSection";
import { ReviewMetricSection } from "../features/reading-review/components/ReviewMetricSection";
import { ReviewPreferenceSection } from "../features/reading-review/components/ReviewPreferenceSection";
import { ReviewProfileSection } from "../features/reading-review/components/ReviewProfileSection";
import { ReviewTimelineSection } from "../features/reading-review/components/ReviewTimelineSection";
import { useReadingReviewPage } from "../features/reading-review/hooks/useReadingReviewPage";
import { ReportGenerationWizardDialog } from "../features/reading-stats/components/ReportGenerationWizardDialog";
import {
  buildLifetimeReadingReportData,
  downloadLifetimeReadingReportWide,
  saveLifetimeReadingReportWide,
  shareLifetimeReadingReportWide,
  type LifetimeReadingReportCompleteness
} from "../features/reading-stats/lifetime-reading-report";
import {
  buildPeriodReportData,
  downloadPeriodReportPoster,
  downloadPeriodReportStoryPage,
  downloadPeriodReportStoryPages,
  downloadPeriodReportWideReport,
  savePeriodReportPoster,
  savePeriodReportStoryPage,
  savePeriodReportStoryPages,
  savePeriodReportWideReport,
  sharePeriodReportPoster,
  sharePeriodReportStoryPage,
  sharePeriodReportWideReport,
  type PeriodReportCompleteness,
  type PeriodReportDownloadMode
} from "../features/reading-stats/period-report";
import type { ReportImageExportResult } from "../features/reading-stats/report-image-export";
import { hasReadingStatsData } from "../features/reading-stats/reading-stats-view-helpers";
import {
  getCommandErrorInfo,
  getCommandErrorMessage,
  getLatestReadingStatsReview,
  getReadingStats,
  syncReadingStats,
  type CommandErrorInfo,
  type ReadingStatsResponse
} from "../lib/reading-api";
import {
  formatArtifactCreatedMessage,
  formatArtifactExportedMessage,
  formatArtifactSavedMessage,
  formatArtifactSharedMessage,
  type ReadingArtifactKind
} from "../lib/reading-artifacts";
import { buildMultiTargetExportRequest } from "../lib/export-targets";
import type { ImageArtifactDeliveryResult } from "../lib/image-artifact-export";
import { useImageArtifactCapabilities } from "../lib/use-image-artifact-capabilities";
import type {
  CredentialStatus,
  ExternalExportTarget,
  ReadingStatsAiReviewResponse,
  ReadingStatsMode
} from "../lib/types";
import type { SettingsCategoryId } from "./SettingsPage";
import {
  buildReadingStatsPeriod,
  formatReadingStatsPeriodTitle,
  getCurrentReadingStatsAnchor,
  getReadingStatsRequestBaseTime,
  getReadingStatsResponse,
  isCompletedReadingStatsPeriod,
  type ReadingStatsCache,
  type ReadingStatsPeriod
} from "./reading-stats-period";

type ReadingReviewPageProps = {
  mobileNavigation?: ReactNode;
  credentialStatus?: CredentialStatus;
  cache: ReadingStatsCache;
  onCacheChange: (mode: ReadingStatsMode, response: ReadingStatsResponse) => void;
  onOpenSettings: (preferredCategory?: SettingsCategoryId) => void;
};

const periodOptions: Array<{ mode: ReadingStatsMode; label: string; description: string }> = [
  { mode: "weekly", label: "周度", description: "自然周" },
  { mode: "monthly", label: "月度", description: "自然月" },
  { mode: "annually", label: "年度", description: "自然年" },
  { mode: "overall", label: "总计", description: "全部历史" }
];

type ReportImageActionResult = ReportImageExportResult | ImageArtifactDeliveryResult;

export function ReadingReviewPage({
  mobileNavigation,
  credentialStatus,
  cache,
  onCacheChange,
  onOpenSettings
}: ReadingReviewPageProps) {
  const [isJumpPickerOpen, setIsJumpPickerOpen] = useState(false);
  const [isAssetExportOpen, setIsAssetExportOpen] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [isReportPreviewRequested, setIsReportPreviewRequested] = useState(false);
  const [isReportDownloading, setIsReportDownloading] = useState(false);
  const [isReportDataLoading, setIsReportDataLoading] = useState(false);
  const [isReportPeriodSyncing, setIsReportPeriodSyncing] = useState(false);
  const [reportDataError, setReportDataError] = useState<CommandErrorInfo>();
  const [reportPeriod, setReportPeriod] = useState<ReadingStatsPeriod>(() =>
    buildReadingStatsPeriod("monthly")
  );
  const [reportResponse, setReportResponse] = useState<ReadingStatsResponse>();
  const [reportReviewResponse, setReportReviewResponse] = useState<ReadingStatsAiReviewResponse>();
  const { showToast } = useToast();
  const imageArtifactCapabilities = useImageArtifactCapabilities();
  const {
    activePeriod,
    canGenerate,
    canStepForward,
    drillPeriods,
    error,
    exportReview,
    handleDrillPeriod,
    handleGenerate,
    handleModeChange,
    handleShiftPeriod,
    handleSyncStats,
    hasCredential,
    hasStatsData,
    isLoadingReviewCache,
    isLoadingStats,
    isPreviewReadonly,
    isStaleCache,
    isSyncing,
    peakBucket,
    representativeThemes,
    readingPersona,
    review,
    reviewResponse,
    stats,
    status,
    statusMeta,
    timelineInsights,
    topCategory
  } = useReadingReviewPage({
    credentialStatus,
    cache,
    onCacheChange,
    onOpenSettings
  });
  const activeReportResponse = getReadingStatsResponse(cache, activePeriod);
  const canExportActiveReviewToIma = isCompletedReadingStatsPeriod(activePeriod);
  const isActivePeriodReportMode = activePeriod.mode !== "overall";
  const activeReportDataCompleteness = resolveReportDataCompleteness(
    activeReportResponse?.source,
    hasStatsData
  );
  const activeLifetimeReportDataCompleteness = resolveLifetimeReportDataCompleteness(
    activeReportResponse?.source,
    hasStatsData
  );
  const activeReportDisabledReason = isActivePeriodReportMode
    ? buildReportDisabledReason({
        dataCompleteness: activeReportDataCompleteness,
        hasStatsData,
        isLoadingData: isLoadingStats,
        isPeriodReportMode: true,
        stats
      })
    : buildLifetimeReportDisabledReason({
        dataCompleteness: activeLifetimeReportDataCompleteness,
        hasStatsData,
        isLoadingData: isLoadingStats,
        stats
      });
  const reportStats = reportResponse?.stats;
  const reportDataPeriod = reportStats
    ? buildReadingStatsPeriod(reportStats.mode, reportStats.baseTime)
    : reportPeriod;
  const hasReportStatsData = hasReadingStatsData(reportStats);
  const isReportFutureBlocked = isFutureReadingStatsPeriod(reportDataPeriod);
  const reportDataCompleteness = isReportFutureBlocked
    ? "future_blocked"
    : resolveReportDataCompleteness(reportResponse?.source, hasReportStatsData);
  const lifetimeReportDataCompleteness = resolveLifetimeReportDataCompleteness(
    reportResponse?.source,
    hasReportStatsData
  );
  const isLifetimeReportMode = reportDataPeriod.mode === "overall";
  const reportDataErrorMessage = reportDataError
    ? getCommandErrorMessage(reportDataError)
    : undefined;
  const reportUnavailableReason =
    reportDataErrorMessage ??
    (isLifetimeReportMode
      ? buildLifetimeReportDisabledReason({
          dataCompleteness: lifetimeReportDataCompleteness,
          hasStatsData: hasReportStatsData,
          isLoadingData: isReportDataLoading,
          stats: reportStats
        })
      : buildReportDisabledReason({
          dataCompleteness: reportDataCompleteness,
          hasStatsData: hasReportStatsData,
          isLoadingData: isReportDataLoading,
          isPeriodReportMode: true,
          stats: reportStats
        }));
  const isReportPeriodSyncDisabled =
    isReportDataLoading ||
    isReportPeriodSyncing ||
    isReportFutureBlocked;
  const currentReviewForReport =
    reviewResponse &&
    reviewResponse.source !== "empty" &&
    reviewResponse.mode === reportStats?.mode &&
    reviewResponse.baseTime === reportStats?.baseTime
      ? reviewResponse.review
      : undefined;
  const cachedReviewForReport =
    reportReviewResponse &&
    reportReviewResponse.source !== "empty" &&
    reportReviewResponse.mode === reportStats?.mode &&
    reportReviewResponse.baseTime === reportStats?.baseTime
      ? reportReviewResponse.review
      : undefined;
  const periodReportAiReview = currentReviewForReport ?? cachedReviewForReport;
  const periodReportData =
    reportDataPeriod.mode !== "overall" && reportStats
      ? buildPeriodReportData(reportStats, reportDataPeriod, {
          aiReview: periodReportAiReview,
          dataCompleteness: reportDataCompleteness
        })
      : undefined;
  const lifetimeReportData =
    reportDataPeriod.mode === "overall" && reportStats
      ? buildLifetimeReadingReportData(reportStats, {
          aiReview: periodReportAiReview,
          dataCompleteness: lifetimeReportDataCompleteness
        })
      : undefined;

  useEffect(() => {
    let isMounted = true;
    setReportDataError(undefined);

    if (!isReportOpen || !isReportPreviewRequested) {
      setReportResponse(undefined);
      setIsReportDataLoading(false);
      return () => {
        isMounted = false;
      };
    }

    if (isFutureReadingStatsPeriod(reportPeriod)) {
      setReportResponse(undefined);
      setIsReportDataLoading(false);
      return () => {
        isMounted = false;
      };
    }

    const cached = getReadingStatsResponse(cache, reportPeriod);
    if (cached) {
      setReportResponse(cached);
      setIsReportDataLoading(false);
      return () => {
        isMounted = false;
      };
    }

    setReportResponse(undefined);
    setIsReportDataLoading(true);

    async function loadReportStats() {
      try {
        const loaded = await getReadingStats(
          reportPeriod.mode,
          getReadingStatsRequestBaseTime(reportPeriod)
        );

        if (isMounted) {
          setReportResponse(loaded);
          onCacheChange(loaded.stats.mode, loaded);
        }
      } catch (loadError) {
        if (isMounted) {
          setReportDataError(getCommandErrorInfo(loadError));
          setReportResponse(undefined);
        }
      } finally {
        if (isMounted) {
          setIsReportDataLoading(false);
        }
      }
    }

    void loadReportStats();

    return () => {
      isMounted = false;
    };
  }, [
    cache,
    isReportOpen,
    isReportPreviewRequested,
    onCacheChange,
    reportPeriod.baseTime,
    reportPeriod.mode
  ]);

  useEffect(() => {
    let isMounted = true;
    setReportReviewResponse(undefined);

    if (!isReportOpen || !reportStats || !hasReportStatsData || currentReviewForReport) {
      return () => {
        isMounted = false;
      };
    }

    const selectedReportStats = reportStats;

    async function loadCachedReportReview() {
      try {
        const cached = await getLatestReadingStatsReview({
          mode: selectedReportStats.mode,
          baseTime: selectedReportStats.baseTime
        });

        if (isMounted) {
          setReportReviewResponse(cached);
        }
      } catch {
        if (isMounted) {
          setReportReviewResponse(undefined);
        }
      }
    }

    void loadCachedReportReview();

    return () => {
      isMounted = false;
    };
  }, [
    currentReviewForReport,
    hasReportStatsData,
    isReportOpen,
    reportDataPeriod.mode,
    reportStats?.baseTime,
    reportStats?.mode
  ]);

  return (
    <section className="reading-review-page" aria-labelledby="reading-report-title">
      <ReviewHeroSection
        mobileNavigation={mobileNavigation}
        canGenerate={canGenerate}
        exportDisabled={
          !review || isLoadingReviewCache || status === "generating"
        }
        hasReview={Boolean(review)}
        isLoadingReviewCache={isLoadingReviewCache}
        isSyncing={isSyncing}
        showSync={hasCredential && (hasStatsData || isLoadingStats)}
        reportActionLabel={activePeriod.mode === "overall" ? "生成全部历史报告" : "生成报告图片"}
        reportDisabled={Boolean(activeReportDisabledReason) || isLoadingStats}
        reportDisabledReason={activeReportDisabledReason}
        status={status}
        statusMeta={statusMeta}
        onExport={() => setIsAssetExportOpen(true)}
        onGenerate={() => void handleGenerate(Boolean(review))}
        onOpenReport={handleOpenReport}
        onSyncStats={() => void handleSyncStats()}
      />

      <div className="stats-period-toolbar">
        <ReadingStatsPeriodNavigator
          activePeriod={activePeriod}
          anchorAriaLabel="复盘时间锚点"
          canStepForward={canStepForward}
          drillAriaLabel="复盘下钻入口"
          drillLabels={{ overall: "历史年份", nested: "本年各月" }}
          drillPeriods={drillPeriods}
          periodOptions={periodOptions}
          tabsAriaLabel="复盘周期"
          onDrillPeriod={handleDrillPeriod}
          onModeChange={handleModeChange}
          onOpenJumpPicker={() => setIsJumpPickerOpen(true)}
          onShiftPeriod={handleShiftPeriod}
        />
      </div>
      <ReadingStatsPeriodJumpPicker
        activePeriod={activePeriod}
        cache={cache}
        open={isJumpPickerOpen}
        onClose={() => setIsJumpPickerOpen(false)}
        onSelectPeriod={handleDrillPeriod}
      />
      <AssetExportDialog
        open={isAssetExportOpen}
        ariaLabel="导出报告"
        assetTitle="导出报告"
        assetDescription={`${formatReadingStatsPeriodTitle(activePeriod, "review")}；${
          activePeriod.mode === "overall"
            ? "每次导出创建带时间的历史快照，不覆盖旧版本"
            : "Ima 仅支持已结束的周/月/年周期复盘"
        }`}
        imaConfirmationText={
          activePeriod.mode === "overall"
            ? "我确认：本次总计阅读报告正文和统计结论将发送到 Ima，且每次导出都会创建新的历史快照。"
            : "我确认：本次阅读复盘正文和统计结论将发送到 Ima。"
        }
        sourceKind="readingStatsReview"
        platformMode={isPreviewReadonly ? "webReadonly" : "native"}
        availableTargets={
          canExportActiveReviewToIma
            ? ["markdown", "obsidian", "notion", "ima"]
            : ["markdown", "obsidian", "notion"]
        }
        onExport={handleExportReview}
        onOpenSettings={() => onOpenSettings("export")}
        onClose={() => setIsAssetExportOpen(false)}
      />
      {isReportOpen ? (
        <ReportGenerationWizardDialog
          cache={cache}
          data={periodReportData}
          lifetimeData={lifetimeReportData}
          isDataLoading={isReportDataLoading}
          isDownloading={isReportDownloading}
          isSyncingReportPeriod={isReportPeriodSyncing}
          open={isReportOpen}
          reportPeriod={reportPeriod}
          reportUnavailableReason={reportUnavailableReason}
          syncReportDisabled={isReportPeriodSyncDisabled}
          onClose={() => setIsReportOpen(false)}
          onDownload={(mode, storyPageIndex) => void handleReportDownload(mode, storyPageIndex)}
          onDownloadLifetime={() => void handleLifetimeReportDownload()}
          onGenerateReport={handleGeneratePeriodReport}
          onShare={(mode, storyPageIndex) => void handleReportShare(mode, storyPageIndex)}
          onShareLifetime={() => void handleLifetimeReportShare()}
          onSyncReportPeriod={() => void handleReportPeriodSync()}
        />
      ) : null}

      {status === "setup-required" ? (
        <div className="ai-summary-callout">
          <Settings aria-hidden="true" size={20} />
          <div>
            <strong>需要先配置 AI Provider</strong>
            <p>复盘页只发送结构化统计，不发送笔记正文或书籍全文。</p>
          </div>
          <button className="secondary-action" type="button" onClick={() => onOpenSettings()}>
            去设置
          </button>
        </div>
      ) : null}

      {error?.code === "upgrade_required" ? (
        <SkillUpgradeNotice error={error} onRetry={() => void handleSyncStats()} />
      ) : error ? (
        <div className="status-message status-message--warning">
          <AlertCircle aria-hidden="true" size={18} />
          <span>{getCommandErrorMessage(error)}</span>
        </div>
      ) : null}

      {isPreviewReadonly && !error ? (
        <div className="status-message status-message--neutral">
          <Database aria-hidden="true" size={18} />
          <span>当前为 Web 只读预览：统计与已缓存复盘来自导出缓存，生成和导出请在桌面应用中执行。</span>
        </div>
      ) : null}

      {isStaleCache && !error ? (
        <div className="status-message status-message--neutral">
          <Database aria-hidden="true" size={18} />
          <span>正在展示同周期最近一次缓存；统计数据已变化，可点击重新生成更新复盘。</span>
        </div>
      ) : null}

      {isLoadingStats ? (
        <section className="book-detail-loading" aria-label="正在读取复盘统计">
          <Loader2 aria-hidden="true" size={26} className="spin" />
          <div>
            <h3>正在读取本地统计缓存</h3>
            <p>没有缓存时可以先同步统计，再生成阅读复盘。</p>
          </div>
        </section>
      ) : null}

      {!isLoadingStats && !hasStatsData ? (
        <section className="empty-inline stats-empty" aria-label="复盘统计为空">
          <CalendarDays aria-hidden="true" size={28} />
          <h3>还没有可复盘的数据</h3>
          <p>先同步当前周期统计；后续可以从总计继续下钻到年份和月份生成对应复盘。</p>
          {hasCredential ? (
            <button className="secondary-action" type="button" onClick={() => void handleSyncStats()} disabled={isSyncing}>
              {isSyncing ? "同步中" : "同步统计"}
            </button>
          ) : !isPreviewReadonly && status !== "setup-required" ? (
            <button className="secondary-action" type="button" onClick={() => onOpenSettings("account")}>
              去设置连接
            </button>
          ) : null}
        </section>
      ) : null}

      {review ? (
        <div className="review-findings">
          <section className="review-panel review-summary-panel" aria-labelledby="review-summary-title">
            <h3 id="review-summary-title">复盘结论</h3>
            <p>{review.overview}</p>
          </section>
          <ReviewActionsSection items={review.nextActions} />
        </div>
      ) : !isLoadingStats && !isLoadingReviewCache && hasStatsData ? (
        <section className="review-panel review-summary-panel" aria-labelledby="review-summary-title">
          <h3 id="review-summary-title">还没有本周期的阅读复盘</h3>
          <p>下方仍可查看本地数据分析。手动生成复盘后，这里会显示结论与行动建议。</p>
        </section>
      ) : null}

      {stats && (hasStatsData || review) ? (
        <>
          <section className="review-layout">
            <div className="review-column review-column--left">
              <ReviewTimelineSection
                mode={stats.mode}
                readDays={stats.readDays}
                themes={representativeThemes}
                timelineInsights={timelineInsights}
                buckets={stats.buckets}
              />
            </div>

            <div className="review-column review-column--right">
              <ReviewPreferenceSection
                aiItems={review?.preferenceInsights ?? []}
                categories={stats.categories}
              />
              <ReviewFocusBooksSection aiItems={review?.focusItems ?? []} items={stats.longestItems} />
            </div>
          </section>

          <ReviewProfileSection persona={readingPersona} />
          <section className="review-data-context" aria-labelledby="review-data-title">
            <div className="review-data-heading">
              <h3 id="review-data-title">数据依据</h3>
              <span>总阅读／收听时长：{formatDuration(stats.totalReadTimeSeconds)}</span>
            </div>
            <ReviewMetricSection
              activeMode={activePeriod.mode}
              peakBucket={peakBucket}
              stats={stats}
              topCategory={topCategory}
            />
          </section>
          <ReviewMetaSection review={review} reviewResponse={reviewResponse} stats={stats} />
        </>
      ) : null}
    </section>
  );

  async function handleExportReview(
    targets: ExternalExportTarget[],
    confirmation: AssetExportConfirmation
  ) {
    return exportReview(
      buildMultiTargetExportRequest(
        targets,
        confirmation.confirmImaBodyExport,
        confirmation.forceImaNewSnapshot
      )
    );
  }

  function handleOpenReport() {
    const nextReportPeriod = activePeriod;
    setReportPeriod(nextReportPeriod);
    setReportResponse(activeReportResponse);
    setReportDataError(undefined);
    setIsReportPreviewRequested(false);
    setIsReportDataLoading(false);
    setIsReportOpen(true);
  }

  function handleGeneratePeriodReport(period: ReadingStatsPeriod) {
    setReportPeriod(period);
    setReportResponse(undefined);
    setReportReviewResponse(undefined);
    setReportDataError(undefined);
    setIsReportPreviewRequested(true);
  }

  async function handleReportDownload(mode: PeriodReportDownloadMode, storyPageIndex = 0) {
    if (!periodReportData) {
      return;
    }

    setIsReportDownloading(true);

    try {
      if (imageArtifactCapabilities.canSaveToAlbum) {
        if (mode === "wide") {
          showReportArtifactSuccess(
            await savePeriodReportWideReport(periodReportData),
            "period-report-image"
          );
          return;
        }

        if (mode === "cards-current") {
          showReportArtifactSuccess(
            await savePeriodReportStoryPage(periodReportData, storyPageIndex),
            "period-report-image"
          );
          return;
        }

        if (mode === "cards-all") {
          showReportArtifactSuccess(
            await savePeriodReportStoryPages(periodReportData),
            "period-report-image"
          );
          return;
        }

        showReportArtifactSuccess(
          await savePeriodReportPoster(periodReportData),
          "period-report-image"
        );
        return;
      }

      if (mode === "wide") {
        showReportArtifactSuccess(
          await downloadPeriodReportWideReport(periodReportData),
          "period-report-image"
        );
        return;
      }

      if (mode === "cards-current") {
        showReportArtifactSuccess(
          await downloadPeriodReportStoryPage(periodReportData, storyPageIndex),
          "period-report-image"
        );
        return;
      }

      if (mode === "cards-all") {
        showReportArtifactSuccess(
          await downloadPeriodReportStoryPages(periodReportData),
          "period-report-image"
        );
        return;
      }

      showReportArtifactSuccess(
        await downloadPeriodReportPoster(periodReportData),
        "period-report-image"
      );
    } catch (posterError) {
      showToast({
        message: posterError instanceof Error ? posterError.message : "生成报告图片失败。",
        tone: "error"
      });
    } finally {
      setIsReportDownloading(false);
    }
  }

  async function handleLifetimeReportDownload() {
    if (!lifetimeReportData) {
      return;
    }

    setIsReportDownloading(true);

    try {
      showReportArtifactSuccess(
        imageArtifactCapabilities.canSaveToAlbum
          ? await saveLifetimeReadingReportWide(lifetimeReportData)
          : await downloadLifetimeReadingReportWide(lifetimeReportData),
        "lifetime-report-image"
      );
    } catch (posterError) {
      showToast({
        message: posterError instanceof Error ? posterError.message : "生成全部历史报告图片失败。",
        tone: "error"
      });
    } finally {
      setIsReportDownloading(false);
    }
  }

  async function handleReportShare(mode: PeriodReportDownloadMode, storyPageIndex = 0) {
    if (!periodReportData) {
      return;
    }

    setIsReportDownloading(true);

    try {
      if (mode === "wide") {
        showReportArtifactSuccess(
          await sharePeriodReportWideReport(periodReportData),
          "period-report-image"
        );
        return;
      }

      if (mode === "cards-current" || mode === "cards-all") {
        showReportArtifactSuccess(
          await sharePeriodReportStoryPage(periodReportData, storyPageIndex),
          "period-report-image"
        );
        return;
      }

      showReportArtifactSuccess(
        await sharePeriodReportPoster(periodReportData),
        "period-report-image"
      );
    } catch (posterError) {
      showToast({
        message: posterError instanceof Error ? posterError.message : "分享阅读报告图片失败。",
        tone: "error"
      });
    } finally {
      setIsReportDownloading(false);
    }
  }

  async function handleLifetimeReportShare() {
    if (!lifetimeReportData) {
      return;
    }

    setIsReportDownloading(true);

    try {
      showReportArtifactSuccess(
        await shareLifetimeReadingReportWide(lifetimeReportData),
        "lifetime-report-image"
      );
    } catch (posterError) {
      showToast({
        message: posterError instanceof Error ? posterError.message : "分享全部历史报告图片失败。",
        tone: "error"
      });
    } finally {
      setIsReportDownloading(false);
    }
  }

  async function handleReportPeriodSync() {
    if (!hasCredential) {
      showToast({ message: "请先在设置中保存微信读书 API Key。", tone: "error" });
      onOpenSettings();
      return;
    }

    if (isFutureReadingStatsPeriod(reportPeriod)) {
      showToast({ message: "未来周期不能同步阅读报告数据。", tone: "error" });
      return;
    }

    setIsReportPeriodSyncing(true);
    setReportDataError(undefined);

    try {
      const synced = await syncReadingStats(
        reportPeriod.mode,
        getReadingStatsRequestBaseTime(reportPeriod)
      );
      setReportResponse(synced);
      onCacheChange(synced.stats.mode, synced);
      showToast({
        message: reportPeriod.mode === "overall" ? "总计统计已同步。" : "目标周期统计已同步。",
        tone: "success"
      });
    } catch (syncError) {
      const info = getCommandErrorInfo(syncError);
      const message = getCommandErrorMessage(info);
      setReportDataError(info);
      showToast({ message, tone: "error" });
    } finally {
      setIsReportPeriodSyncing(false);
    }
  }

  function showReportArtifactSuccess(
    result: ReportImageActionResult | ReportImageActionResult[],
    artifactKind: Extract<ReadingArtifactKind, "period-report-image" | "lifetime-report-image">
  ) {
    const results = (Array.isArray(result) ? result : [result]).filter(
      (item) => !("cancelled" in item && item.cancelled === true)
    );
    if (results.length === 0) {
      return;
    }

    const firstResult = results[0];
    const count = results.length > 1 ? results.length : undefined;

    if (firstResult.source === "album") {
      showToast({
        message: formatArtifactSavedMessage(
          artifactKind,
          count ? { count, unit: "张图片" } : { fileName: firstResult.fileName }
        ),
        tone: "success"
      });
      return;
    }

    if (firstResult.source === "exportDir") {
      const exportResult = results.find((item) => item.source === "exportDir") as
        | ReportImageExportResult
        | undefined;
      showToast({
        message: formatArtifactExportedMessage(
          artifactKind,
          count
            ? { count, unit: "张图片", path: exportResult?.path }
            : { fileName: firstResult.fileName, path: exportResult?.path }
        ),
        tone: "success"
      });
      return;
    }

    if (firstResult.source === "shareSheet") {
      showToast({
        message: formatArtifactSharedMessage(
          artifactKind,
          count ? { count, unit: "张图片" } : { fileName: firstResult.fileName }
        ),
        tone: "success"
      });
      return;
    }

    showToast({
      message: formatArtifactCreatedMessage(
        artifactKind,
        count ? { count, unit: "张图片" } : { fileName: firstResult.fileName }
      ),
      tone: "success"
    });
  }
}

function resolveReportDataCompleteness(
  source: ReadingStatsResponse["source"],
  hasStatsData: boolean
): PeriodReportCompleteness | undefined {
  if (source === "empty") {
    return "unsynced";
  }

  if (source === "cache" || source === "synced") {
    return hasStatsData ? "cached" : "empty";
  }

  return undefined;
}

function resolveLifetimeReportDataCompleteness(
  source: ReadingStatsResponse["source"],
  hasStatsData: boolean
): LifetimeReadingReportCompleteness | undefined {
  if (source === "empty") {
    return "unsynced";
  }

  if (source === "cache" || source === "synced") {
    return hasStatsData ? "cached" : "empty";
  }

  return undefined;
}

function buildReportDisabledReason({
  dataCompleteness,
  hasStatsData,
  isLoadingData,
  isPeriodReportMode,
  stats
}: {
  dataCompleteness?: PeriodReportCompleteness;
  hasStatsData: boolean;
  isLoadingData: boolean;
  isPeriodReportMode: boolean;
  stats?: ReadingStatsResponse["stats"];
}): string | undefined {
  if (!isPeriodReportMode || hasStatsData) {
    return undefined;
  }

  if (isLoadingData || !stats) {
    return "正在读取本地统计缓存，读取完成后再生成报告图片。";
  }

  if (dataCompleteness === "unsynced") {
    return "这个周期还没有本地统计缓存，请先同步统计。";
  }

  if (dataCompleteness === "future_blocked") {
    return "未来周期不能生成报告图片。";
  }

  return "当前周期没有可生成报告的阅读数据。";
}

function buildLifetimeReportDisabledReason({
  dataCompleteness,
  hasStatsData,
  isLoadingData,
  stats
}: {
  dataCompleteness?: LifetimeReadingReportCompleteness;
  hasStatsData: boolean;
  isLoadingData: boolean;
  stats?: ReadingStatsResponse["stats"];
}): string | undefined {
  if (hasStatsData) {
    return undefined;
  }

  if (isLoadingData || !stats) {
    return "正在读取本地总计统计，读取完成后再生成全部历史报告。";
  }

  if (dataCompleteness === "unsynced") {
    return "总计统计还没有本地缓存，请先同步总计统计。";
  }

  return "全部历史暂时没有可生成报告的阅读数据。";
}

function isFutureReadingStatsPeriod(period: ReadingStatsPeriod): boolean {
  return period.mode !== "overall" && period.baseTime > getCurrentReadingStatsAnchor(period.mode);
}
