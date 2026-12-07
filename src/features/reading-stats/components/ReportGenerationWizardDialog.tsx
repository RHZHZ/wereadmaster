import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode
} from "react";
import { CalendarDays, Download, Loader2, RefreshCw, Share2, X } from "lucide-react";
import { AppDialog } from "../../../components/AppDialog";
import type { ReadingStatsMode } from "../../../lib/types";
import {
  formatReadingStatsPeriodAnchor,
  type ReadingStatsCache,
  type ReadingStatsPeriod
} from "../../../pages/reading-stats-period";
import {
  buildReadingStatsJumpMonthOptions,
  buildReadingStatsJumpWeekOptions,
  buildReadingStatsJumpYearOptions,
  deriveReadingStatsJumpSelection,
  type ReadingStatsJumpMonthOption,
  type ReadingStatsJumpWeekOption
} from "../../../pages/reading-stats-period-options";
import type { LifetimeReadingReportData } from "../lifetime-reading-report";
import { MONTHLY_REPORT_STORY_PAGES } from "../monthly-report-poster";
import {
  buildReportGenerationPeriodSelection,
  resolveEnabledReportMonth,
  type ReportGenerationPeriodMode
} from "../report-generation-period-selection";
import { LifetimeReadingReportWide } from "./LifetimeReadingReportWide";
import type { PeriodReportPosterData } from "./PeriodReportPoster";
import { PeriodReportCardSet } from "./PeriodReportCardSet";
import { PeriodReportPoster } from "./PeriodReportPoster";
import { PeriodReportWidePrototype } from "./PeriodReportWidePrototype";
import { useImageArtifactCapabilities } from "../../../lib/use-image-artifact-capabilities";

export type ReportGenerationPreviewMode = "poster" | "cards" | "wide";
export type ReportGenerationDownloadMode = "poster" | "wide" | "cards-current" | "cards-all";
export type ReportGenerationShareMode = "poster" | "wide" | "cards-current";
type ReportGenerationDialogStep = "type" | "time" | "preview";

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const POSTER_PREVIEW_WIDTH = 720;
const POSTER_PREVIEW_HEIGHT = 960;
const WIDE_PREVIEW_WIDTH = 1120;
const WIDE_PREVIEW_HEIGHT = 630;
const previewOptions = [
  { mode: "poster", label: "竖版海报" },
  { mode: "cards", label: "轮播报告" },
  { mode: "wide", label: "16:9 报告" }
] as const;

const reportPeriodOptions: Array<{ mode: ReadingStatsMode; label: string; description: string }> = [
  { mode: "weekly", label: "周报", description: "短周期节奏回看" },
  { mode: "monthly", label: "月报", description: "月度分享和主题复盘" },
  { mode: "annually", label: "年报", description: "年度结构和代表书目" },
  { mode: "overall", label: "总计复盘", description: "长期阅读成果整理" }
];

type ReportGenerationWizardDialogProps = {
  cache: ReadingStatsCache;
  data?: PeriodReportPosterData;
  lifetimeData?: LifetimeReadingReportData;
  isDataLoading?: boolean;
  isDownloading: boolean;
  isSyncingReportPeriod?: boolean;
  open: boolean;
  reportPeriod: ReadingStatsPeriod;
  syncReportDisabled?: boolean;
  reportUnavailableReason?: string;
  onClose: () => void;
  onDownload: (mode: ReportGenerationDownloadMode, storyPageIndex?: number) => void;
  onDownloadLifetime?: () => void;
  onGenerateReport: (period: ReadingStatsPeriod) => void;
  onShare?: (mode: ReportGenerationShareMode, storyPageIndex?: number) => void;
  onShareLifetime?: () => void;
  onSyncReportPeriod: () => void;
};

