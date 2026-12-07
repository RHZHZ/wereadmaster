import { useEffect, useState, type ReactNode } from "react";
import { AlertCircle, CalendarDays, Loader2 } from "lucide-react";
import { useToast } from "../components/ToastProvider";
import { CredentialSetupCard } from "../components/CredentialSetupCard";
import { ReadingStatsPeriodJumpPicker } from "../components/ReadingStatsPeriodJumpPicker";
import { ReadingStatsPeriodNavigator } from "../components/ReadingStatsPeriodNavigator";
import { ReadingRank } from "../components/ReadingRank";
import { ReadingTrend } from "../components/ReadingTrend";
import { SkillUpgradeNotice } from "../components/SkillUpgradeNotice";
import { ReportGenerationWizardDialog } from "../features/reading-stats/components/ReportGenerationWizardDialog";
import { useReadingStatsPage } from "../features/reading-stats/hooks/useReadingStatsPage";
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
import { StatsFootnote } from "../features/reading-stats/components/StatsFootnote";
import { StatsPageHeader } from "../features/reading-stats/components/StatsPageHeader";
import { StatsLocalInsights } from "../features/reading-stats/components/StatsLocalInsights";
import { StatsPreferenceSection } from "../features/reading-stats/components/StatsPreferenceSection";
import { StatsSummarySection } from "../features/reading-stats/components/StatsSummarySection";
import { buildStatsSummarySparklineSeries } from "../features/reading-stats/stats-sparkline-helpers";
import { formatUnixDate } from "../lib/formatters";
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
import type { ImageArtifactDeliveryResult } from "../lib/image-artifact-export";
import { useImageArtifactCapabilities } from "../lib/use-image-artifact-capabilities";
import type { CredentialStatus, ReadingStatsAiReviewResponse, ReadingStatsMode } from "../lib/types";
import {
  buildReadingStatsPeriod,
  getCurrentReadingStatsAnchor,
  getReadingStatsRequestBaseTime,
  getReadingStatsResponse,
  type ReadingStatsCache,
  type ReadingStatsPeriod
} from "./reading-stats-period";

type StatisticsPageProps = {
  mobileNavigation?: ReactNode;
  credentialStatus?: CredentialStatus;
  cache: ReadingStatsCache;
  onCacheChange: (mode: ReadingStatsMode, response: ReadingStatsResponse) => void;
  onOpenSettings: () => void;
  onOpenReview: () => void;
  defaultMode?: ReadingStatsMode;
};

const periodOptions: Array<{ mode: ReadingStatsMode; label: string; description: string }> = [
  { mode: "weekly", label: "周度", description: "自然周" },
  { mode: "monthly", label: "月度", description: "自然月" },
  { mode: "annually", label: "年度", description: "自然年" },
  { mode: "overall", label: "总计", description: "全部历史" }
];

type ReportImageActionResult = ReportImageExportResult | ImageArtifactDeliveryResult;

