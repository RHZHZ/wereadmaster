import type { ReactNode } from "react";
import { Loader2, RefreshCw } from "lucide-react";

type StatsPageHeaderProps = {
  mobileNavigation?: ReactNode;
  hasStatsData: boolean;
  showSync: boolean;
  isReportEnabled: boolean;
  isSyncing: boolean;
  reportActionLabel: string;
  reportDisabledReason?: string;
  onOpenReport: () => void;
  onOpenReview: () => void;
  onSync: () => void;
};

export function StatsPageHeader({
  mobileNavigation,
  hasStatsData,
  showSync,
  isReportEnabled,
  isSyncing,
  reportActionLabel,
  reportDisabledReason,
  onOpenReport,
  onOpenReview,
  onSync
}: StatsPageHeaderProps) {
  return (
    <header className="stats-page-header browse-page-header">
      <div className="browse-page-heading">
        {mobileNavigation}
        <h2 id="reading-stats-title">阅读统计</h2>
      </div>
      <div className="stats-page-actions">
        {showSync ? (
          <button className="secondary-action stats-sync-action" type="button" onClick={onSync} disabled={isSyncing}>
            {isSyncing ? (
              <Loader2 aria-hidden="true" size={18} className="spin" />
            ) : (
              <RefreshCw aria-hidden="true" size={18} />
            )}
            {isSyncing ? "同步中" : "同步统计"}
          </button>
        ) : null}
        <button className="secondary-action" type="button" onClick={onOpenReview} disabled={!hasStatsData}>
          查看完整复盘
        </button>
        {isReportEnabled ? (
          <button
            className="secondary-action"
            type="button"
            data-testid="generate-report-image"
            onClick={onOpenReport}
            disabled={!hasStatsData}
            aria-describedby={!hasStatsData && reportDisabledReason ? "stats-report-availability" : undefined}
          >
            {reportActionLabel}
          </button>
        ) : null}
      </div>
      {isReportEnabled && !hasStatsData && reportDisabledReason ? (
        <small id="stats-report-availability" className="stats-report-availability">{reportDisabledReason}</small>
      ) : null}
    </header>
  );
}
