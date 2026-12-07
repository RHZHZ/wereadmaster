import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReadingStats } from "../../../lib/types";
import { buildReadingStatsPeriod } from "../../../pages/reading-stats-period";
import { buildLifetimeReadingReportData } from "../lifetime-reading-report";
import { buildPeriodReportData } from "../period-report";
import { ReportGenerationWizardDialog } from "./ReportGenerationWizardDialog";

const renderState = vi.hoisted(() => ({ step: "type", mode: "poster" }));
const monthlyPeriod = buildReadingStatsPeriod("monthly");
const stats: ReadingStats = {
  ...monthlyPeriod,
  readDays: 1,
  totalReadTimeSeconds: 3600,
  dayAverageReadTimeSeconds: 3600,
  compare: 0,
  buckets: [],
  longestItems: [],
  categories: []
};

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    // 静态渲染无法点击换步；只替换向导步骤与模板的初始状态。
    useState: (initialState: unknown) => react.useState(
      initialState === "type" ? renderState.step : initialState === "poster" ? renderState.mode : initialState
    )
  };
});

afterEach(() => vi.unstubAllGlobals());

function renderWizard(
  overrides: Partial<ComponentProps<typeof ReportGenerationWizardDialog>> = {},
  step: "type" | "time" | "preview" = "type",
  mode: "poster" | "cards" = "poster"
) {
  renderState.step = step;
  renderState.mode = mode;
  try {
    return renderToStaticMarkup(
      <ReportGenerationWizardDialog
        cache={{}}
        isDownloading={false}
        open
        reportPeriod={monthlyPeriod}
        onClose={() => undefined}
        onDownload={() => undefined}
        onDownloadLifetime={() => undefined}
        onGenerateReport={() => undefined}
        onSyncReportPeriod={() => undefined}
        {...overrides}
      />
    );
  } finally {
    renderState.step = "type";
    renderState.mode = "poster";
  }
}

const closeButton = /<button\b[^>]*aria-label="关闭阅读报告预览"[^>]*>/;

describe("ReportGenerationWizardDialog", () => {
  it("starts from an isolated report type selection step", () => {
    const markup = renderWizard();

    expect(markup).toContain("1 选择类型");
    expect(markup).toContain("周报");
    expect(markup).toContain("月报");
    expect(markup).toContain("年报");
    expect(markup).toContain("总计复盘");
    expect(markup).not.toContain("具体月份");
    expect(markup).not.toContain("具体周");
    expect(markup).not.toContain("竖版海报");
    expect(markup).not.toContain("monthly-report-poster-preview-shell");
    expect(markup).not.toContain("暂时不能生成这一期报告");
  });

  it.each(["type", "time", "preview"] as const)("keeps exactly one close button in the %s step heading", (step) => {
    const markup = renderWizard({}, step);
    const titleId = markup.match(/<h3 id="([^"]+)">阅读报告生成<\/h3>/)?.[1];
    const heading = markup.match(/<header\b[^>]*>(.*?)<\/header>/)?.[1];
    const footer = markup.split("monthly-report-poster-dialog-actions")[1];

    expect(titleId).toBeTruthy();
    expect(markup).toContain(`role="dialog" aria-modal="true" aria-labelledby="${titleId}"`);
    expect(heading).toMatch(closeButton);
    expect(markup.match(/aria-label="关闭阅读报告预览"/g)).toHaveLength(1);
    expect(footer).toBeDefined();
    expect(footer).not.toContain("关闭");
  });

  it("keeps closing available during ordinary data loading", () => {
    const markup = renderWizard({ isDataLoading: true }, "preview");
    const button = markup.match(closeButton)?.[0];

    expect(button).toBeDefined();
    expect(button).not.toContain("aria-disabled");
  });

  it.each([
    [{ isDownloading: true }, "正在生成图片"],
    [{ isSyncingReportPeriod: true }, "正在同步报告数据"]
  ] as const)("keeps the close control focusable but unavailable while busy (%o)", (overrides, status) => {
    const markup = renderWizard(overrides, "preview");
    const button = markup.match(closeButton)?.[0];

    expect(button).toContain('aria-disabled="true"');
    expect(button).not.toMatch(/\sdisabled(?:=|\s|>)/);
    expect(markup.match(/role="status"/g)).toHaveLength(1);
    expect(markup).toMatch(new RegExp(`role="status"[^>]*>.*${status}</span>`));
  });

  it("keeps lifetime review as a selectable report kind instead of a separate dialog branch", () => {
    const markup = renderWizard({ reportPeriod: buildReadingStatsPeriod("overall") });

    expect(markup).toContain("总计复盘");
    expect(markup).toContain("长期阅读成果整理");
    expect(markup).toContain("下一步：确认长期范围");
    expect(markup).not.toContain("当前选择：");
  });

  it("shows lifetime previews as a fixed widescreen report without template tabs", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const reportPeriod = buildReadingStatsPeriod("overall");
    const lifetimeData = buildLifetimeReadingReportData({ ...stats, ...reportPeriod });
    const markup = renderWizard({ reportPeriod, lifetimeData }, "preview");

    expect(markup).toContain("全部历史 · 16:9 横版报告");
    expect(markup).toContain("导出横版 PNG");
    expect(markup).toContain("monthly-report-poster-preview-shell is-wide lifetime-reading-report-preview-shell");
    expect(markup).toContain('role="region" aria-label="报告图片预览"');
    expect(markup).not.toContain('role="tablist"');
    expect(markup).not.toContain("阅读报告生成步骤");
  });

  it("keeps all three template tabs for a period report", () => {
    const markup = renderWizard({}, "preview");

    expect(markup).toContain('role="tablist" aria-label="阅读报告预览类型"');
    expect(markup).toContain('role="tab" aria-selected="true"');
    expect(markup).toContain('role="tabpanel"');
    expect(markup).toContain("竖版海报");
    expect(markup).toContain("轮播报告");
    expect(markup).toContain("16:9 报告");
  });

  it("distinguishes individual and batch PNG export and only shares the current card", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    vi.stubGlobal("navigator", { userAgent: "Android" });
    const data = buildPeriodReportData(stats, monthlyPeriod);
    const markup = renderWizard({ data, onShare: () => undefined }, "preview", "cards");
    const footer = markup.split("monthly-report-poster-dialog-actions")[1];

    expect(footer).toContain(">导出当前页</button>");
    expect(footer).toContain(">导出全部 6 张 PNG</button>");
    expect(footer).toContain(">分享当前页</button>");
    expect(footer).not.toContain("分享全部");
  });
});