export function StatisticsPage({
  mobileNavigation,
  credentialStatus,
  cache,
  onCacheChange,
  onOpenSettings,
  onOpenReview,
  defaultMode = "monthly"
}: StatisticsPageProps) {
  const [isJumpPickerOpen, setIsJumpPickerOpen] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [isReportPreviewRequested, setIsReportPreviewRequested] = useState(false);
  const [isReportDownloading, setIsReportDownloading] = useState(false);
  const [isReportDataLoading, setIsReportDataLoading] = useState(false);
  const [isReportPeriodSyncing, setIsReportPeriodSyncing] = useState(false);
  const [reportDataError, setReportDataError] = useState<CommandErrorInfo>();
  const [reportPeriod, setReportPeriod] = useState<ReadingStatsPeriod>(() =>
    buildReadingStatsPeriod(defaultMode === "overall" ? "monthly" : defaultMode)
  );
  const [reportResponse, setReportResponse] = useState<ReadingStatsResponse>();
  const [reportReviewResponse, setReportReviewResponse] = useState<ReadingStatsAiReviewResponse>();
  const { showToast } = useToast();
  const imageArtifactCapabilities = useImageArtifactCapabilities();
  const {
    activePeriod,
    canStepForward,
    drillPeriods,
    error,
    handleDrillPeriod,
    handleModeChange,
    handleShiftPeriod,
    handleSync,
    hasCredential,
    hasStatsData,
    isLoadingCache,
    isOverallMode,
    isSyncing,
    response,
    stats
  } = useReadingStatsPage({
    credentialStatus,
    cache,
    defaultMode,
    onCacheChange,
    onOpenSettings
  });

  const summarySparklineSeries = buildStatsSummarySparklineSeries(Object.values(cache), stats);
  const isActivePeriodReportMode = activePeriod.mode !== "overall";
  const activeReportDataCompleteness = resolveReportDataCompleteness(response?.source, hasStatsData);
  const activeLifetimeReportDataCompleteness = resolveLifetimeReportDataCompleteness(response?.source, hasStatsData);
  const activeReportDisabledReason = buildReportDisabledReason({
    dataCompleteness: activeReportDataCompleteness,
    hasStatsData,
    isLoadingData: isLoadingCache,
    isPeriodReportMode: isActivePeriodReportMode,
    stats
  }) ?? (
    isOverallMode
      ? buildLifetimeReportDisabledReason({
          dataCompleteness: activeLifetimeReportDataCompleteness,
          hasStatsData,
          isLoadingData: isLoadingCache,
          stats
        })
      : undefined
  );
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
  const periodReportAiReview =
    reportReviewResponse &&
    reportReviewResponse.source !== "empty" &&
    reportReviewResponse.mode === reportStats?.mode &&
    reportReviewResponse.baseTime === reportStats?.baseTime
      ? reportReviewResponse.review
      : undefined;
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

    if (!isReportOpen || !reportStats || !hasReportStatsData) {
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
    hasReportStatsData,
    isReportOpen,
    reportDataPeriod.mode,
    reportStats?.baseTime,
    reportStats?.mode
  ]);

  return (
    <section className="statistics-page" aria-labelledby="reading-stats-title">
      <StatsPageHeader
        mobileNavigation={mobileNavigation}
        hasStatsData={hasStatsData}
        showSync={hasCredential && (hasStatsData || isLoadingCache)}
        isReportEnabled={Boolean(stats)}
        isSyncing={isSyncing}
        reportActionLabel={isOverallMode ? "生成全部历史报告" : "生成报告图片"}
        reportDisabledReason={activeReportDisabledReason}
        onOpenReport={handleOpenPeriodReport}
        onOpenReview={onOpenReview}
        onSync={() => void handleSync()}
      />

      <div className="stats-period-toolbar">
        <ReadingStatsPeriodNavigator
          activePeriod={activePeriod}
          anchorAriaLabel="统计时间锚点"
          canStepForward={canStepForward}
          drillAriaLabel="统计下钻入口"
          drillLabels={{ overall: "历史年份", nested: "本年各月" }}
          drillPeriods={drillPeriods}
          periodOptions={periodOptions}
          tabsAriaLabel="统计周期"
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
          syncReportDisabled={isReportPeriodSyncDisabled}
          reportUnavailableReason={reportUnavailableReason}
          onClose={() => setIsReportOpen(false)}
          onDownload={(mode, storyPageIndex) => void handleReportDownload(mode, storyPageIndex)}
          onDownloadLifetime={() => void handleLifetimeReportDownload()}
          onGenerateReport={handleGeneratePeriodReport}
          onShare={(mode, storyPageIndex) => void handleReportShare(mode, storyPageIndex)}
          onShareLifetime={() => void handleLifetimeReportShare()}
          onSyncReportPeriod={() => void handleReportPeriodSync()}
        />
      ) : null}

      {!hasCredential ? (
        <CredentialSetupCard
          title="先保存 API Key"
          description="保存凭据后可同步并查看阅读统计。"
          onOpenSettings={onOpenSettings}
        />
      ) : null}

      {error?.code === "upgrade_required" ? (
        <SkillUpgradeNotice error={error} onRetry={() => void handleSync()} />
      ) : error ? (
        <div className="status-message status-message--error status-message--actionable" aria-label="统计同步错误">
          <AlertCircle aria-hidden="true" size={18} />
          <span>{getCommandErrorMessage(error)}</span>
          <button
            className="text-button"
            type="button"
            onClick={() => void handleSync()}
            disabled={!hasCredential || isSyncing}
          >
            {isSyncing ? "同步中" : "重试同步"}
          </button>
        </div>
      ) : null}

      {isLoadingCache ? (
        <section className="book-detail-loading" aria-label="正在读取统计缓存">
          <Loader2 aria-hidden="true" size={26} className="spin" />
          <div>
            <h3>正在读取本地统计缓存</h3>
            <p>如果没有缓存，可以点击同步统计获取当前周期数据。</p>
          </div>
        </section>
      ) : null}

      {!isLoadingCache ? (
        <>
          {hasStatsData ? (
            <section className="stats-overview" aria-labelledby="stats-overview-title">
              <div className="stats-overview-heading">
                <h3 id="stats-overview-title">{isOverallMode ? "长期阅读成果" : "指标概览"}</h3>
                {response?.syncState?.lastSuccessAt ? (
                  <p>最近成功同步：{formatSyncDate(response.syncState.lastSuccessAt)}</p>
                ) : null}
              </div>
              <StatsSummarySection
                isOverallMode={isOverallMode}
                sparklineSeries={summarySparklineSeries}
                stats={stats}
              />
            </section>
          ) : null}

          {!hasStatsData ? (
            <section className="empty-inline stats-empty" aria-label="统计为空">
              <CalendarDays aria-hidden="true" size={28} />
              <h3>还没有统计缓存</h3>
              <p>同步当前周期后可查看阅读时长、趋势和偏好。</p>
              {response?.syncState?.lastSuccessAt ? (
                <p>最近成功同步：{formatSyncDate(response.syncState.lastSuccessAt)}</p>
              ) : null}
              {hasCredential ? (
                <button className="secondary-action" type="button" onClick={() => void handleSync()} disabled={isSyncing}>
                  {isSyncing ? "同步中" : "同步统计"}
                </button>
              ) : null}
            </section>
          ) : null}

          {stats ? (
            <div className="stats-layout">
              <ReadingTrend mode={stats.mode} buckets={stats.buckets} compare={stats.compare} />
              <ReadingRank items={stats.longestItems} variant={isOverallMode ? "overall" : "period"} />
              <StatsLocalInsights stats={stats} mode={stats.mode} />
              <StatsPreferenceSection
                categories={stats.categories}
                items={stats.longestItems}
                mode={stats.mode}
              />
              <StatsFootnote mode={activePeriod.mode} baseTime={stats.baseTime} />
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );

  function handleOpenPeriodReport() {
    const nextReportPeriod = activePeriod;
    setReportPeriod(nextReportPeriod);
    setReportResponse(
      response?.stats.mode === activePeriod.mode &&
        response.stats.baseTime === activePeriod.baseTime
        ? response
        : undefined
    );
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

function formatSyncDate(value: string): string {
  const timestamp = Number(value);
  return formatUnixDate(timestamp) || "已同步";
}
