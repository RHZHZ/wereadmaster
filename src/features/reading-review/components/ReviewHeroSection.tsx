import type { ReactNode } from "react";
import { Database, Download, Loader2, RefreshCw, Share2 } from "lucide-react";
import type { ReviewStatus } from "../review-page-helpers";

type ReviewHeroSectionProps = {
  mobileNavigation?: ReactNode;
  canGenerate: boolean;
  exportDisabled: boolean;
  hasReview: boolean;
  isLoadingReviewCache: boolean;
  isSyncing: boolean;
  showSync: boolean;
  status: ReviewStatus;
  statusMeta: { label: string; tone: "warning" | "neutral" | "success" };
  reportActionLabel: string;
  reportDisabled: boolean;
  reportDisabledReason?: string;
  onExport: () => void;
  onGenerate: () => void;
  onOpenReport: () => void;
  onSyncStats: () => void;
};

export function ReviewHeroSection({
  mobileNavigation,
  canGenerate,
  exportDisabled,
  hasReview,
  isLoadingReviewCache,
  isSyncing,
  showSync,
  status,
  statusMeta,
  reportActionLabel,
  reportDisabled,
  reportDisabledReason,
  onExport,
  onGenerate,
  onOpenReport,
  onSyncStats
}: ReviewHeroSectionProps) {
  const isBusy = status === "generating" || isLoadingReviewCache;
  const generateLabel = status === "generating"
    ? "生成中"
    : isLoadingReviewCache
      ? "读取缓存中"
      : hasReview ? "重新生成" : "生成复盘";

  return (
    <header className="review-page-header browse-page-header">
      <div className="browse-page-heading">
        {mobileNavigation}
        <h2 id="reading-report-title">阅读报告</h2>
      </div>
      <div className="review-page-actions" role="group" aria-label="阅读复盘操作">
        <button
          className={`review-action-button review-action-button--${hasReview ? "secondary" : "primary"}`}
          type="button"
          onClick={onGenerate}
          disabled={!canGenerate || isBusy}
        >
          {isBusy ? <Loader2 aria-hidden="true" size={18} className="spin" /> : hasReview
            ? <RefreshCw aria-hidden="true" size={18} /> : <Database aria-hidden="true" size={18} />}
          {generateLabel}
        </button>
        <button
          className={`review-action-button review-action-button--${hasReview ? "primary" : "secondary"}`}
          type="button"
          onClick={onOpenReport}
          disabled={reportDisabled}
          aria-describedby={reportDisabledReason ? "review-report-availability" : undefined}
        >
          <Share2 aria-hidden="true" size={18} />
          {reportActionLabel}
        </button>
        <button className="review-action-button review-action-button--secondary" type="button" onClick={onExport} disabled={exportDisabled}>
          <Download aria-hidden="true" size={18} />
          导出报告
        </button>
        {showSync ? (
          <button className="review-action-button review-action-button--ghost" type="button" onClick={onSyncStats} disabled={isSyncing}>
            {isSyncing ? <Loader2 aria-hidden="true" size={16} className="spin" /> : <RefreshCw aria-hidden="true" size={16} />}
            {isSyncing ? "同步中" : "同步统计"}
          </button>
        ) : null}
      </div>
      <div className="review-page-status" role="status">
        <span className={`ai-summary-badge ai-summary-badge--${statusMeta.tone}`}>{statusMeta.label}</span>
        {reportDisabledReason ? <small id="review-report-availability">{reportDisabledReason}</small> : null}
      </div>
    </header>
  );
}