export function ReportGenerationWizardDialog({
  cache,
  data,
  lifetimeData,
  isDataLoading = false,
  isDownloading,
  isSyncingReportPeriod = false,
  open,
  reportPeriod,
  syncReportDisabled = false,
  reportUnavailableReason,
  onClose,
  onDownload,
  onDownloadLifetime,
  onGenerateReport,
  onShare,
  onShareLifetime,
  onSyncReportPeriod
}: ReportGenerationWizardDialogProps) {
  const [dialogStep, setDialogStep] = useState<ReportGenerationDialogStep>("type");
  const [previewMode, setPreviewMode] = useState<ReportGenerationPreviewMode>("poster");
  const [draftPeriod, setDraftPeriod] = useState<ReadingStatsPeriod>(reportPeriod);
  const previewShellRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  const hasInitializedOpenDialogRef = useRef(false);
  const [previewScale, setPreviewScale] = useState(1);
  const [storyPageIndex, setStoryPageIndex] = useState(0);
  const imageArtifactCapabilities = useImageArtifactCapabilities();
  const activeReportMode = draftPeriod.mode;
  const activePeriodReportMode: ReportGenerationPeriodMode =
    activeReportMode === "overall" ? "monthly" : activeReportMode;
  const isLifetimeReportMode = activeReportMode === "overall";
  const reportPeriodSelection = useMemo(
    () => deriveReadingStatsJumpSelection(reportPeriod),
    [reportPeriod]
  );
  const [selectedYear, setSelectedYear] = useState(reportPeriodSelection.year);
  const [selectedMonth, setSelectedMonth] = useState(reportPeriodSelection.month);
  const yearOptions = useMemo(() => buildReadingStatsJumpYearOptions(cache), [cache]);
  const monthOptions = useMemo(
    () => buildReadingStatsJumpMonthOptions(selectedYear),
    [selectedYear]
  );
  const weekOptions = useMemo(
    () => buildReadingStatsJumpWeekOptions(selectedYear, selectedMonth),
    [selectedMonth, selectedYear]
  );
  const isCardsMode = previewMode === "cards" && !isLifetimeReportMode;
  const canPreview =
    (isLifetimeReportMode ? Boolean(lifetimeData) : Boolean(data)) &&
    !isDataLoading &&
    !reportUnavailableReason;
  const isCloseLocked = isDownloading || isSyncingReportPeriod;
  const busyMessage = isDownloading ? "正在生成图片" : isSyncingReportPeriod ? "正在同步报告数据" : "";
  const canDownload =
    canPreview &&
    !isCloseLocked &&
    (!isLifetimeReportMode || Boolean(onDownloadLifetime));
  const canSyncReportPeriod = !isDataLoading && !syncReportDisabled && !isCloseLocked;
  const activeReportOption = reportPeriodOptions.find((option) => option.mode === activeReportMode);
  const isTypeStep = dialogStep === "type";
  const isTimeStep = dialogStep === "time";
  const isPreviewStep = dialogStep === "preview";
  const activePreviewMode = isLifetimeReportMode ? "wide" : previewMode;
  const hasScaledPreview = activePreviewMode !== "cards";
  const previewWidth = activePreviewMode === "wide" ? WIDE_PREVIEW_WIDTH : POSTER_PREVIEW_WIDTH;
  const previewHeight = activePreviewMode === "wide" ? WIDE_PREVIEW_HEIGHT : POSTER_PREVIEW_HEIGHT;
  const previewPrimaryVerb = imageArtifactCapabilities.canSaveToAlbum
    ? "保存"
    : imageArtifactCapabilities.canExportFile
      ? "导出"
      : "下载";
  const shouldShowShareButton =
    isPreviewStep &&
    canPreview &&
    imageArtifactCapabilities.canShareImage &&
    (isLifetimeReportMode ? Boolean(onShareLifetime) : Boolean(onShare));
  const canSharePreview = shouldShowShareButton && !isCloseLocked;

  useBrowserLayoutEffect(() => {
    if (!open || !isPreviewStep || !hasInitializedOpenDialogRef.current) {
      return;
    }

    const closeButton = closeButtonRef.current;
    const active = document.activeElement;
    if (
      active === document.body ||
      (active instanceof HTMLButtonElement && active.disabled && closeButton?.closest('[role="dialog"]')?.contains(active))
    ) {
      closeButton?.focus({ preventScroll: true });
    }
  }, [canPreview, isCloseLocked, isPreviewStep, open, shouldShowShareButton]);

  useBrowserLayoutEffect(() => {
    if (!open || !isCloseLocked) {
      return;
    }

    const backdrop = closeButtonRef.current?.closest(".reading-route-dialog-backdrop");
    // 忙态点蒙层不关闭，也不能让默认的鼠标行为把焦点移出弹窗。
    const preserveFocus = (event: Event) => {
      if (event.target === backdrop) {
        event.preventDefault();
      }
    };
    backdrop?.addEventListener("mousedown", preserveFocus);
    return () => backdrop?.removeEventListener("mousedown", preserveFocus);
  }, [isCloseLocked, open]);

  useEffect(() => {
    if (!open) {
      hasInitializedOpenDialogRef.current = false;
      return;
    }

    if (hasInitializedOpenDialogRef.current) {
      return;
    }

    hasInitializedOpenDialogRef.current = true;
    setDialogStep("type");
    setPreviewMode("poster");
    setDraftPeriod(reportPeriod);
    setSelectedYear(reportPeriodSelection.year);
    setSelectedMonth(reportPeriodSelection.month);
    setStoryPageIndex(0);
  }, [open, reportPeriod.baseTime, reportPeriod.mode, reportPeriodSelection.month, reportPeriodSelection.year]);

  useEffect(() => {
    if (!open || activeReportMode === "annually" || activeReportMode === "overall") {
      return;
    }

    const enabledMonths = monthOptions.filter((option) => !option.disabled);
    if (enabledMonths.length === 0) {
      return;
    }

    if (!enabledMonths.some((option) => option.month === selectedMonth)) {
      const fallbackMonth = resolveEnabledReportMonth(selectedYear, selectedMonth);
      const selection = buildReportGenerationPeriodSelection({
        mode: activePeriodReportMode,
        preferredWeekBaseTime: draftPeriod.baseTime,
        selectedMonth: fallbackMonth,
        selectedYear
      });
      setSelectedMonth(selection.selectedMonth);
      handleDraftPeriodChange(selection.period);
    }
  }, [
    activePeriodReportMode,
    activeReportMode,
    draftPeriod.baseTime,
    monthOptions,
    open,
    selectedMonth,
    selectedYear
  ]);

  useBrowserLayoutEffect(() => {
    const shell = previewShellRef.current;
    if (!open || !isPreviewStep || !canPreview || !hasScaledPreview || !shell) {
      return;
    }

    const updateScale = () => {
      const styles = window.getComputedStyle(shell);
      const availableWidth = shell.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
      const availableHeight = shell.clientHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
      const widthFit = availableWidth / previewWidth;
      const heightFit = availableHeight / previewHeight;
      const minimumHeightScale = (activePreviewMode === "poster" ? 240 : 135) / previewHeight;
      setPreviewScale(Math.max(0, Math.min(1, widthFit, Math.max(minimumHeightScale, heightFit))));
    };

    updateScale();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateScale);
      return () => window.removeEventListener("resize", updateScale);
    }

    const observer = new ResizeObserver(updateScale);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [activePreviewMode, canPreview, hasScaledPreview, isPreviewStep, open, previewHeight, previewWidth]);

  const previewShellStyle = hasScaledPreview
    ? ({
        "--report-preview-scale": previewScale,
        "--report-preview-width": `${previewWidth * previewScale}px`,
        "--report-preview-height": `${previewHeight * previewScale}px`
      } as CSSProperties)
    : undefined;

  if (!open) {
    return null;
  }

  return (
    <AppDialog
      open={open}
      onClose={handleClose}
      className={`reading-route-dialog monthly-report-poster-dialog report-generation-wizard-dialog is-${dialogStep}-step${isPreviewStep ? ` is-${activePreviewMode}-preview` : ""}${isPreviewStep && isLifetimeReportMode ? " is-lifetime-preview" : ""}`}
      backdropClassName="reading-route-dialog-backdrop"
      labelledBy={`${dialogId}-title`}
      initialFocusRef={closeButtonRef}
      disableBackdropClose={isCloseLocked}
    >
        <header className="reading-route-dialog-heading monthly-report-dialog-heading">
          <div>
            <h3 id={`${dialogId}-title`}>阅读报告生成</h3>
            {isPreviewStep ? (
              <p className="monthly-report-preview-context">
                {isLifetimeReportMode
                  ? "全部历史 · 16:9 横版报告"
                  : `${activeReportOption?.label ?? "报告"} · ${formatReadingStatsPeriodAnchor(draftPeriod)}`}
              </p>
            ) : null}
          </div>
          <button
            ref={closeButtonRef}
            className="dialog-close monthly-report-dialog-close"
            type="button"
            aria-label="关闭阅读报告预览"
            aria-disabled={isCloseLocked || undefined}
            onClick={handleClose}
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>

        {!isPreviewStep ? (
          <div className="monthly-report-step-indicator" aria-label="阅读报告生成步骤">
            <span className={isTypeStep ? "is-active" : ""} aria-current={isTypeStep ? "step" : undefined}>1 选择类型</span>
            <span className={isTimeStep ? "is-active" : ""} aria-current={isTimeStep ? "step" : undefined}>2 选择时间 / 范围</span>
            <span>3 生成预览</span>
          </div>
        ) : null}

        {isTypeStep ? (
          <section className="monthly-report-kind-selector" aria-label="报告类型选择">
            {reportPeriodOptions.map((option) => (
              <button
                key={option.mode}
                className={activeReportMode === option.mode ? "is-active" : ""}
                type="button"
                onClick={() => handleReportModeSelect(option.mode)}
              >
                <strong>{option.label}</strong>
                <span>{option.description}</span>
                <small>{buildReportKindHint(option.mode)}</small>
              </button>
            ))}
          </section>
        ) : null}

        {isTimeStep ? (
        <div className="monthly-report-dialog-toolbar is-select-step">
          <section className="monthly-report-period-selector" aria-label="阅读报告周期选择">
            <div className="monthly-report-period-selector-heading">
              <div>
                <span>{isLifetimeReportMode ? "报告范围" : `${activeReportOption?.label ?? "报告"}时间`}</span>
                <strong>
                  {isLifetimeReportMode ? "全部历史 · 长期阅读成果" : formatReadingStatsPeriodAnchor(draftPeriod)}
                </strong>
              </div>
              <small>
                <CalendarDays aria-hidden="true" size={14} />
                {isLifetimeReportMode ? "不进入周/月/年选择" : "未来周期已禁用"}
              </small>
            </div>

            {isLifetimeReportMode ? (
              <div className="monthly-report-overall-range">
                <CalendarDays aria-hidden="true" size={24} />
                <div>
                  <strong>全部历史报告覆盖全部历史</strong>
                  <span>这一类报告不需要选择具体年份或月份，会读取总计统计来生成长期成果视角。</span>
                </div>
              </div>
            ) : (
            <div className={`monthly-report-period-picker is-${activePeriodReportMode}`}>
              {activePeriodReportMode === "weekly" ? (
                <>
                  <section className="monthly-report-weekly-focus" aria-label="周报年月定位">
                    <ReportPeriodOptionGroup title="年份" description="先锁定周报所属年份">
                      <div className="monthly-report-period-grid monthly-report-period-grid--years">
                        {yearOptions.map((year) => (
                          <button
                            key={year}
                            type="button"
                            className={selectedYear === year ? "is-active" : ""}
                            onClick={() => handleYearSelect(year)}
                          >
                            {year} 年
                          </button>
                        ))}
                      </div>
                    </ReportPeriodOptionGroup>

                    <ReportPeriodOptionGroup title="月份" description="再定位周报所在月份">
                      <div className="monthly-report-period-grid monthly-report-period-grid--months">
                        {monthOptions.map((option) => (
                          <button
                            key={`${selectedYear}-${option.month}`}
                            type="button"
                            className={selectedMonth === option.month ? "is-active" : ""}
                            disabled={option.disabled}
                            onClick={() => handleMonthSelect(option)}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </ReportPeriodOptionGroup>
                  </section>

                  <ReportPeriodOptionGroup title="具体周" description="选择周一锚点后点击生成周报">
                    <div className="monthly-report-period-grid monthly-report-period-grid--weeks monthly-report-week-grid">
                      {weekOptions.map((option) => (
                        <button
                          key={option.baseTime}
                          type="button"
                          className={option.baseTime === draftPeriod.baseTime ? "is-active" : ""}
                          disabled={option.disabled}
                          onClick={() => handleWeekSelect(option)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </ReportPeriodOptionGroup>
                </>
              ) : (
                <>
                  <ReportPeriodOptionGroup title="年份" description={buildYearPickerDescription(activePeriodReportMode)}>
                    <div className="monthly-report-period-grid monthly-report-period-grid--years">
                      {yearOptions.map((year) => (
                        <button
                          key={year}
                          type="button"
                          className={selectedYear === year ? "is-active" : ""}
                          onClick={() => handleYearSelect(year)}
                        >
                          {year} 年
                        </button>
                      ))}
                    </div>
                  </ReportPeriodOptionGroup>

              {activePeriodReportMode === "monthly" ? (
                <ReportPeriodOptionGroup
                  title="具体月份"
                  description="选择月份后点击生成报告预览"
                >
                  <div className="monthly-report-period-grid monthly-report-period-grid--months">
                    {monthOptions.map((option) => (
                      <button
                        key={`${selectedYear}-${option.month}`}
                        type="button"
                        className={selectedMonth === option.month ? "is-active" : ""}
                        disabled={option.disabled}
                        onClick={() => handleMonthSelect(option)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </ReportPeriodOptionGroup>
              ) : null}
                </>
              )}
            </div>
            )}
          </section>
        </div>
        ) : null}

        {isPreviewStep && !isLifetimeReportMode ? (
          <div className="monthly-report-dialog-toolbar is-preview-step">
            <div className="monthly-report-preview-tabs" role="tablist" aria-label="阅读报告预览类型">
              {previewOptions.map(({ mode, label }, index) => (
                <button
                  key={mode}
                  id={`${dialogId}-${mode}-tab`}
                  className={previewMode === mode ? "is-active" : ""}
                  type="button"
                  role="tab"
                  aria-selected={previewMode === mode}
                  aria-controls={`${dialogId}-preview`}
                  tabIndex={previewMode === mode ? 0 : -1}
                  onClick={() => setPreviewMode(mode)}
                  onKeyDown={(event) => handlePreviewTabKeyDown(event, index)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {isPreviewStep ? (
          <div
            ref={previewShellRef}
            className={
              isLifetimeReportMode
                ? "monthly-report-poster-preview-shell is-wide lifetime-reading-report-preview-shell"
                : `monthly-report-poster-preview-shell is-${previewMode}`
            }
            id={`${dialogId}-preview`}
            style={previewShellStyle}
            tabIndex={0}
            role={isLifetimeReportMode ? "region" : "tabpanel"}
            aria-label={isLifetimeReportMode ? "报告图片预览" : undefined}
            aria-labelledby={isLifetimeReportMode ? undefined : `${dialogId}-${previewMode}-tab`}
            aria-busy={isDataLoading}
          >
            {!canPreview ? (
              <section className="monthly-report-preview-empty" aria-label="阅读报告不可用">
                {isDataLoading ? (
                  <Loader2 aria-hidden="true" size={24} className="spin" />
                ) : (
                  <CalendarDays aria-hidden="true" size={24} />
                )}
                <strong>
                  {isDataLoading
                    ? isLifetimeReportMode
                      ? "正在读取总计统计"
                      : "正在读取报告数据"
                    : isLifetimeReportMode
                      ? "暂时不能生成全部历史报告图片"
                      : "暂时不能生成这一期报告"}
                </strong>
                <p>
                  {isDataLoading
                    ? isLifetimeReportMode
                      ? "正在从本地统计缓存读取全部历史数据，完成后会自动刷新预览。"
                      : "正在从本地统计缓存读取目标周期，完成后会自动刷新预览。"
                    : reportUnavailableReason ??
                      (isLifetimeReportMode
                        ? "请先同步总计统计，或等长期阅读数据积累后再生成。"
                        : "请选择一个已经同步且有阅读记录的周、月或年。")}
                </p>
              </section>
            ) : isLifetimeReportMode ? (
              <div className="monthly-report-wide-scale-frame">
                <LifetimeReadingReportWide data={lifetimeData!} />
              </div>
            ) : previewMode === "poster" ? (
              <div className="monthly-report-poster-scale-frame">
                <PeriodReportPoster data={data!} />
              </div>
            ) : previewMode === "cards" ? (
              <PeriodReportCardSet
                activeIndex={storyPageIndex}
                data={data!}
                onActiveIndexChange={setStoryPageIndex}
              />
            ) : (
              <div className="monthly-report-wide-scale-frame">
                <PeriodReportWidePrototype data={data!} />
              </div>
            )}
          </div>
        ) : null}

        <div className="reading-route-dialog-footer monthly-report-poster-dialog-actions">
          <span className="monthly-report-delivery-status" role="status">
            {busyMessage ? <Loader2 aria-hidden="true" size={16} className="spin" /> : null}
            {busyMessage}
          </span>
          {isTypeStep ? (
            <button className="secondary-action" type="button" onClick={() => goToStep("time")}>
              <CalendarDays aria-hidden="true" size={18} />
              {isLifetimeReportMode
                ? "下一步：确认长期范围"
                : `下一步：选择${activeReportOption?.label ?? "报告"}时间`}
            </button>
          ) : isTimeStep ? (
            <>
              <button className="sync-button" type="button" onClick={() => goToStep("type")}>
                重新选择类型
              </button>
              <button
                className="secondary-action"
                type="button"
                onClick={handleGenerateReport}
              >
                <CalendarDays aria-hidden="true" size={18} />
                {isLifetimeReportMode ? "生成全部历史报告预览" : "生成报告预览"}
              </button>
            </>
          ) : null}
          {isPreviewStep ? (
            <button className="sync-button" type="button" onClick={() => goToStep("time")} disabled={isCloseLocked}>
              {isLifetimeReportMode ? "重新确认范围" : "重新选择时间"}
            </button>
          ) : null}
          {shouldShowShareButton ? (
            <button className={isCardsMode ? "sync-button" : "secondary-action"} type="button" onClick={handleShareReport} disabled={!canSharePreview}>
              {isCardsMode ? null : <Share2 aria-hidden="true" size={18} />}
              {isCardsMode ? "分享当前页" : "分享"}
            </button>
          ) : null}
          {isPreviewStep && !canPreview ? (
            <button
              className="secondary-action"
              type="button"
              onClick={onSyncReportPeriod}
              disabled={!canSyncReportPeriod}
            >
              <RefreshCw aria-hidden="true" size={18} />
              {isLifetimeReportMode ? "同步总计统计" : "同步目标周期"}
            </button>
          ) : isPreviewStep && isLifetimeReportMode ? (
            <button
              className="secondary-action"
              type="button"
              onClick={onDownloadLifetime}
              disabled={!canDownload}
            >
              <Download aria-hidden="true" size={18} />
              {`${previewPrimaryVerb}横版 PNG`}
            </button>
          ) : isPreviewStep && isCardsMode ? (
            <>
              <button
                className="sync-button"
                type="button"
                onClick={() => onDownload("cards-current", storyPageIndex)}
                disabled={!canDownload}
              >
                {`${previewPrimaryVerb}当前页`}
              </button>
              <button
                className="secondary-action"
                type="button"
                onClick={() => onDownload("cards-all")}
                disabled={!canDownload}
              >
                {`${previewPrimaryVerb}全部 ${MONTHLY_REPORT_STORY_PAGES.length} 张 PNG`}
              </button>
            </>
          ) : isPreviewStep ? (
            <button
              className="secondary-action"
              type="button"
              onClick={() => onDownload(previewMode === "wide" ? "wide" : "poster")}
              disabled={!canDownload}
            >
              <Download aria-hidden="true" size={18} />
              {previewMode === "wide" ? `${previewPrimaryVerb}横版 PNG` : `${previewPrimaryVerb} PNG`}
            </button>
          ) : null}
        </div>
    </AppDialog>
  );

  function handleClose() {
    if (!isCloseLocked) {
      onClose();
    }
  }

  function goToStep(step: ReportGenerationDialogStep) {
    closeButtonRef.current?.focus({ preventScroll: true });
    setDialogStep(step);
  }

  function handlePreviewTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = previewOptions.length;
    const nextIndex = event.key === "ArrowRight" ? (index + 1) % count
      : event.key === "ArrowLeft" ? (index + count - 1) % count
        : event.key === "Home" ? 0
          : event.key === "End" ? count - 1 : undefined;
    if (nextIndex === undefined) {
      return;
    }

    event.preventDefault();
    const nextMode = previewOptions[nextIndex].mode;
    setPreviewMode(nextMode);
    document.getElementById(`${dialogId}-${nextMode}-tab`)?.focus();
  }

  function handleDraftPeriodChange(period: ReadingStatsPeriod) {
    setDraftPeriod(period);
    setStoryPageIndex(0);
  }

  function handleYearSelect(year: number) {
    setSelectedYear(year);

    const selection = buildReportGenerationPeriodSelection({
      mode: activePeriodReportMode,
      preferredWeekBaseTime: draftPeriod.baseTime,
      selectedMonth,
      selectedYear: year
    });
    setSelectedMonth(selection.selectedMonth);
    handleDraftPeriodChange(selection.period);
  }

  function handleReportModeSelect(mode: ReadingStatsMode) {
    if (mode === "overall") {
      const selection = buildReportGenerationPeriodSelection({
        mode,
        preferredWeekBaseTime: draftPeriod.baseTime,
        selectedMonth,
        selectedYear
      });
      handleDraftPeriodChange(selection.period);
      return;
    }

    setPreviewMode("poster");

    const selection = buildReportGenerationPeriodSelection({
      mode,
      preferredWeekBaseTime: draftPeriod.baseTime,
      selectedMonth,
      selectedYear
    });
    setSelectedMonth(selection.selectedMonth);
    handleDraftPeriodChange(selection.period);
  }

  function handleGenerateReport() {
    onGenerateReport(draftPeriod);
    goToStep("preview");
  }

  function handleShareReport() {
    if (isLifetimeReportMode) {
      onShareLifetime?.();
      return;
    }

    if (!onShare) {
      return;
    }

    if (isCardsMode) {
      onShare("cards-current", storyPageIndex);
      return;
    }

    onShare(previewMode === "wide" ? "wide" : "poster");
  }

  function handleMonthSelect(option: ReadingStatsJumpMonthOption) {
    setSelectedMonth(option.month);
    const selection = buildReportGenerationPeriodSelection({
      mode: activePeriodReportMode,
      preferredWeekBaseTime: draftPeriod.baseTime,
      selectedMonth: option.month,
      selectedYear
    });
    handleDraftPeriodChange(selection.period);
  }

  function handleWeekSelect(option: ReadingStatsJumpWeekOption) {
    const selection = buildReportGenerationPeriodSelection({
      mode: "weekly",
      preferredWeekBaseTime: option.baseTime,
      selectedMonth,
      selectedYear
    });
    handleDraftPeriodChange(selection.period);
  }
}

function ReportPeriodOptionGroup({
  children,
  description,
  title
}: {
  children: ReactNode;
  description: string;
  title: string;
}) {
  return (
    <section className="monthly-report-period-option-group">
      <div>
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      {children}
    </section>
  );
}

function buildYearPickerDescription(mode: ReportGenerationPeriodMode): string {
  if (mode === "annually") {
    return "选择年份后点击生成年报";
  }

  if (mode === "monthly") {
    return "先选择年份，再选择月份";
  }

  return "先选年份和月份，再点具体周";
}

function buildReportKindHint(mode: ReadingStatsMode): string {
  if (mode === "weekly") {
    return "适合复盘某一周的阅读节奏";
  }

  if (mode === "overall") {
    return "适合回看长期成果、峰值年份和稳定偏好";
  }

  if (mode === "annually") {
    return "适合总结全年结构和峰值";
  }

  return "适合生成可分享的月度报告";
}
