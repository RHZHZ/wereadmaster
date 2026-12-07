import { expect, test, type Locator, type Page } from "@playwright/test";
import { auditVisualScroll, type VisualScrollAuditResult } from "./visual-scroll-helpers";

type MockTauriOptions = {
  availableAppUpdate?: boolean;
  hasCredential?: boolean;
  hasImaCredential?: boolean;
  hasAiCredential?: boolean;
  longNoteCardContent?: boolean;
  longBulkExportList?: boolean;
  longBookDetailChapters?: boolean;
  manyBookReviewSummaries?: boolean;
  bookReviewExportFailure?: boolean;
  bookReviewPairFailure?: boolean;
  bookReviewExportDelayMs?: number;
  bulkExportFailure?: boolean;
  bulkExportCommandFailure?: boolean;
  failBulkExportPreflightOnce?: boolean;
  emptyData?: boolean;
  cachedBookDecision?: boolean;
  staleBookDecision?: boolean;
  internalBookDecisionActions?: boolean;
  manyCandidateBooks?: boolean;
  manyStatsItems?: boolean;
  duplicateDashboardActions?: boolean;
  emptyCandidateStates?: boolean;
  emptyReviewSignals?: boolean;
  noRecentReadingEntries?: boolean;
  failReadingStatsSync?: boolean;
  missingReadingReviewCache?: boolean;
  failShelfSyncOnce?: boolean;
  recentProgressPartialFailure?: boolean;
  longStatsAction?: boolean;
  manyReadingAssistantThreads?: boolean;
  bookNotesMode?: "ready" | "delayed" | "empty" | "failOnce" | "manyChapters";
  notebookLayoutFixture?: boolean;
  publicReviewsMode?: "pagination";
  noteSynthesisMode?: "lifecycle";
  noteSynthesisPreviewFailure?: boolean;
  noteSyncCoverageMode?: "ready" | "fail";
  noteSyncMode?: "completed" | "cancelled";
  embeddingIndexMode?: "lifecycle";
  notionProvisioningMode?: "none" | "partial" | "recoveryRequired" | "unknown";
  notionCoverBackfillMode?: "ready" | "blocked" | "cancel";
  notionAnalysisNetworkError?: boolean;
  t7SelectorStates?: boolean;
};

const E2E_PORT = process.env.PLAYWRIGHT_E2E_PORT ?? "41731";
const E2E_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;
const nowSeconds = 1_725_955_200;

test.describe("个人阅读管理应用 smoke", () => {
  test("首次启动展示设置引导且不暴露密钥", async ({ page }) => {
    await installTauriMock(page, { hasCredential: false });
    await page.goto("/");

    await expect(page.getByLabel("应用窗口控制").getByText("WxReadMaster")).toBeVisible();
    await expect(page.getByLabel("应用窗口控制")).toBeVisible();
    await expect(page.getByLabel("拖动窗口")).toBeVisible();
    await expect(page.getByRole("button", { name: "最小化窗口" })).toBeVisible();
    await expect(page.getByRole("button", { name: "最大化或还原窗口" })).toBeVisible();
    await expect(page.getByRole("button", { name: "关闭窗口" })).toBeVisible();
    const onboarding = page.locator(".hero-panel.paper-study-hero");
    await expect(onboarding).toContainText("先在设置里保存 API Key");
    await expect(onboarding.getByRole("button", { name: "连接微信读书" })).toBeVisible();
    await expect(onboarding.getByRole("button")).toHaveCount(1);
    await expect(page.getByText("API Key 会保存到本机安全存储", { exact: false })).toBeVisible();
    await expect(page.getByText("sk-e2e-secret")).toHaveCount(0);
    await expect(page.getByLabel("总览快捷入口")).toHaveCount(0);
    await expect(page.getByLabel("今日阅读工作台")).toHaveCount(0);
    await expect(page.locator(".dashboard-status-strip")).toHaveCount(0);
    await expect(page.getByLabel("本地阅读队列")).toBeVisible();

    await openPrimaryNav(page, "设置");
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "未保存凭据" })).toBeVisible();
    await expect(page.getByPlaceholder("粘贴 wrk-...，保存后不会再显示")).toBeVisible();
    await openSettingsCategory(page, "AI 设置");
    const aiProviderSettings = page.getByRole("region", { name: "AI 设置", exact: true });
    await expect(aiProviderSettings.getByRole("heading", { name: "未配置 AI Provider" })).toBeVisible();
    await expect(aiProviderSettings.getByPlaceholder("https://api.openai.com/v1")).toBeVisible();
    await expect(page.getByText("sk-e2e-ai-secret")).toHaveCount(0);
  });

  test("语义索引要求独立授权并完成构建与本机清理", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      hasAiCredential: true,
      embeddingIndexMode: "lifecycle"
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "AI 设置");

    const semanticIndex = page.getByRole("region", { name: "语义索引", exact: true });
    await expect(semanticIndex).toContainText("聊天 AI 的 Key 和授权不会被复用");
    await expect(semanticIndex.getByRole("button", { name: "开始构建" })).toBeDisabled();

    await semanticIndex.getByLabel("新的 Embedding API Key").fill("sk-e2e-embedding-secret");
    const remoteConsent = semanticIndex.getByLabel("允许发送笔记正文生成向量");
    await remoteConsent.click();
    const consentDialog = page.getByRole("dialog", { name: "允许远程生成语义向量？" });
    await expect(consentDialog).toContainText("本机笔记正文分批发送");
    await consentDialog.getByRole("button", { name: "确认授权" }).click();
    await expect(remoteConsent).toBeChecked();

    await semanticIndex.getByRole("button", { name: "保存语义索引设置" }).click();
    await expect(
      page.getByLabel("通知").getByText("语义索引设置和独立 Key 已保存到本机安全存储。")
    ).toBeVisible();
    await expect(semanticIndex.getByLabel("新的 Embedding API Key")).toHaveValue("");
    await expect(semanticIndex.getByPlaceholder("已保存，留空则不更改")).toBeVisible();
    await expect(page.getByText("sk-e2e-embedding-secret")).toHaveCount(0);

    await semanticIndex.getByRole("button", { name: "测试 Embedding 连接" }).click();
    await expect(
      page.getByLabel("通知").getByText("Embedding Provider 连通性测试通过，模型维度为 1536。")
    ).toBeVisible();

    await semanticIndex.getByRole("button", { name: "开始构建" }).click();
    await expect(semanticIndex).toContainText("构建完成");
    await expect(semanticIndex).toContainText("24 / 24");
    await expect(semanticIndex).toContainText("text-embedding-3-small");
    await expect(semanticIndex.getByLabel("语义索引构建进度")).toHaveAttribute("value", "100");
    await expect(
      page.getByLabel("通知").getByText("语义索引构建完成。普通笔记查询将自动使用混合检索。")
    ).toBeVisible();

    await semanticIndex.getByRole("button", { name: "清除语义索引" }).click();
    const clearDialog = page.getByRole("dialog", { name: "确认清除本机语义索引？" });
    await expect(clearDialog).toContainText("不会删除原始笔记");
    await clearDialog.getByRole("button", { name: "确认清除" }).click();
    await expect(semanticIndex).toContainText("尚未构建");
    await expect(page.getByLabel("通知").getByText("本机语义向量和索引任务记录已清除，原始笔记不受影响。")).toBeVisible();

    await semanticIndex.getByRole("button", { name: "移除 Embedding Key" }).click();
    await page.getByRole("dialog", { name: "确认移除 Embedding API Key？" })
      .getByRole("button", { name: "确认移除" })
      .click();
    await expect(
      page.getByLabel("通知").getByText("已移除独立的 Embedding API Key，现有本地向量不会自动删除。")
    ).toBeVisible();

    await expect(await getInvokeCount(page, "save_embedding_settings")).toBe(2);
    await expect(await getInvokeCount(page, "test_embedding_connection")).toBe(1);
    await expect(await getInvokeCount(page, "start_embedding_index")).toBe(1);
    await expect(await getInvokeCount(page, "clear_embedding_index")).toBe(1);
    await expect(await getInvokeCount(page, "remove_embedding_credential")).toBe(1);
  });

  test("Notion 数据库连接主路径检查字段并保存 property ID 映射", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const notionSettings = page.getByLabel("Notion 导出设置");
    await expect(notionSettings).toContainText("连接已有数据库");
    await expect(notionSettings).toContainText("标准阅读成果库");
    await expect(notionSettings).not.toContainText("Books Tracker");
    await expect(notionSettings).not.toContainText("创建基础工作台");

    await notionSettings
      .getByPlaceholder("粘贴 Notion 数据库链接或 32 位 ID")
      .fill("https://www.notion.so/workspace/0123456789abcdef0123456789abcdef");
    await notionSettings.getByRole("button", { name: "检查数据库" }).click();

    await expect(notionSettings.getByText("完整兼容")).toBeVisible();
    await expect(notionSettings).toContainText("阅读成果测试库");
    const mappingPanel = notionSettings.getByLabel("字段映射");
    await expect(mappingPanel).toContainText("按属性 ID 保存");

    const authorMapping = mappingPanel
      .locator(".notion-mapping-row")
      .filter({ has: page.getByText("作者", { exact: true }) })
      .locator("select");
    await expect(authorMapping.locator("option")).toHaveText([
      "不导出",
      "作者 · rich_text",
      "Book ID · rich_text"
    ]);
    await expect(authorMapping.locator("option", { hasText: "无关日期" })).toHaveCount(0);
    await authorMapping.selectOption("");

    const readingStatusMapping = mappingPanel
      .locator(".notion-mapping-row")
      .filter({ has: page.getByText("阅读状态", { exact: true }) })
      .locator("select");
    await expect(readingStatusMapping.locator("option")).toHaveText([
      "不导出",
      "阅读状态 · status"
    ]);

    const coverMapping = mappingPanel
      .locator(".notion-mapping-row")
      .filter({ has: page.getByText("封面", { exact: true }) })
      .locator("select");
    await expect(coverMapping.locator("option")).toHaveText([
      "不导出",
      "封面 · files"
    ]);

    await mappingPanel.getByRole("button", { name: "保存数据库连接" }).click();
    await expect(notionSettings.getByLabel("Notion 配置状态")).toContainText("数据库已连接");
    await expect(
      page.getByLabel("通知").getByText("Notion 数据库连接已保存，后续导出将按字段 ID 写入。")
    ).toBeVisible();

    expect(await getLastInvokeArgs(page, "analyze_notion_database")).toEqual({
      databaseId: "01234567-89ab-cdef-0123-456789abcdef"
    });
    const saveArgs = await getLastInvokeArgs(page, "save_notion_database_connection");
    expect(saveArgs.connection).toMatchObject({
      databaseId: "01234567-89ab-cdef-0123-456789abcdef",
      titlePropertyId: "title-property-id"
    });
    expect(saveArgs.connection.mappings).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ logicalField: "author" })])
    );
    expect(saveArgs.connection.mappings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          logicalField: "title",
          propertyId: "title-property-id",
          propertyType: "title"
        })
      ])
    );
  });

  test("Notion 数据库网络错误使用简洁 Toast 并隐藏底层 URL", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      notionAnalysisNetworkError: true
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const notionSettings = page.getByLabel("Notion 导出设置");
    await notionSettings
      .getByPlaceholder("粘贴 Notion 数据库链接或 32 位 ID")
      .fill("https://www.notion.so/workspace/0123456789abcdef0123456789abcdef");
    await notionSettings.getByRole("button", { name: "检查数据库" }).click();

    const toastViewport = page.getByLabel("通知", { exact: true });
    await expect(toastViewport).toContainText(
      "无法连接 Notion API，请检查网络、系统代理或 VPN 后重试。"
    );
    await expect(toastViewport).not.toContainText("api.notion.com/v1/databases");
  });

  test("Notion 封面回填预检通过后要求显式确认并展示结构化报告", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      notionCoverBackfillMode: "ready"
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const backfill = page.getByLabel("现有成果页封面回填");
    await expect(backfill).toContainText("只补空值，不覆盖人工内容");
    await backfill.getByRole("button", { name: "预检封面回填" }).click();

    await expect(backfill.getByText("预检通过")).toBeVisible();
    await expect(backfill).toContainText("可回填3");
    await expect(backfill).toContainText("缺本地封面1");
    await expect(backfill).toContainText("保留属性封面2");
    await expect(backfill).toContainText("保留页面封面2");
    await expect(backfill).toContainText("已有人工封面将保留");

    await backfill.getByRole("button", { name: "确认后开始回填" }).click();
    const confirmation = page.getByRole("dialog", {
      name: "确认回填现有 Notion 成果页封面？"
    });
    await expect(confirmation).toContainText("已有人工封面不会覆盖");
    await expect(confirmation).toContainText("不会创建、删除或归档成果页");
    await expect(confirmation).toContainText("已完成的修改无法自动回滚");
    expect(await getInvokeCount(page, "run_notion_cover_backfill")).toBe(0);

    await confirmation.getByRole("button", { name: "确认开始回填" }).click();

    await expect(backfill.getByText("回填报告")).toBeVisible();
    await expect(backfill).toContainText("更新 2 · 部分成功 1 · 保留 0 · 跳过 1 · 失败 0");
    expect(await getLastInvokeArgs(page, "run_notion_cover_backfill")).toEqual({
      request: {
        preflightId: "cover-preflight-e2e",
        databaseId: "01234567-89ab-cdef-0123-456789abcdef",
        schemaFingerprint: "notion-schema-e2e",
        coverPropertyAction: "reuse",
        confirm: true
      }
    });
    expect(await getInvokeCount(page, "create_notion_standard_outcomes_database")).toBe(0);
  });

  test("Notion 封面字段冲突时预检 fail-closed 且禁止运行", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      notionCoverBackfillMode: "blocked"
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const backfill = page.getByLabel("现有成果页封面回填");
    await backfill.getByRole("button", { name: "预检封面回填" }).click();

    await expect(backfill.getByText("预检未通过")).toBeVisible();
    await expect(backfill).toContainText("不是 Files & media 类型");
    await expect(backfill.getByRole("button", { name: "确认后开始回填" })).toBeDisabled();
    expect(await getInvokeCount(page, "run_notion_cover_backfill")).toBe(0);
  });

  test("Notion 封面回填可按 operation ID 取消并保留已完成修改", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      notionCoverBackfillMode: "cancel"
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const backfill = page.getByLabel("现有成果页封面回填");
    await backfill.getByRole("button", { name: "预检封面回填" }).click();
    await backfill.getByRole("button", { name: "确认后开始回填" }).click();
    await page
      .getByRole("dialog", { name: "确认回填现有 Notion 成果页封面？" })
      .getByRole("button", { name: "确认开始回填" })
      .click();

    await expect(backfill.getByText("正在处理：第二本书")).toBeVisible();
    await backfill.getByRole("button", { name: "取消回填" }).click();
    await expect(page.getByLabel("通知", { exact: true })).toContainText("已请求取消");
    await expect(backfill.getByText("回填已取消")).toBeVisible();
    await expect(backfill).toContainText("取消 3");
    await expect(backfill).toContainText("任务由用户取消");
    expect(await getLastInvokeArgs(page, "cancel_notion_cover_backfill")).toEqual({
      operationId: "cover-backfill-e2e"
    });
  });

  test("Notion 标准阅读成果库兜底创建后自动保存连接且移动端无横向溢出", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page, { hasCredential: true });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const notionSettings = page.getByLabel("Notion 导出设置");
    await notionSettings
      .getByPlaceholder("粘贴父页面链接或 ID")
      .fill("fedcba9876543210fedcba9876543210");
    await notionSettings.getByRole("button", { name: "创建标准阅读成果库" }).click();
    const createConfirmation = page.getByRole("dialog", {
      name: "创建并切换 Notion 导出目标？"
    });
    await expect(createConfirmation).toBeVisible();
    await createConfirmation.getByRole("button", { name: "创建并切换" }).click();

    await expect(notionSettings.getByText("数据库和 4 个推荐视图已就绪", { exact: true })).toBeVisible();
    const viewStatus = notionSettings.getByLabel("推荐视图初始化状态");
    await expect(viewStatus).toContainText("最近导入");
    await expect(viewStatus).toContainText("书籍笔记");
    await expect(viewStatus).toContainText("待复盘");
    await expect(viewStatus).toContainText("复盘与报告");
    await expect(notionSettings.getByLabel("Notion 配置状态")).toContainText("数据库已连接");
    await expect(
      page
        .getByLabel("通知")
        .getByText("标准阅读成果库已创建，4 个推荐视图已初始化。")
    ).toBeVisible();
    expect(await getLastInvokeArgs(page, "create_notion_standard_outcomes_database")).toEqual({
      parentPageId: "fedcba98-7654-3210-fedc-ba9876543210"
    });
    await expectNoHorizontalOverflow(page);
  });

  test("Notion 已创建数据库可在设置页重开后继续初始化且不会重复创建", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      notionProvisioningMode: "recoveryRequired"
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const notionSettings = page.getByLabel("Notion 导出设置");
    await expect(notionSettings.getByText("数据库已创建，需要继续初始化")).toBeVisible();
    await expect(notionSettings.getByRole("button", { name: "创建标准阅读成果库" })).toHaveCount(0);
    expect(await getInvokeCount(page, "create_notion_standard_outcomes_database")).toBe(0);

    await notionSettings.getByRole("button", { name: "继续初始化" }).click();

    await expect(notionSettings.getByText("数据库和 4 个推荐视图已就绪")).toBeVisible();
    await expect(notionSettings.getByLabel("推荐视图初始化状态")).toContainText("已复用");
    expect(await getInvokeCount(page, "continue_notion_standard_database_provisioning")).toBe(1);
    expect(await getInvokeCount(page, "create_notion_standard_outcomes_database")).toBe(0);
  });

  test("Notion 部分推荐视图可单独重试并且不会重复创建数据库", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      notionProvisioningMode: "partial"
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const notionSettings = page.getByLabel("Notion 导出设置");
    await expect(notionSettings.getByText("数据库已连接，推荐视图未全部就绪")).toBeVisible();
    await expect(notionSettings).toContainText("推荐视图已就绪 2/4");
    const viewStatus = notionSettings.getByLabel("推荐视图初始化状态");
    await expect(viewStatus).toContainText("配置冲突");
    await expect(viewStatus).toContainText("初始化失败");
    expect(await getInvokeCount(page, "create_notion_standard_outcomes_database")).toBe(0);

    await notionSettings.getByRole("button", { name: "重试缺失视图" }).click();

    await expect(notionSettings.getByText("数据库和 4 个推荐视图已就绪")).toBeVisible();
    await expect(viewStatus).toContainText("已复用");
    expect(await getInvokeCount(page, "continue_notion_standard_database_provisioning")).toBe(1);
    expect(await getInvokeCount(page, "create_notion_standard_outcomes_database")).toBe(0);
  });

  test("Notion 创建结果未知时要求人工确认后才允许重新创建", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      notionProvisioningMode: "unknown"
    });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "导出设置");

    const notionSettings = page.getByLabel("Notion 导出设置");
    await expect(notionSettings.getByText("创建结果尚未确认")).toBeVisible();
    await expect(notionSettings.getByRole("button", { name: "创建标准阅读成果库" })).toHaveCount(0);
    expect(await getInvokeCount(page, "create_notion_standard_outcomes_database")).toBe(0);

    await notionSettings.getByRole("button", { name: "我已确认未创建" }).click();
    const confirmation = page.getByRole("dialog", { name: "确认 Notion 中没有创建出数据库？" });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", { name: "确认未创建" }).click();

    await expect(notionSettings.getByText("创建结果尚未确认")).toHaveCount(0);
    await expect(notionSettings.getByRole("button", { name: "创建标准阅读成果库" })).toBeVisible();
    expect(await getLastInvokeArgs(page, "resolve_notion_standard_database_provisioning")).toEqual({
      provisioningId: "provisioning-unknown-e2e",
      resolution: "confirmNotCreated",
      confirm: true
    });
    expect(await getInvokeCount(page, "create_notion_standard_outcomes_database")).toBe(0);
  });

  test("桌面应用壳标题栏下侧边栏和内容区不被裁切", async ({ page }) => {
    await page.setViewportSize({ width: 1195, height: 908 });
    await installTauriMock(page, { hasCredential: false });
    await page.goto("/");

    await expect(page.getByLabel("应用窗口控制")).toBeVisible();
    await expect(page.getByText("API Key 和阅读数据只保存在本机。")).toBeVisible();

    const layout = await page.evaluate(() => {
      const frame = document.querySelector(".app-frame");
      const titlebar = document.querySelector(".app-titlebar");
      const sidebar = document.querySelector(".sidebar");
      const privacyNote = document.querySelector(".privacy-note");
      const workspace = document.querySelector(".workspace");

      if (
        !(frame instanceof HTMLElement) ||
        !(titlebar instanceof HTMLElement) ||
        !(sidebar instanceof HTMLElement) ||
        !(privacyNote instanceof HTMLElement) ||
        !(workspace instanceof HTMLElement)
      ) {
        throw new Error("应用壳布局元素缺失");
      }

      workspace.scrollTop = workspace.scrollHeight;

      return {
        frameBottom: Math.round(frame.getBoundingClientRect().bottom),
        titlebarBottom: Math.round(titlebar.getBoundingClientRect().bottom),
        sidebarTop: Math.round(sidebar.getBoundingClientRect().top),
        sidebarBottom: Math.round(sidebar.getBoundingClientRect().bottom),
        privacyBottom: Math.round(privacyNote.getBoundingClientRect().bottom),
        viewportHeight: window.innerHeight,
        workspaceOverflowY: window.getComputedStyle(workspace).overflowY,
        workspaceClientHeight: workspace.clientHeight,
        workspaceScrollHeight: workspace.scrollHeight,
        workspaceScrollTop: Math.round(workspace.scrollTop)
      };
    });

    expect(layout.frameBottom).toBe(layout.viewportHeight);
    expect(layout.sidebarTop).toBe(layout.titlebarBottom);
    expect(layout.sidebarBottom).toBeLessThanOrEqual(layout.viewportHeight);
    expect(layout.privacyBottom).toBeLessThanOrEqual(layout.viewportHeight);
    expect(layout.workspaceOverflowY).toBe("auto");
    if (layout.workspaceScrollHeight > layout.workspaceClientHeight) {
      expect(layout.workspaceScrollTop).toBeGreaterThan(0);
    } else {
      expect(layout.workspaceScrollTop).toBe(0);
    }
  });

  test("全局找书合并只读书目结果、保留快捷键边界并支持键盘打开", async ({ page }) => {
    await page.goto("/?local-reader-preview=1");

    const searchButton = page.getByRole("button", { name: "全局找书", exact: true });
    await expect(searchButton).toBeVisible();
    await searchButton.click();
    const dialog = page.getByRole("dialog", { name: "全局找书" });
    const input = dialog.getByRole("searchbox", { name: "书名或作者" });
    await expect(input).toBeFocused();
    await expect(dialog).toContainText("微信书架尚未载入");

    await input.fill("三体");
    const results = dialog.getByRole("list", { name: "找书结果" });
    await expect(results.getByRole("button", { name: /三体（全集）.*刘慈欣.*本地图书/ })).toBeVisible();
    expect(await getInvokeCount(page, "sync_shelf")).toBe(0);

    await input.fill("三体");
    await input.press("Enter");
    await expect(page.getByRole("region", { name: "本地阅读器", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "三体（全集）", exact: true })).toBeVisible();

    await openShelfSubNav(page, "本地书库");
    const localSearch = page.getByPlaceholder("搜索书名、作者或关键词");
    await localSearch.focus();
    await page.keyboard.press("Control+K");
    await expect(localSearch).toBeFocused();
    await expect(page.getByRole("dialog", { name: "全局找书" })).toHaveCount(0);
  });

  test("全局找书显示已载入微信书架结果并沿用书架详情导航", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true });
    await page.goto("/");

    const searchButton = page.getByRole("button", { name: "全局找书", exact: true });
    await expect(searchButton).toBeVisible();
    await searchButton.click();
    const dialog = page.getByRole("dialog", { name: "全局找书" });
    const input = dialog.getByRole("searchbox", { name: "书名或作者" });
    await expect(input).toBeFocused();
    await input.fill("三体");

    const result = dialog.getByRole("list", { name: "找书结果" })
      .getByRole("button", { name: /三体.*刘慈欣.*微信书架/ });
    await expect(result).toBeVisible();
    expect(await getInvokeCount(page, "sync_shelf")).toBe(0);
    await result.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "三体", exact: true })).toBeVisible();
    await expect(page.locator(".book-detail-page")).toBeVisible();
  });

  test("主导航抽屉限制键盘焦点并在关闭后恢复触发器", async ({ page }) => {
    await page.setViewportSize({ width: 980, height: 800 });
    await installTauriMock(page, { hasCredential: true });
    await page.goto("/");

    const trigger = page.getByRole("button", { name: "打开主导航", exact: true });
    const sidebar = page.locator(".sidebar");
    const closeButton = sidebar.getByRole("button", { name: "关闭主导航", exact: true });
    const settingsButton = sidebar.getByRole("button", { name: "设置", exact: true });
    await trigger.click();
    await expect(sidebar).toHaveAttribute("role", "dialog");
    await expect(sidebar).toHaveAttribute("aria-modal", "true");
    await expect(closeButton).toBeFocused();
    await expect(page.locator(".workspace")).toHaveJSProperty("inert", true);
    await expect(page.locator(".bottom-nav")).toHaveJSProperty("inert", true);
    await expect(page.locator(".app-titlebar")).toHaveJSProperty("inert", true);

    await page.keyboard.press("Shift+Tab");
    await expect(settingsButton).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(closeButton).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(sidebar.getByRole("button", { name: "全局找书", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(sidebar.getByRole("button", { name: "总览", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
    await expect(page.locator(".workspace")).toHaveJSProperty("inert", false);

    await trigger.click();
    await closeButton.click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.locator(".sidebar-scrim").click({ position: { x: 900, y: 200 } });
    await expect(trigger).toBeFocused();

    await trigger.click();
    await sidebar.getByRole("button", { name: "书架", exact: true }).click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await sidebar.getByRole("button", { name: "微信书架", exact: true }).click();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".bookshelf-toolbar")).toBeVisible();
    await expect(page.locator(".workspace")).toHaveJSProperty("inert", false);

    await trigger.click();
    await settingsButton.click();
    const settings = page.getByRole("dialog", { name: "设置", exact: true });
    await expect(settings).toBeVisible();
    await expect(settings).toHaveJSProperty("inert", false);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await closeSettingsDialog(page);
  });

  test("主导航在981和980边界切换时保留折叠偏好且无残留遮罩", async ({ page }) => {
    await page.setViewportSize({ width: 981, height: 800 });
    await installTauriMock(page, { hasCredential: true });
    await page.goto("/");
    const frame = page.locator(".app-frame");
    const trigger = page.getByRole("button", { name: "打开主导航", exact: true });
    await page.getByRole("button", { name: "折叠侧边栏", exact: true }).click();
    await expect(frame).toHaveClass(/sidebar-collapsed/);
    await expect(page.locator(".sidebar")).toHaveCSS("width", "86px");
    await expect(trigger).toBeHidden();

    await page.setViewportSize({ width: 980, height: 800 });
    await expect(trigger).toBeVisible();
    await trigger.click();
    await expect(page.locator(".mobile-sidebar-close")).toBeFocused();
    await expect(page.locator(".sidebar")).toHaveCSS("width", "320px");
    await page.setViewportSize({ width: 981, height: 800 });
    await expect(frame).not.toHaveClass(/mobile-sidebar-open/);
    await expect(page.locator(".workspace")).toHaveJSProperty("inert", false);
    await expect(page.locator(".sidebar")).toHaveCSS("width", "86px");
    await expect(page.locator(".sidebar-scrim")).toBeHidden();

    await page.setViewportSize({ width: 979, height: 800 });
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await page.reload();
    await expect(frame).toHaveClass(/sidebar-collapsed/);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await page.setViewportSize({ width: 981, height: 800 });
    await expect(page.getByRole("button", { name: "展开侧边栏", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("wxreadmaster.sidebarCollapsed"))).toBe("true");
  });

  test("系统主题运行中切换不重置字号密度和侧栏偏好", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await installTauriMock(page, { hasCredential: true });
    await page.addInitScript(() => {
      localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify({
        themeMode: "system", fontScale: "extraLarge", density: "compact",
        defaultStartPage: "dashboard", defaultNotesView: "cards", defaultStatsPeriod: "annually",
      }));
      localStorage.setItem("wxreadmaster.sidebarCollapsed", "true");
    });
    await page.goto("/");
    const frame = page.locator(".app-frame");
    await expect(frame).toHaveAttribute("data-effective-theme", "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(frame).toHaveAttribute("data-effective-theme", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(frame).toHaveAttribute("data-effective-theme", "light");
    await expect(frame).toHaveAttribute("data-theme", "system");
    await expect(frame).toHaveAttribute("data-font-scale", "extraLarge");
    await expect(frame).toHaveAttribute("data-density", "compact");
    await expect(frame).toHaveClass(/sidebar-collapsed/);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("wxreadmaster.userPreferences.v1") ?? "{}"));
    expect(stored).toMatchObject({
      themeMode: "system", fontScale: "extraLarge", density: "compact",
      defaultStartPage: "dashboard", defaultNotesView: "cards", defaultStatsPeriod: "annually",
    });
  });

  test("侧边栏和内容区滚动条默认隐藏并在交互时显现", async ({ page }) => {
    await page.setViewportSize({ width: 1195, height: 908 });
    await installTauriMock(page, { hasCredential: false });
    await page.goto("/");

    const readScrollbarOpacity = async (selector: string) =>
      page.locator(selector).evaluate((element) =>
        window.getComputedStyle(element).getPropertyValue("--scrollbar-thumb-opacity").trim()
      );

    await expect(page.locator(".workspace")).toBeVisible();
    await expect(page.locator(".sidebar")).toBeVisible();
    await expect(await readScrollbarOpacity(".sidebar")).toBe("0");
    await expect(await readScrollbarOpacity(".workspace")).toBe("0");

    await page.locator(".workspace").hover();
    await expect(await readScrollbarOpacity(".workspace")).toBe("1");

    await page.locator(".sidebar").getByRole("button", { name: "总览" }).focus();
    await expect(await readScrollbarOpacity(".sidebar")).toBe("1");
  });

  test("默认桌面窗口下总览洞察卡保持单行展示", async ({ page }) => {
    await page.setViewportSize({ width: 1360, height: 820 });
    await installTauriMock(page);
    await page.goto("/");

    await expect(page.getByLabel("下周期建议")).toContainText("保留固定深度阅读时段");
    await expect(page.locator(".dashboard-recommend-card")).toHaveCount(0);
    await expect(page.locator(".dashboard-insight-grid > article")).toHaveCount(2);

    const insightLayout = await page.evaluate(() => {
      const cards = [
        document.querySelector(".dashboard-profile-card"),
        document.querySelector(".dashboard-next-review-card")
      ];

      return cards.map((card) => {
        const rect = card?.getBoundingClientRect();
        return {
          top: Math.round(rect?.top ?? -1),
          height: Math.round(rect?.height ?? -1)
        };
      });
    });
    expect(new Set(insightLayout.map((card) => card.top)).size).toBe(1);
    expect(new Set(insightLayout.map((card) => card.height)).size).toBe(1);

    const profileEvidenceWhiteSpace = await page
      .locator(".dashboard-profile-dimension")
      .first()
      .evaluate((item) => window.getComputedStyle(item).whiteSpace);
    expect(profileEvidenceWhiteSpace).not.toBe("nowrap");
  });

  test("统计页作者分类和长读书目使用卡片内滚动", async ({ page }) => {
    await page.setViewportSize({ width: 1360, height: 820 });
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    await openPrimaryNav(page, "统计");

    await expect(page.getByLabel("作者偏好")).toContainText("刘慈欣");
    await expect(page.getByLabel("分类偏好")).toContainText("历史");
    await expect(page.getByLabel("长读书目")).toContainText("长读样本 12");

    const scrollState = await page.evaluate(() => {
      const readScrollState = (label: string) => {
        const list = document.querySelector(`[aria-label="${label}"] .stats-scroll-list`);
        if (!(list instanceof HTMLElement)) {
          return null;
        }

        const style = window.getComputedStyle(list);
        return {
          canScroll: list.scrollHeight > list.clientHeight,
          overflowY: style.overflowY
        };
      };

      return {
        authors: readScrollState("作者偏好"),
        categories: readScrollState("分类偏好"),
        longest: readScrollState("长读书目")
      };
    });

    expect(scrollState.authors).toEqual({ canScroll: true, overflowY: "auto" });
    expect(scrollState.categories).toEqual({ canScroll: true, overflowY: "auto" });
    expect(scrollState.longest).toEqual({ canScroll: true, overflowY: "auto" });

    const preferenceWidths = await page.evaluate(() => {
      const authorCard = document.querySelector('[aria-label="作者偏好"]');
      const categoryCard = document.querySelector('[aria-label="分类偏好"]');
      const layout = document.querySelector(".stats-layout");

      return {
        author: Math.round(authorCard?.getBoundingClientRect().width ?? 0),
        category: Math.round(categoryCard?.getBoundingClientRect().width ?? 0),
        layout: Math.round(layout?.getBoundingClientRect().width ?? 0)
      };
    });

    expect(preferenceWidths.author).toBeGreaterThanOrEqual(preferenceWidths.layout - 2);
    expect(preferenceWidths.category).toBeGreaterThanOrEqual(preferenceWidths.layout - 2);
  });

  for (const { width, theme, density, fontScale } of [
    { width: 1440, theme: "light", density: "comfortable", fontScale: "normal" },
    { width: 1024, theme: "dark", density: "compact", fontScale: "extraLarge" },
    { width: 390, theme: "light", density: "compact", fontScale: "extraLarge" },
    { width: 390, theme: "dark", density: "compact", fontScale: "extraLarge" },
  ]) {
    test(`P1 统计页样板 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await installTauriMock(page);
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, density, fontScale });
      await page.goto("/");
      await openPrimaryNav(page, "统计");
      const stats = page.getByRole("region", { name: "阅读统计" });
      await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["阅读统计"]);
      await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", theme);
      const anchor = stats.getByLabel("统计时间锚点");
      await expect(anchor.getByRole("heading")).toHaveText(/\d{4} 年 \d{1,2} 月$/);
      const tiles = stats.getByLabel("统计摘要").locator(".stats-tile");
      await expect(tiles).toHaveCount(4);
      await expect(tiles.last().locator("strong")).toBeInViewport();
      if (width >= 1024) {
        await expect(stats.getByRole("heading", { name: "按天阅读时间" })).toBeInViewport();
        await expect(stats.getByRole("heading", { name: "本周期最长阅读内容" })).toBeInViewport();
      }
      if (theme === "dark") {
        await expectDarkModeControlContrast(page, [
          { label: "统计同步", locator: stats.getByRole("button", { name: "同步统计" }) },
          { label: "查看完整复盘", locator: stats.getByRole("button", { name: "查看完整复盘" }) },
          { label: "报告图片入口", locator: stats.getByTestId("generate-report-image") },
          { label: "周期跳转", locator: anchor.getByRole("button", { name: "跳转" }) }
        ]);
      }
      const critical = stats.locator(".stats-page-actions button, .stats-period-toolbar button");
      const dimensions = await critical.evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect().height));
      expect(dimensions.length).toBeGreaterThanOrEqual(10);
      expect(Math.min(...dimensions)).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page);
      expect(await stats.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      if (width === 390) {
        const trigger = stats.locator(".mobile-sidebar-trigger");
        await trigger.click();
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await page.mouse.click(1, 1);
      }
      const screenshot = testInfo.outputPath(`stats-${width}-${theme}.png`);
      await page.screenshot({ path: screenshot, animations: "disabled" });
      await testInfo.attach("统计页首屏", { path: screenshot, contentType: "image/png" });
      const initialPeriod = await anchor.getByRole("heading").textContent();
      await anchor.getByRole("button", { name: "上一段" }).click();
      await expect(anchor.getByRole("heading")).not.toHaveText(initialPeriod!);
      await anchor.getByRole("button", { name: "下一段" }).click();
      await expect(anchor.getByRole("heading")).toHaveText(initialPeriod!);
    });
  }

  test("统计页总计模式表达长期阅读成果", async ({ page }, testInfo) => {
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    await openPrimaryNav(page, "统计");
    await page.getByRole("tab", { name: /总计/ }).click();

    await expect(page.getByRole("heading", { name: "长期阅读成果" })).toBeVisible();
    await expect(page.getByLabel("统计时间锚点").getByRole("heading")).toHaveText("全部历史");
    const years = page.getByLabel("统计下钻入口");
    await expect(years).toContainText("历史年份");
    await expect(page.getByTestId("generate-report-image")).toHaveText("生成全部历史报告");
    await expect(page.getByLabel("统计摘要")).toContainText("累计时长");
    await expect(page.getByLabel("统计摘要")).toContainText("长期阅读天数");
    await expect(page.getByLabel("统计摘要")).toContainText("代表方向");
    await expect(page.getByLabel("统计摘要")).toContainText("长读书目");
    await expect(page.getByLabel("统计摘要")).not.toContainText("自然日均");
    await expect(page.getByLabel("统计摘要")).not.toContainText("环比");
    await expect(page.getByLabel("本地统计解读")).toContainText("长期投入方向");
    await expect(page.getByLabel("本地统计解读")).toContainText("长期代表书目");
    await expect(page.getByLabel("本地统计解读")).not.toContainText("本周期");
    await expect(page.getByLabel("本地统计解读")).not.toContainText("周期变化");
    await expect(page.getByLabel("作者偏好")).toContainText("长期常读作者");
    await expect(page.getByLabel("分类偏好")).toContainText("长期分类投入");
    await expect(page.getByLabel("长读书目")).toContainText("长期长读书目");
    const screenshot = testInfo.outputPath("stats-overall.png");
    await page.screenshot({ path: screenshot, animations: "disabled" });
    await testInfo.attach("统计页总计", { path: screenshot, contentType: "image/png" });

    const year = years.getByRole("button").first();
    const yearLabel = await year.textContent();
    await year.click();
    await expect(page.getByRole("tab", { name: /年度/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("统计时间锚点").getByRole("heading")).toHaveText(yearLabel!);
    const months = page.getByLabel("统计下钻入口");
    await expect(months).toContainText("本年各月");
    await months.getByRole("button").first().click();
    await expect(page.getByRole("tab", { name: /月度/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("统计摘要")).toContainText("自然日均");
  });

  for (const { width, theme, fontScale } of [
    { width: 1440, theme: "light", fontScale: "normal" },
    { width: 1024, theme: "dark", fontScale: "extraLarge" },
    { width: 390, theme: "light", fontScale: "extraLarge" },
    { width: 390, theme: "dark", fontScale: "extraLarge" },
  ]) {
    test(`P1 阅读复盘样板 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await installTauriMock(page, { longStatsAction: true });
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, density: width === 1440 ? "comfortable" : "compact", fontScale });
      await page.goto("/");
      await openReadingReviewSubNav(page, "阅读报告");
      const report = page.getByRole("region", { name: "阅读报告", exact: true });
      await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["阅读报告"]);
      await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", theme);
      await expect(report.getByRole("heading", { name: "复盘结论" })).toBeInViewport();
      await expect(report.getByRole("heading", { name: "下一步行动" })).toBeVisible();
      const findings = await report.locator(".review-findings").evaluate((element) => {
        const [summary, actions] = Array.from(element.children, (child) => child.getBoundingClientRect());
        return { summaryTop: summary.top, summaryRight: summary.right, summaryBottom: summary.bottom, actionsTop: actions.top, actionsLeft: actions.left };
      });
      if (width > 980) {
        expect(findings.actionsTop).toBeCloseTo(findings.summaryTop, 0);
        expect(findings.actionsLeft).toBeGreaterThan(findings.summaryRight);
      } else {
        expect(findings.actionsTop).toBeGreaterThan(findings.summaryBottom);
      }
      const order = await report.evaluate((root) => {
        const sections = Array.from(root.children);
        return [".stats-period-toolbar", ".review-findings", ".review-layout", "[aria-label='阅读人格 MBTI']", ".review-data-context"]
          .map((selector) => sections.findIndex((node) => node.matches(selector)));
      });
      expect(order[0]).toBeGreaterThanOrEqual(0);
      expect(order).toEqual([...new Set(order)].sort((left, right) => left - right));
      expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);
      const controls = report.locator(".review-page-actions button, .stats-period-toolbar button");
      expect(await controls.count()).toBeGreaterThanOrEqual(10);
      expect(await controls.evaluateAll((buttons) => Math.min(...buttons.map((button) => button.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page);
      expect(await report.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      if (theme === "dark") {
        await expectDarkModeControlContrast(page, [
          { label: "生成报告图片", locator: report.getByRole("button", { name: "生成报告图片" }) },
          { label: "导出报告", locator: report.getByRole("button", { name: "导出报告" }) },
          { label: "周期跳转", locator: report.getByRole("button", { name: "跳转" }) }
        ]);
      }
      if (width === 390) {
        const trigger = report.locator(".mobile-sidebar-trigger");
        await trigger.click();
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await page.mouse.click(1, 1);
      }
      await page.screenshot({ path: testInfo.outputPath(`report-${width}-${theme}.png`), animations: "disabled" });
      const anchor = report.getByLabel("复盘时间锚点");
      const initial = await anchor.getByRole("heading").textContent();
      await anchor.getByRole("button", { name: "上一段" }).click();
      await expect(anchor.getByRole("heading")).not.toHaveText(initial!);
      await anchor.getByRole("button", { name: "下一段" }).click();
      await expect(anchor.getByRole("heading")).toHaveText(initial!);
      expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);

      await openReadingReviewSubNav(page, "书籍复盘");
      await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["书籍复盘"]);
      const books = page.getByRole("region", { name: "书籍复盘列表" });
      const search = books.getByRole("textbox", { name: "搜索已生成复盘" });
      const generated = books.getByLabel("已生成复盘", { exact: true });
      const candidates = books.getByLabel("建议生成复盘", { exact: true });
      await expect(candidates.getByRole("button").first()).toBeVisible();
      const candidateCount = await candidates.getByRole("button").count();
      await expect(generated.getByRole("button").first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
      expect(await books.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      await page.screenshot({ path: testInfo.outputPath(`books-${width}-${theme}.png`), animations: "disabled" });
      await search.fill("完全不存在的复盘标题");
      await expect(generated.getByRole("heading", { name: "没有匹配的书籍复盘" })).toBeVisible();
      await expect(candidates.getByRole("button")).toHaveCount(candidateCount);
      await search.press("Escape");
      await expect(search).toHaveValue("");
      await expect(generated.getByRole("button").first()).toBeVisible();
    });
  }

  test("阅读报告没有 AI 缓存时只在手动点击后生成或重新生成", async ({ page }) => {
    await installTauriMock(page, { missingReadingReviewCache: true });
    await page.goto("/");
    await openPrimaryNav(page, "阅读报告");

    const report = page.getByRole("region", { name: "阅读报告", exact: true });
    const generate = report.getByRole("button", { name: "生成复盘", exact: true });
    await expect(report.getByRole("heading", { name: "还没有本周期的阅读复盘" })).toBeVisible();
    await expect(report.locator(".review-data-context")).toBeVisible();
    await expect(generate).toBeEnabled();
    expect(await getInvokeCount(page, "get_latest_reading_stats_review")).toBeGreaterThan(0);
    expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);

    await generate.click();
    await expect(report.locator(".review-findings")).toContainText("整体节奏稳定");
    expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(1);
    expect(await getLastInvokeArgs(page, "summarize_reading_stats")).toMatchObject({ regenerate: false });

    await report.getByRole("button", { name: "重新生成", exact: true }).click();
    await expect(report.getByRole("button", { name: "重新生成", exact: true })).toBeEnabled();
    expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(2);
    expect(await getLastInvokeArgs(page, "summarize_reading_stats")).toMatchObject({ regenerate: true });
  });

  test("移动端阅读报告生成类型步骤可点击并可滚动", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    await openPrimaryNav(page, "统计");
    await page.getByTestId("generate-report-image").click();

    const dialog = page.getByRole("dialog", { name: "阅读报告生成" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /下一步：选择月报时间/ })).toBeVisible();

    const overlayLayer = await readOverlayZIndexes(page, ".reading-route-dialog-backdrop");

    expect(overlayLayer.backdrop).toBeGreaterThan(overlayLayer.bottomNav);
    expect(overlayLayer.backdrop).toBeGreaterThan(overlayLayer.assistantLauncher);

    const kindSelectorScroll = await dialog.locator(".monthly-report-kind-selector").evaluate((element) => {
      const selector = element as HTMLElement;
      selector.scrollTop = selector.scrollHeight;
      return {
        canScroll: selector.scrollHeight > selector.clientHeight,
        overflowY: window.getComputedStyle(selector).overflowY,
        scrollTop: Math.round(selector.scrollTop)
      };
    });

    expect(kindSelectorScroll.canScroll).toBe(true);
    expect(kindSelectorScroll.overflowY).toBe("auto");
    expect(kindSelectorScroll.scrollTop).toBeGreaterThan(0);

    const monthlyOption = dialog.locator(".monthly-report-kind-selector button", { hasText: "月报" });
    await monthlyOption.click();
    await expect(monthlyOption).toHaveClass(/is-active/);

    await dialog.getByRole("button", { name: /下一步：选择月报时间/ }).click();
    await expect(dialog.getByLabel("阅读报告周期选择")).toBeVisible();
  });

  test("从复盘入口生成全部历史固定横版报告，Escape 关闭后回焦", async ({ page }, testInfo) => {
    await installTauriMock(page);
    await page.goto("/");
    await openReadingReviewSubNav(page, "阅读报告");

    const report = page.getByRole("region", { name: "阅读报告", exact: true });
    await report.getByRole("tab", { name: /总计/ }).click();
    await expect(report.getByLabel("复盘时间锚点").getByRole("heading", { name: "全部历史" })).toBeVisible();
    const trigger = report.getByRole("button", { name: "生成全部历史报告", exact: true });
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "阅读报告生成" });
    await dialog.getByRole("button", { name: "下一步：确认长期范围" }).click();
    await expect(dialog.getByLabel("阅读报告周期选择")).toContainText("全部历史 · 长期阅读成果");
    await dialog.getByRole("button", { name: "生成全部历史报告预览" }).click();

    const header = dialog.locator(":scope > header");
    const preview = dialog.getByRole("region", { name: "报告图片预览" });
    await expect(header).toContainText("全部历史 · 16:9 横版报告");
    await expect(preview).toHaveClass(/\bis-wide\b/);
    await expect(preview.getByRole("article", { name: "长期阅读成果报告预览" })).toBeVisible();
    await expect(dialog.getByRole("tablist")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "导出横版 PNG", exact: true })).toBeEnabled();
    await expect(dialog.getByRole("button", { name: /^关闭/ })).toHaveCount(1);
    const close = header.getByRole("button", { name: "关闭阅读报告预览", exact: true });
    await expect(close).toBeVisible();
    await expect(close).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "导出横版 PNG", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("report-lifetime-desktop.png") });

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test("阅读报告预览三种形态保持居中且移动端无横向溢出", async ({ browser, page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    const desktopDialog = await openMonthlyReportPreview(page);
    await expectReportPreviewModeCentered(desktopDialog, "poster");
    await desktopDialog.getByRole("tab", { name: "轮播报告" }).click();
    await expectReportPreviewModeCentered(desktopDialog, "cards");
    await expect(desktopDialog.getByRole("button", { name: "导出当前页", exact: true })).toBeEnabled();
    await expect(desktopDialog.getByRole("button", { name: "导出全部 6 张 PNG", exact: true })).toBeEnabled();
    await desktopDialog.getByRole("tab", { name: "16:9 报告" }).click();
    await expectReportPreviewModeCentered(desktopDialog, "wide");

    const mobileContext = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await mobileContext.newPage();

    try {
      await installTauriMock(mobilePage, { manyStatsItems: true });
      await mobilePage.goto("/");

      const mobileDialog = await openMonthlyReportPreview(mobilePage);
      await expectReportPreviewModeCentered(mobileDialog, "poster");
      await mobileDialog.getByRole("tab", { name: "轮播报告" }).tap();
      await expectReportPreviewModeCentered(mobileDialog, "cards");
      await mobileDialog.getByRole("tab", { name: "16:9 报告" }).tap();
      await expectReportPreviewModeCentered(mobileDialog, "wide");
      await mobileDialog.getByRole("button", { name: "导出横版 PNG" }).tap();
      await expect(
        mobilePage.getByLabel("通知").getByText(/已导出：周期阅读报告/)
      ).toBeVisible();
      const { fileName, pngBase64 } = await getLastInvokeArgs(mobilePage, "export_report_image");
      expect(fileName).toMatch(/-16-9报告\.png$/);
      expect(pngBase64?.startsWith("data:image/png;base64,iVBORw0KGgo")).toBe(true);

      const toastLayer = await mobilePage.evaluate(() => {
        const backdrop = document.querySelector<HTMLElement>(".reading-route-dialog-backdrop");
        const dialogElement = document.querySelector<HTMLElement>(".monthly-report-poster-dialog");
        const toastViewport = document.querySelector<HTMLElement>(".toast-viewport");
        const toastCard = document.querySelector<HTMLElement>(".toast-card");
        if (!backdrop || !dialogElement || !toastViewport || !toastCard) {
          throw new Error("阅读报告下载提示层级元素缺失");
        }

        const readZIndex = (element: HTMLElement) => Number.parseInt(window.getComputedStyle(element).zIndex, 10);
        const toastRect = toastCard.getBoundingClientRect();
        return {
          backdrop: readZIndex(backdrop),
          dialogTop: Math.round(dialogElement.getBoundingClientRect().top),
          toast: readZIndex(toastViewport),
          toastBottom: Math.round(toastRect.bottom),
          toastTop: Math.round(toastRect.top),
          viewportHeight: window.innerHeight
        };
      });
      expect(toastLayer.toast).toBeGreaterThan(toastLayer.backdrop);
      expect(toastLayer.toastTop).toBeGreaterThanOrEqual(0);
      expect(toastLayer.toastBottom).toBeLessThanOrEqual(toastLayer.viewportHeight);

      const mobileOverflow = await mobilePage.evaluate(() => ({
        hasHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth
      }));
      expect(mobileOverflow.hasHorizontalOverflow).toBe(false);
      expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.viewportWidth);
    } finally {
      await mobileContext.close();
    }
  });

  test("移动端阻塞式弹层覆盖阅读助手并保留内容滚动", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page, { longBulkExportList: true });
    await page.goto("/");

    await page.getByLabel("打开 AI 阅读助手").click();
    const assistantPanel = page.getByRole("complementary", { name: "AI 阅读助手" });
    await expect(assistantPanel).toBeVisible();
    const assistantPanelZIndex = await assistantPanel.evaluate((element) =>
      Number.parseInt(window.getComputedStyle(element).zIndex, 10)
    );
    const assistantTouchTargets = await assistantPanel.evaluate((element) => {
      const closeButton = element.querySelector<HTMLElement>('button[aria-label="关闭 AI 阅读助手"]');
      const sendButton = element.querySelector<HTMLElement>(".reading-assistant-send-button");
      if (!closeButton || !sendButton) {
        throw new Error("阅读助手高频操作按钮缺失");
      }

      const closeRect = closeButton.getBoundingClientRect();
      const sendRect = sendButton.getBoundingClientRect();
      return {
        closeHeight: Math.round(closeRect.height),
        closeWidth: Math.round(closeRect.width),
        sendHeight: Math.round(sendRect.height),
        sendWidth: Math.round(sendRect.width)
      };
    });
    expect(assistantTouchTargets.closeWidth).toBeGreaterThanOrEqual(44);
    expect(assistantTouchTargets.closeHeight).toBeGreaterThanOrEqual(44);
    expect(assistantTouchTargets.sendWidth).toBeGreaterThanOrEqual(44);
    expect(assistantTouchTargets.sendHeight).toBeGreaterThanOrEqual(44);
    await assistantPanel.getByRole("button", { name: "关闭 AI 阅读助手" }).click();

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    const bulkExportDialog = page.getByRole("dialog", { name: "批量导出向导" });
    await expect(bulkExportDialog).toBeVisible();

    const bulkExportLayers = await readOverlayZIndexes(page, ".bulk-export-backdrop");
    expect(bulkExportLayers.backdrop).toBeGreaterThan(assistantPanelZIndex);
    expect(bulkExportLayers.backdrop).toBeGreaterThan(bulkExportLayers.assistantLauncher);
    expect(bulkExportLayers.backdrop).toBeGreaterThan(bulkExportLayers.bottomNav);

    const bulkExportScroll = await bulkExportDialog.locator(".bulk-export-list").evaluate((element) => {
      const list = element as HTMLElement;
      list.scrollTop = list.scrollHeight;
      return {
        canScroll: list.scrollHeight > list.clientHeight,
        overflowY: window.getComputedStyle(list).overflowY,
        scrollTop: Math.round(list.scrollTop)
      };
    });
    expect(bulkExportScroll.canScroll).toBe(true);
    expect(bulkExportScroll.overflowY).toBe("auto");
    expect(bulkExportScroll.scrollTop).toBeGreaterThan(0);
    await bulkExportDialog.getByRole("button", { name: "关闭批量导出向导" }).click();

    await page.getByRole("navigation", { name: "移动端主导航" }).getByRole("button", { name: "书架" }).click();
    await openBookDetailFromShelf(page, /深度工作/);
    await page.getByLabel("本书管理").getByRole("button", { name: /本书阅读指南/ }).click();
    await page
      .getByLabel("本书指南图")
      .getByRole("button", { name: /查看读完第 2 章到第 3 章的完整阅读节点详情/ })
      .click();

    const guideNodeDialog = page.getByRole("dialog", { name: "读完第 2 章到第 3 章" });
    await expect(guideNodeDialog).toBeVisible();
    const guideNodeLayers = await readOverlayZIndexes(page, ".reading-guide-node-dialog-backdrop");
    expect(guideNodeLayers.backdrop).toBeGreaterThan(assistantPanelZIndex);
    expect(guideNodeLayers.backdrop).toBeGreaterThan(guideNodeLayers.assistantLauncher);
    expect(guideNodeLayers.backdrop).toBeGreaterThan(guideNodeLayers.bottomNav);
    await expect(guideNodeDialog.locator(".reading-guide-node-dialog-body")).toHaveCSS("overflow-y", "auto");
    await guideNodeDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(guideNodeDialog).toHaveCount(0);
  });

  test("移动端横屏短视口下设置与阅读报告保持可滚动", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    const settingsDialog = page.getByRole("dialog", { name: "设置" });
    await expect(settingsDialog).toBeVisible();

    const settingsLayout = await settingsDialog.evaluate((dialog) => {
      const content = dialog.querySelector<HTMLElement>(".settings-modal-content");
      const closeButton = dialog.querySelector<HTMLElement>(".settings-modal-close");
      if (!content || !closeButton) {
        throw new Error("设置内容滚动容器或关闭按钮缺失");
      }

      content.scrollTop = content.scrollHeight;
      const rect = dialog.getBoundingClientRect();
      const closeRect = closeButton.getBoundingClientRect();
      return {
        bottom: Math.round(rect.bottom),
        canScroll: content.scrollHeight > content.clientHeight,
        closeHeight: Math.round(closeRect.height),
        closeWidth: Math.round(closeRect.width),
        height: Math.round(rect.height),
        overflowY: window.getComputedStyle(content).overflowY,
        scrollTop: Math.round(content.scrollTop),
        top: Math.round(rect.top),
        viewportHeight: window.innerHeight
      };
    });

    expect(settingsLayout.top).toBe(0);
    expect(settingsLayout.bottom).toBe(settingsLayout.viewportHeight);
    expect(settingsLayout.height).toBe(settingsLayout.viewportHeight);
    expect(settingsLayout.canScroll).toBe(true);
    expect(settingsLayout.overflowY).toBe("auto");
    expect(settingsLayout.scrollTop).toBeGreaterThan(0);
    expect(settingsLayout.closeWidth).toBeGreaterThanOrEqual(44);
    expect(settingsLayout.closeHeight).toBeGreaterThanOrEqual(44);
    await settingsDialog.getByRole("button", { name: "关闭设置" }).click();

    await openPrimaryNav(page, "统计");
    await page.getByTestId("generate-report-image").click();
    const reportDialog = page.getByRole("dialog", { name: "阅读报告生成" });
    await expect(reportDialog).toBeVisible();

    const reportLayout = await reportDialog.evaluate((dialog) => {
      const selector = dialog.querySelector<HTMLElement>(".monthly-report-kind-selector");
      if (!selector) {
        throw new Error("阅读报告类型滚动容器缺失");
      }

      selector.scrollTop = selector.scrollHeight;
      const rect = dialog.getBoundingClientRect();
      return {
        bottom: Math.round(rect.bottom),
        canScroll: selector.scrollHeight > selector.clientHeight,
        overflowY: window.getComputedStyle(selector).overflowY,
        scrollTop: Math.round(selector.scrollTop),
        top: Math.round(rect.top),
        viewportHeight: window.innerHeight
      };
    });

    expect(reportLayout.top).toBeGreaterThanOrEqual(0);
    expect(reportLayout.bottom).toBeLessThanOrEqual(reportLayout.viewportHeight);
    expect(reportLayout.canScroll).toBe(true);
    expect(reportLayout.overflowY).toBe("auto");
    expect(reportLayout.scrollTop).toBeGreaterThan(0);
    await reportDialog.getByRole("button", { name: /下一步：选择月报时间/ }).click();
    await expect(reportDialog.getByLabel("阅读报告周期选择")).toBeVisible();
  });

  test("设置页关于与支持展示赞赏码和联系方式", async ({ browser, page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await installTauriMock(page, { hasCredential: true });
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    const desktopDialog = page.getByRole("dialog", { name: "设置" });
    await expect(desktopDialog).toBeVisible();
    await openSettingsCategory(page, "关于与支持");

    await expect(desktopDialog.getByRole("heading", { name: "开源项目，感谢支持" })).toBeVisible();
    await expect(desktopDialog.getByLabel("赞赏作者").locator('img[alt="RHZ 的赞赏码"]')).toBeVisible();
    await expect(desktopDialog.getByLabel("联系作者").locator('img[alt="RHZ 微信联系方式二维码"]')).toBeVisible();
    await expect(desktopDialog.getByText("赞赏不会解锁功能")).toBeVisible();
    await expect(desktopDialog.getByText("应用不会读取或上传联系人信息")).toBeVisible();

    const desktopLayout = await readSettingsSupportLayout(desktopDialog);
    expect(desktopLayout.gridColumnCount).toBe(2);
    expect(desktopLayout.allImagesInsideHorizontalViewport).toBe(true);
    expect(desktopLayout.allImagesLargeEnough).toBe(true);
    await expectNoHorizontalOverflow(page);

    const mobileContext = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await mobileContext.newPage();

    try {
      await installTauriMock(mobilePage, { hasCredential: true });
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "设置");
      const mobileDialog = mobilePage.getByRole("dialog", { name: "设置" });
      await expect(mobileDialog).toBeVisible();
      await openSettingsCategory(mobilePage, "关于与支持");

      await expect(mobileDialog.getByLabel("赞赏作者").locator('img[alt="RHZ 的赞赏码"]')).toBeVisible();
      await expect(mobileDialog.getByLabel("联系作者").locator('img[alt="RHZ 微信联系方式二维码"]')).toBeVisible();
      const mobileLayout = await readSettingsSupportLayout(mobileDialog);
      expect(mobileLayout.gridColumnCount).toBe(1);
      expect(mobileLayout.allImagesInsideHorizontalViewport).toBe(true);
      expect(mobileLayout.allImagesLargeEnough).toBe(true);
      await expectNoHorizontalOverflow(mobilePage);
    } finally {
      await mobileContext.close();
    }
  });

  test("触屏设备可发现并使用推荐卡片更多操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    await installTauriMock(mobilePage, { emptyCandidateStates: true });
    await mobilePage.goto("/");
    await openPrimaryNav(mobilePage, "发现");

    const recommendationCard = mobilePage.locator(".recommendation-rail-card", { hasText: "月亮与六便士" });
    const recommendationCopy = recommendationCard.locator(".recommendation-rail-copy");
    const menu = recommendationCard.locator(".recommendation-rail-menu");
    const menuTrigger = recommendationCard.getByRole("button", { name: "月亮与六便士 更多操作" });

    await expect(recommendationCard).toBeVisible();
    await expect(recommendationCopy).toHaveCSS("opacity", "1");
    await expect(recommendationCopy).toContainText("月亮与六便士");
    await expect(recommendationCopy).toContainText("你常读文学和思考类作品");
    await expect(menu).toHaveCSS("opacity", "1");
    await expect(menu).toHaveCSS("pointer-events", "auto");

    const triggerBox = await menuTrigger.boundingBox();
    expect(triggerBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(triggerBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await menuTrigger.tap();
    await expect(menuTrigger).toHaveAttribute("aria-expanded", "true");
    const recommendationRail = mobilePage.locator(".recommendation-list--rail .recommendation-stack");
    const menuPopover = recommendationCard.getByRole("menu", { name: "月亮与六便士 操作菜单" });
    const saveCandidate = recommendationCard.getByRole("menuitem", { name: "保存候选" });
    const railBox = await recommendationRail.boundingBox();
    const activeTriggerBox = await menuTrigger.boundingBox();
    const popoverBox = await menuPopover.boundingBox();
    expect(popoverBox?.y ?? 0).toBeGreaterThanOrEqual(
      (activeTriggerBox?.y ?? 0) + (activeTriggerBox?.height ?? 0)
    );
    expect(popoverBox?.x ?? 0).toBeGreaterThanOrEqual(railBox?.x ?? 0);
    expect((popoverBox?.x ?? 0) + (popoverBox?.width ?? 0)).toBeLessThanOrEqual(
      (railBox?.x ?? 0) + (railBox?.width ?? 0)
    );
    await expect(saveCandidate).toBeVisible();
    await saveCandidate.tap();

    await expect(menuTrigger).toHaveAttribute("aria-expanded", "false");
    await expect(mobilePage.getByLabel("通知").getByText("已保存《月亮与六便士》到本地候选")).toBeVisible();

    await mobilePage
      .getByRole("navigation", { name: "移动端主导航" })
      .getByRole("button", { name: "书架" })
      .tap();
    const articleCard = mobilePage.locator(".shelf-card--menu-card", { hasText: "文章收藏" });
    const articleMenuTrigger = articleCard.getByRole("button", { name: "文章收藏 更多操作" });
    await expect(articleCard).toBeVisible();
    const articleTriggerBox = await articleMenuTrigger.boundingBox();
    expect(articleTriggerBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(articleTriggerBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    await context.close();
  });

  test("桌面推荐卡片隐藏菜单不截获指针且支持键盘聚焦", async ({ page }) => {
    await installTauriMock(page, { emptyCandidateStates: true });
    await page.goto("/");
    await openPrimaryNav(page, "发现");

    const recommendationCard = page.locator(".recommendation-rail-card", { hasText: "月亮与六便士" });
    const recommendationCopy = recommendationCard.locator(".recommendation-rail-copy");
    const menu = recommendationCard.locator(".recommendation-rail-menu");
    const menuTrigger = recommendationCard.getByRole("button", { name: "月亮与六便士 更多操作" });

    await expect(recommendationCard).toBeVisible();
    await expect(recommendationCopy).toHaveCSS("opacity", "0");
    await expect(menu).toHaveCSS("opacity", "0");
    await expect(menu).toHaveCSS("pointer-events", "none");

    await menuTrigger.focus();
    await expect(recommendationCopy).toHaveCSS("opacity", "1");
    await expect(menu).toHaveCSS("opacity", "1");
    await expect(menu).toHaveCSS("pointer-events", "auto");
  });

  test("触屏设备点击阅读人格插图可查看说明", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    await installTauriMock(mobilePage, { manyStatsItems: true });
    await mobilePage.goto("/");
    await openReadingReviewSubNav(mobilePage, "阅读报告");

    const profileVisual = mobilePage.locator(".review-profile-visual");
    const profileTip = profileVisual.locator(".review-profile-visual-tip");
    await expect(profileVisual).toBeVisible();
    await expect(profileTip).toHaveCSS("opacity", "0");

    await profileVisual.tap();
    await expect(profileTip).toHaveCSS("opacity", "1");
    await context.close();
  });

  test("AI 阅读助手空状态建议项紧凑排列", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
    await page.goto("/");
    await page.getByLabel("打开 AI 阅读助手").click();

    const readingAssistant = page.getByRole("complementary", { name: "AI 阅读助手" });
    await expect(readingAssistant).toBeVisible();

    const layout = await readingAssistant.evaluate((panel) => {
      const messages = panel.querySelector<HTMLElement>(".reading-assistant-messages");
      const suggestions = panel.querySelector<HTMLElement>(".reading-assistant-suggestions");
      const composer = panel.querySelector<HTMLElement>(".reading-assistant-composer");
      const buttons = Array.from(
        panel.querySelectorAll<HTMLElement>(".reading-assistant-suggestions button")
      );
      if (!messages || !suggestions || !composer || buttons.length !== 3) {
        throw new Error("AI 阅读助手空状态布局元素缺失");
      }

      const suggestionRect = suggestions.getBoundingClientRect();
      const composerRect = composer.getBoundingClientRect();
      const buttonRects = buttons.map((button) => button.getBoundingClientRect());
      return {
        buttonHeights: buttonRects.map((rect) => Math.round(rect.height)),
        rowGaps: buttonRects.slice(1).flatMap((rect, index) =>
          rect.top > buttonRects[index].top + 1
            ? [Math.round(rect.top - buttonRects[index].bottom)]
            : []
        ),
        messagesFlexGrow: window.getComputedStyle(messages).flexGrow,
        suggestionHeight: Math.round(suggestionRect.height),
        suggestionToComposerGap: Math.round(composerRect.top - suggestionRect.bottom)
      };
    });

    expect(layout.messagesFlexGrow).toBe("1");
    expect(layout.buttonHeights.every((height) => height >= 30)).toBe(true);
    expect(layout.suggestionHeight).toBeLessThanOrEqual(120);
    expect(layout.rowGaps.every((gap) => gap >= 0 && gap <= 8)).toBe(true);
    expect(layout.suggestionToComposerGap).toBeGreaterThanOrEqual(8);
    expect(layout.suggestionToComposerGap).toBeLessThanOrEqual(16);
  });

  test("AI 阅读助手展示笔记检索覆盖且窄屏不溢出", async ({ page }) => {
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        runtimeErrors.push(message.text());
      }
    });

    await installTauriMock(page, {
      hasCredential: true,
      hasAiCredential: true,
      noteSyncCoverageMode: "ready"
    });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    const coverage = readingAssistant.getByLabel("笔记检索覆盖摘要");
    await expect(coverage).toBeVisible();
    await expect(coverage).toContainText("笔记检索覆盖");
    await expect(coverage).toContainText("仅覆盖本地已同步数据，不会自动同步远端笔记");
    await expect(coverage).toContainText("部分书籍已同步");
    await expect(coverage).toContainText("本地已保存 1,024 条笔记");
    await expect(coverage).toContainText("可检索 960 条");
    await expect(coverage).toContainText("词法检索已就绪");
    await expect(coverage).toContainText("未配置语义模型，可继续使用词法检索");
    await expect(coverage).toContainText("最近同步：");
    await expect(coverage).toContainText("待确认覆盖 6 本书");
    await expect(coverage).toHaveAttribute("aria-busy", "false");
    expect(await getInvokeCount(page, "get_note_sync_coverage")).toBeGreaterThan(0);
    expect(runtimeErrors).toEqual([]);

    await readingAssistant.getByRole("button", { name: "关闭 AI 阅读助手" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel("打开 AI 阅读助手").click();
    const mobileCoverage = page
      .getByRole("complementary", { name: "AI 阅读助手" })
      .getByLabel("笔记检索覆盖摘要");
    await expect(mobileCoverage).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const mobileLayout = await mobileCoverage.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth
      };
    });
    expect(mobileLayout.left).toBeGreaterThanOrEqual(0);
    expect(mobileLayout.right).toBeLessThanOrEqual(mobileLayout.viewportWidth);
    expect(mobileLayout.top).toBeGreaterThanOrEqual(0);
    expect(mobileLayout.bottom).toBeLessThanOrEqual(mobileLayout.viewportHeight);
    expect(runtimeErrors).toEqual([]);
  });

  test("触屏短视口下 AI 阅读助手输入区和模型菜单保持可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage, { hasCredential: true, hasAiCredential: true });
      await mobilePage.goto("/");
      await mobilePage.getByLabel("打开 AI 阅读助手").tap();

      const readingAssistant = mobilePage.getByRole("complementary", { name: "AI 阅读助手" });
      await expect(readingAssistant).toBeVisible();

      const composerLayout = await readingAssistant.evaluate((panel) => {
        const messages = panel.querySelector<HTMLElement>(".reading-assistant-messages");
        const suggestions = panel.querySelector<HTMLElement>(".reading-assistant-suggestions");
        const composer = panel.querySelector<HTMLElement>(".reading-assistant-composer");
        const chip = panel.querySelector<HTMLElement>(".reading-assistant-model-chip");
        const send = panel.querySelector<HTMLElement>(".reading-assistant-send-button");
        if (!messages || !suggestions || !composer || !chip || !send) {
          throw new Error("AI 阅读助手短视口布局元素缺失");
        }

        const panelRect = panel.getBoundingClientRect();
        const composerRect = composer.getBoundingClientRect();
        const chipRect = chip.getBoundingClientRect();
        const sendRect = send.getBoundingClientRect();

        return {
          chipHeight: Math.round(chipRect.height),
          chipWidth: Math.round(chipRect.width),
          composerBottom: Math.round(composerRect.bottom),
          composerTop: Math.round(composerRect.top),
          messagesHeight: Math.round(messages.getBoundingClientRect().height),
          messagesOverflowY: window.getComputedStyle(messages).overflowY,
          panelBottom: Math.round(panelRect.bottom),
          panelTop: Math.round(panelRect.top),
          sendBottom: Math.round(sendRect.bottom),
          sendHeight: Math.round(sendRect.height),
          sendTop: Math.round(sendRect.top),
          sendWidth: Math.round(sendRect.width),
          suggestionsDisplay: window.getComputedStyle(suggestions).display,
          viewportHeight: window.innerHeight
        };
      });

      expect(composerLayout.panelTop).toBeGreaterThanOrEqual(0);
      expect(composerLayout.panelBottom).toBeLessThanOrEqual(composerLayout.viewportHeight);
      expect(composerLayout.composerTop).toBeGreaterThanOrEqual(composerLayout.panelTop);
      expect(composerLayout.composerBottom).toBeLessThanOrEqual(composerLayout.panelBottom);
      expect(composerLayout.sendTop).toBeGreaterThanOrEqual(composerLayout.panelTop);
      expect(composerLayout.sendBottom).toBeLessThanOrEqual(composerLayout.panelBottom);
      expect(composerLayout.messagesHeight).toBeGreaterThan(0);
      expect(composerLayout.messagesOverflowY).toBe("auto");
      expect(composerLayout.suggestionsDisplay).toBe("none");
      expect(composerLayout.chipWidth).toBeGreaterThanOrEqual(44);
      expect(composerLayout.chipHeight).toBeGreaterThanOrEqual(44);
      expect(composerLayout.sendWidth).toBeGreaterThanOrEqual(44);
      expect(composerLayout.sendHeight).toBeGreaterThanOrEqual(44);

      await readingAssistant.locator(".reading-assistant-model-chip").tap();
      const modelMenu = readingAssistant.getByRole("menu", { name: "当前模型" });
      await expect(modelMenu).toBeVisible();

      const modelMenuLayout = await readingAssistant.evaluate((panel) => {
        const chip = panel.querySelector<HTMLElement>(".reading-assistant-model-chip");
        const menu = panel.querySelector<HTMLElement>(".reading-assistant-model-menu");
        const actions = Array.from(
          panel.querySelectorAll<HTMLElement>(".reading-assistant-model-menu-actions button")
        );
        if (!chip || !menu || actions.length === 0) {
          throw new Error("AI 阅读助手模型菜单元素缺失");
        }

        const panelRect = panel.getBoundingClientRect();
        const chipRect = chip.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        return {
          actionRects: actions.map((action) => {
            const rect = action.getBoundingClientRect();
            return {
              height: Math.round(rect.height),
              width: Math.round(rect.width)
            };
          }),
          menuBottom: Math.round(menuRect.bottom),
          menuLeft: Math.round(menuRect.left),
          menuRight: Math.round(menuRect.right),
          menuTop: Math.round(menuRect.top),
          overlapsChip:
            menuRect.left < chipRect.right &&
            menuRect.right > chipRect.left &&
            menuRect.top < chipRect.bottom &&
            menuRect.bottom > chipRect.top,
          panelBottom: Math.round(panelRect.bottom),
          panelTop: Math.round(panelRect.top),
          viewportHeight: window.innerHeight,
          viewportWidth: window.innerWidth
        };
      });

      expect(modelMenuLayout.menuTop).toBeGreaterThanOrEqual(modelMenuLayout.panelTop);
      expect(modelMenuLayout.menuBottom).toBeLessThanOrEqual(modelMenuLayout.panelBottom);
      expect(modelMenuLayout.menuLeft).toBeGreaterThanOrEqual(0);
      expect(modelMenuLayout.menuRight).toBeLessThanOrEqual(modelMenuLayout.viewportWidth);
      expect(modelMenuLayout.menuBottom).toBeLessThanOrEqual(modelMenuLayout.viewportHeight);
      expect(modelMenuLayout.overlapsChip).toBe(false);
      for (const actionRect of modelMenuLayout.actionRects) {
        expect(actionRect.width).toBeGreaterThanOrEqual(44);
        expect(actionRect.height).toBeGreaterThanOrEqual(44);
      }
    } finally {
      await context.close();
    }
  });

  test("AI 阅读助手按分类列出本地可验证书目", async ({ page }) => {
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    await sendReadingAssistantMessage(readingAssistant, "我读过哪些理财类书籍");

    await expect(readingAssistant).toContainText("小狗钱钱");
    await expect(readingAssistant).toContainText("博多·舍费尔");
    await expect(readingAssistant).toContainText("经济理财 · 本地可列 1 本 / 统计 4 本");
    await expect(readingAssistant).toContainText("统计阅读时长 3小时28分钟");
    await expect(readingAssistant).not.toContainText("无法一一列举");

    await readingAssistant.getByRole("button", { name: /小狗钱钱/ }).click();
    await expect(readingAssistant).toHaveCount(0);
    const bookDetailPage = page.getByRole("region", { name: "书籍详情", exact: true });
    await expect(bookDetailPage).toContainText("小狗钱钱");
    await expect(bookDetailPage).toContainText("博多·舍费尔");
  });

  test("AI 阅读助手区分抽样调用量与本地笔记总数", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
    await page.goto("/");

    await openDeepWorkDetailForAudit(page);
    await page.getByLabel("打开 AI 阅读助手").click();
    const readingAssistant = page.getByRole("complementary", { name: "AI 阅读助手" });
    await sendReadingAssistantMessage(readingAssistant, "基于我的笔记总结重点");

    await expect(readingAssistant).toContainText("原始笔记 · 已调用 20 / 本地 592 · 抽样");
  });

  test("AI 笔记检索在明确确认后同步并自动重搜", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      hasAiCredential: true,
      noteSyncMode: "completed"
    });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    await sendReadingAssistantMessage(readingAssistant, "检索笔记同步");

    const syncPrompt = readingAssistant.locator(".reading-assistant-note-sync-prompt");
    await expect(syncPrompt).toContainText("当前结果基于本地已同步笔记");
    await expect(syncPrompt.getByRole("button", { name: "同步全部可访问笔记后重搜" })).toBeVisible();
    await syncPrompt.getByRole("button", { name: "同步全部可访问笔记后重搜" }).click();
    await expect(syncPrompt).toContainText("是否继续");
    await syncPrompt.getByRole("button", { name: "确认同步并重搜" }).click();

    await expect(readingAssistant).toContainText("同步后的笔记内容");
    await expect.poll(() => getInvokeCount(page, "start_note_sync")).toBe(1);
    await expect.poll(() => getInvokeCount(page, "search_reading_assistant_notes")).toBe(1);
    await expect.poll(() => getInvokeCount(page, "cancel_note_sync")).toBe(0);
  });

  test("AI 笔记检索取消时不发起自动重搜并保留已保存计数", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      hasAiCredential: true,
      noteSyncMode: "cancelled"
    });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    await sendReadingAssistantMessage(readingAssistant, "检索笔记同步");

    const syncPrompt = readingAssistant.locator(".reading-assistant-note-sync-prompt");
    await syncPrompt.getByRole("button", { name: "同步全部可访问笔记后重搜" }).click();
    await syncPrompt.getByRole("button", { name: "确认同步并重搜" }).click();
    await expect(syncPrompt.getByRole("button", { name: "取消" })).toBeVisible();
    await syncPrompt.getByRole("button", { name: "取消" }).click();

    await expect(readingAssistant).toContainText("已停止，已保存 1 条内容");
    await expect.poll(() => getInvokeCount(page, "cancel_note_sync")).toBe(1);
    await expect.poll(() => getInvokeCount(page, "search_reading_assistant_notes")).toBe(0);
  });

  test("AI 阅读助手使用本地确定性查询展示笔记数量", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openDeepWorkDetailForAudit(page);
    await page.getByLabel("打开 AI 阅读助手").click();
    const readingAssistant = page.getByRole("complementary", { name: "AI 阅读助手" });
    await sendReadingAssistantMessage(readingAssistant, "这本书有多少条笔记？");

    await expect(readingAssistant).toContainText("《深度工作》 · 本地可验证笔记数量。");
    await expect(readingAssistant).toContainText("592");
    await expect(readingAssistant).toContainText("笔记总数");
    await expect(readingAssistant).toContainText("530");
    await expect(readingAssistant).toContainText("划线");
    await expect(readingAssistant).toContainText("62");
    await expect(readingAssistant).toContainText("想法");
  });

  test("AI 阅读助手可编辑最后一条用户消息并重新生成", async ({ page }) => {
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    await sendReadingAssistantMessage(readingAssistant, "解释一下我的阅读节奏");
    await expect(readingAssistant).toContainText("阅读节奏说明：当前周期比较稳定。");
    await expect(readingAssistant.locator(".reading-assistant-message.is-pending")).toHaveCount(0);

    await readingAssistant.getByRole("button", { name: "编辑这条消息" }).click();
    const editTextarea = readingAssistant.locator(".reading-assistant-message-edit textarea");
    await expect(editTextarea).toHaveValue("解释一下我的阅读节奏");
    await expect(readingAssistant.locator(".reading-assistant-message-edit-save")).toHaveCount(1);
    await editTextarea.fill("帮我列一个复盘问题");
    await readingAssistant.locator(".reading-assistant-message-edit-save").click();

    await expect(readingAssistant).toContainText("复盘问题说明：先处理一个关键问题。");
    await expect(readingAssistant).toContainText("帮我列一个复盘问题");
    await expect(readingAssistant).not.toContainText("阅读节奏说明：当前周期比较稳定。");
    await expect(readingAssistant).not.toContainText("解释一下我的阅读节奏");

    const args = await getLastInvokeArgs(page, "ask_reading_assistant_stream");
    expect(args.request.request.replaceFromMessageId).toBe("assistant-user-message-edit-original");
  });

  test("AI 阅读助手历史支持搜索、场景筛选和打开对话", async ({ page }) => {
    await installTauriMock(page, { manyStatsItems: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);

    await readingAssistant.getByRole("button", { name: "查看最近对话" }).click();
    await expect(readingAssistant).toContainText("3 / 3 个会话");
    await expect(readingAssistant.getByRole("button", { name: "当前对象" })).toHaveCount(0);
    await expect(readingAssistant).toContainText("深度工作复盘追问");
    await expect(readingAssistant).toContainText("统计阅读节奏");
    await expect(readingAssistant).toContainText("候选书决策");

    await readingAssistant.getByPlaceholder("搜索标题或场景").fill("深度");
    await expect(readingAssistant).toContainText("1 / 3 个会话");
    await expect(readingAssistant).toContainText("深度工作复盘追问");
    await expect(readingAssistant).not.toContainText("候选书决策");

    await readingAssistant.getByPlaceholder("搜索标题或场景").fill("");
    await readingAssistant.getByLabel("按场景筛选").getByRole("button", { name: "统计" }).click();
    await expect(readingAssistant).toContainText("1 / 3 个会话");
    await expect(readingAssistant).toContainText("统计阅读节奏");
    await expect(readingAssistant).not.toContainText("深度工作复盘追问");

    await readingAssistant.getByRole("button", { name: /统计阅读节奏/ }).click();
    await expect(readingAssistant).toContainText("统计历史问题");
    await expect(readingAssistant).toContainText("统计历史回答");
  });

  test("AI 阅读助手历史在 50 个线程下仍可搜索、筛选和打开", async ({ page }) => {
    await installTauriMock(page, { manyReadingAssistantThreads: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);

    await readingAssistant.getByRole("button", { name: "查看最近对话" }).click();
    await expect(readingAssistant).toContainText("50 / 50 个会话");
    const isScrollable = await readingAssistant.locator(".reading-assistant-thread-list").evaluate((list) => {
      return list.scrollHeight > list.clientHeight;
    });
    expect(isScrollable).toBe(true);

    await readingAssistant.getByPlaceholder("搜索标题或场景").fill("压力线程 42");
    await expect(readingAssistant).toContainText("1 / 50 个会话");
    await expect(readingAssistant).toContainText("压力线程 42");

    await readingAssistant.getByPlaceholder("搜索标题或场景").fill("");
    await readingAssistant.getByLabel("按场景筛选").getByRole("button", { name: "统计" }).click();
    await expect(readingAssistant).toContainText("10 / 50 个会话");
    await expect(readingAssistant).toContainText("压力线程 04 统计");

    await readingAssistant.getByRole("button", { name: /压力线程 04 统计/ }).click();
    await expect(readingAssistant).toContainText("压力线程 04 用户问题");
    await expect(readingAssistant).toContainText("压力线程 04 历史回答");
  });

  test("AI 阅读助手历史可只看当前对象对话", async ({ page }) => {
    await installTauriMock(page, { manyReadingAssistantThreads: true });
    await page.goto("/");

    await openDeepWorkDetailForAudit(page);
    await page.getByLabel("打开 AI 阅读助手").click();
    const readingAssistant = page.getByRole("complementary", { name: "AI 阅读助手" });
    await expect(readingAssistant).toBeVisible();

    await readingAssistant.getByRole("button", { name: "查看最近对话" }).click();
    await expect(readingAssistant).toContainText("50 / 50 个会话");

    await readingAssistant.getByRole("button", { name: "当前对象" }).click();
    await expect(readingAssistant).toContainText("5 / 50 个会话");
    await expect(readingAssistant).toContainText("压力线程 02 当前书");
    await expect(readingAssistant).toContainText("压力线程 42 当前书");
    await expect(readingAssistant).not.toContainText("压力线程 07 其他书");
    await expect(readingAssistant).not.toContainText("压力线程 04 统计");
  });

  test("AI 阅读助手模型控件位于输入框并可进入模型设置", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);

    await expect(readingAssistant.locator(".reading-assistant-model-status")).toHaveCount(0);
    await expect(readingAssistant.locator(".reading-assistant-composer")).toContainText("gpt-4o-mini");
    await expect(readingAssistant.locator(".reading-assistant-composer")).toContainText("自动");

    await readingAssistant.locator(".reading-assistant-model-chip").click();
    const modelMenu = readingAssistant.getByRole("menu", { name: "当前模型" });
    await expect(modelMenu).toBeVisible();
    await expect(modelMenu).toContainText("当前模型");
    await expect(modelMenu).toContainText("gpt-4o-mini");

    await modelMenu.getByRole("menuitem", { name: "模型设置" }).click();
    await expect(readingAssistant).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
    const aiProviderSettings = page.getByRole("region", { name: "AI 设置", exact: true });
    await expect(aiProviderSettings.locator('input[value="https://api.openai.com/v1"]')).toBeVisible();
    await expect(aiProviderSettings.locator('input[value="gpt-4o-mini"]')).toBeVisible();
  });

  test("AI 阅读助手普通问答显示流式增量内容", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    await sendReadingAssistantMessage(readingAssistant, "测试普通问答流式输出");

    await expect(readingAssistant).toContainText("流式片段");
    await expect(readingAssistant).toContainText("流式片段最终完成。");
    const answerListItems = readingAssistant.locator(".reading-assistant-markdown-lite ol li");
    await expect(answerListItems).toHaveCount(2);
    await expect(answerListItems.nth(1)).toHaveText("保留编号列表");
    await expect(await getInvokeCount(page, "ask_reading_assistant_stream")).toBeGreaterThan(0);
  });

  test("AI 阅读助手生成中禁用模型菜单动作并支持取消生成", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    await sendReadingAssistantMessage(readingAssistant, "测试长时间生成取消");

    await expect(readingAssistant).toContainText("生成中片段");
    await readingAssistant.locator(".reading-assistant-model-chip").click();
    const modelMenu = readingAssistant.getByRole("menu", { name: "当前模型" });
    await expect(modelMenu).toBeVisible();
    await expect(modelMenu.getByRole("menuitem", { name: "模型设置" })).toBeDisabled();
    await expect(modelMenu.getByRole("menuitem", { name: "刷新状态" })).toBeDisabled();

    await readingAssistant.getByRole("button", { name: "取消生成" }).click();
    await expect(readingAssistant).not.toContainText("生成中片段");
    await expect(readingAssistant).not.toContainText("取消后不应显示");
    await expect(await getInvokeCount(page, "cancel_reading_assistant_stream")).toBe(1);
  });

  test("AI 阅读助手新书推荐支持流式增量和结构化推荐卡片", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
    await page.goto("/");

    const readingAssistant = await openReadingAssistantFromStats(page);
    await sendReadingAssistantMessage(readingAssistant, "测试新书推荐流式输出");

    await expect(readingAssistant).toContainText("新书推荐片段");
    await expect(readingAssistant).toContainText("新书推荐片段最终完成。");
    await expect(readingAssistant.locator(".reading-assistant-recommendation-item")).toContainText(
      "可能性的艺术"
    );
    await expect(readingAssistant.locator(".reading-assistant-recommendation-item")).toContainText(
      "作者甲"
    );
    await expect(readingAssistant).toContainText("为什么推荐");
    await expect(readingAssistant.locator(".reading-assistant-recommendation-footer")).toBeVisible();
    await expect(readingAssistant).toContainText("加入候选");
  });

  test("总览工作台同一本书只保留一个动作且最多展示三项", async ({ page }) => {
    await installTauriMock(page, { duplicateDashboardActions: true });
    await page.goto("/");

    const workbench = page.getByLabel("今日阅读工作台");
    await expect(workbench).toContainText("继续看《深度工作》");
    await expect(workbench).not.toContainText("复盘《深度工作》");
    await expect(workbench).toContainText("复盘《代码整洁之道》");
    await expect(workbench.locator(".daily-workbench-primary")).toHaveCount(1);
    expect(await workbench.locator(".daily-workbench-secondary-item").count()).toBeLessThanOrEqual(2);
    const actionTitles = await workbench.locator("button strong").allTextContents();
    expect(actionTitles.length).toBeLessThanOrEqual(3);
    expect(actionTitles.filter((title) => title.includes("深度工作"))).toHaveLength(1);
  });

  test("总览以今日最值得做主卡承接最高优先级动作", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    const workbench = page.getByLabel("今日阅读工作台");
    const primaryAction = workbench.locator(".daily-workbench-primary");

    await expect(workbench.getByRole("heading", { name: "今日最值得做" })).toBeVisible();
    await expect(primaryAction).toContainText("继续看《深度工作》");
    await expect(primaryAction).toContainText("为什么现在做");
    await expect(primaryAction).toContainText("完成后得到");
    await expect(workbench.getByLabel("备选动作")).toContainText("复盘《代码整洁之道》");
    await expect(workbench.getByLabel("备选动作")).toContainText("执行统计建议");

    await expect(page.locator(".hero-panel, .metric-grid, .dashboard-status-strip, .today-actions-panel, .activity-panel")).toHaveCount(0);
    await expect(page.getByLabel("今日卡片")).toHaveCount(0);
    await expect(workbench.getByRole("button")).toHaveCount(3);

    const sectionOrder = await page.evaluate(() => {
      const selectors = [".dashboard-summary", ".daily-workbench-panel", ".weread-overview-card", ".dashboard-queue-panel", ".dashboard-insight-grid"];
      return selectors.map((selector) => {
        const panel = document.querySelector(selector);
        if (!(panel instanceof HTMLElement)) {
          throw new Error(`总览布局元素缺失：${selector}`);
        }
        return panel.getBoundingClientRect().top;
      });
    });
    for (let index = 1; index < sectionOrder.length; index += 1) {
      expect(sectionOrder[index]).toBeGreaterThan(sectionOrder[index - 1]);
    }

    await workbench.getByRole("button", { name: /继续看《深度工作》/ }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
  });

  test("总览今日工作台在桌面和窄屏下保持可读布局", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installTauriMock(page);
    await page.goto("/");

    await expect(page.getByLabel("今日阅读工作台")).toContainText("继续看《深度工作》");
    await expectNoHorizontalOverflow(page);

    const desktopLayout = await readDailyWorkbenchLayout(page);
    expect(desktopLayout.primaryGridColumnCount).toBeGreaterThanOrEqual(5);
    expect(desktopLayout.secondaryGridColumnCount).toBe(2);
    expect(desktopLayout.panelLeft).toBeGreaterThanOrEqual(0);
    expect(desktopLayout.panelRight).toBeLessThanOrEqual(desktopLayout.viewportWidth);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByLabel("今日阅读工作台")).toBeVisible();
    await expect(page.getByLabel("阅读总览")).toContainText("已连接本地阅读工作台");
    await expectNoHorizontalOverflow(page);

    const mobileLayout = await readDailyWorkbenchLayout(page);
    const summary = page.getByLabel("总览状态");
    await expect(summary).toContainText("已连接本地阅读工作台");
    await expect(summary.getByLabel("书架摘要")).toContainText("书架条目");
    await expect(summary.getByRole("navigation", { name: "总览快捷入口" }).getByRole("button")).toHaveCount(4);
    const mobileDashboardShell = await summary.evaluate((panel) => {
      const rect = panel.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        viewportWidth: window.innerWidth,
        overflow: panel.scrollWidth - panel.clientWidth
      };
    });
    expect(mobileDashboardShell.left).toBeGreaterThanOrEqual(0);
    expect(mobileDashboardShell.right).toBeLessThanOrEqual(mobileDashboardShell.viewportWidth);
    expect(mobileDashboardShell.overflow).toBeLessThanOrEqual(1);
    expect(mobileLayout.primaryGridColumnCount).toBe(2);
    expect(mobileLayout.secondaryGridColumnCount).toBe(1);
    expect(mobileLayout.panelLeft).toBeGreaterThanOrEqual(0);
    expect(mobileLayout.panelRight).toBeLessThanOrEqual(mobileLayout.viewportWidth);
    expect(mobileLayout.titleBottom).toBeLessThanOrEqual(mobileLayout.firstDetailTop);
  });

  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
    test(`桌面总览 ${viewport.width}x${viewport.height} 首屏展示主动作和最近阅读首行`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await installTauriMock(page);
      await page.goto("/");

      await expect(page.getByLabel("今日阅读工作台")).toContainText("执行统计建议");
      await expect(page.getByLabel("最近电子书进度").getByRole("button")).toHaveCount(5);
      const layout = await readDailyWorkbenchLayout(page);
      expect(layout.primaryTop).toBeGreaterThanOrEqual(layout.workspaceTop);
      expect(layout.primaryBottom).toBeLessThanOrEqual(layout.workspaceBottom);
      expect(layout.recentFirstRowTop).toBeGreaterThanOrEqual(layout.workspaceTop);
      expect(layout.recentFirstRowBottom).toBeLessThanOrEqual(layout.workspaceBottom);
      await expectNoHorizontalOverflow(page);
    });
  }

  test("总览最近阅读仅展示五本电子书并保留刷新和跳转入口", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    const overview = page.getByLabel("微信读书概况", { exact: true });
    const recentBooks = overview.getByLabel("最近电子书进度").getByRole("button");
    await expect(overview).toHaveCount(1);
    await expect(recentBooks.locator("strong")).toHaveText(["深度工作", "三体", "代码整洁之道", "小狗钱钱", "人工智能入门"]);
    await expect(overview.getByLabel("微信读书概况指标")).toContainText("笔记概览尚未读取");
    expect(await getInvokeCount(page, "get_notebook_overview")).toBe(0);
    await expect(overview.getByLabel("微信读书概况指标").getByLabel("书架分类")).toContainText("电子书 16 · 有声书 1 · 文章收藏 1");
    await expect(overview.getByRole("button", { name: "查看书架" })).toBeVisible();
    await expect(overview.getByRole("button", { name: "整理笔记" })).toBeVisible();
    const detailCallsBeforeRefresh = await getInvokeCount(page, "get_book_detail");
    await overview.getByRole("button", { name: "刷新进度" }).click();
    await expect(recentBooks.first()).toContainText("42%");
    expect(await getInvokeCount(page, "get_book_detail")).toBe(detailCallsBeforeRefresh + 5);
    await recentBooks.first().click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await openPrimaryNav(page, "总览");
    await overview.getByRole("button", { name: "整理笔记" }).click();
    await expect(page.getByRole("heading", { name: "笔记中心", level: 2, exact: true })).toBeVisible();
    await expect(page.locator(".notebook-card")).toHaveCount(2);
    expect(await getInvokeCount(page, "get_notebook_overview")).toBe(1);
    await openPrimaryNav(page, "总览");
    await expect(overview.getByLabel("微信读书概况指标")).toContainText("笔记 6 条 · 2 本有笔记");
    expect(await getInvokeCount(page, "get_notebook_overview")).toBe(1);
    await overview.getByRole("button", { name: "查看书架" }).click();
    await expect(page.getByRole("heading", { name: "微信书架", level: 2, exact: true })).toBeVisible();
  });

  test("总览最近进度部分失败保留缓存列表和成功进度", async ({ page }) => {
    await installTauriMock(page, { recentProgressPartialFailure: true });
    await page.goto("/");

    const overview = page.getByLabel("微信读书概况", { exact: true });
    const recentBooks = overview.getByLabel("最近电子书进度").getByRole("button");
    await expect(recentBooks).toHaveCount(5);
    await overview.getByRole("button", { name: "刷新进度" }).click();
    await expect(overview).toContainText("部分最近进度暂时不可用");
    await expect(recentBooks.first()).toContainText("42%");
    await expect(recentBooks.nth(1)).toContainText("最近阅读");
    await expect(recentBooks).toHaveCount(5);
    await expect(overview.getByRole("button", { name: "刷新进度" })).toBeEnabled();
    await recentBooks.first().click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
  });

  test("总览书架同步失败保留本地内容并可从状态摘要重试", async ({ page }) => {
    await installTauriMock(page, { failShelfSyncOnce: true });
    await page.goto("/");

    const summary = page.getByLabel("总览状态");
    await summary.getByRole("button", { name: "同步书架" }).click();
    await expect(summary).toContainText("书架首次同步失败");
    await expect(page.getByLabel("今日阅读工作台")).toContainText("继续看《深度工作》");
    await expect(page.getByLabel("最近电子书进度").getByRole("button")).toHaveCount(5);
    await summary.getByRole("button", { name: "同步书架" }).click();
    await expect(summary).not.toContainText("书架首次同步失败");
    expect(await getInvokeCount(page, "sync_shelf")).toBe(2);
    await expect(page.getByLabel("最近电子书进度").getByRole("button")).toHaveCount(5);
  });

  test("总览已有统计动作时隐藏重复今日卡片并在队列内展示进展", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    const workbench = page.getByLabel("今日阅读工作台");
    await expect(workbench).toContainText("执行统计建议");
    await expect(page.getByLabel("今日卡片")).toHaveCount(0);
    await expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);

    const localProgress = page.getByLabel("本地阅读队列").getByLabel("本地进展", { exact: true });
    await expect(localProgress).toContainText("阅读进度");
    await expect(localProgress).toContainText("待整理");
    await expect(localProgress.locator(".dashboard-local-progress-metric", { hasText: "待整理" })).toContainText("1");
    await expect(localProgress.locator(".dashboard-local-progress-metric", { hasText: "本地候选" })).toContainText("1");
    await expect(localProgress).toContainText("下一本可整理《代码整洁之道》");

    await workbench.getByRole("button", { name: /执行统计建议/ }).click();
    await expect(page.getByRole("heading", { name: /阅读报告$/ })).toBeVisible();
    await openPrimaryNav(page, "总览");
    await expect(page.getByLabel("今日卡片")).toHaveCount(0);
  });

  test("T7 三维 selector 统一候选来源并保持候选与整理状态正交", async ({ page }) => {
    await installTauriMock(page, { t7SelectorStates: true });
    await page.goto("/");

    const localQueue = page.getByLabel("本地阅读队列");
    const reviewColumn = localQueue.locator(".dashboard-queue-column", { hasText: "待整理" });
    const candidateColumn = localQueue.locator(".dashboard-queue-column", { hasText: "本地候选" });

    await expect(reviewColumn).toContainText("中国通史");
    await expect(reviewColumn).toContainText("手动");
    await expect(reviewColumn).toContainText("代码整洁之道");
    await expect(reviewColumn).not.toContainText("深度工作");

    await expect(candidateColumn).toContainText("中国通史");
    await expect(candidateColumn).toContainText("有声书 · 轻管理候选");
    await expect(candidateColumn).not.toContainText("AI 推荐 · 未确认书源");

    await openShelfSubNav(page, "候选书架");
    const candidateShelfItems = page.getByLabel("候选书架条目");
    await expect(candidateShelfItems).toContainText("中国通史");
    await expect(candidateShelfItems).toContainText("有声书 · 轻管理候选");

    await openPrimaryNav(page, "笔记");
    await expect(page.getByLabel("建议复盘")).toContainText("中国通史");
    await expect(page.getByLabel("建议复盘")).toContainText("手动");

    await openReadingReviewSubNav(page, "书籍复盘");
    const candidatePanel = page.getByLabel("建议生成复盘");
    await expect(candidatePanel).toContainText("中国通史");
    await expect(candidatePanel).toContainText("手动");
    await expect(candidatePanel).not.toContainText("深度工作");
  });

  test("总览空缓存通过状态摘要和工作台恢复且不重复今日卡片", async ({ page }) => {
    await installTauriMock(page, { emptyData: true });
    await page.goto("/");

    await expect(page.getByLabel("今日卡片")).toHaveCount(0);
    await expect(page.getByLabel("总览状态").getByRole("button", { name: "同步书架" })).toBeVisible();
    const workbench = page.getByLabel("今日阅读工作台");
    await expect(workbench).toContainText("同步书架缓存");
    await expect(workbench.getByRole("button")).toHaveCount(1);
    await expect(page.getByLabel("本地进展", { exact: true })).toContainText("还没有本地进展");
    await expect(page.getByLabel("本地进展", { exact: true })).toContainText("待积累");

    await workbench.getByRole("button", { name: /同步书架缓存/ }).click();
    await expect(page.getByLabel("书架为空")).toBeVisible();
  });

  test("总览补充今日卡片在窄屏下保持单列且不溢出", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page, { cachedBookDecision: true });
    await page.goto("/");

    await openShelfSubNav(page, "候选书架");
    await page.getByTestId("generate-book-decision").click();
    await selectBookDecisionCandidate(page, "月亮与六便士");
    await page.getByRole("button", { name: "下一步" }).click();
    await page.getByRole("button", { name: "生成决策" }).click();
    await expect(page.getByLabel("选书决策结果")).toBeVisible();
    await openPrimaryNav(page, "总览");
    await expect(page.getByLabel("今日阅读工作台")).toContainText("执行选书决策");
    await expect(page.getByLabel("今日卡片")).toContainText("本地阅读报告");
    await expect(page.getByLabel("本地进展", { exact: true })).toContainText("阅读进度");
    await expectNoHorizontalOverflow(page);

    const layout = await readDailyReadingCardLayout(page);
    const progressLayout = await readDashboardLocalProgressLayout(page);
    expect(layout.gridColumnCount).toBe(1);
    expect(layout.panelLeft).toBeGreaterThanOrEqual(0);
    expect(layout.panelRight).toBeLessThanOrEqual(layout.viewportWidth);
    expect(layout.buttonWidth).toBeLessThanOrEqual(layout.cardWidth);
    expect(layout.footerTop).toBeGreaterThanOrEqual(layout.copyBottom);
    expect(progressLayout.gridColumnCount).toBe(1);
    expect(progressLayout.metricGridColumnCount).toBe(2);
    expect(progressLayout.panelLeft).toBeGreaterThanOrEqual(0);
    expect(progressLayout.panelRight).toBeLessThanOrEqual(progressLayout.viewportWidth);
  });

  test("总览长统计建议自然换行并保持完整可读", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installTauriMock(page, { longStatsAction: true });
    await page.goto("/");

    await expect(page.getByLabel("今日阅读工作台")).toContainText("执行统计建议");
    const suggestion = page.getByLabel("下周期建议").locator(".dashboard-next-action-list li span").first();
    await expect(suggestion).toContainText("把“长读”变成可复制");
    await expect(suggestion).toContainText("如本月的专辑类");

    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      const layout = await suggestion.evaluate((element) => {
        const style = window.getComputedStyle(element);
        return {
          height: element.getBoundingClientRect().height,
          lineHeight: Number.parseFloat(style.lineHeight),
          whiteSpace: style.whiteSpace,
          lineClamp: style.getPropertyValue("-webkit-line-clamp"),
          horizontalOverflow: element.scrollWidth - element.clientWidth,
          verticalOverflow: element.scrollHeight - element.clientHeight
        };
      });
      expect(layout.whiteSpace).not.toBe("nowrap");
      expect(["", "none"]).toContain(layout.lineClamp);
      expect(layout.height).toBeGreaterThan(layout.lineHeight * 2);
      expect(layout.horizontalOverflow).toBeLessThanOrEqual(1);
      expect(layout.verticalOverflow).toBeLessThanOrEqual(1);
      await expectNoHorizontalOverflow(page);
    }
  });

  test("总览没有候选书时只给发现页保存候选主路径", async ({ page }) => {
    await installTauriMock(page, { emptyCandidateStates: true });
    await page.goto("/");

    const workbench = page.getByLabel("今日阅读工作台");
    await expect(workbench).not.toContainText("从书架发现相似书");
    await expect(workbench).not.toContainText("查看候选《月亮与六便士》");
    const candidateQueue = page.getByLabel("本地候选", { exact: true });
    await expect(candidateQueue).toContainText("暂无候选书，可在发现页搜索后保存。");
    await candidateQueue.getByRole("button", { name: "去发现" }).click();
    await expect(page.getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”")).toBeVisible();
    await openPrimaryNav(page, "总览");
    await expect(page.getByLabel("本地候选", { exact: true })).toContainText("暂无候选书");
  });

  test("总览没有复盘信号时只给笔记中心同步主路径", async ({ page }) => {
    await installTauriMock(page, { emptyReviewSignals: true });
    await page.goto("/");

    const todayActions = page.getByLabel("今日阅读工作台");
    await expect(todayActions).toContainText("去笔记中心同步笔记");
    await expect(todayActions).not.toContainText("整理最近笔记");
    await expect(todayActions).not.toContainText("查看书籍复盘");
    await expect(page.getByLabel("待整理")).toContainText("暂无本地待整理书籍");
    await page.getByLabel("待整理").getByRole("button", { name: "查看笔记" }).click();
    await expect(page.getByRole("heading", { name: "笔记中心", level: 2, exact: true })).toBeVisible();
    await openPrimaryNav(page, "总览");
    await todayActions.getByRole("button", { name: /去笔记中心同步笔记/ }).click();
    await expect(page.getByRole("heading", { name: "笔记中心", level: 2, exact: true })).toBeVisible();
  });

  test("总览 AI 未配置时只给配置 Provider 主路径", async ({ page }) => {
    await installTauriMock(page, { hasAiCredential: false });
    await page.goto("/");

    const todayActions = page.getByLabel("今日阅读工作台");
    await expect(todayActions).toContainText("配置 AI Provider");
    await expect(todayActions).not.toContainText("查看书籍复盘");
    await expect(todayActions.locator("button").filter({ hasText: "配置 AI Provider" })).toHaveCount(1);

    await todayActions.getByRole("button", { name: /配置 AI Provider/ }).click();
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
    await openSettingsCategory(page, "AI 设置");
    await expect(page.getByRole("heading", { name: "未配置 AI Provider" })).toBeVisible();
  });

  test("总览将统计建议和已生成选书决策纳入动作排序", async ({ page }) => {
    await installTauriMock(page, { cachedBookDecision: true });
    await page.goto("/");

    await openShelfSubNav(page, "候选书架");
    await page.getByTestId("generate-book-decision").click();
    await selectBookDecisionCandidate(page, "月亮与六便士");
    await page.getByRole("button", { name: "下一步" }).click();
    await page.getByRole("button", { name: "生成决策" }).click();
    await expect(page.getByLabel("选书决策结果")).toBeVisible();
    await expect(await getInvokeCount(page, "summarize_book_decision")).toBe(0);

    await openPrimaryNav(page, "总览");
    const workbench = page.getByLabel("今日阅读工作台");
    await expect(workbench.locator(".daily-workbench-primary")).toContainText("继续看《深度工作》");
    await expect(workbench.getByLabel("备选动作").getByRole("button")).toHaveText([
      /复盘《代码整洁之道》/,
      /执行选书决策：月亮与六便士/
    ]);
    await expect(workbench).not.toContainText("执行统计建议");
    await expect(workbench).not.toContainText("查看候选《月亮与六便士》");
    await expect(workbench.getByRole("button")).toHaveCount(3);
    const dailyCard = page.getByLabel("今日卡片");
    await expect(dailyCard).toContainText("这周期最值得处理");
    await expect(dailyCard).toContainText("保留固定深度阅读时段");
    await expect(dailyCard).toContainText("本地阅读报告");
    await expect(dailyCard).not.toContainText("月亮与六便士");
    await expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);

    await dailyCard.getByRole("button", { name: /查看阅读报告/ }).click();
    await expect(page.getByRole("heading", { name: /阅读报告$/ })).toBeVisible();
    await openPrimaryNav(page, "总览");
    await workbench.getByRole("button", { name: /执行选书决策/ }).click();
    await expect(page.getByLabel("选书决策结果")).toBeVisible();
  });

  test("总览无最近阅读时提供本书阅读指南入口", async ({ page }) => {
    await installTauriMock(page, { noRecentReadingEntries: true });
    await page.goto("/");

    const todayActions = page.getByLabel("今日阅读工作台");
    await expect(todayActions).toContainText("打开《深度工作》阅读指南");
    await expect(todayActions).not.toContainText("继续看《深度工作》");

    await todayActions.getByRole("button", { name: /打开《深度工作》阅读指南/ }).click();
    await expect(page.getByRole("heading", { name: "围绕《深度工作》规划下一步" })).toBeVisible();
    await expect(await getInvokeCount(page, "summarize_reading_route")).toBe(0);
  });

  test("单本复盘读取真实笔记前不查询缓存也不允许生成", async ({ page }) => {
    await installTauriMock(page, { bookNotesMode: "delayed" });
    await page.goto("/");

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /代码整洁之道/);
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();

    await expect(page.getByRole("heading", { name: "《代码整洁之道》书籍复盘" })).toBeVisible();
    await expect(page.getByText("正在读取当前书真实笔记")).toBeVisible();
    await expect(page.getByRole("button", { name: "读取笔记中" })).toBeDisabled();
    expect(await getInvokeCount(page, "get_latest_book_notes_summary")).toBe(0);
    expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);

    await expect(page.getByRole("heading", { name: "主题标签" })).toBeVisible();
    expect(await getInvokeCount(page, "get_book_notes")).toBe(1);
    expect(await getInvokeCount(page, "get_latest_book_notes_summary")).toBe(2);
    expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);

    await page.getByRole("button", { name: "返回书籍详情" }).click();
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();
    await expect(page.getByRole("heading", { name: "主题标签" })).toBeVisible();
    expect(await getInvokeCount(page, "get_book_notes")).toBe(1);
  });

  test("快照式全量归纳创建后等待显式继续，并在完成后读取正式资产", async ({ page }) => {
    await installTauriMock(page, { noteSynthesisMode: "lifecycle" });
    await page.goto("/");

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /代码整洁之道/);
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();

    await expect(page.getByRole("tab", { name: "快速复盘（抽样）" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("完整复盘任务")).toHaveCount(0);
    await page.getByRole("tab", { name: "完整复盘（快照）" }).click();
    const synthesisCard = page.getByLabel("完整复盘任务");
    await expect(synthesisCard).toBeVisible();
    await expect(synthesisCard).toContainText("当前可处理笔记：3 条");
    await expect(synthesisCard.getByRole("button", { name: "创建本地快照" })).toBeDisabled();
    await synthesisCard.getByRole("checkbox").check();
    await synthesisCard.getByRole("button", { name: "创建本地快照" }).click();

    await expect(synthesisCard).toContainText("已创建，等待继续");
    await expect(synthesisCard.getByRole("button", { name: "开始发送并归纳" })).toBeVisible();
    await expect(page.getByRole("button", { name: "生成快速复盘" })).toHaveCount(0);
    expect(await getInvokeCount(page, "start_note_synthesis")).toBe(1);
    expect(await getInvokeCount(page, "continue_note_synthesis")).toBe(0);
    expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);

    const cachedSummaryCountBeforeContinue = await getInvokeCount(page, "get_latest_book_notes_summary");
    await synthesisCard.getByRole("button", { name: "开始发送并归纳" }).click();

    await expect(synthesisCard).toContainText("完整复盘已完成");
    await expect(synthesisCard.locator(".ai-summary-synthesis-progress span")).toHaveAttribute("style", /width: 100%/);
    await expect(synthesisCard.getByRole("button", { name: "查看完整复盘" })).toHaveCount(0);
    await expect(page.getByLabel("书籍复盘概览")).toContainText("正式 full-v1 资产");
    await expect(page.getByLabel("书籍复盘数据边界")).toContainText("基于任务快照中的 3 / 3 条笔记生成");
    expect(await getInvokeCount(page, "continue_note_synthesis")).toBe(1);
    expect(await getInvokeCount(page, "get_latest_book_notes_summary")).toBeGreaterThan(cachedSummaryCountBeforeContinue);
    expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
  });

  test("完整复盘预览读取失败后提供重试并恢复任务卡", async ({ page }) => {
    await installTauriMock(page, {
      hasCredential: true,
      hasAiCredential: true,
      noteSynthesisMode: "lifecycle",
      noteSynthesisPreviewFailure: true
    });
    await page.goto("/");

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /代码整洁之道/);
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();
    await page.getByRole("tab", { name: "完整复盘（快照）" }).click();

    const errorCallout = page.getByRole("alert", { name: "完整复盘状态读取失败" });
    await expect(errorCallout).toContainText("完整复盘预览首次读取失败");
    await errorCallout.getByRole("button", { name: "重新读取完整复盘状态" }).click();
    await expect(page.getByLabel("完整复盘任务")).toBeVisible();
    await expect(page.getByLabel("完整复盘状态读取失败")).toHaveCount(0);
  });

  test("单本复盘真实空笔记时不查询缓存也不允许生成", async ({ page }) => {
    await installTauriMock(page, { bookNotesMode: "empty" });
    await page.goto("/");

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /代码整洁之道/);
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();

    await expect(page.getByText("没有可总结的划线或想法")).toBeVisible();
    await expect(page.getByRole("button", { name: "生成快速复盘", exact: true })).toBeDisabled();
    expect(await getInvokeCount(page, "get_book_notes")).toBe(1);
    expect(await getInvokeCount(page, "get_latest_book_notes_summary")).toBe(0);
    expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
  });

  test("单本复盘真实笔记读取失败后可重试且只在成功后查询缓存", async ({ page }) => {
    await installTauriMock(page, { bookNotesMode: "failOnce" });
    await page.goto("/");

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /代码整洁之道/);
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();

    await expect(page.getByRole("alert")).toContainText("真实笔记读取失败");
    await expect(page.getByRole("alert")).toContainText("真实笔记首次读取失败");
    await expect(page.getByRole("button", { name: "生成快速复盘", exact: true })).toBeDisabled();
    expect(await getInvokeCount(page, "get_book_notes")).toBe(1);
    expect(await getInvokeCount(page, "get_latest_book_notes_summary")).toBe(0);

    await page.getByRole("button", { name: "重新读取笔记" }).click();
    await expect(page.getByRole("heading", { name: "主题标签" })).toBeVisible();
    expect(await getInvokeCount(page, "get_book_notes")).toBe(2);
    expect(await getInvokeCount(page, "get_latest_book_notes_summary")).toBe(2);
    expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
  });

  test("单本复盘只有显式点击才标记已整理并从总览复盘动作移除", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await expect(page.getByLabel("今日阅读工作台")).toContainText("复盘《代码整洁之道》");

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /代码整洁之道/);
    await expect(page.getByRole("heading", { name: "代码整洁之道" })).toBeVisible();
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();
    await expect(page.getByRole("heading", { name: "《代码整洁之道》书籍复盘" })).toBeVisible();
    await expect(page.getByLabel("复盘整理状态")).toContainText("待整理");
    await expect(page.getByLabel("复盘整理状态")).toContainText("手动标记为已整理");

    const stateUpdateCount = await getInvokeCount(page, "patch_reading_item_state");
    await page.getByRole("button", { name: "复制快速复盘" }).click();
    await expect(page.getByLabel("通知").getByText("已复制：复盘文档")).toBeVisible();
    await expect(await getInvokeCount(page, "patch_reading_item_state")).toBe(stateUpdateCount);

    await page.getByRole("button", { name: "复制行动清单" }).click();
    await expect(page.getByLabel("通知").getByText("已复制：行动清单")).toBeVisible();
    await expect(await getInvokeCount(page, "patch_reading_item_state")).toBe(stateUpdateCount);

    await page.getByRole("button", { name: "复制复盘问题" }).click();
    await expect(page.getByLabel("通知").getByText("已复制：复盘问题")).toBeVisible();
    await expect(await getInvokeCount(page, "patch_reading_item_state")).toBe(stateUpdateCount);

    const reviewExportButton = page.getByRole("button", { name: "导出快速复盘" });
    await reviewExportButton.click();
    const reviewExportDialog = page.getByRole("dialog", { name: "导出书籍复盘" });
    await expect(reviewExportDialog).toBeVisible();
    await expect(reviewExportDialog).not.toContainText("更改保存位置");
    await reviewExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(page.getByLabel("通知").getByText("已完成 1 个导出目标。")).toBeVisible();
    await expect(reviewExportDialog).toContainText("deep-work-ai-summary.md");
    await reviewExportDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(reviewExportButton).toBeFocused();
    await expect(await getInvokeCount(page, "patch_reading_item_state")).toBe(stateUpdateCount);

    await page.getByLabel("复盘整理状态").getByRole("button", { name: "标记已整理" }).click();
    await expect(page.getByLabel("通知").getByText("已标记为「已整理」")).toBeVisible();
    await expect(page.getByLabel("复盘整理状态")).toContainText("已整理");
    await expect(page.getByLabel("复盘整理状态").getByRole("button", { name: "标记已整理" })).toHaveCount(0);
    await expect(await getInvokeCount(page, "patch_reading_item_state")).toBe(stateUpdateCount + 1);
    await expect(await getLastInvokeArgs(page, "patch_reading_item_state")).toMatchObject({
      itemId: "book-code-review",
      patch: {
        organizeStatus: "organized"
      },
      meta: {
        itemKind: "book",
        title: "代码整洁之道",
        author: "Robert C. Martin"
      }
    });

    await openPrimaryNav(page, "总览");
    await expect(page.getByLabel("今日阅读工作台")).not.toContainText("复盘《代码整洁之道》");
    // 待整理队列仍由 T7 统一迁移 selector；T4 只验证写入通道已改为 organizeStatus patch。
  });

  test("发现页输入与提交不会移动搜索区，只有提交才替换浏览内容", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");
    await openPrimaryNav(page, "发现");

    const title = page.getByRole("heading", { name: "发现", level: 2, exact: true });
    await expect(title).toHaveCount(1);
    await expect(title).toBeVisible();
    const search = page.getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”");
    const seeds = page.getByLabel("从我的书架出发", { exact: true });
    await expect(seeds).toBeVisible();
    const refresh = page.getByRole("region", { name: "个性化推荐", exact: true })
      .getByRole("button", { name: "刷新推荐", exact: true });
    await expect(refresh).toBeEnabled();
    const recommendationCount = await getInvokeCount(page, "get_recommendations");
    await refresh.click();
    await expect.poll(() => getInvokeCount(page, "get_recommendations")).toBe(recommendationCount + 1);
    const initial = await search.boundingBox();
    if (!initial) throw new Error("搜索框不可见");
    const searchCount = await getInvokeCount(page, "search_books");

    await search.fill("深度工作");
    await expect(seeds).toBeVisible();
    await expect(search).toBeFocused();
    expect(await getInvokeCount(page, "search_books")).toBe(searchCount);
    await expect.poll(async () => {
      const current = await search.boundingBox();
      return current ? Math.max(Math.abs(current.x - initial.x), Math.abs(current.y - initial.y)) : Infinity;
    }).toBeLessThanOrEqual(1);

    await search.press("Enter");
    await expect.poll(() => getInvokeCount(page, "search_books")).toBe(searchCount + 1);
    await expect(seeds).toHaveCount(0);
    await expect.poll(async () => {
      const current = await search.boundingBox();
      return current ? Math.max(Math.abs(current.x - initial.x), Math.abs(current.y - initial.y)) : Infinity;
    }).toBeLessThanOrEqual(1);
    await search.fill("");
    await expect(seeds).toHaveCount(0);
    await page.getByRole("button", { name: "清空搜索" }).click();
    await expect(seeds).toBeVisible();
    await expect(search).toBeFocused();
  });

  test("发现页失败后可重搜，翻页沿用已提交的关键词和范围", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");
    await page.evaluate(() => {
      const bridge = (window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      }).__TAURI_INTERNALS__;
      const invoke = bridge.invoke.bind(bridge);
      let searchCalls = 0;
      bridge.invoke = async (command, args) => {
        const response = await invoke(command, args);
        if (command !== "search_books") return response;
        if (++searchCalls === 1) throw { message: "测试搜索暂时失败" };
        const payload = response as { result: { hasMore: boolean } };
        return { ...payload, result: { ...payload.result, hasMore: searchCalls === 2 } };
      };
    });
    await openPrimaryNav(page, "发现");
    const search = page.getByRole("textbox", { name: "搜索书名、作者或主题" });
    const scopes = page.getByRole("group", { name: "搜索范围" });
    await scopes.getByRole("button", { name: "电子书", exact: true }).click();
    await search.fill("三体");
    await search.press("Enter");
    await expect(page.getByText("测试搜索暂时失败")).toBeVisible();
    await search.press("Enter");
    await expect(page.getByRole("heading", { name: "2 条可浏览结果" })).toBeVisible();
    await expect(page.getByText("测试搜索暂时失败")).toHaveCount(0);
    await search.fill("草稿关键词");
    await scopes.getByRole("button", { name: "听书", exact: true }).click();
    await expect.poll(() => getInvokeCount(page, "search_books")).toBe(2);
    await page.locator(".search-results").getByRole("button", { name: "加载更多", exact: true }).click();
    await expect.poll(() => getLastInvokeArgs(page, "search_books")).toMatchObject({ keyword: "三体", scope: 10, maxIdx: 2 });
    await expect(page.getByText("已提交：三体 · 电子书")).toBeVisible();
  });

  test("成果按书聚合展示并可查看书籍成果详情", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openReadingReviewSubNav(page, "阅读指南");

    await expect(page.getByLabel("阅读指南成果列表")).toBeVisible();
    await expect(page.getByLabel("阅读指南成果状态")).toContainText("书籍");
    await expect(page.getByLabel("阅读指南成果状态")).toContainText("本书指南");
    await expect(page.getByLabel("阅读指南成果状态")).toContainText("跨书路线");
    await expect(page.getByLabel("阅读指南成果状态")).toContainText("最近更新");
    await expect(page.getByRole("heading", { name: "阅读指南", level: 2, exact: true })).toHaveCount(1);
    const results = page.getByLabel("已生成阅读指南", { exact: true });
    await expect(results).toBeVisible();
    await expect(page.getByLabel("阅读工作流模板")).toBeVisible();
    expect(await results.evaluate((section) => {
      const templates = document.querySelector('[aria-label="阅读工作流模板"]');
      return templates !== null && Boolean(section.compareDocumentPosition(templates) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);

    const deepWorkAsset = page.locator(".ai-asset-card").filter({ hasText: "深度工作" });
    await expect(deepWorkAsset).toContainText("书籍复盘");
    await expect(deepWorkAsset).toContainText("本书指南");
    await expect(deepWorkAsset).toContainText("1 条跨书路线");
    await expect(deepWorkAsset).toContainText("建议更新");
    await expect(deepWorkAsset).toContainText("进度 42%");
    const typeFilters = page.getByRole("group", { name: "按成果类型筛选" });
    await typeFilters.getByRole("button", { name: "跨书路线", exact: true }).click();
    await expect(typeFilters.getByRole("button", { name: "跨书路线", pressed: true })).toBeVisible();
    await expect(deepWorkAsset).toBeVisible();
    await page.getByRole("textbox", { name: "搜索阅读成果" }).fill("没有这个书名");
    await expect(page.getByLabel("筛选无阅读成果")).toBeVisible();
    await expect(deepWorkAsset).toHaveCount(0);
    await page.getByRole("textbox", { name: "搜索阅读成果" }).fill("");
    await deepWorkAsset.click();

    const assetDetail = page.getByLabel("书籍阅读成果详情");
    await expect(assetDetail).toBeVisible();
    await expect(assetDetail.getByRole("heading", { name: "深度工作", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: /阅读指南 1/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /跨书路线 2/, selected: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: /书籍复盘 1/ })).toBeVisible();
    const crossRouteSection = page.getByRole("region", { name: "跨书路线", exact: true });
    await expect(crossRouteSection).toContainText("以本书为起点的跨书路线");
    await expect(crossRouteSection).toContainText("包含本书的其他路线");
    await expect(crossRouteSection).toContainText("深度工作 -> 月亮与六便士 -> 原则");
    await expect(crossRouteSection).toContainText("掌控习惯 -> 深度工作");
    await expect(crossRouteSection).toContainText("跨书路线历史");
    await page.getByLabel("以本书为起点的跨书路线").getByRole("button", { name: "查看路线" }).click();
    await expect(page.getByLabel("AI 结果版本详情")).toContainText("准备更新指南");
    await expect(page.getByLabel("AI 结果版本详情")).not.toContainText("重新生成前应核对");
    await page.getByRole("button", { name: "准备更新指南" }).click();
    await expect(page.getByRole("dialog", { name: "更新前确认" })).toContainText("重新生成前应核对");
    await expect(page.getByRole("dialog", { name: "更新前确认" })).toContainText("暂无下一步行动反馈记录");
    await expect(page.getByRole("dialog", { name: "更新前确认" })).not.toContainText("基于本地缓存");
    await page.getByRole("button", { name: "进入生成页确认更新" }).click();
    await expect(page.getByRole("heading", { name: "围绕《深度工作》规划下一步" })).toBeVisible();
    await expect(page.getByLabel("准备更新上下文")).toContainText("正在准备更新上一版阅读指南");
    await expect(page.getByLabel("准备更新上下文")).toContainText("已恢复上一版候选范围：1 / 1 本候选已纳入。");
    await expect(page.getByLabel("阅读指南输入范围")).toContainText("1 / 1 本候选已纳入");
    await expect(page.getByRole("button", { name: "生成更新版本" })).toBeEnabled();
    await expect(await getInvokeCount(page, "summarize_reading_route")).toBe(0);
    await openReadingReviewSubNav(page, "阅读指南");
    await deepWorkAsset.click();
    await expect(page.getByLabel("书籍阅读成果详情")).toContainText("《深度工作》阅读指南");
    await expect(page.getByLabel("书籍阅读成果详情")).toContainText("查看指南");
    await expect(page.getByLabel("书籍阅读成果详情")).not.toContainText("Scope");

    await page.getByRole("tab", { name: /书籍复盘 1/ }).click();
    await expect(page.getByLabel("书籍阅读成果详情")).toContainText("《深度工作》书籍复盘");
    await expect(page.getByLabel("书籍阅读成果详情")).toContainText("查看复盘");
    await expect(page.getByLabel("书籍阅读成果详情")).not.toContainText("Scope");
    await expect(await getInvokeCount(page, "list_ai_asset_summaries")).toBeGreaterThan(0);
    await expect(await getInvokeCount(page, "get_ai_asset_detail")).toBeGreaterThan(0);
  });

  test("成果书籍复盘详情可将洞察和行动带入 AI 阅读助手", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openReadingReviewSubNav(page, "阅读指南");
    const deepWorkAsset = page.locator(".ai-asset-card").filter({ hasText: "深度工作" });
    await deepWorkAsset.click();
    await page.getByRole("tab", { name: /书籍复盘 1/ }).click();
    await page.getByLabel("当前书籍复盘").getByRole("button", { name: "查看复盘" }).click();

    const detail = page.getByLabel("AI 结果版本详情");
    await expect(detail).toContainText("反馈沉淀");
    await expect(detail.getByLabel("阅读洞察")).toContainText("关注每日复盘和可执行习惯");
    await expect(detail.getByLabel("下一步行动")).toContainText("为阅读和工作分别保留固定深度时段");
    await expect(detail.getByLabel("复盘问题")).toContainText("我每天是否保留了不被打断的深度时段？");

    const assistant = page.getByRole("complementary", { name: "AI 阅读助手" });
    const assistantInput = assistant.getByPlaceholder("问一个阅读问题");

    await detail.getByLabel("阅读洞察").getByRole("button", { name: "问这个问题" }).first().click();
    await expect(assistant).toBeVisible();
    await expect(assistantInput).toHaveValue(/围绕这个复盘问题继续追问/);
    await expect(assistantInput).toHaveValue(/我每天是否保留了不被打断的深度时段？/);
    await expect(assistantInput).toHaveValue(/关联洞察：「关注每日复盘和可执行习惯」/);
    await expect(assistant.getByRole("button", { name: "生成书籍复盘" })).toHaveCount(0);
    await assistant.getByRole("button", { name: "关闭 AI 阅读助手" }).click();

    await detail.getByLabel("阅读洞察").getByRole("button", { name: "围绕洞察追问" }).first().click();
    await expect(assistant).toBeVisible();
    await expect(assistantInput).toHaveValue(/围绕这条阅读洞察继续追问/);
    await expect(assistantInput).toHaveValue(/关注每日复盘和可执行习惯/);
    await expect(assistant.getByRole("button", { name: "生成书籍复盘" })).toHaveCount(0);
    await assistant.getByRole("button", { name: "关闭 AI 阅读助手" }).click();

    await detail.getByLabel("反馈沉淀").getByRole("button", { name: "追问" }).click();
    await expect(assistant).toBeVisible();
    await expect(assistantInput).toHaveValue(/围绕当前复盘中的反馈沉淀继续追问/);
    await expect(assistantInput).toHaveValue(/上次反馈已确认固定深度时段有价值/);
    await expect(assistant.getByRole("button", { name: "生成书籍复盘" })).toHaveCount(0);
    await assistant.getByRole("button", { name: "关闭 AI 阅读助手" }).click();

    await detail.getByLabel("下一步行动").getByRole("button", { name: "拆解" }).click();
    await expect(assistant).toBeVisible();
    await expect(assistantInput).toHaveValue(/围绕这条下一步行动继续拆解/);
    await expect(assistantInput).toHaveValue(/为阅读和工作分别保留固定深度时段/);
    await expect(assistant.getByRole("button", { name: "生成书籍复盘" })).toHaveCount(0);
  });

  test("桌面端主流程可导航并使用本地命令 mock 数据", async ({ page }) => {
    await installTauriMock(page, { hasImaCredential: true });
    await page.goto("/");

    await expect(page.getByLabel("应用窗口控制").getByText("WxReadMaster")).toBeVisible();
    await expect(page.getByLabel("书架摘要")).toContainText("书架条目");
    await expect(page.getByLabel("总览状态")).toContainText("已连接本地阅读工作台");
    await expect(page.getByLabel("总览状态").getByRole("button", { name: "打开设置" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "今日最值得做" })).toBeVisible();
    await expect(page.getByLabel("今日阅读工作台")).toContainText("继续看《深度工作》");
    await expect(page.getByLabel("今日阅读工作台")).toContainText("复盘《代码整洁之道》");
    await expect(page.getByLabel("今日阅读工作台")).toContainText("执行统计建议");
    await expect(page.getByRole("navigation", { name: "总览快捷入口" }).getByRole("button")).toHaveCount(4);
    await expect(page.getByRole("heading", { name: "继续读、待整理和候选书" })).toBeVisible();
    await expect(page.getByLabel("本地阅读队列")).toContainText("只读取本机缓存和本地整理状态");
    await expect(page.getByLabel("继续读")).toContainText("深度工作");
    await expect(page.getByLabel("待整理")).toContainText("代码整洁之道");
    await expect(page.getByLabel("本地候选")).toContainText("月亮与六便士");
    await expect(page.getByLabel("下周期建议")).toContainText("保留固定深度阅读时段");
    await expect(page.getByLabel("下周期建议").getByRole("button", { name: "查看完整复盘" })).toBeVisible();
    await expect(await getInvokeCount(page, "get_latest_reading_stats_review")).toBeGreaterThan(0);
    await expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);
    await page.getByLabel("本地候选").getByRole("button", { name: /月亮与六便士/ }).click();
    await expect(page.getByRole("heading", { name: "月亮与六便士" })).toBeVisible();
    await openPrimaryNav(page, "总览");
    await page.getByLabel("今日阅读工作台").getByRole("button", { name: /继续看《深度工作》/ }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await expect(page.getByLabel("阅读进度")).toContainText("42%");
    await openPrimaryNav(page, "总览");
    await expect(page.getByLabel("微信读书概况").getByRole("heading", { name: "最近阅读" })).toBeVisible();
    await expect(page.getByLabel("最近电子书进度").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await page.getByLabel("最近电子书进度").getByRole("button", { name: /深度工作/ }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await expect(page.getByLabel("阅读进度")).toContainText("42%");
    await openPrimaryNav(page, "总览");
    await page.getByRole("button", { name: "折叠侧边栏" }).click();
    await expect(page.locator(".app-frame")).toHaveClass(/sidebar-collapsed/);
    await page.getByRole("button", { name: "展开侧边栏" }).click();
    await expect(page.locator(".app-frame")).not.toHaveClass(/sidebar-collapsed/);

    await openShelfSubNav(page, "微信书架");
    await expect(page.getByLabel("书架子菜单").getByRole("button", { name: "微信书架" })).toBeVisible();
    await expect(page.getByLabel("书架子菜单").getByRole("button", { name: "候选书架" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "微信书架", level: 2, exact: true })).toBeVisible();
    await openPrimaryNav(page, "书架");
    await expect(page.getByLabel("书架子菜单")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "微信书架", level: 2, exact: true })).toBeVisible();
    await openPrimaryNav(page, "书架");
    await expect(page.getByLabel("书架子菜单").getByRole("button", { name: "微信书架" })).toBeVisible();
    const shelfSearchInput = page.getByPlaceholder("按书名、作者或分类筛选书架");
    await shelfSearchInput.evaluate((input) => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      input.dispatchEvent(new CompositionEvent("compositionupdate", { data: "dang" }));
      input.value = "dang";
      input.dispatchEvent(new InputEvent("input", { data: "dang", inputType: "insertCompositionText", bubbles: true, isComposing: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { data: "当" }));
      input.value = "当";
      input.dispatchEvent(new InputEvent("input", { data: "当", inputType: "insertText", bubbles: true, isComposing: false }));
    });
    await expect(shelfSearchInput).toHaveValue("当");
    await expect(shelfSearchInput).not.toHaveValue(/dang/);
    await shelfSearchInput.fill("");
    const shelfEntries = page.getByLabel("书架条目");
    const shelfCategoryFilter = page.getByLabel("书架父分类");
    await shelfCategoryFilter.getByRole("button", { name: "历史" }).click();
    await expect(shelfEntries.getByLabel("中国通史 有声书")).toBeVisible();
    await expect(shelfEntries.getByLabel("深度工作 电子书")).toHaveCount(0);
    await shelfCategoryFilter.getByRole("button", { name: "全部", exact: true }).click();
    await expect(shelfCategoryFilter.getByRole("button", { name: "计算机 2" })).toHaveCount(1);
    await expect(shelfCategoryFilter.getByRole("button", { name: "计算机-编程设计" })).toHaveCount(0);
    await expect(shelfCategoryFilter.getByRole("button", { name: "计算机-人工智能" })).toHaveCount(0);
    await expect(shelfCategoryFilter.getByRole("button", { name: "语言 1" })).toHaveCount(0);
    await page.getByRole("button", { name: /展开更多/ }).click();
    await expect(shelfCategoryFilter.getByRole("button", { name: "语言 1" })).toBeVisible();
    await page.getByRole("button", { name: "收起分类" }).click();
    await shelfCategoryFilter.getByRole("button", { name: "计算机 2" }).click();
    await expect(shelfEntries.getByLabel("代码整洁之道 电子书")).toBeVisible();
    await expect(shelfEntries.getByLabel("人工智能入门 电子书")).toBeVisible();
    await expect(shelfEntries.getByLabel("深度工作 电子书")).toHaveCount(0);
    await expect(shelfEntries.getByLabel("中国通史 有声书")).toHaveCount(0);
    await shelfCategoryFilter.getByRole("button", { name: "全部", exact: true }).click();
    const historyAlbumCard = shelfEntries.getByLabel("中国通史 有声书");
    await historyAlbumCard.getByRole("button", { name: "中国通史 更多操作" }).click();
    await expect(historyAlbumCard.getByRole("menu", { name: "中国通史 操作菜单" })).toBeVisible();
    await historyAlbumCard.getByRole("menuitem", { name: "复制标题" }).click();
    await expect(page.getByLabel("通知").getByText("已复制「中国通史」")).toBeVisible();
    await expect(historyAlbumCard.getByRole("menu", { name: "中国通史 操作菜单" })).toHaveCount(0);
    await historyAlbumCard.getByRole("button", { name: "中国通史 更多操作" }).click();
    await historyAlbumCard.getByRole("menuitem", { name: "去发现页搜索" }).click();
    await expect(page.getByRole("heading", { name: "发现", level: 2, exact: true })).toBeVisible();
    await expect(page.getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”")).toHaveValue("中国通史");
    await openShelfSubNav(page, "微信书架");
    await historyAlbumCard.getByRole("button", { name: "中国通史 更多操作" }).click();
    await historyAlbumCard.getByRole("menuitem", { name: "保存候选" }).click();
    await expect(page.getByLabel("通知").getByText("已保存《中国通史》到本地候选")).toBeVisible();
    await expect(await getLastInvokeArgs(page, "patch_reading_item_state")).toMatchObject({
      itemId: "album-history",
      patch: {
        isCandidate: true,
        candidateSource: "light",
        sourceMeta: '{"savedFrom":"bookshelf"}'
      },
      meta: {
        itemKind: "album",
        title: "中国通史",
        author: "音频节目",
        category: "历史"
      }
    });

    const mpCard = shelfEntries.getByLabel("文章收藏 文章收藏");
    await mpCard.getByRole("button", { name: "文章收藏 更多操作" }).click();
    await expect(mpCard.getByRole("menu", { name: "文章收藏 操作菜单" })).toBeVisible();
    await expect(mpCard.getByRole("menuitem", { name: "保存候选" })).toBeVisible();
    await mpCard.getByRole("menuitem", { name: "保存候选" }).click();
    await expect(page.getByLabel("通知").getByText("已保存《文章收藏》到本地候选")).toBeVisible();
    await expect(page.getByRole("heading", { name: "文章收藏" })).toHaveCount(0);
    await expect(await getLastInvokeArgs(page, "patch_reading_item_state")).toMatchObject({
      itemId: "mp-collection",
      patch: {
        isCandidate: true,
        candidateSource: "light",
        sourceMeta: '{"savedFrom":"bookshelf"}'
      },
      meta: {
        itemKind: "mp",
        title: "文章收藏",
        category: "公众号"
      }
    });

    await openShelfSubNav(page, "候选书架");
    const candidateEntries = page.getByLabel("候选书架条目");
    await expect(candidateEntries).toContainText("中国通史");
    await expect(candidateEntries).toContainText("有声书");
    await expect(candidateEntries).toContainText("文章收藏");
    await expect(candidateEntries).toContainText("轻管理候选");
    await expect(candidateEntries.getByRole("button", { name: "移除" })).toHaveCount(0);
    const historyCandidateCard = candidateEntries.locator(".candidate-bookshelf-card").filter({ hasText: "中国通史" });
    await expect(historyCandidateCard).toHaveCount(1);
    await expect(historyCandidateCard.locator(".candidate-card-actions")).toHaveCount(0);
    await historyCandidateCard.getByRole("button", { name: "更多候选操作：中国通史" }).click();
    await expect(historyCandidateCard.getByRole("menu", { name: "候选操作" })).toBeVisible();
    await expect(historyCandidateCard.getByRole("menuitem", { name: "移除候选" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(historyCandidateCard.getByRole("menu", { name: "候选操作" })).toHaveCount(0);
    await historyCandidateCard.getByRole("button", { name: "更多候选操作：中国通史" }).click();
    await historyCandidateCard.getByRole("menuitem", { name: "移除候选" }).click();
    await expect(page.getByLabel("通知").getByText("已从候选书架移除《中国通史》")).toBeVisible();
    await expect(historyCandidateCard).toHaveCount(0);
    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /深度工作/);
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await expect(page.getByLabel("阅读进度")).toContainText("42%");
    await expect(page.getByRole("heading", { name: "2 个章节" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "本书管理" })).toBeVisible();
    await expect(page.getByLabel("本书管理")).not.toContainText("在读");
    await expect(page.getByLabel("本书整理状态")).toContainText("阅读中");
    await expect(page.getByLabel("本书整理状态")).toContainText("微信进度 42%");
    await expect(page.getByLabel("本书整理状态")).toContainText("本书阅读指南");
    const stateUpdateCountBeforeReviewing = await getInvokeCount(page, "patch_reading_item_state");
    await page.getByLabel("本地整理状态").getByRole("button", { name: /待整理/ }).click();
    await expect(page.getByLabel("通知").getByText("已标记为「待整理」")).toBeVisible();
    await expect(page.getByLabel("本书管理")).toContainText("待整理");
    await expect(page.getByLabel("本书整理状态")).toContainText("下一步是整理这本书");
    await expect(page.getByLabel("本书整理状态")).toContainText("书籍复盘");
    await expect(await getInvokeCount(page, "patch_reading_item_state")).toBe(stateUpdateCountBeforeReviewing + 1);
    await page.getByLabel("本书管理").getByRole("button", { name: /查看笔记/ }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await expect(page.getByText("真正有价值的成果，来自长时间无干扰的专注。")).toBeVisible();
    await page.getByRole("button", { name: "返回书籍详情" }).click();
    await page.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();
    await expect(page.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
    await page.getByRole("button", { name: "返回书籍详情" }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await page.getByLabel("本书管理").getByRole("button", { name: /本书阅读指南/ }).click();
    await expect(page.getByRole("heading", { name: "围绕《深度工作》规划下一步" })).toBeVisible();
    await expect(page.getByLabel("AI 阅读指南数据边界")).toHaveCount(0);
    await expect(page.getByLabel("阅读指南输入范围")).not.toContainText("月亮与六便士");
    await expect(page.getByLabel("阅读指南输入范围")).toContainText("当前书：深度工作");
    await expect(page.getByLabel("阅读指南输入范围")).toContainText("0 / 1 本候选已纳入");
    await expect(page.getByLabel("阅读指南输入范围")).not.toContainText("默认输入");
    await page.getByRole("button", { name: "调整输入范围" }).click();
    await expect(page.getByRole("dialog", { name: "调整阅读指南输入范围" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "调整阅读指南输入范围" })).toContainText("月亮与六便士");
    await page.getByRole("dialog", { name: "调整阅读指南输入范围" }).getByRole("button", { name: "关闭", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "调整阅读指南输入范围" })).toHaveCount(0);
    await expect(page.getByLabel("本书指南图")).toContainText("读完第 2 章到第 3 章");
    await page.getByLabel("本书指南图").getByRole("button", { name: /查看读完第 2 章到第 3 章的完整阅读节点详情/ }).click();
    const guideNodeDialog = page.getByRole("dialog", { name: "读完第 2 章到第 3 章" });
    await expect(guideNodeDialog).toBeVisible();
    await expect(guideNodeDialog).toContainText("预计投入");
    await expect(guideNodeDialog).toContainText("2 个 45 分钟阅读时段");
    await expect(guideNodeDialog).toContainText("依据");
    await expect(guideNodeDialog).toContainText("当前进度 42%");
    await expect(guideNodeDialog).toContainText("关联行动");
    await expect(guideNodeDialog).toContainText("今天安排 45 分钟读完第 2 章");
    await expect(guideNodeDialog).not.toContainText("记录反馈");
    await guideNodeDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(guideNodeDialog).toHaveCount(0);
    await expect(page.getByLabel("本书指南重点")).toContainText("当前优先级");
    await expect(page.getByLabel("本书指南重点")).toContainText("验证判断");
    await expect(page.getByLabel("本书指南重点")).toContainText("本轮收束");
    await expect(page.getByLabel("本书指南重点")).not.toContainText("带什么问题读");
    await expect(page.getByText("查看指南总览原文")).toBeVisible();
    await expect(page.getByRole("button", { name: "查看完整指南" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "完整阅读指南" })).toHaveCount(0);
    await expect(page.getByLabel("完整阅读指南")).toBeVisible();
    await expect(page.getByLabel("完整阅读指南")).toContainText("推进任务");
    await expect(page.getByLabel("完整阅读指南")).toContainText("核对依据");
    await expect(page.getByLabel("完整阅读指南")).toContainText("围绕《深度工作》核对本轮阅读依据");
    await expect(page.getByLabel("下一步行动卡片列表")).toContainText("今天安排 45 分钟读完第 2 章");
    await expect(page.getByLabel("完整阅读指南")).toContainText("输出：3 条本书行动清单");
    await expect(page.getByLabel("完整阅读指南")).toContainText("验收：为每条补 1 个执行场景。");
    await expect(page.getByLabel("下一步行动卡片列表")).toContainText("完成标准：标出 3 条可以直接实践的专注规则。");
    await expect(page.getByLabel("完整阅读指南")).not.toContainText("...");
    await expect(page.getByLabel("完整阅读指南")).not.toContainText("…");
    await expect(page.getByLabel("复盘点卡片列表")).toBeVisible();
    await expect(page.getByLabel("下一步行动卡片列表")).toBeVisible();
    await expect(page.getByLabel("完整阅读指南").getByRole("heading", { name: "复盘点" })).toBeVisible();
    await expect(page.getByLabel("完整阅读指南").getByRole("heading", { name: "下一步行动" })).toHaveCount(0);
    await expect(page.getByLabel("完整阅读指南")).toContainText("来源统计");
    await expect(page.getByLabel("完整阅读指南")).toContainText("不会写回微信读书");
    const routeDetailLayout = await page.getByLabel("复盘点卡片列表").locator(".reading-route-detail-card-stack").evaluate((element) => {
      const style = window.getComputedStyle(element);
      return {
        display: style.display,
        columnWidth: style.columnWidth,
        columnGap: style.columnGap,
        overflowX: style.overflowX
      };
    });
    expect(routeDetailLayout.display).toBe("block");
    expect(routeDetailLayout.columnWidth).toBe("300px");
    expect(routeDetailLayout.columnGap).toBe("12px");
    expect(routeDetailLayout.overflowX).toBe("visible");
    await expect(await getInvokeCount(page, "summarize_reading_route")).toBe(0);
    await expect(await getInvokeCount(page, "get_latest_reading_route")).toBeGreaterThan(0);
    await page.getByRole("button", { name: "导出阅读指南" }).click();
    const routeExportDialog = page.getByRole("dialog", { name: "导出阅读指南" });
    await expect(routeExportDialog).toBeVisible();
    await routeExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(routeExportDialog).toContainText("deep-work-reading-route.md");
    await routeExportDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(await getInvokeCount(page, "export_reading_route_targets")).toBe(1);
    await page.getByRole("button", { name: "重新生成" }).click();
    await expect(await getInvokeCount(page, "summarize_reading_route")).toBe(1);
    await page.getByRole("button", { name: "返回书籍详情" }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    const bookDetailCallCount = await getInvokeCount(page, "get_book_detail");

    await openPrimaryNav(page, "笔记");
    await expect(page.getByRole("heading", { name: "笔记中心" })).toBeVisible();
    await expect(page.getByLabel("笔记统计")).toContainText("想法");
    await expect(page.getByRole("heading", { name: "建议复盘", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "全部笔记书籍" })).toBeVisible();
    const notesSearchInput = page.getByPlaceholder("按书名或作者筛选笔记");
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await notesSearchInput.evaluate((input) => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      input.dispatchEvent(new CompositionEvent("compositionupdate", { data: "san" }));
      nativeValueSetter?.call(input, "san");
      input.dispatchEvent(new InputEvent("input", { data: "san", inputType: "insertCompositionText", bubbles: true, isComposing: true }));
    });
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await notesSearchInput.evaluate((input) => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.dispatchEvent(new CompositionEvent("compositionend", { data: "三" }));
      nativeValueSetter?.call(input, "三");
      input.dispatchEvent(new InputEvent("input", { data: "三", inputType: "insertText", bubbles: true, isComposing: false }));
    });
    await expect(notesSearchInput).toHaveValue("三");
    await expect(notesSearchInput).not.toHaveValue(/san/);
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /三体/ })).toBeVisible();
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toHaveCount(0);
    await notesSearchInput.fill("");
    const bulkBookNotesCallCount = await getInvokeCount(page, "get_book_notes");
    await page.getByRole("button", { name: "批量导出" }).click();
    await expect(page.getByRole("dialog", { name: "批量导出向导" })).toBeVisible();
    await expect(page.getByLabel("批量导出预检结果")).toContainText("可直接导出");
    await expect(page.getByLabel("批量导出预检结果")).toContainText("需要同步");
    await expect(page.getByLabel("批量导出书籍预检")).toContainText("需要同步/读取后才能导出。");
    await page.getByRole("button", { name: "开始导出" }).click();
    await expect(page.getByLabel("批量导出报告")).toContainText("wxreadmaster-bulk-export-1725955200");
    await expect(page.getByLabel("批量导出报告")).toContainText("已导出");
    await expect(page.getByLabel("批量导出报告")).toContainText("需要同步/读取后才能导出。");
    await expect(await getInvokeCount(page, "export_bulk_notes")).toBe(1);
    await expect(await getInvokeCount(page, "get_book_notes")).toBe(bulkBookNotesCallCount);
    await expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
    await page.getByRole("button", { name: "重新预检" }).click();
    await expect(page.getByLabel("导出设置")).toBeVisible();
    await page.getByLabel("导出策略").getByText("先同步缺失笔记再导出").click();
    await page.getByRole("button", { name: "开始导出" }).click();
    await expect(page.getByLabel("批量导出报告")).toContainText("已同步缺失笔记并导出 Markdown。");
    await expect(await getInvokeCount(page, "export_bulk_notes")).toBe(2);
    await expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
    await page.getByRole("button", { name: "重新预检" }).click();
    await expect(page.getByLabel("导出设置")).toBeVisible();
    await page.evaluate(() => {
      window.__e2eDelayBulkExport = true;
    });
    await page.getByRole("button", { name: "开始导出" }).click();
    await expect(page.getByRole("button", { name: "停止后续同步" })).toBeVisible();
    await page.getByRole("button", { name: "停止后续同步" }).click();
    await expect(page.getByLabel("批量导出报告")).toContainText("用户已取消，未开始同步。");
    await expect(await getInvokeCount(page, "cancel_bulk_export")).toBe(1);
    await page.getByRole("button", { name: "关闭批量导出向导" }).click();
    await expect(page.getByRole("dialog", { name: "批量导出向导" })).toHaveCount(0);
    await expect(page.getByLabel("建议复盘").getByRole("button", { name: /三体/ })).toBeVisible();
    await expect(page.getByLabel("建议复盘").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await page.getByLabel("建议复盘").getByRole("button", { name: /三体/ }).click();
    await expect(page.getByRole("heading", { name: "三体" })).toBeVisible();
    await page.getByRole("button", { name: "返回笔记中心" }).click();
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await expect(page.getByText("真正有价值的成果，来自长时间无干扰的专注。")).toBeVisible();
    await expect(page.getByLabel("复盘输入状态")).toContainText("适合复盘");
    await expect(page.getByLabel("复盘输入状态")).toContainText("这本书已经有可整理输入");
    await expect(page.getByLabel("复盘输入状态")).toContainText("书籍复盘");
    await expect(page.getByRole("heading", { name: "章节视图" })).toBeVisible();
    await expect(page.getByLabel("卡片视图工具")).toHaveCount(0);
    await expect(page.getByLabel("章节视图工具")).toBeVisible();
    await page.getByRole("button", { name: "章节目录" }).click();
    await expect(page.getByLabel("章节快速目录").getByRole("button", { name: /第一章 专注力/ })).toBeVisible();
    await page.getByLabel("第一章 专注力").getByRole("button", { name: /书内章节 第一章 专注力/ }).click();
    await expect(page.getByText("已收起，点击章节标题展开原始划线和想法。")).toBeVisible();
    await page.getByRole("button", { name: /展开全部/ }).click();
    await expect(page.getByText("真正有价值的成果，来自长时间无干扰的专注。")).toBeVisible();
    await page.getByRole("button", { name: "定位原文" }).first().click();
    await expect(page.getByLabel("通知").getByText("已交给系统尝试打开微信读书。")).toBeVisible();
    expect(await getLastInvokeArgs(page, "open_weread_note_source")).toEqual({
      location: {
        bookId: "book-deep-work",
        chapterUid: 1,
        range: "120-160"
      }
    });
    await page.getByRole("tab", { name: "只看有想法" }).click();
    await expect(page.getByLabel("章节视图工具")).toContainText("1 个章节可浏览");
    await page.getByRole("tab", { name: "卡片" }).click();
    await expect(page.getByRole("heading", { name: "卡片视图" })).toBeVisible();
    await expect(page.getByLabel("卡片视图工具")).toBeVisible();
    await expect(page.getByLabel("笔记卡片").getByText("真正有价值的成果，来自长时间无干扰的专注。")).toBeVisible();
    await page.getByLabel("笔记卡片").getByRole("button", { name: "定位原文" }).first().click();
    expect(await getLastInvokeArgs(page, "open_weread_note_source")).toEqual({
      location: {
        bookId: "book-deep-work",
        chapterUid: 1,
        range: "120-160"
      }
    });
    const noteCardDownload = page.waitForEvent("download");
    await page.getByLabel("笔记卡片").getByRole("button", { name: "导出图片" }).first().click();
    await expect(page.getByLabel("通知").getByText(/已生成：摘录卡片（深度工作-(划线|想法)\.png）/)).toBeVisible();
    await expect(page.locator(".status-message").filter({ hasText: "已生成：摘录卡片" })).toHaveCount(0);
    expect((await noteCardDownload).suggestedFilename()).toMatch(/深度工作-划线\.png|深度工作-想法\.png/);
    const noteGroupDownload = page.waitForEvent("download");
    await page.getByLabel("卡片视图工具").getByRole("button", { name: "导出当前组" }).click();
    await expect(page.getByLabel("通知").getByText("已生成：摘录卡片（深度工作-笔记组合.png）")).toBeVisible();
    await expect(page.locator(".status-message").filter({ hasText: "已生成：摘录卡片" })).toHaveCount(0);
    expect((await noteGroupDownload).suggestedFilename()).toBe("深度工作-笔记组合.png");
    await page.getByRole("tab", { name: "想法" }).click();
    await expect(page.getByLabel("笔记卡片").getByText("这条原则可以直接放进每日阅读复盘。")).toBeVisible();
    await page.getByRole("tab", { name: "最新" }).click();
    await page.getByRole("button", { name: "随机一组" }).click();
    await expect(page.getByText(/已随机抽取 \d+ 条当前笔记/)).toBeVisible();
    await page.getByRole("button", { name: "显示全部" }).click();
    await page.getByRole("tab", { name: "章节", exact: true }).click();
    await expect(page.getByRole("heading", { name: "章节视图" })).toBeVisible();
    const notesExportButton = page.getByRole("button", { name: "导出笔记" });
    await notesExportButton.click();
    const notesExportDialog = page.getByRole("dialog", { name: "导出笔记" });
    await expect(notesExportDialog).toBeVisible();
    await expect(notesExportDialog.getByRole("checkbox", { name: /Markdown/ })).toBeChecked();
    await expect(notesExportDialog).toContainText("Obsidian");
    await expect(notesExportDialog).toContainText("Notion");
    await notesExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(notesExportDialog).toContainText("deep-work-notes.md");
    await notesExportDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(notesExportButton).toBeFocused();
    await expect(await getLastInvokeArgs(page, "export_book_notes_targets")).toMatchObject({
      request: { targets: ["markdown"] }
    });
    await expect(page.getByText("已导出")).toHaveCount(0);
    const assistantSummaryCallCount = await getInvokeCount(page, "summarize_book_notes");
    await page.getByLabel("打开 AI 阅读助手").click();
    const readingAssistant = page.getByRole("complementary", { name: "AI 阅读助手" });
    await expect(readingAssistant).toBeVisible();
    await readingAssistant.getByPlaceholder("问一个阅读问题").fill("基于我的笔记总结重点");
    await readingAssistant.getByRole("button", { name: "发送" }).click();
    await expect(readingAssistant).toContainText("这类笔记总结适合进入书籍复盘");
    await expect(readingAssistant).toContainText("这类笔记总结应进入书籍复盘，不走阅读指南。");
    await readingAssistant.getByRole("button", { name: "生成书籍复盘" }).click();
    await expect(page.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
    await expect(await getInvokeCount(page, "summarize_book_notes")).toBe(assistantSummaryCallCount);
    await page.getByRole("button", { name: "返回单本笔记" }).click();
    await expect(page.getByRole("heading", { name: "章节视图" })).toBeVisible();
    const noteOverviewCallCount = await getInvokeCount(page, "get_notebook_overview");
    const bookNotesCallCount = await getInvokeCount(page, "get_book_notes");
    await page.getByRole("button", { name: "书籍复盘" }).click();
    await expect(page.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "主题标签" })).toBeVisible();
    await expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
    await expect(await getInvokeCount(page, "get_latest_book_notes_summary")).toBeGreaterThan(0);
    await expect(page.getByText("专注", { exact: true })).toBeVisible();
    await expect(page.locator(".ai-summary-badge")).toContainText("快速复盘缓存");
    await expect(page.getByRole("button", { name: "生成快速复盘", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "重新生成快速复盘", exact: true })).toBeVisible();
    await expect(page.getByText("本次使用 2 / 2 条笔记，按章节分层抽样，不代表全量覆盖。")).toBeVisible();
    await expect(page.getByLabel("书籍复盘数据边界")).toContainText("本地缓存");
    await page.getByRole("button", { name: "复制快速复盘" }).click();
    await expect(page.getByText("已复制：复盘文档")).toBeVisible();
    await expect(page.getByLabel("通知").getByText("已复制：复盘文档")).toBeVisible();
    await expect(page.locator(".toast-card").filter({ hasText: "已复制：复盘文档" })).toBeVisible();
    await page.getByLabel("关键观点").getByRole("button", { name: "复制" }).click();
    await expect(page.getByText("已复制「关键观点」")).toBeVisible();
    await expect(page.locator(".status-message").filter({ hasText: "已复制" })).toHaveCount(0);
    await expect(page.getByLabel("下一步行动")).toContainText("已完成 0 / 共 1 项");
    await page.getByLabel("下一步行动").getByRole("button", { name: "记录反馈" }).click();
    await expect(page.getByRole("dialog", { name: "编辑状态与记录" })).toBeVisible();
    await page.getByRole("dialog", { name: "编辑状态与记录" }).getByRole("button", { name: "已完成" }).click();
    await page.getByRole("dialog", { name: "编辑状态与记录" }).getByRole("button", { name: "保存反馈" }).click();
    await expect(page.getByLabel("下一步行动")).toContainText("已完成 1 / 共 1 项");
    await expect(
      page.getByLabel("下一步行动").locator(".ai-action-checklist-text", {
        hasText: "为阅读和工作分别保留固定深度时段"
      })
    ).toHaveClass(/is-completed/);
    await page.getByLabel("下一步行动").getByRole("button", { name: "复制行动清单" }).click();
    await expect(page.getByLabel("通知").getByText("已复制：行动清单")).toBeVisible();
    await expect(page.getByRole("heading", { name: "代表性摘录" })).toBeVisible();
    await expect(page.getByText("直接体现本书笔记的核心关注点。")).toBeVisible();
    await expect(page.getByRole("heading", { name: "复盘问题" })).toBeVisible();
    await expect(page.getByLabel("复盘问题").getByText("我每天是否保留了不被打断的深度时段？")).toBeVisible();
    await page.getByRole("button", { name: "导出快速复盘" }).click();
    const bookReviewExportDialog = page.getByRole("dialog", { name: "导出书籍复盘" });
    await expect(bookReviewExportDialog).toBeVisible();
    await bookReviewExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(bookReviewExportDialog).toContainText("deep-work-ai-summary.md");
    await bookReviewExportDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(await getInvokeCount(page, "export_book_notes_summary_targets")).toBe(1);
    await page.getByRole("button", { name: "返回单本笔记" }).click();
    await expect(page.getByRole("heading", { name: "章节视图" })).toBeVisible();
    await page.getByRole("button", { name: "书籍复盘" }).click();
    await expect(page.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
    await expect(page.getByLabel("下一步行动")).toContainText("已完成 1 / 共 1 项");
    await page.getByRole("button", { name: "返回单本笔记" }).click();
    await expect(page.getByRole("heading", { name: "章节视图" })).toBeVisible();

    await openPrimaryNav(page, "统计");
    await expect(page.getByRole("heading", { name: "阅读统计", level: 2 })).toBeVisible();
    await expect(page.getByLabel("统计摘要").getByText("总时长")).toBeVisible();
    await expect(page.getByRole("heading", { name: "按天阅读时间" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "这组数据说明什么" })).toBeVisible();
    await expect(page.getByLabel("本地统计解读")).toContainText("投入最多的分类");
    await expect(page.getByLabel("本地统计解读")).toContainText("效率");
    await expect(page.getByLabel("本地统计解读")).toContainText("最长内容占比");
    await expect(page.getByLabel("本地统计解读")).toContainText("节奏集中度");
    await expect(page.getByLabel("本地统计解读")).toContainText("周期变化");
    await expect(page.getByRole("button", { name: "查看完整复盘" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "本周期最长阅读内容" })).toBeVisible();
    await expect(page.getByLabel("读得最多")).toContainText("中国通史");
    await expect(page.getByLabel("读得最多")).toContainText("有声内容");
    await expect(page.getByLabel("读得最多")).not.toContainText("未命名内容");
    await page.getByRole("button", { name: "查看完整复盘" }).click();
    await expect(page.getByRole("heading", { name: "阅读报告", exact: true })).toBeVisible();
    await openPrimaryNav(page, "统计");
    await page.getByRole("tab", { name: /总计/ }).click();
    await expect(page.getByRole("heading", { name: "长期阅读成果" })).toBeVisible();
    const statsCallCount = await getInvokeCount(page, "get_reading_stats");

    await openReadingReviewSubNav(page, "书籍复盘");
    await expect(page.locator(".sidebar").getByRole("button", { name: "书籍复盘" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "书籍复盘", exact: true })).toBeVisible();
    await expect(page.getByLabel("阅读工作流模板")).toContainText("整理一本书");
    await expect(page.getByLabel("阅读工作流模板")).toContainText("决定下一本");
    const reviewAssetProgress = page.getByLabel("复盘进度");
    await expect(reviewAssetProgress).toContainText("复盘进行中");
    await expect(reviewAssetProgress).toContainText("还有书可以生成书籍复盘");
    await expect(reviewAssetProgress.getByLabel("复盘指标")).toContainText("已生成");
    await expect(reviewAssetProgress.getByLabel("复盘指标")).toContainText("待整理");
    await expect(reviewAssetProgress).toContainText("最近更新");
    await expect(reviewAssetProgress.getByLabel("复盘下一步")).toContainText("优先生成");
    await expect(reviewAssetProgress.getByLabel("复盘下一步")).toContainText("《深度工作》");
    await expect(reviewAssetProgress.getByLabel("复盘下一步")).toContainText("1 条想法 · 4 条笔记 · 进度 42%");
    await expect(reviewAssetProgress.getByLabel("复盘下一步").getByRole("button", { name: /开始复盘/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "已生成的阅读报告" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "有笔记但还没整理" })).toBeVisible();
    await expect(page.getByLabel("建议生成复盘").getByRole("button", { name: /三体/ })).toBeVisible();
    await expect(page.getByLabel("建议生成复盘").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await reviewAssetProgress.getByLabel("复盘下一步").getByRole("button", { name: /开始复盘/ }).click();
    await expect(page.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
    await expect(page.getByLabel("书籍复盘数据边界")).toContainText("本地缓存");
    await page.getByRole("button", { name: "返回成果" }).click();
    await expect(page.getByRole("heading", { name: "书籍复盘", exact: true })).toBeVisible();
    await page.getByLabel("建议生成复盘").getByRole("button", { name: /三体/ }).click();
    await expect(page.getByRole("heading", { name: "《三体》书籍复盘" })).toBeVisible();
    await expect(page.getByText("点击“生成快速复盘”后，会使用当前书笔记生成有限样本复盘。")).toBeVisible();
    await expect(page.getByLabel("书籍复盘数据边界")).toContainText("待生成");
    await expect(page.getByRole("button", { name: "生成快速复盘", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "返回成果" }).click();
    await expect(page.getByRole("heading", { name: "书籍复盘", exact: true })).toBeVisible();
    await openReadingReviewSubNav(page, "阅读报告");
    await expect(page.getByRole("heading", { name: "阅读报告", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "按阶段看阅读变化" })).toBeVisible();
    await expect(page.getByText("本月阅读集中在少数高投入内容，整体节奏稳定。")).toBeVisible();
    await expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);
    await expect(await getInvokeCount(page, "get_latest_reading_stats_review")).toBeGreaterThan(0);
    await expect(page.getByLabel("阅读阶段变化")).toContainText("AI 对照");
    await expect(page.getByText("阅读时间集中在连续的三个分桶。")).toBeVisible();
    await expect(page.getByRole("heading", { name: "本周期更接近哪种阅读状态" })).toBeVisible();
    await expect(page.getByText("你的阅读人格", { exact: true })).toBeVisible();
    await expect(page.getByText("实用经验")).toBeVisible();
    await expect(page.getByText("高峰段")).toBeVisible();
    await expect(page.getByRole("heading", { name: "主题投入结构" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "下一步行动" })).toBeVisible();
    await page.getByRole("button", { name: "导出报告" }).click();
    const assetExportDialog = page.getByRole("dialog", { name: "导出报告" });
    await expect(assetExportDialog).toBeVisible();
    await expect(assetExportDialog).toContainText("Markdown");
    await expect(assetExportDialog).toContainText("Obsidian");
    await expect(assetExportDialog).toContainText("Notion");
    await expect(assetExportDialog).toContainText(
      "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports"
    );
    await expect(assetExportDialog).not.toContainText("更改保存位置");
    await assetExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(assetExportDialog.getByText("monthly-reading-review")).toBeVisible();
    await expect(page.getByLabel("阅读复盘导出结果")).toHaveCount(0);
    await expect(await getInvokeCount(page, "export_reading_stats_review_targets")).toBe(1);
    await expect(await getLastInvokeArgs(page, "export_reading_stats_review_targets")).toMatchObject({
      mode: "monthly",
      request: { targets: ["markdown"] }
    });
    await assetExportDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(assetExportDialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "导出报告" })).toBeFocused();

    await page.getByRole("tab", { name: /总计/ }).click();
    await expect(page.getByLabel("复盘时间锚点").getByRole("heading", { name: "全部历史" })).toBeVisible();
    await page.getByRole("button", { name: "导出报告" }).click();
    const overallExportDialog = page.getByRole("dialog", { name: "导出报告" });
    await expect(overallExportDialog).toContainText("Ima");
    await expect(overallExportDialog).toContainText("已选择 Ima 知识库");
    await expect(overallExportDialog).not.toContainText("ima-knowledge-base-e2e");
    await expect(overallExportDialog).toContainText("每次导出创建带时间的历史快照，不覆盖旧版本");
    await overallExportDialog.getByRole("checkbox", { name: "Ima" }).check();
    await expect(overallExportDialog).toContainText(
      "本次总计阅读报告正文和统计结论将发送到 Ima，且每次导出都会创建新的历史快照"
    );
    await overallExportDialog.getByRole("checkbox", { name: /本次总计阅读报告正文/ }).check();
    await overallExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(overallExportDialog.getByText(/IMA-1/)).toBeVisible();
    await expect(overallExportDialog).toContainText("已创建新的总计历史快照，旧快照未修改。");
    const firstOverallSnapshotTitle = await overallExportDialog
      .getByText(/长期阅读画像 · .*IMA-1/)
      .textContent();
    expect(firstOverallSnapshotTitle).toBeTruthy();
    await overallExportDialog.getByRole("button", { name: "关闭", exact: true }).click();

    await page.getByRole("button", { name: "导出报告" }).click();
    const repeatedOverallExportDialog = page.getByRole("dialog", { name: "导出报告" });
    await repeatedOverallExportDialog.getByRole("checkbox", { name: "Ima" }).check();
    await repeatedOverallExportDialog.getByRole("checkbox", { name: /本次总计阅读报告正文/ }).check();
    await repeatedOverallExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(repeatedOverallExportDialog.getByText(/IMA-2/)).toBeVisible();
    const secondOverallSnapshotTitle = await repeatedOverallExportDialog
      .getByText(/长期阅读画像 · .*IMA-2/)
      .textContent();
    expect(secondOverallSnapshotTitle).toBeTruthy();
    expect(secondOverallSnapshotTitle).not.toBe(firstOverallSnapshotTitle);
    await expect(await getInvokeCount(page, "export_reading_stats_review_targets")).toBe(3);
    await expect(await getLastInvokeArgs(page, "export_reading_stats_review_targets")).toMatchObject({
      mode: "overall",
      baseTime: 0,
      request: {
        targets: ["markdown", "ima"],
        ima: { confirmBodyExport: true, forceNewSnapshot: false }
      }
    });
    await repeatedOverallExportDialog.getByRole("button", { name: "关闭", exact: true }).click();

    await openPrimaryNav(page, "笔记");
    await expect(page.getByRole("heading", { name: "笔记中心" })).toBeVisible();
    await expect(await getInvokeCount(page, "get_notebook_overview")).toBe(noteOverviewCallCount);
    await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
    await expect(page.getByText("真正有价值的成果，来自长时间无干扰的专注。")).toBeVisible();
    await expect(await getInvokeCount(page, "get_book_notes")).toBe(bookNotesCallCount);

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /深度工作/);
    await expect(page.getByLabel("阅读进度")).toContainText("42%");
    await expect(await getInvokeCount(page, "get_book_detail")).toBe(bookDetailCallCount);

    await openPrimaryNav(page, "统计");
    await expect(page.getByRole("heading", { name: "阅读统计", level: 2 })).toBeVisible();
    await expect(await getInvokeCount(page, "get_reading_stats")).toBeGreaterThanOrEqual(statsCallCount);

    await openPrimaryNav(page, "发现");
    await expect(page.getByRole("heading", { name: "发现", level: 2, exact: true })).toBeVisible();
    const shelfSeeds = page.getByLabel("从我的书架出发", { exact: true });
    await expect(shelfSeeds).toBeVisible();
    await expect(page.getByText("先点左侧书架入口")).toHaveCount(0);
    await shelfSeeds.getByRole("button", { name: /深度工作/ }).first().click();
    await expect(page.getByRole("heading", { name: "围绕《深度工作》继续找" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "相似书结果" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "球状闪电" })).toBeVisible();
    await page.getByRole("button", { name: "返回发现" }).click();
    await expect(page.getByRole("heading", { name: "发现", level: 2, exact: true })).toBeVisible();
    const discoverySearchInput = page.getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”");
    await expect(discoverySearchInput).toHaveValue("");
    await page.getByLabel("主题 chips").getByRole("button", { name: "AI" }).click();
    await expect(discoverySearchInput).toHaveValue("AI");
    await page.getByLabel("主题 chips").getByRole("button", { name: "心理学" }).click();
    await expect(discoverySearchInput).toHaveValue("心理学");
    await page.getByRole("button", { name: /^搜索$/ }).click();
    await expect(page.getByRole("heading", { name: "2 条可浏览结果" })).toBeVisible();
    await expect(page.getByLabel("搜索辅助入口")).toBeVisible();
    await expect(page.getByRole("heading", { name: "已保存的下一批书" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "主题和最近搜索" })).toBeVisible();
    await expect(page.getByLabel("选书决策助手")).toHaveCount(0);
    await expect(page.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" })).toBeVisible();
    await expect(await getInvokeCount(page, "summarize_book_decision")).toBe(0);
    await page.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" }).click();
    await expect(page.getByRole("heading", { name: "候选书架", exact: true })).toBeVisible();
    await expect(page.getByLabel("候选书架说明")).toContainText("只保存在本机，不写回微信读书");
    await expect(page.getByLabel("候选书架条目")).toContainText("月亮与六便士");
    await expect(page.locator(".sidebar").getByRole("button", { name: "选书决策" })).toHaveCount(0);
    await expect(page.getByLabel("选书决策助手")).toHaveCount(0);
    await page.getByTestId("generate-book-decision").click();
    await expect(page.getByRole("dialog", { name: "调整选书决策输入范围" })).toContainText("步骤 1 / 3");
    await expect(page.getByLabel("本次选书目标")).toContainText("轻松读");
    await expect(page.getByLabel("候选书选择")).toHaveCount(0);
    await page.getByLabel("本次选书目标").getByRole("radio", { name: "推进长期书" }).check();
    await page.getByRole("button", { name: "下一步" }).click();
    await expect(page.getByRole("dialog", { name: "调整选书决策输入范围" })).toContainText("步骤 2 / 3");
    await expect(page.getByLabel("候选书选择")).toContainText("月亮与六便士");
    await expect(page.getByLabel("候选书选择")).toContainText("已选 0 / 8");
    await page.getByLabel("候选书选择").getByRole("checkbox", { name: "月亮与六便士" }).check();
    await expect(page.getByLabel("候选书选择")).toContainText("已选 1 / 8");
    await expect(
      page.getByLabel("候选书选择").getByRole("button", { name: "查看《月亮与六便士》详情" })
    ).toHaveCount(0);
    await expect(page.getByLabel("候选书选择").locator(".cover-frame")).toHaveCount(0);
    await expect(page.getByLabel("参考因子选择")).toHaveCount(0);
    await page.getByRole("button", { name: "下一步" }).click();
    await expect(page.getByRole("dialog", { name: "调整选书决策输入范围" })).toContainText("步骤 3 / 3");
    const factorSection = page.getByLabel("参考因子选择");
    await expect(factorSection).toContainText("近期阅读上下文");
    await expect(factorSection).toContainText("已读偏好与完成记录");
    await expect(factorSection).toContainText("阅读节奏与投入能力");
    await expect(factorSection).toContainText("近 30 天有 16 本阅读记录");
    const recentFactor = factorSection.getByRole("checkbox", { name: "近期阅读上下文" });
    const recentRange = factorSection.getByRole("combobox", { name: "近期阅读时间范围" });
    await expect(recentRange).toHaveValue("auto");
    await expect(recentRange).toBeDisabled();
    await expect(factorSection).toContainText("本次将使用：1 本候选书，0 项参考因子");
    await recentFactor.check();
    await expect(recentFactor).toBeChecked();
    await expect(recentRange).toBeEnabled();
    await recentRange.selectOption("60");
    await expect(factorSection).toContainText("近 60 天有 16 本阅读记录");
    await expect(factorSection).toContainText("已缓存统计可用");
    await page.getByLabel("参考因子选择").getByRole("checkbox", { name: "已读偏好与完成记录" }).check();
    await page.getByLabel("参考因子选择").getByRole("checkbox", { name: "阅读节奏与投入能力" }).check();
    await expect(factorSection).toContainText("本次将使用：1 本候选书，3 项参考因子");
    await page.getByRole("button", { name: "生成决策" }).click();
    await expect(
      page.getByLabel("选书决策标题区").getByRole("heading", { name: "选书决策", exact: true })
    ).toBeVisible();
    await expect(page.getByLabel("选书决策助手")).toContainText("推荐下一本");
    await expect(page.getByLabel("选书决策助手")).toContainText("月亮与六便士");
    await expect(page.getByLabel("选书决策标题区")).toContainText("新生成");
    const generatedDecisionMeta = page.getByLabel("选书决策参考依据");
    await expect(generatedDecisionMeta).toContainText("近期阅读上下文");
    await expect(generatedDecisionMeta).toContainText("已读偏好与完成记录");
    await expect(generatedDecisionMeta).toContainText("阅读节奏与投入能力");
    await expect(generatedDecisionMeta).toContainText("近 60 天");
    await expect(page.getByLabel("选书决策结果")).toBeVisible();
    await expect(page.getByLabel("主推荐")).toContainText("为什么现在读");
    await expect(page.getByLabel("取舍对比")).toContainText("取舍理由");
    await expect(page.getByLabel("行动清单")).toContainText("下一步动作");
    await expect(page.getByLabel("依据说明")).toBeVisible();
    await expectBookDecisionTradeoffPillsCompact(page);
    await expect(page.getByLabel("候选书选择")).toHaveCount(0);
    await expect(page.getByLabel("参考因子选择")).toHaveCount(0);
    await expect(page.getByLabel("选书决策输入范围")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "导出选书决策" })).toBeVisible();
    await expect(page.getByRole("button", { name: "重新生成" })).toBeVisible();
    await expect(await getInvokeCount(page, "summarize_book_decision")).toBe(1);
    await expect(await getLastInvokeArgs(page, "summarize_book_decision")).toMatchObject({
      goal: "推进长期书",
      referenceFactors: ["recent", "finished", "habits"],
      recentReadingWindowDays: 60,
      recentReadingContext: {
        finishedTitles: expect.any(Array),
        activeCategories: expect.any(Array),
        averageDailyMinutes: expect.any(Number)
      },
      candidates: [
        expect.objectContaining({
          bookId: "rec-moon",
          lifeStatus: expect.any(String),
          organizeStatus: expect.any(String)
        })
      ],
      regenerate: true
    });
    await page.getByRole("button", { name: "导出选书决策" }).click();
    const decisionExportDialog = page.getByRole("dialog", { name: "导出选书决策" });
    await expect(decisionExportDialog).toBeVisible();
    await decisionExportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(decisionExportDialog).toContainText("Markdown");
    await expect(decisionExportDialog).toContainText("book-decision-1725955200.md");
    await decisionExportDialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(await getInvokeCount(page, "export_book_decision_targets")).toBe(1);
    await expect(await getLastInvokeArgs(page, "export_book_decision_targets")).toMatchObject({
      goal: "推进长期书",
      referenceFactors: ["recent", "finished", "habits"],
      recentReadingWindowDays: 60,
      recentReadingContext: {
        finishedTitles: expect.any(Array),
        activeCategories: expect.any(Array),
        averageDailyMinutes: expect.any(Number)
      },
      request: { targets: ["markdown"] }
    });
    const regenerateDecision = page.getByRole("button", { name: "重新生成", exact: true });
    await regenerateDecision.focus();
    await page.keyboard.press("Enter");
    const regenerateDialog = page.getByRole("dialog", { name: "调整选书决策输入范围" });
    await expect(regenerateDialog).toContainText("步骤 1 / 3");
    await expect(regenerateDialog.getByRole("button", { name: "关闭", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(regenerateDialog).toHaveCount(0);
    await expect(regenerateDecision).toBeFocused();
    await page.reload();
    await openShelfSubNav(page, "候选书架");
    await page.getByTestId("generate-book-decision").click();
    await expect(page.getByLabel("本次选书目标").getByRole("radio", { name: "推进长期书" })).toBeChecked();
    await page.getByRole("button", { name: "下一步" }).click();
    await expect(page.getByLabel("候选书选择").getByRole("checkbox", { name: "月亮与六便士" })).toBeChecked();
    await page.getByRole("button", { name: "下一步" }).click();
    await expect(page.getByLabel("参考因子选择").getByLabel("近期阅读时间范围")).toHaveValue("60");
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByRole("heading", { name: "候选书架", exact: true })).toBeVisible();
    await openPrimaryNav(page, "发现");
    await expect(page.getByRole("heading", { name: "发现", level: 2, exact: true })).toBeVisible();
    await discoverySearchInput.evaluate((input) => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      input.dispatchEvent(new CompositionEvent("compositionupdate", { data: "ping" }));
      input.value = "ping";
      input.dispatchEvent(new InputEvent("input", { data: "ping", inputType: "insertCompositionText", bubbles: true, isComposing: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { data: "平" }));
      input.value = "平";
      input.dispatchEvent(new InputEvent("input", { data: "平", inputType: "insertText", bubbles: true, isComposing: false }));
    });
    await expect(discoverySearchInput).toHaveValue("平");
    await expect(discoverySearchInput).not.toHaveValue(/ping/);
    await page.getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”").fill("三体");
    await page.getByRole("button", { name: /^搜索$/ }).click();
    await expect(page.getByLabel("最近搜索关键词").getByRole("button", { name: "三体" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "2 条可浏览结果" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "三体" })).toBeVisible();
    const threeBodySearchCard = page.locator(".search-results .discovery-book-card").filter({
      has: page.getByRole("heading", { name: "三体" })
    });
    await threeBodySearchCard.getByRole("button", { name: "保存候选" }).click();
    await expect(page.getByLabel("通知").getByText("已保存《三体》到本地候选")).toBeVisible();
    await expect(threeBodySearchCard.getByRole("button", { name: "已保存" })).toBeVisible();
    await expect(page.getByLabel("本地候选").getByText("三体")).toBeVisible();
    await expect(await getInvokeCount(page, "patch_reading_item_state")).toBeGreaterThanOrEqual(1);
    await openShelfSubNav(page, "候选书架");
    await expect(page.getByRole("heading", { name: "候选书架", exact: true })).toBeVisible();
    await expect(page.getByLabel("候选书架条目")).toContainText("三体");
    await openPrimaryNav(page, "统计");
    await openPrimaryNav(page, "发现");
    await expect(page.getByLabel("本地候选").getByText("三体")).toBeVisible();
    await page.getByLabel("最近搜索关键词").getByRole("button", { name: "三体" }).click();
    await expect(discoverySearchInput).toHaveValue("三体");
    await page.getByRole("button", { name: /^搜索$/ }).click();
    await expect(page.getByRole("heading", { name: "2 条可浏览结果" })).toBeVisible();
    await page.locator(".search-results").getByRole("button", { name: "找相似" }).first().click();
    await expect(page.getByRole("heading", { name: "围绕《三体》继续找" })).toBeVisible();
    await expect(page.getByText("相似推荐接口暂时不可用，已改用书名搜索兜底。")).toBeVisible();
    await expect(page.getByRole("heading", { name: "2 条搜索兜底结果" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "黑暗森林" })).toBeVisible();
    const backToDiscovery = page.getByRole("button", { name: "返回发现", exact: true });
    await expect(backToDiscovery).toHaveCount(1);
    await backToDiscovery.click();
    await expect(page.getByRole("heading", { name: "发现", level: 2, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "2 条可浏览结果" })).toBeVisible();
    await expect(discoverySearchInput).toHaveValue("三体");

    await openPrimaryNav(page, "设置");
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "账户与同步" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "已保存凭据" })).toBeVisible();
    await openSettingsCategory(page, "AI 设置");
    await expect(page.getByRole("heading", { name: "已配置 AI Provider" })).toBeVisible();
    await page.getByRole("button", { name: "测试兼容性" }).click();
    const aiProbeResult = page.getByLabel("AI Provider 兼容性探测结果");
    await expect(aiProbeResult).toContainText("基础连通");
    await expect(aiProbeResult).toContainText("通用 JSON");
    await expect(aiProbeResult).toContainText("宽松兼容");
    await expect(await getInvokeCount(page, "probe_ai_provider_capabilities")).toBe(1);
    await openSettingsCategory(page, "账户与同步");
    await expect(page.getByLabel("AI Provider 兼容性探测结果")).toHaveCount(0);
    await openSettingsCategory(page, "导出设置");
    await expect(page.getByLabel("导出保存位置")).toContainText("后续导出");
    await openSettingsCategory(page, "高级维护");
    await expect(page.getByLabel("高级维护")).toContainText("本地诊断");
    await expect(page.getByLabel("本地缓存")).toContainText("缓存记录");
    await expect(page.getByLabel("数据库路径")).toHaveCount(0);
    await openSettingsDiagnostics(page);
    await expect(page.getByLabel("数据库路径")).toContainText("app.db");
    await expect(page.getByLabel("同步状态")).toContainText("书架");
    await expect(page.getByLabel("缓存表")).toContainText("本地阅读状态");
    await expect(page.getByLabel("缓存表")).toContainText("AI 阅读成果");
    await page.getByRole("button", { name: "导出诊断信息" }).click();
    await expect(page.getByLabel("通知").getByText(/已导出诊断信息：wxreadmaster-diagnostics-/)).toBeVisible();
    await expect(page.getByText("sk-e2e-secret")).toHaveCount(0);
    await expect(await getInvokeCount(page, "export_diagnostics")).toBe(1);
    await page.getByRole("button", { name: "收起", exact: true }).click();
    await expect(page.getByLabel("数据库路径")).toHaveCount(0);
    await expect(page.getByLabel("本地数据备份")).toContainText("不包含：微信读书 API Key");
    await page.getByRole("button", { name: "导出本地备份" }).click();
    await expect(page.getByLabel("通知").getByText(/已导出本地备份：wxreadmaster-backup-/)).toBeVisible();
    await expect(page.getByLabel("本地数据备份")).toContainText("reading-cache.sqlite3");
    await expect(page.getByLabel("本地数据备份")).not.toContainText("ai-credentials.hold");
    await page.getByRole("button", { name: "恢复最近备份" }).click();
    await expect(page.getByRole("dialog", { name: "确认恢复本地备份？" })).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByRole("dialog", { name: "确认恢复本地备份？" })).toHaveCount(0);
    await page.getByRole("button", { name: "恢复最近备份" }).click();
    await page.getByRole("button", { name: "确认恢复" }).click();
    await expect(page.getByLabel("通知").getByText("已恢复本地数据备份，请重启应用以确保所有页面重新读取数据库。")).toBeVisible();
    await expect(await getInvokeCount(page, "export_local_data_backup")).toBe(1);
    await expect(await getInvokeCount(page, "restore_local_data_backup")).toBe(1);
    await openSettingsCategory(page, "导出设置");
    await expect(page.getByLabel("导出保存位置")).toContainText("默认目录");
    await page.getByPlaceholder("例如 D:/wxreadmaster-exports").fill("D:/wxreadmaster-exports");
    await page.getByRole("button", { name: "保存导出目录" }).click();
    await expect(page.getByLabel("通知").getByText("导出保存位置已更新，只影响后续导出文件。")).toBeVisible();
    await expect(page.getByLabel("导出保存位置")).toContainText("自定义目录");
    await expect(page.getByLabel("导出保存位置")).toContainText("D:/wxreadmaster-exports");
    await page.getByRole("button", { name: "恢复默认" }).click();
    await expect(page.getByLabel("通知").getByText("已恢复默认导出保存位置。")).toBeVisible();
    await expect(page.getByLabel("导出保存位置")).toContainText("默认目录");
    await expect(await getInvokeCount(page, "save_custom_export_directory")).toBe(1);
    await expect(await getInvokeCount(page, "choose_custom_export_directory")).toBe(0);
    await expect(await getInvokeCount(page, "reset_custom_export_directory")).toBe(1);
    await openSettingsCategory(page, "高级维护");
    await expect(page.getByLabel("本地数据库位置")).toContainText("默认目录");
    await expect(page.getByLabel("本地数据库位置")).toContainText("API Key 和 AI API Key");
    await openSettingsDiagnostics(page);
    await expect(page.getByLabel("数据库路径")).toContainText("最近迁移/恢复错误");
    await expect(page.getByLabel("数据库路径")).toContainText("目标目录不可写");
    await closeSettingsDiagnostics(page);
    await page.getByRole("button", { name: "选择并迁移目录" }).click();
    await expect(page.getByRole("dialog", { name: "确认迁移本地数据目录？" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "确认迁移本地数据目录？" })).toContainText("D:/wxreadmaster-data");
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByRole("dialog", { name: "确认迁移本地数据目录？" })).toHaveCount(0);
    await page.getByRole("button", { name: "选择并迁移目录" }).click();
    await page.getByRole("button", { name: "确认迁移" }).click();
    await expect(page.getByLabel("通知").getByText("本地数据库已迁移，请重启应用后继续使用。API Key 仍保留在本机安全存储中。")).toBeVisible();
    await expect(page.getByLabel("本地数据库位置")).toContainText("自定义目录");
    await expect(page.getByLabel("本地数据库位置")).toContainText("D:/wxreadmaster-data");
    await expect(await getInvokeCount(page, "choose_custom_data_directory")).toBe(2);
    await expect(await getInvokeCount(page, "migrate_local_data_directory")).toBe(1);
    await openSettingsCategory(page, "AI 设置");
    const aiProviderSettings = page.getByRole("region", { name: "AI 设置", exact: true });
    await expect(aiProviderSettings.locator('input[value="https://api.openai.com/v1"]')).toBeVisible();
    await expect(aiProviderSettings.locator('input[value="gpt-4o-mini"]')).toBeVisible();
    await expect(aiProviderSettings.getByPlaceholder("已保存，留空则不更改")).toBeVisible();
    await expect(page.getByText("sk-e2e-ai-secret")).toHaveCount(0);
    await aiProviderSettings.locator('input[value="gpt-4o-mini"]').fill("gpt-4.1-mini");
    await page.getByRole("button", { name: "保存 AI 设置" }).click();
    await expect(page.getByLabel("通知").getByText("AI Provider 设置已保存，已保留原有 AI Key。")).toBeVisible();
    await expect(aiProviderSettings.locator('input[value="gpt-4.1-mini"]')).toBeVisible();
    await page.getByRole("button", { name: "测试连通性" }).click();
    await expect(page.getByLabel("通知").getByText("AI Provider 连通性测试通过。")).toBeVisible();
    await aiProviderSettings.getByPlaceholder("已保存，留空则不更改").fill("sk-new-ai-key-123456");
    await page.getByRole("button", { name: "保存 AI 设置" }).click();
    await expect(page.getByLabel("通知").getByText("AI 设置和新 Key 已保存到本机安全存储。")).toBeVisible();
    await page.getByRole("button", { name: "移除 AI Key" }).click();
    const removeAiKeyDialog = page.getByRole("dialog", { name: "确认移除 AI API Key？" });
    await expect(removeAiKeyDialog).toBeVisible();
    await removeAiKeyDialog.getByRole("button", { name: "取消", exact: true }).click();
    await expect(removeAiKeyDialog).toHaveCount(0);
    await page.getByRole("button", { name: "移除 AI Key" }).click();
    await page.getByRole("button", { name: "确认移除" }).click();
    await expect(page.getByLabel("通知").getByText("已移除本机保存的 AI API Key。历史 AI 阅读成果缓存不会被删除。")).toBeVisible();
    await expect(page.locator(".toast-card")).toHaveCount(0);
    await openSettingsCategory(page, "高级维护");
    await openSettingsDiagnostics(page);
    await expect(page.getByLabel("缓存表").locator("article", { hasText: "AI 阅读成果" })).toContainText("3");
    await expect(page.getByLabel("缓存表").locator("article", { hasText: "书架" })).toContainText("4");
    await expect(page.getByLabel("缓存表").locator("article", { hasText: "本地阅读状态" })).toContainText("2");
    await closeSettingsDiagnostics(page);
    await page.getByRole("button", { name: "清除 AI 输出缓存" }).click();
    await expect(page.getByRole("dialog", { name: "确认清除 AI 输出缓存？" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "确认清除 AI 输出缓存？" })).toContainText("本地阅读状态");
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByRole("dialog", { name: "确认清除 AI 输出缓存？" })).toHaveCount(0);
    await page.getByRole("button", { name: "清除 AI 输出缓存" }).click();
    await page.getByRole("button", { name: "确认清除" }).click();
    await expect(
      page.getByLabel("通知").getByText("已清除 3 条 AI 输出缓存，API Key、微信读书缓存和本地阅读状态不受影响。")
    ).toBeVisible();
    await openSettingsDiagnostics(page);
    await expect(page.getByLabel("缓存表").locator("article", { hasText: "AI 阅读成果" })).toContainText("0");
    await expect(page.getByLabel("缓存表").locator("article", { hasText: "书架" })).toContainText("4");
    await expect(page.getByLabel("缓存表").locator("article", { hasText: "本地阅读状态" })).toContainText("2");
    await expect(await getInvokeCount(page, "clear_ai_output_cache")).toBe(1);
    await closeSettingsDiagnostics(page);
    await closeSettingsDialog(page);
    await openPrimaryNav(page, "书籍复盘");
    await expect(page.getByRole("region", { name: "已生成复盘", exact: true })).toContainText("深度工作");
    await page.getByRole("button", { name: "导出书籍复盘" }).click();
    const exportDialog = page.getByRole("dialog", { name: "导出书籍复盘" });
    await expect(exportDialog).toBeVisible();
    await expect(exportDialog).toContainText("只导出本地已生成的书籍复盘");
    await expect(exportDialog.getByRole("button", { name: "下一步" })).toBeDisabled();
    await expect(exportDialog.getByLabel("可导出的书籍复盘")).toContainText("深度工作");
    await expect(exportDialog.getByLabel("可导出的书籍复盘")).toContainText("1 条反馈");
    await exportDialog.getByPlaceholder("按书名、作者或复盘概览筛选").fill("不存在");
    await expect(exportDialog.getByLabel("可导出的书籍复盘")).toContainText("没有匹配的书籍复盘。");
    await exportDialog.getByPlaceholder("按书名、作者或复盘概览筛选").fill("深度");
    await exportDialog.getByRole("checkbox").check();
    await expect(exportDialog).toContainText("已选 1 本");
    await exportDialog.getByRole("button", { name: "下一步" }).click();
    await expect(exportDialog.getByLabel("导出目标与内容设置")).toContainText("将导出你手动选择的 1 本复盘");
    await expect(exportDialog.getByLabel("导出目标与内容设置")).toContainText("导出不会同步微信读书远端");
    await expect(exportDialog.getByRole("checkbox", { name: /^Markdown/ })).toBeChecked();
    await expect(exportDialog.getByRole("checkbox", { name: /^Obsidian/ })).not.toBeChecked();
    await expect(exportDialog.getByRole("checkbox", { name: /^Notion/ })).not.toBeChecked();
    await exportDialog.getByRole("checkbox", { name: /^Obsidian/ }).check();
    await exportDialog.getByRole("checkbox", { name: /^Notion/ }).check();
    await expect(exportDialog.getByRole("checkbox", { name: /包含行动反馈/ })).toBeChecked();
    await expect(exportDialog.getByRole("checkbox", { name: /包含复盘问题反馈/ })).toBeChecked();
    await expect(exportDialog.getByRole("checkbox", { name: /包含代表性摘录/ })).toBeChecked();
    await exportDialog.getByRole("checkbox", { name: /包含复盘问题反馈/ }).uncheck();
    await exportDialog.getByRole("checkbox", { name: /包含代表性摘录/ }).uncheck();
    await exportDialog.getByRole("button", { name: "开始导出" }).click();
    await expect(exportDialog.getByLabel("书籍复盘导出结果")).toContainText("全部导出成功");
    await expect(exportDialog.getByLabel("书籍复盘导出结果")).toContainText("深度工作-ai-summary-1725955200.md");
    await expect(exportDialog.getByLabel("书籍复盘导出结果")).toContainText("Obsidian");
    await expect(exportDialog.getByLabel("书籍复盘导出结果")).toContainText("Notion");
    await exportDialog.getByRole("button", { name: "完成" }).click();
    await expect(exportDialog).toHaveCount(0);
    await expect(await getInvokeCount(page, "export_book_notes_summaries_targets")).toBe(1);
    await expect(await getLastInvokeArgs(page, "export_book_notes_summaries_targets")).toEqual({
      request: {
        items: [
          {
            bookId: "book-deep-work",
            targets: ["markdown", "obsidian", "notion"]
          }
        ],
        options: {
          includeActionFeedback: true,
          includeReflectionFeedback: false,
          includeRepresentativeQuotes: false
        }
      }
    });
    await expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
    await page.getByRole("region", { name: "已生成复盘", exact: true }).getByRole("button", { name: /深度工作/ }).click();
    await expect(page.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
    await expect(page.getByLabel("书籍复盘数据边界")).toContainText("本地缓存");
    await expect(await getInvokeCount(page, "summarize_book_notes")).toBe(0);
    await openPrimaryNav(page, "设置");
    await openSettingsCategory(page, "高级维护");
    await page.getByRole("button", { name: "清除本地缓存" }).click();
    await expect(page.getByRole("dialog", { name: "确认清除本地缓存？" })).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByRole("dialog", { name: "确认清除本地缓存？" })).toHaveCount(0);
    await page.getByRole("button", { name: "清除本地缓存" }).click();
    await page.getByRole("button", { name: "确认清除" }).click();
    await expect(page.getByLabel("通知").getByText("已清除 24 条本地缓存记录，API Key 不受影响。")).toBeVisible();
    await openSettingsDiagnostics(page);
    await expect(page.getByLabel("缓存表")).toContainText("AI 阅读成果");
    await expect(page.getByLabel("缓存表").locator("article", { hasText: "AI 阅读成果" })).toContainText("0");

    await expectNoHorizontalOverflow(page);
  });

  test("选书决策命中本地缓存时直接展示结果", async ({ page }) => {
    await installTauriMock(page, { cachedBookDecision: true });
    await page.goto("/");

    await openPrimaryNav(page, "发现");
    await expect(page.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" })).toBeVisible();
    await page.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" }).click();
    await page.getByTestId("generate-book-decision").click();
    await selectBookDecisionCandidate(page, "月亮与六便士");
    await page.getByRole("button", { name: "下一步" }).click();
    await page.getByRole("button", { name: "生成决策" }).click();

    await expect(page.getByLabel("选书决策结果")).toBeVisible();
    await expect(page.getByLabel("主推荐")).toContainText("月亮与六便士");
    await expect(page.getByLabel("选书决策助手")).toContainText("本地缓存");
    const cachedDecisionMeta = page.getByLabel("选书决策参考依据");
    await expect(cachedDecisionMeta).toContainText("未使用");
    await expect(cachedDecisionMeta).toContainText("近 30 天");
    await expect(page.getByLabel("选书决策缓存说明")).toContainText("已使用相同输入的本地缓存，未重新调用 AI");
    await expect(page.getByLabel("选书决策输入范围")).toHaveCount(0);
    await expect(await getInvokeCount(page, "get_latest_book_decision")).toBeGreaterThan(0);
    await expect(await getInvokeCount(page, "summarize_book_decision")).toBe(0);
  });

  test("选书决策 AI 失败时显式回退旧缓存", async ({ page }) => {
    await installTauriMock(page, { staleBookDecision: true });
    await page.goto("/");

    await openPrimaryNav(page, "发现");
    await page.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" }).click();
    await page.getByTestId("generate-book-decision").click();
    await selectBookDecisionCandidate(page, "月亮与六便士");
    await page.getByRole("button", { name: "下一步" }).click();
    await page.getByRole("button", { name: "生成决策" }).click();

    await expect(page.getByLabel("选书决策结果")).toBeVisible();
    await expect(page.getByLabel("选书决策助手")).toContainText("使用旧缓存");
    const staleDecisionMeta = page.getByLabel("选书决策参考依据");
    await expect(staleDecisionMeta).toContainText("已读偏好与完成记录");
    await expect(staleDecisionMeta).not.toContainText("近期阅读上下文");
    await expect(staleDecisionMeta).toContainText("近 30 天");
    await expect(page.getByLabel("选书决策缓存说明")).toContainText("AI 生成失败");
    await expect(page.getByLabel("选书决策缓存说明")).toContainText("模型服务暂时不可用");
    await expect(await getInvokeCount(page, "get_latest_book_decision")).toBeGreaterThan(0);
    await expect(await getInvokeCount(page, "summarize_book_decision")).toBe(1);
  });

  test("选书决策行动清单不泄漏内部动作码", async ({ page }) => {
    await installTauriMock(page, { internalBookDecisionActions: true });
    await page.goto("/");

    await openPrimaryNav(page, "发现");
    await page.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" }).click();
    await page.getByTestId("generate-book-decision").click();
    await selectBookDecisionCandidate(page, "月亮与六便士");
    await page.getByRole("button", { name: "下一步" }).click();
    await page.getByRole("button", { name: "生成决策" }).click();

    const decisionAssistant = page.getByLabel("选书决策助手");
    await expect(page.getByLabel("选书决策结果")).toBeVisible();
    await expect(decisionAssistant).not.toContainText("openDetails");
    await expect(decisionAssistant).not.toContainText("scheduleReadingBlock");
    await expect(decisionAssistant).not.toContainText("postReadReview");
    await expect(page.getByLabel("行动清单")).toContainText("打开《月亮与六便士》详情");
    await expect(page.getByLabel("行动清单")).toContainText("安排一个 30-45 分钟阅读时段");
    await expect(page.getByLabel("行动清单")).toContainText("读完后写 3 条复盘");
    await expect(page.getByLabel("行动清单")).toContainText("已完成 0 / 共 3 项");

    const firstAction = page.getByRole("button", { name: /标记已完成：打开《月亮与六便士》详情/ });
    await expect(firstAction).toHaveAttribute("aria-pressed", "false");
    await firstAction.click();
    await expect(page.getByRole("button", { name: /标记未完成：打开《月亮与六便士》详情/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(page.getByLabel("行动清单")).toContainText("已完成 1 / 共 3 项");

    await page.reload();
    await openPrimaryNav(page, "发现");
    await page.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" }).click();
    await page.getByTestId("generate-book-decision").click();
    await page.getByRole("button", { name: "下一步" }).click();
    await expect(page.getByLabel("候选书选择")).toContainText("已选 1 / 8");
    await page.getByRole("button", { name: "下一步" }).click();
    await page.getByRole("button", { name: "生成决策" }).click();
    await expect(page.getByLabel("选书决策结果")).toBeVisible();
    await expect(page.getByRole("button", { name: /标记未完成：打开《月亮与六便士》详情/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  for (const { width, theme, fontScale } of [
    { width: 1440, theme: "light", fontScale: "normal" },
    { width: 1024, theme: "dark", fontScale: "extraLarge" },
    { width: 390, theme: "light", fontScale: "extraLarge" },
    { width: 390, theme: "dark", fontScale: "extraLarge" },
  ]) {
    test(`P1 候选书架布局 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installTauriMock(page, { manyCandidateBooks: true });
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, fontScale, density: width === 1440 ? "comfortable" : "compact" });
      await page.goto("/");
      await openShelfSubNav(page, "候选书架");

      const shelf = page.getByRole("region", { name: "候选书架", exact: true });
      const search = shelf.getByPlaceholder("按书名或作者筛选候选");
      const decision = shelf.getByTestId("generate-book-decision");
      const filters = shelf.getByLabel("候选来源筛选");
      const list = shelf.getByLabel("候选书架条目");
      await expect(page.getByRole("heading", { name: "候选书架", exact: true })).toHaveCount(1);
      await expect(page.locator(".topbar")).toHaveCount(0);
      await expect(list.getByRole("button", { name: /^追风筝的人/ })).toBeVisible();
      const discover = shelf.getByRole("button", { name: "去发现页保存候选", exact: true });
      await expect(discover).toHaveCount(1);
      await expect(decision).toHaveClass("btn-primary");
      await expect(discover).toHaveClass("btn-secondary");
      await expect(decision).toBeInViewport({ ratio: 1 });
      expect((await decision.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      for (const area of [shelf, shelf.locator("header"), search, filters, list]) {
        await expect.poll(() => area.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      }
      await page.screenshot({ path: testInfo.outputPath(`candidate-${width}-${theme}.png`), animations: "disabled" });

      const pending = filters.getByRole("button", { name: /^待确认/ });
      await pending.click();
      await expect(pending).toHaveAttribute("aria-pressed", "true");
      await filters.getByRole("button", { name: /^全部/ }).click();
      await search.fill("追风筝的人");
      await expect(list.getByRole("button", { name: /^追风筝的人/ })).toBeVisible();
      await expect(list.getByRole("button", { name: /^更多候选操作/ })).toHaveCount(1);
      await shelf.getByRole("button", { name: "清空", exact: true }).click();
      await expect(search).toHaveValue("");
      await decision.click();
      await expect(page.getByRole("dialog")).toBeVisible();
    });
  }

  test("P1 本地书库窄屏文件选择与路径导入共用前端导入流程", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await installTauriMock(page);
    await page.goto("/");
    await openShelfSubNav(page, "本地书库");
    const library = page.getByRole("region", { name: "本地书库", exact: true });
    await page.evaluate(() => {
      const internals = window.__TAURI_INTERNALS__;
      const originalInvoke = internals.invoke.bind(internals);
      internals.invoke = async (command, args, options) => {
        if (command === "choose_local_book_file" || command === "import_local_book") {
          window.__e2eInvokeCounts[command] = (window.__e2eInvokeCounts[command] || 0) + 1;
          window.__e2eInvokeArgs[command] = args ?? {};
          if (command === "choose_local_book_file") return "C:/Books/fixture.txt";
          const path = (args as { input: { filePath: string } }).input.filePath;
          return {
            book: {
              id: path, source: "local", title: path.endsWith(".md") ? "路径导入样本" : "文件选择样本",
              format: path.endsWith(".md") ? "markdown" : "txt", fileHash: path, fileSize: 128,
              storagePath: path, importedAt: "2026-12-04T00:00:00Z", updatedAt: "2026-12-04T00:00:00Z"
            },
            wasAlreadyImported: false
          };
        }
        if (command === "get_local_reading_progress") return null;
        return originalInvoke(command, args, options);
      };
    });

    const choose = library.getByRole("button", { name: "选择文件", exact: true });
    await expect(choose).toHaveCount(1);
    await choose.click();
    await expect(library.getByRole("button", { name: /文件选择样本 TXT/ })).toBeVisible();
    expect(await getInvokeCount(page, "choose_local_book_file")).toBe(1);
    expect(await getLastInvokeArgs(page, "import_local_book")).toEqual({ input: { filePath: "C:/Books/fixture.txt" } });

    const path = library.getByPlaceholder("C:/Books/example.epub");
    await path.fill("  C:/Books/fixture.md  ");
    await library.getByRole("button", { name: "导入路径" }).click();
    await expect(library.getByRole("button", { name: /路径导入样本 Markdown/ })).toBeVisible();
    await expect(path).toHaveValue("");
    expect(await getInvokeCount(page, "import_local_book")).toBe(2);
    expect(await getLastInvokeArgs(page, "import_local_book")).toEqual({ input: { filePath: "C:/Books/fixture.md" } });
  });

  test("选书决策候选池可搜索第九本以后但最多纳入八本", async ({ page }) => {
    await installTauriMock(page, { manyCandidateBooks: true });
    await page.goto("/");

    await openShelfSubNav(page, "候选书架");
    await page.getByTestId("generate-book-decision").click();
    await page.getByRole("button", { name: "下一步" }).click();

    const candidateSection = page.getByLabel("候选书选择");
    await expect(candidateSection).toContainText("已选 0 / 8");
    await expect(candidateSection).toContainText("共 10 本");
    await expect(candidateSection.getByRole("checkbox")).toHaveCount(10);
    await expect(candidateSection.getByRole("checkbox", { name: "追风筝的人" })).toBeVisible();
    await candidateSection.getByRole("button", { name: "选择前 8 本" }).click();
    await expect(candidateSection).toContainText("已选 8 / 8");

    const searchInput = candidateSection.getByPlaceholder("搜索候选书名或作者");
    const overflowCandidate = candidateSection.locator('input[type="checkbox"]:not(:checked)').first();
    const overflowCandidateName = await overflowCandidate.getAttribute("aria-label");
    expect(overflowCandidateName).toBeTruthy();

    await searchInput.fill(overflowCandidateName!);
    await expect(candidateSection.getByRole("checkbox")).toHaveCount(1);
    await expect(candidateSection).toContainText(overflowCandidateName!);
    const filteredCandidate = candidateSection.getByRole("checkbox", { name: overflowCandidateName! });
    await filteredCandidate.click();
    await expect(candidateSection).toContainText("最多纳入 8 本，请先取消一本。");
    await expect(filteredCandidate).not.toBeChecked();

    await searchInput.fill("");
    const selectedCandidate = candidateSection.locator('input[type="checkbox"]:checked').first();
    await selectedCandidate.uncheck();
    await expect(candidateSection).toContainText("已选 7 / 8");
    await searchInput.fill(overflowCandidateName!);
    await filteredCandidate.check();
    await expect(filteredCandidate).toBeChecked();
    await expect(candidateSection).toContainText("已选 8 / 8");
  });

  test("笔记章节和卡片视图通过结构化参数定位原文", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await expect(page.getByRole("heading", { name: "笔记中心" })).toBeVisible();
    await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();

    await page.getByRole("button", { name: "定位原文" }).first().click();
    await expect(page.getByLabel("通知").getByText("已交给系统尝试打开微信读书。")).toBeVisible();
    expect(await getLastInvokeArgs(page, "open_weread_note_source")).toEqual({
      location: {
        bookId: "book-deep-work",
        chapterUid: 1,
        range: "120-160"
      }
    });

    await page.getByRole("tab", { name: "卡片" }).click();
    await expect(page.getByRole("heading", { name: "卡片视图" })).toBeVisible();
    await page.getByLabel("笔记卡片").getByRole("button", { name: "定位原文" }).first().click();
    expect(await getLastInvokeArgs(page, "open_weread_note_source")).toEqual({
      location: {
        bookId: "book-deep-work",
        chapterUid: 1,
        range: "120-160"
      }
    });
  });

  for (const { width, theme, fontScale } of [
    { width: 1440, theme: "light", fontScale: "normal" },
    { width: 1024, theme: "dark", fontScale: "extraLarge" },
    { width: 390, theme: "light", fontScale: "extraLarge" },
    { width: 390, theme: "dark", fontScale: "extraLarge" },
  ]) {
    test(`P1 单本笔记样板 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installTauriMock(page, { bookNotesMode: "manyChapters", longNoteCardContent: true });
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, fontScale, density: width === 1440 ? "comfortable" : "compact" });
      await page.goto("/");
      await openPrimaryNav(page, "笔记");
      await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
      const book = page.getByRole("region", { name: "单本笔记", exact: true });
      const notes = book.getByLabel("笔记内容");
      const directoryToggle = book.getByRole("button", { name: "章节目录" });
      const directory = book.getByRole("navigation", { name: "章节快速目录" });
      const stats = book.getByRole("region", { name: "笔记统计与复盘信息" });
      const resetScroll = () => book.getByRole("button", { name: "返回笔记中心" }).evaluate((button) => {
        button.scrollIntoView({ block: "start", behavior: "instant" });
      });
      const assertNoOverflow = async () => {
        expect(await book.evaluate((root) => [root, root.closest(".workspace"), document.documentElement]
          .every((node) => node && node.scrollWidth <= node.clientWidth))).toBe(true);
      };
      const capture = async (view: string) => {
        const path = testInfo.outputPath(`book-notes-${width}-${theme}-${view}.png`);
        await page.screenshot({ path, animations: "disabled" });
        await testInfo.attach(view, { path, contentType: "image/png" });
      };

      await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", theme);
      await expect(notes.locator(".highlight-card").first()).toBeInViewport({ ratio: 0.4 });
      await expect(directoryToggle).toHaveAttribute("aria-expanded", "false");
      await expect(directory).toHaveCount(0);
      expect((await notes.boundingBox())!.y).toBeLessThan((await stats.boundingBox())!.y);
      await assertNoOverflow();
      await capture("chapters");

      await directoryToggle.press("Enter");
      await expect(directory.getByRole("button")).toHaveCount(18);
      expect(await directory.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
      await assertNoOverflow();
      if (width === 1440) await capture("directory");
      const directoryEntry = directory.getByRole("button", { name: /第七章/ });
      const target = notes.getByRole("button", { name: /书内章节 第七章/ });
      await expect(target).toHaveAttribute("aria-expanded", "false");
      await directoryEntry.press("Enter");
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport({ ratio: 1 });
      await expect(target).toHaveAttribute("aria-expanded", "true");
      await expect(directoryToggle).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Tab");
      await expect(notes.getByRole("region", { name: /第七章/ }).getByRole("button", { name: "定位原文" }).first()).toBeFocused();

      await notes.getByRole("tab", { name: "只看有想法" }).click();
      await expect(directoryToggle).toHaveAttribute("aria-expanded", "false");
      await expect(notes.locator(".note-group")).toHaveCount(6);
      await directoryToggle.click();
      expect(await directory.getByRole("button").evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute("aria-controls")))).toEqual(
        await notes.locator(".note-group-heading").evaluateAll((buttons) => buttons.map((button) => button.id))
      );
      await notes.getByRole("button", { name: "展开全部" }).click();
      await expect(notes.locator(".note-group.is-expanded")).toHaveCount(6);
      await notes.getByRole("button", { name: "收起全部" }).click();
      await expect(notes.locator(".note-group.is-expanded")).toHaveCount(0);

      await book.getByRole("tab", { name: "卡片", exact: true }).click();
      await expect(book.locator(".note-card")).toHaveCount(24);
      await book.getByRole("tab", { name: "想法", exact: true }).click();
      await expect(book.locator(".note-card--thought")).toHaveCount(6);
      await expect(book.locator(".note-card--highlight")).toHaveCount(0);
      await book.getByRole("tab", { name: "最新" }).click();
      await expect(book.locator(".note-card").first()).toContainText("章节 16 · 阅读记录");
      await resetScroll();
      await assertNoOverflow();
      await capture("cards");
      await book.getByRole("button", { name: "返回笔记中心" }).click();
      await expect(page.getByRole("heading", { name: "笔记中心" })).toBeVisible();
    });
  }

  test("笔记页顶部同步和导出操作保持右侧聚合布局", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await expect(page.getByRole("heading", { name: "笔记中心" })).toBeVisible();

    const layout = await page.locator(".notes-hero").evaluate((hero) => {
      const syncButton = Array.from(hero.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("同步笔记")
      );
      const bulkExportButton = Array.from(hero.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("批量导出")
      );

      if (!syncButton || !bulkExportButton) {
        throw new Error("笔记页顶部操作按钮缺失");
      }

      const heroRect = hero.getBoundingClientRect();
      const syncRect = syncButton.getBoundingClientRect();
      const bulkExportRect = bulkExportButton.getBoundingClientRect();

      return {
        gap: syncRect.left - bulkExportRect.right,
        yDelta: Math.abs(syncRect.top - bulkExportRect.top),
        rightInset: heroRect.right - syncRect.right
      };
    });

    expect(layout.yDelta).toBeLessThanOrEqual(2);
    expect(layout.gap).toBeGreaterThanOrEqual(8);
    expect(layout.gap).toBeLessThanOrEqual(24);
    expect(layout.rightInset).toBeLessThanOrEqual(28);
  });

  test("笔记中心搜索与书库优先，满行铺齐且单条结果保持列宽", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 960 });
    await installTauriMock(page, { notebookLayoutFixture: true });
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await expect(page.getByRole("heading", { name: "笔记中心" })).toBeVisible();

    await expect(page.getByRole("region", { name: "建议复盘" })).toBeVisible();
    const layout = await page.locator(".notes-page").evaluate((notesPage) => {
      const rect = (selector: string) => {
        const element = notesPage.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`缺少 ${selector}`);
        return element.getBoundingClientRect();
      };
      const search = rect(".notes-search-field");
      const library = rect(".notes-library");
      const grid = rect(".notebook-grid");
      const cards = Array.from(notesPage.querySelectorAll(".notebook-card"), (card) => card.getBoundingClientRect());
      const firstRow = cards.filter((card) => Math.abs(card.top - cards[0].top) <= 1);
      return {
        cardCount: cards.length,
        firstRowCount: firstRow.length,
        firstRowCardWidth: firstRow[0].width,
        firstRowRightGap: grid.right - firstRow[firstRow.length - 1].right,
        searchRightGap: Math.abs(notesPage.getBoundingClientRect().right - search.right),
        searchFirst: search.bottom <= library.top,
        libraryFirst: library.bottom <= rect(".notes-summary-row").top && library.bottom <= rect(".notes-review-panel").top,
        hasHorizontalOverflow: notesPage.scrollWidth > notesPage.clientWidth
      };
    });

    expect(layout.searchRightGap).toBeLessThanOrEqual(1);
    expect(layout.searchFirst).toBe(true);
    expect(layout.libraryFirst).toBe(true);
    expect(layout.cardCount).toBe(10);
    expect(layout.firstRowCount).toBeGreaterThanOrEqual(3);
    expect(Math.abs(layout.firstRowRightGap)).toBeLessThanOrEqual(1);
    expect(layout.hasHorizontalOverflow).toBe(false);
    const screenshot = testInfo.outputPath("notes-1440-full-grid.png");
    await page.screenshot({ path: screenshot, animations: "disabled" });
    await testInfo.attach("笔记书库满行", { path: screenshot, contentType: "image/png" });

    await page.getByRole("textbox", { name: "按书名或作者筛选笔记" }).fill("深度工作");
    const cards = page.locator(".notebook-grid > .notebook-card");
    await expect(cards).toHaveCount(1);
    expect(Math.abs((await cards.boundingBox())!.width - layout.firstRowCardWidth)).toBeLessThanOrEqual(1);
  });

  for (const { width, theme, density, fontScale } of [
    { width: 1440, theme: "light", density: "comfortable", fontScale: "normal" },
    { width: 1024, theme: "dark", density: "compact", fontScale: "extraLarge" },
    { width: 390, theme: "light", density: "compact", fontScale: "extraLarge" },
    { width: 390, theme: "dark", density: "compact", fontScale: "extraLarge" },
  ]) {
    test(`P1 笔记中心样板 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installTauriMock(page);
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, density, fontScale });
      await page.goto("/");
      await openPrimaryNav(page, "笔记");
      const notes = page.getByRole("region", { name: "笔记中心" });
      const mainTitles = page.getByRole("main").getByRole("heading", { level: 2 });
      await expect(mainTitles).toHaveText(["笔记中心"]);
      await expect(notes.locator(".browse-page-header").getByRole("button", { name: "同步笔记" })).toBeEnabled();
      if (width === 390) {
        const trigger = notes.locator(".mobile-sidebar-trigger");
        await trigger.click();
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
      }
      await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", theme);
      await expect(page.getByRole("region", { name: "建议复盘" })).toBeVisible();
      const search = notes.getByRole("textbox", { name: "按书名或作者筛选笔记" });
      const books = notes.getByRole("region", { name: "有笔记的书" });
      await expect(books.getByRole("button", { name: /深度工作/ })).toBeInViewport();
      const sync = notes.getByRole("button", { name: "同步笔记", exact: true });
      await expect(sync).toHaveCount(1);
      await expect(sync).toBeEnabled();
      await expect(notes.getByRole("button", { name: "批量导出", exact: true })).toBeEnabled();
      expect((await sync.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      const overflow = await notes.evaluate((root) => ({
        page: root.scrollWidth - root.clientWidth,
        grid: (root.querySelector(".notebook-grid")?.scrollWidth ?? 0) -
          (root.querySelector(".notebook-grid")?.clientWidth ?? 0),
        viewport: document.documentElement.scrollWidth - window.innerWidth,
      }));
      expect(overflow).toEqual({ page: 0, grid: 0, viewport: 0 });
      const screenshot = testInfo.outputPath(`notes-${width}-${theme}.png`);
      await page.screenshot({ path: screenshot, animations: "disabled" });
      await testInfo.attach("笔记中心首屏", { path: screenshot, contentType: "image/png" });
      await search.press("Tab");
      await expect(books.getByRole("button", { name: /深度工作/ })).toBeFocused();
      await search.fill("不存在的书籍名称");
      await expect(notes.getByRole("region", { name: "筛选无结果" })).toBeVisible();
      await notes.getByRole("button", { name: "清空搜索" }).click();
      await expect(books.getByRole("button", { name: /深度工作/ })).toBeVisible();
    });
  }

  test("笔记页搜索支持中文输入法并筛选书籍", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await expect(page.getByRole("heading", { name: "笔记中心" })).toBeVisible();

    const notesSearchInput = page.getByPlaceholder("按书名或作者筛选笔记");
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /三体/ })).toBeVisible();

    await notesSearchInput.evaluate((input) => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      input.dispatchEvent(new CompositionEvent("compositionupdate", { data: "shendu" }));
      nativeValueSetter?.call(input, "shendu");
      input.dispatchEvent(
        new InputEvent("input", {
          data: "shendu",
          inputType: "insertCompositionText",
          bubbles: true,
          isComposing: true
        })
      );
    });
    await expect(notesSearchInput).toHaveValue("shendu");
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /三体/ })).toBeVisible();

    await notesSearchInput.evaluate((input) => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      nativeValueSetter?.call(input, "深度");
      input.dispatchEvent(new CompositionEvent("compositionend", { data: "深度" }));
      input.dispatchEvent(
        new InputEvent("input", {
          data: "深度",
          inputType: "insertText",
          bubbles: true,
          isComposing: false
        })
      );
    });
    await expect(notesSearchInput).toHaveValue("深度");
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toBeVisible();
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /三体/ })).toHaveCount(0);

    await notesSearchInput.fill("三");
    await expect(notesSearchInput).toHaveValue("三");
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /三体/ })).toBeVisible();
    await expect(page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ })).toHaveCount(0);
  });

  test("笔记批量导出首次预检失败后可在弹窗内重试", async ({ page }) => {
    await installTauriMock(page, { failBulkExportPreflightOnce: true });
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "批量导出向导" });
    const error = dialog.getByRole("alert");
    const start = dialog.getByRole("button", { name: "开始导出", exact: true });
    await expect(error.getByRole("heading", { name: "批量导出预检失败" })).toBeVisible();
    await expect(error).toContainText("读取本地导出清单失败，请稍后重试。");
    await expect(start).toHaveCount(0);
    expect(await getInvokeCount(page, "preflight_bulk_export")).toBe(1);

    await dialog.getByRole("button", { name: "重试预检", exact: true }).click();

    await expect(error).toHaveCount(0);
    await expect(dialog.getByLabel("导出设置")).toBeVisible();
    const preflight = dialog.getByLabel("批量导出书籍预检");
    await expect(preflight).toContainText("深度工作");
    await expect(preflight).toContainText("三体");
    await expect(start).toBeEnabled();
    expect(await getInvokeCount(page, "preflight_bulk_export")).toBe(2);
    expect(await getInvokeCount(page, "export_bulk_notes")).toBe(0);
  });

  test("批量导出进行中在弹窗顶部显示明确状态", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    const dialog = page.getByRole("dialog", { name: "批量导出向导" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("导出策略").getByText("先同步缺失笔记再导出").click();
    await page.evaluate(() => {
      window.__e2eDelayBulkExportUntilCancel = true;
    });
    await dialog.getByRole("button", { name: "开始导出" }).click();

    const status = dialog.getByLabel("批量导出状态");
    await expect(status).toBeVisible();
    await expect(status).toContainText("正在同步缺失笔记并导出");
    await expect(status).toContainText("同步并发 2");
    const stop = status.getByRole("button", { name: "停止后续同步" });
    await expect(stop).toBeEnabled();

    await stop.focus();
    await page.keyboard.press("Escape");
    await expect(status).toBeVisible();
    await page.locator(".bulk-export-backdrop").click({ position: { x: 4, y: 4 } });
    await expect(status).toBeVisible();
    expect(await getInvokeCount(page, "cancel_bulk_export")).toBe(0);

    const progress = dialog.getByLabel("批量导出同步进度");
    await expect(progress).toBeVisible();
    await expect(progress).toContainText("同步进度");
    await expect(progress).toContainText("1 / 2");
    await expect(progress).toContainText("当前：三体");
    await expect(progress).toContainText("已导出 1");
    await expect(progress).toContainText("失败 0");

    const progressStatsLayout = await progress.locator(".bulk-export-progress-stats span").evaluateAll((items) =>
      items.map((item) => {
        const rect = item.getBoundingClientRect();
        const style = window.getComputedStyle(item);
        return {
          height: Math.round(rect.height),
          width: Math.round(rect.width),
          display: style.display,
          alignSelf: style.alignSelf,
          borderRadius: style.borderRadius
        };
      })
    );

    expect(progressStatsLayout).toHaveLength(4);
    for (const item of progressStatsLayout) {
      expect(item.height).toBeLessThanOrEqual(32);
      expect(item.width / item.height).toBeGreaterThanOrEqual(1.7);
      expect(item.display).toBe("flex");
    }

    await stop.click();
    await expect(dialog.getByLabel("批量导出报告")).toContainText("用户已取消，未开始同步。");
  });

  test("批量导出弹窗按设置导出结果分阶段展示", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    await expect(page.getByLabel("导出设置")).toBeVisible();
    await expect(page.getByLabel("批量导出书籍预检")).toBeVisible();

    await page.getByLabel("导出策略").getByText("先同步缺失笔记再导出").click();
    await page.evaluate(() => {
      window.__e2eDelayBulkExportUntilCancel = true;
    });
    await page.getByRole("button", { name: "开始导出" }).click();

    await expect(page.getByLabel("批量导出状态")).toBeVisible();
    await expect(page.getByLabel("正在预检批量导出")).toHaveCount(0);
    await expect(page.getByLabel("导出设置")).toHaveCount(0);
    await expect(page.getByLabel("批量导出书籍预检")).toHaveCount(0);
    await expect(page.getByLabel("批量导出报告")).toHaveCount(0);

    await page.getByLabel("批量导出状态").getByRole("button", { name: "停止后续同步" }).click();
    await expect(page.getByLabel("批量导出报告")).toBeVisible();
    await expect(page.getByLabel("批量导出状态")).toHaveCount(0);
    await expect(page.getByLabel("正在预检批量导出")).toHaveCount(0);
    await expect(page.getByLabel("导出设置")).toHaveCount(0);
    await expect(page.getByLabel("批量导出书籍预检")).toHaveCount(0);
  });

  test("短窗口批量导出结果可以滚到最后一本且底栏可操作", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 470 });
    await installTauriMock(page, { longBulkExportList: true });
    await page.goto("/");
    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "批量导出向导" });
    await dialog.getByRole("button", { name: "开始导出", exact: true }).click();
    const result = dialog.getByLabel("批量导出报告");
    await expect(result.getByText("批量导出测试书 28", { exact: true })).toHaveCount(1);
    const body = dialog.locator(".notes-bulk-export-body");
    await expect(body).toBeFocused();
    await page.keyboard.press("End");
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await expect(result.getByText("批量导出测试书 28", { exact: true })).toBeInViewport();
    const actions = dialog.locator(".bulk-export-actions");
    await expect(actions).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("notes-bulk-results-390.png") });
  });

  test("批量导出同步失败后可单本重试", async ({ page }) => {
    await installTauriMock(page, { bulkExportFailure: true });
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    await page.getByLabel("导出策略").getByText("先同步缺失笔记再导出").click();
    await page.getByRole("button", { name: "开始导出" }).click();

    const report = page.getByLabel("批量导出报告");
    await expect(report).toContainText("三体");
    await expect(report).toContainText("微信读书接口暂时无法连接，请稍后重试。");
    await expect(report.getByRole("button", { name: "重试 三体" })).toBeVisible();
    await expect(await getInvokeCount(page, "export_bulk_notes")).toBe(1);

    await report.getByRole("button", { name: "重试 三体" }).click();

    await expect(report).toContainText("已同步缺失笔记并导出 Markdown。");
    await expect(report).not.toContainText("深度工作");
    await expect(report.getByRole("button", { name: "重试 三体" })).toHaveCount(0);
    await expect(await getInvokeCount(page, "export_bulk_notes")).toBe(2);
  });

  test("批量导出命令失败后保留设置并可重试", async ({ page }) => {
    await installTauriMock(page, { bulkExportCommandFailure: true });
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    await page.getByLabel("导出策略").getByText("先同步缺失笔记再导出").click();
    await page.getByRole("button", { name: "开始导出" }).click();

    const report = page.getByLabel("批量导出报告");
    await expect(report).toContainText("导出目录不可写");
    await expect(report).toContainText("导出目录暂时不可写，请稍后重试。");
    await expect(report).toContainText("当前不会丢失预检结果和导出设置");
    await expect(report).toContainText("可以直接重试，也可以返回设置调整策略。");
    await expect(page.getByLabel("导出设置")).toHaveCount(0);
    await expect(await getInvokeCount(page, "export_bulk_notes")).toBe(1);

    await page.getByRole("button", { name: "返回设置" }).click();
    await expect(page.getByLabel("导出设置")).toBeVisible();
    await expect(page.getByLabel("导出策略").getByText("先同步缺失笔记再导出")).toBeVisible();
    await page.getByRole("button", { name: "开始导出" }).click();

    await expect(report).toContainText("导出完成");
    await expect(report).toContainText("已同步缺失笔记并导出 Markdown。");
    await expect(await getInvokeCount(page, "export_bulk_notes")).toBe(2);
  });

  test("批量导出书籍预检列表独立滚动且操作区保持可见", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installTauriMock(page, { longBulkExportList: true });
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    await expect(page.getByLabel("批量导出书籍预检")).toBeVisible();

    const layout = await page.getByRole("dialog", { name: "批量导出向导" }).evaluate((dialog) => {
      const list = dialog.querySelector<HTMLElement>(".bulk-export-list");
      const actions = dialog.querySelector<HTMLElement>(".bulk-export-actions");
      const setup = dialog.querySelector<HTMLElement>(".bulk-export-setup");

      if (!list || !actions || !setup) {
        throw new Error("批量导出列表或操作区缺失");
      }

      const dialogStyle = window.getComputedStyle(dialog);
      const listStyle = window.getComputedStyle(list);
      const dialogRect = dialog.getBoundingClientRect();
      const actionsRect = actions.getBoundingClientRect();

      return {
        dialogOverflowY: dialogStyle.overflowY,
        dialogScrolls: dialog.scrollHeight > dialog.clientHeight + 1,
        dialogClientHeight: dialog.clientHeight,
        dialogScrollHeight: dialog.scrollHeight,
        setupClientHeight: setup.clientHeight,
        listOverflowY: listStyle.overflowY,
        listScrolls: list.scrollHeight > list.clientHeight + 1,
        listClientHeight: list.clientHeight,
        actionsVisibleInDialog:
          actionsRect.top >= dialogRect.top && actionsRect.bottom <= dialogRect.bottom
      };
    });

    expect(layout.dialogOverflowY).toBe("hidden");
    expect(layout.dialogScrolls, JSON.stringify(layout)).toBe(false);
    expect(layout.listOverflowY).toBe("auto");
    expect(layout.listScrolls).toBe(true);
    expect(layout.listClientHeight).toBeGreaterThanOrEqual(240);
    expect(layout.actionsVisibleInDialog).toBe(true);
  });

  test("批量导出书籍列表随策略显示不同处理状态", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    const preflightList = page.getByLabel("批量导出书籍预检");
    const threeBodyRow = preflightList.locator("article", { hasText: "三体" });

    await expect(threeBodyRow).toContainText("需要同步");
    await expect(threeBodyRow).not.toContainText("将同步");

    await page.getByLabel("导出策略").getByText("先同步缺失笔记再导出").click();
    await expect(threeBodyRow).toContainText("将同步");
    await expect(threeBodyRow).toContainText("将按队列读取后导出。");

    await page.getByLabel("导出策略").getByText("只导出选中的书").click();
    await expect(page.getByLabel("导出设置")).toContainText("已选择 0 本");
    await expect(threeBodyRow).toContainText("未选");
    await threeBodyRow.getByRole("checkbox", { name: "选择 三体" }).click();
    await expect(page.getByLabel("导出设置")).toContainText("已选择 1 本");
    await expect(threeBodyRow).toContainText("已选");
  });

  test("书籍复盘导出弹窗在大列表下保持列表滚动且操作区固定", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installTauriMock(page, { manyBookReviewSummaries: true });
    await page.goto("/");

    await openPrimaryNav(page, "书籍复盘");
    await page.getByRole("button", { name: "导出书籍复盘" }).click();
    const dialog = page.getByRole("dialog", { name: "导出书籍复盘" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("可导出的书籍复盘").locator("label")).toHaveCount(18);

    const layout = await dialog.evaluate((element) => {
      const list = element.querySelector<HTMLElement>(".book-review-export-list");
      const actions = element.querySelector<HTMLElement>(".bulk-export-actions");

      if (!list || !actions) {
        throw new Error("复盘导出列表或操作区缺失");
      }

      const dialogStyle = window.getComputedStyle(element);
      const listStyle = window.getComputedStyle(list);
      const dialogRect = element.getBoundingClientRect();
      const actionsRect = actions.getBoundingClientRect();

      return {
        dialogOverflowY: dialogStyle.overflowY,
        dialogScrolls: element.scrollHeight > element.clientHeight + 1,
        listOverflowY: listStyle.overflowY,
        listScrolls: list.scrollHeight > list.clientHeight + 1,
        listClientHeight: list.clientHeight,
        actionsVisibleInDialog:
          actionsRect.top >= dialogRect.top && actionsRect.bottom <= dialogRect.bottom
      };
    });

    expect(layout.dialogOverflowY).toBe("hidden");
    expect(layout.dialogScrolls).toBe(false);
    expect(layout.listOverflowY).toBe("auto");
    expect(layout.listScrolls).toBe(true);
    expect(layout.listClientHeight).toBeGreaterThanOrEqual(260);
    expect(layout.actionsVisibleInDialog).toBe(true);

    await dialog.getByPlaceholder("按书名、作者或复盘概览筛选").fill("复盘样本 18");
    await expect(dialog.getByLabel("可导出的书籍复盘").locator("label")).toHaveCount(1);
    await expect(dialog.getByLabel("可导出的书籍复盘")).toContainText("复盘样本 18");
    await dialog.getByRole("checkbox").check();
    await expect(dialog).toContainText("已选 1 本，当前筛选 1 本");
    await expect(dialog.getByRole("button", { name: "下一步" })).toBeEnabled();
  });

  test("书籍复盘导出弹窗在窄屏下不出现水平溢出", async ({ page }) => {
    await page.setViewportSize({ width: 780, height: 900 });
    await installTauriMock(page, { manyBookReviewSummaries: true });
    await page.goto("/");

    await openPrimaryNav(page, "书籍复盘");
    await page.getByRole("button", { name: "导出书籍复盘" }).click();
    const dialog = page.getByRole("dialog", { name: "导出书籍复盘" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("可导出的书籍复盘").locator("label")).toHaveCount(18);
    await expectNoHorizontalOverflow(page);

    const stackedLayout = await dialog.evaluate((element) => {
      const toolbar = element.querySelector<HTMLElement>(".book-review-export-toolbar");
      const row = element.querySelector<HTMLElement>(".book-review-export-row");
      const meta = element.querySelector<HTMLElement>(".book-review-export-row-meta");

      if (!toolbar || !row || !meta) {
        throw new Error("复盘导出窄屏布局元素缺失");
      }

      return {
        toolbarColumns: window.getComputedStyle(toolbar).gridTemplateColumns,
        rowHasHorizontalOverflow: row.scrollWidth > row.clientWidth + 1,
        metaJustifyItems: window.getComputedStyle(meta).justifyItems
      };
    });

    expect(stackedLayout.toolbarColumns.includes(" ")).toBe(false);
    expect(stackedLayout.rowHasHorizontalOverflow).toBe(false);
    expect(stackedLayout.metaJustifyItems).toBe("start");
  });

  test("书籍复盘导出使用语义范围标题并切换独立执行页", async ({ page }) => {
    await installTauriMock(page, { bookReviewExportDelayMs: 450 });
    await page.goto("/");

    await openPrimaryNav(page, "书籍复盘");
    await page.getByRole("button", { name: "导出书籍复盘" }).click();
    const dialog = page.getByRole("dialog", { name: "导出书籍复盘" });

    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "下一步" }).click();

    const settings = dialog.getByLabel("导出目标与内容设置");
    await expect(settings.getByRole("heading", { name: "导出范围" })).toBeVisible();
    await expect(settings.getByRole("button", { name: "导出范围" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "开始导出" }).click();

    const running = dialog.getByLabel("书籍复盘批量导出执行中");
    await expect(running).toBeVisible();
    await expect(running).toContainText("1 本");
    await expect(running).toContainText("1 个");
    await expect(running).toContainText("1 项");
    await expect(settings).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "返回选择" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "开始导出" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "关闭书籍复盘导出" })).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await page.locator(".book-review-export-backdrop").click({ position: { x: 4, y: 4 } });
    await expect(dialog).toBeVisible();

    await expect(dialog.getByLabel("书籍复盘导出结果")).toContainText("全部导出成功");
  });

  test("书籍复盘导出失败后可在结果步骤重试", async ({ page }) => {
    await installTauriMock(page, { bookReviewExportFailure: true });
    await page.goto("/");

    await openPrimaryNav(page, "书籍复盘");
    await page.getByRole("button", { name: "导出书籍复盘" }).click();
    const dialog = page.getByRole("dialog", { name: "导出书籍复盘" });

    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "下一步" }).click();
    await dialog.getByRole("checkbox", { name: /包含复盘问题反馈/ }).uncheck();
    await dialog.getByRole("button", { name: "开始导出" }).click();

    await expect(dialog.getByLabel("书籍复盘导出请求失败")).toContainText("导出目录不可写");
    await expect(dialog.getByLabel("书籍复盘导出请求失败")).toContainText("导出目录暂时不可写，请稍后重试。");
    await expect(dialog.getByRole("button", { name: "重试请求" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "返回设置" })).toBeVisible();

    await dialog.getByRole("button", { name: "重试请求" }).click();
    await expect(dialog.getByLabel("书籍复盘导出结果")).toContainText("全部导出成功");
    await expect(dialog.getByLabel("书籍复盘导出结果")).toContainText("深度工作-ai-summary-1725955200.md");
    await expect(await getInvokeCount(page, "export_book_notes_summaries_targets")).toBe(2);
    await expect(await getLastInvokeArgs(page, "export_book_notes_summaries_targets")).toEqual({
      request: {
        items: [{ bookId: "book-deep-work", targets: ["markdown"] }],
        options: {
          includeActionFeedback: true,
          includeReflectionFeedback: false,
          includeRepresentativeQuotes: true
        }
      }
    });
  });

  test("书籍复盘导出只重试失败的书籍目标组合", async ({ page }) => {
    await installTauriMock(page, { bookReviewPairFailure: true });
    await page.goto("/");

    await openPrimaryNav(page, "书籍复盘");
    await page.getByRole("button", { name: "导出书籍复盘" }).click();
    const dialog = page.getByRole("dialog", { name: "导出书籍复盘" });

    await dialog.getByLabel("可导出的书籍复盘").getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "下一步" }).click();
    await dialog.getByRole("checkbox", { name: /^Obsidian/ }).check();
    await dialog.getByRole("checkbox", { name: /^Notion/ }).check();
    await dialog.getByRole("button", { name: "开始导出" }).click();

    const result = dialog.getByLabel("书籍复盘导出结果");
    await expect(result).toContainText("部分导出成功");
    await expect(result).toContainText("Notion 暂时限流，请稍后重试。");
    await expect(result).toContainText("深度工作-ai-summary-1725955200.md");
    await expect(result).toContainText("D:/ReadingVault/书籍复盘/深度工作.md");
    await expect(dialog.getByRole("button", { name: "重试失败项" })).toBeVisible();

    await dialog.getByRole("button", { name: "重试失败项" }).click();

    await expect(result).toContainText("全部导出成功");
    await expect(result).toContainText("https://www.notion.so/book-deep-work");
    await expect(result).toContainText("深度工作-ai-summary-1725955200.md");
    await expect(result).toContainText("D:/ReadingVault/书籍复盘/深度工作.md");
    await expect(await getInvokeCount(page, "export_book_notes_summaries_targets")).toBe(2);
    await expect(await getLastInvokeArgs(page, "export_book_notes_summaries_targets")).toEqual({
      request: {
        items: [
          {
            bookId: "book-deep-work",
            targets: ["notion"],
            knownObsidianPath: "D:/ReadingVault/书籍复盘/深度工作.md"
          }
        ],
        options: {
          includeActionFeedback: true,
          includeReflectionFeedback: true,
          includeRepresentativeQuotes: true
        }
      }
    });
  });

  test("书籍复盘导出失败后返回设置和选择时保留已选状态", async ({ page }) => {
    await installTauriMock(page, { bookReviewExportFailure: true });
    await page.goto("/");

    await openPrimaryNav(page, "书籍复盘");
    await page.getByRole("button", { name: "导出书籍复盘" }).click();
    const dialog = page.getByRole("dialog", { name: "导出书籍复盘" });

    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "下一步" }).click();
    await dialog.getByRole("checkbox", { name: /包含复盘问题反馈/ }).uncheck();
    await dialog.getByRole("button", { name: "开始导出" }).click();

    await expect(dialog.getByLabel("书籍复盘导出请求失败")).toContainText("导出目录不可写");

    await dialog.getByRole("button", { name: "返回设置" }).click();
    await expect(dialog.getByLabel("导出目标与内容设置")).toContainText("将导出你手动选择的 1 本复盘");
    await expect(dialog.getByRole("checkbox", { name: /包含行动反馈/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /包含复盘问题反馈/ })).not.toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /包含代表性摘录/ })).toBeChecked();

    await dialog.getByRole("checkbox", { name: /包含行动反馈/ }).uncheck();
    await dialog.getByRole("button", { name: "返回选择" }).click();
    await expect(dialog.getByLabel("可导出的书籍复盘").getByRole("checkbox")).toBeChecked();
    await expect(dialog).toContainText("已选 1 本");
    await expect(dialog.getByRole("button", { name: "下一步" })).toBeEnabled();

    await dialog.getByRole("button", { name: "下一步" }).click();
    await expect(dialog.getByRole("checkbox", { name: /包含行动反馈/ })).not.toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /包含复盘问题反馈/ })).not.toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /包含代表性摘录/ })).toBeChecked();
    await dialog.getByRole("button", { name: "开始导出" }).click();

    await expect(dialog.getByLabel("书籍复盘导出结果")).toContainText("全部导出成功");
    await expect(await getInvokeCount(page, "export_book_notes_summaries_targets")).toBe(2);
    await expect(await getLastInvokeArgs(page, "export_book_notes_summaries_targets")).toEqual({
      request: {
        items: [{ bookId: "book-deep-work", targets: ["markdown"] }],
        options: {
          includeActionFeedback: false,
          includeReflectionFeedback: false,
          includeRepresentativeQuotes: true
        }
      }
    });
  });

  test("批量导出默认排除无划线想法的书并支持取消过滤", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    const preflightList = page.getByLabel("批量导出书籍预检");
    const excludeOption = page.getByRole("checkbox", { name: /排除无划线\/想法的书/ });

    await expect(excludeOption).toBeChecked();
    await expect(preflightList.locator("article")).toHaveCount(2);
    await expect(preflightList).not.toContainText("只有书签的书");

    await excludeOption.uncheck();
    await expect(excludeOption).not.toBeChecked();
    await expect(preflightList.locator("article")).toHaveCount(3);
    await expect(preflightList).toContainText("只有书签的书");
    await expect(preflightList.locator("article", { hasText: "只有书签的书" })).toContainText("无内容");
  });

  test("批量导出选中策略支持搜索过滤且状态标签不拉伸", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByRole("button", { name: "批量导出" }).click();
    await page.getByLabel("导出策略").getByText("只导出选中的书").click();

    await expect(page.getByLabel("导出设置")).toContainText("已选择 0 本");
    await expect(page.getByRole("button", { name: "开始导出" })).toBeDisabled();
    await expect(page.getByLabel("批量导出书籍预检").locator("article", { hasText: "深度工作" })).toContainText("未选");

    const toolbarLayout = await page.getByLabel("导出设置").evaluate((setup) => {
      const filter = setup.querySelector<HTMLElement>(".bulk-export-filter-option");
      const search = setup.querySelector<HTMLElement>(".search-field");
      const summary = setup.querySelector<HTMLElement>(".bulk-export-selection-summary");

      if (!filter || !search || !summary) {
        throw new Error("选中策略工具栏控件缺失");
      }

      const filterRect = filter.getBoundingClientRect();
      const searchRect = search.getBoundingClientRect();
      const summaryRect = summary.getBoundingClientRect();

      return {
        filterTop: Math.round(filterRect.top),
        searchTop: Math.round(searchRect.top),
        summaryTop: Math.round(summaryRect.top),
        filterRight: Math.round(filterRect.right),
        searchLeft: Math.round(searchRect.left),
        searchRight: Math.round(searchRect.right),
        summaryLeft: Math.round(summaryRect.left)
      };
    });

    expect(Math.abs(toolbarLayout.filterTop - toolbarLayout.searchTop)).toBeLessThanOrEqual(2);
    expect(Math.abs(toolbarLayout.searchTop - toolbarLayout.summaryTop)).toBeLessThanOrEqual(2);
    expect(toolbarLayout.filterRight).toBeLessThanOrEqual(toolbarLayout.searchLeft);
    expect(toolbarLayout.searchRight).toBeLessThanOrEqual(toolbarLayout.summaryLeft);

    const bulkSearchInput = page.getByPlaceholder("按书名或作者筛选导出书籍");
    await bulkSearchInput.evaluate((input) => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      input.dispatchEvent(new CompositionEvent("compositionupdate", { data: "san" }));
      nativeValueSetter?.call(input, "san");
      input.dispatchEvent(new InputEvent("input", { data: "san", inputType: "insertCompositionText", bubbles: true, isComposing: true }));
    });
    await expect(page.getByLabel("批量导出书籍预检").locator("article")).toHaveCount(2);
    await bulkSearchInput.evaluate((input) => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.dispatchEvent(new CompositionEvent("compositionend", { data: "三" }));
      nativeValueSetter?.call(input, "三");
      input.dispatchEvent(new InputEvent("input", { data: "三", inputType: "insertText", bubbles: true, isComposing: false }));
    });
    await expect(bulkSearchInput).toHaveValue("三");
    await expect(bulkSearchInput).not.toHaveValue(/san/);
    await expect(page.getByLabel("批量导出书籍预检").locator("article")).toHaveCount(1);
    await expect(page.getByLabel("批量导出书籍预检")).toContainText("三体");

    await bulkSearchInput.fill("三体");
    await expect(page.getByLabel("批量导出书籍预检").locator("article")).toHaveCount(1);
    await expect(page.getByLabel("批量导出书籍预检")).toContainText("三体");

    await page.getByLabel("导出策略").getByText("仅导出本地已缓存内容").click();
    await expect(page.getByLabel("批量导出书籍预检").locator("article")).toHaveCount(2);
    await expect(page.getByLabel("批量导出书籍预检")).toContainText("深度工作");
    await expect(page.getByLabel("批量导出书籍预检")).toContainText("三体");

    await page.getByLabel("导出策略").getByText("只导出选中的书").click();
    await expect(page.getByLabel("批量导出书籍预检").locator("article")).toHaveCount(1);

    await page.getByRole("checkbox", { name: "选择 三体" }).click();
    await expect(page.getByLabel("导出设置")).toContainText("已选择 1 本");

    const badgeWidth = await page
      .getByLabel("批量导出书籍预检")
      .locator("article", { hasText: "三体" })
      .locator("em")
      .evaluate((badge) => badge.getBoundingClientRect().width);
    expect(badgeWidth).toBeLessThanOrEqual(72);
  });

  test("窄屏布局不出现水平溢出并保留核心入口", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page);
    await page.goto("/");

    await expect(page.getByLabel("应用窗口控制").getByText("WxReadMaster")).toBeVisible();
    await expect(page.getByLabel("阅读总览")).toContainText("已连接本地阅读工作台");
    await expectNoHorizontalOverflow(page);

    await openPrimaryNav(page, "发现");
    await expect(page.getByRole("heading", { name: "发现", exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await openPrimaryNav(page, "设置");
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "账户与同步" })).toBeVisible();
    await expect(page.getByLabel("数据库路径")).toHaveCount(0);
    await openSettingsCategory(page, "高级维护");
    await page.getByRole("button", { name: "清除本地缓存" }).click();
    await expect(page.getByRole("dialog", { name: "确认清除本地缓存？" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("阅读指南空态提供直达书架的主入口", async ({ page }) => {
    await installTauriMock(page, { emptyData: true });
    await page.goto("/");
    await openReadingReviewSubNav(page, "阅读指南");
    const empty = page.getByLabel("暂无阅读指南成果");
    const action = empty.getByRole("button", { name: "去书架选一本书" });
    await expect(action).toBeVisible();
    await action.click();
    await expect(page.getByRole("heading", { name: "微信书架", level: 2, exact: true })).toBeVisible();
  });

  test("窄屏阅读指南保留主导航，成果在模板之前且无横向溢出", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await installTauriMock(page);
    await page.goto("/");
    await openReadingReviewSubNav(page, "阅读指南");

    const title = page.getByRole("heading", { name: "阅读指南", level: 2, exact: true });
    await expect(title).toHaveCount(1);
    await expect(title).toBeVisible();
    const entry = page.locator(".ai-asset-card").filter({ hasText: "深度工作" });
    await expect(entry).toBeVisible();
    const template = page.getByLabel("阅读工作流模板");
    expect((await entry.boundingBox())!.y).toBeLessThan((await template.boundingBox())!.y);
    expect(await page.locator(".workspace").evaluate((workspace) => workspace.scrollWidth - workspace.clientWidth)).toBeLessThanOrEqual(1);
    const nav = page.getByRole("button", { name: "打开主导航" });
    await expect(nav).toBeVisible();
    await nav.click();
    await expect(nav).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(nav).toBeFocused();
  });

  for (const { width, theme, fontScale } of [
    { width: 1440, theme: "light", fontScale: "normal" },
    { width: 390, theme: "dark", fontScale: "extraLarge" },
  ]) {
    test(`发现与阅读指南布局 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 860 });
      await installTauriMock(page);
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, fontScale });
      await page.goto("/");
      await openPrimaryNav(page, "发现");
      await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", theme);
      await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["发现"]);
      await expect(page.getByRole("textbox", { name: "搜索书名、作者或主题" })).toBeInViewport({ ratio: 1 });
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`discovery-${width}-${theme}.png`), animations: "disabled" });

      await openReadingReviewSubNav(page, "阅读指南");
      await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["阅读指南"]);
      await expect(page.getByRole("group", { name: "按成果类型筛选" })).toBeVisible();
      await expect(page.locator(".ai-asset-card").first()).toBeInViewport();
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`reading-guide-${width}-${theme}.png`), animations: "disabled" });
    });
  }

  test("触屏短视口下发现页搜索控件保持可触达", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage);
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "发现");

      const searchPanel = mobilePage.getByLabel("搜索", { exact: true });
      await expect(searchPanel).toBeVisible();
      await searchPanel.scrollIntoViewIfNeeded();

      const searchLayout = await mobilePage.evaluate(() => {
        const panel = document.querySelector<HTMLElement>(".discovery-search-panel");
        const form = document.querySelector<HTMLElement>(".discovery-search-form");
        const input = document.querySelector<HTMLElement>(".discovery-search-form input");
        const formButtons = Array.from(
          document.querySelectorAll<HTMLElement>(".discovery-search-form button")
        );
        const scopeTabs = document.querySelector<HTMLElement>(".scope-tabs");
        const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
        const workspace = document.querySelector<HTMLElement>(".workspace");
        if (!panel || !form || !input || formButtons.length === 0 || !scopeTabs || !bottomNav || !workspace) {
          throw new Error("发现页搜索短视口布局元素缺失");
        }

        const navRect = bottomNav.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        const formRect = form.getBoundingClientRect();
        const inputRect = input.getBoundingClientRect();
        const scopeTabsRect = scopeTabs.getBoundingClientRect();
        const workspaceRect = workspace.getBoundingClientRect();

        return {
          allFormButtonsInsideViewport: formButtons.every((button) => {
            const rect = button.getBoundingClientRect();
            return (
              rect.left >= 0 &&
              rect.top >= 0 &&
              rect.right <= window.innerWidth &&
              rect.bottom <= window.innerHeight
            );
          }),
          allFormButtonsTouch: formButtons.every((button) => {
            const rect = button.getBoundingClientRect();
            return rect.width >= 44 && rect.height >= 44;
          }),
          formBottom: Math.round(formRect.bottom),
          formTop: Math.round(formRect.top),
          inputLeft: Math.round(inputRect.left),
          inputRight: Math.round(inputRect.right),
          navTop: Math.round(navRect.top),
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          panelBottom: Math.round(panelRect.bottom),
          panelLeft: Math.round(panelRect.left),
          panelRight: Math.round(panelRect.right),
          panelTop: Math.round(panelRect.top),
          scopeTabsBottom: Math.round(scopeTabsRect.bottom),
          scopeTabsLeft: Math.round(scopeTabsRect.left),
          scopeTabsRight: Math.round(scopeTabsRect.right),
          viewportHeight: window.innerHeight,
          viewportWidth: window.innerWidth,
          workspaceBottom: Math.round(workspaceRect.bottom),
          workspaceCanScroll: workspace.scrollHeight > workspace.clientHeight,
          workspacePaddingBottom: Number.parseFloat(window.getComputedStyle(workspace).paddingBottom)
        };
      });

      expect(searchLayout.panelLeft).toBeGreaterThanOrEqual(0);
      expect(searchLayout.panelRight).toBeLessThanOrEqual(searchLayout.viewportWidth);
      expect(searchLayout.formTop).toBeGreaterThanOrEqual(0);
      expect(searchLayout.formBottom).toBeLessThanOrEqual(searchLayout.navTop);
      expect(searchLayout.inputLeft).toBeGreaterThanOrEqual(searchLayout.panelLeft);
      expect(searchLayout.inputRight).toBeLessThanOrEqual(searchLayout.panelRight);
      expect(searchLayout.scopeTabsLeft).toBeGreaterThanOrEqual(searchLayout.panelLeft);
      expect(searchLayout.scopeTabsRight).toBeLessThanOrEqual(searchLayout.panelRight);
      expect(searchLayout.allFormButtonsInsideViewport).toBe(true);
      expect(searchLayout.allFormButtonsTouch).toBe(true);
      expect(searchLayout.overflowX).toBe(false);
      expect(searchLayout.workspaceCanScroll).toBe(true);
      expect(searchLayout.workspaceBottom).toBeLessThanOrEqual(searchLayout.navTop);
      expect(searchLayout.workspacePaddingBottom).toBeGreaterThanOrEqual(28);

      await mobilePage.locator(".scope-tabs").scrollIntoViewIfNeeded();
      await mobilePage.evaluate(() => {
        const workspace = document.querySelector<HTMLElement>(".workspace");
        const scopeTabs = document.querySelector<HTMLElement>(".scope-tabs");
        const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
        if (!workspace || !scopeTabs || !bottomNav) {
          throw new Error("发现页搜索范围滚动元素缺失");
        }

        const overlap = scopeTabs.getBoundingClientRect().bottom - bottomNav.getBoundingClientRect().top;
        if (overlap > 0) {
          workspace.scrollTop += overlap + 12;
        }
      });
      const scopeLayout = await mobilePage.locator(".scope-tabs").evaluate((scopeTabs) => {
        const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
        const scopeButtons = Array.from(scopeTabs.querySelectorAll<HTMLElement>("button"));
        if (!bottomNav || scopeButtons.length === 0) {
          throw new Error("发现页搜索范围布局元素缺失");
        }

        const scopeTabsRect = scopeTabs.getBoundingClientRect();
        const navRect = bottomNav.getBoundingClientRect();
        return {
          allScopeButtonsInsideViewport: scopeButtons.every((button) => {
            const rect = button.getBoundingClientRect();
            return (
              rect.left >= 0 &&
              rect.top >= 0 &&
              rect.right <= window.innerWidth &&
              rect.bottom <= window.innerHeight
            );
          }),
          allScopeButtonsTouch: scopeButtons.every((button) => {
            const rect = button.getBoundingClientRect();
            return rect.width >= 44 && rect.height >= 44;
          }),
          bottom: Math.round(scopeTabsRect.bottom),
          left: Math.round(scopeTabsRect.left),
          navTop: Math.round(navRect.top),
          right: Math.round(scopeTabsRect.right),
          top: Math.round(scopeTabsRect.top),
          viewportWidth: window.innerWidth
        };
      });

      expect(scopeLayout.left).toBeGreaterThanOrEqual(searchLayout.panelLeft);
      expect(scopeLayout.right).toBeLessThanOrEqual(scopeLayout.viewportWidth);
      expect(scopeLayout.top).toBeGreaterThanOrEqual(0);
      expect(scopeLayout.bottom).toBeLessThanOrEqual(scopeLayout.navTop);
      expect(scopeLayout.allScopeButtonsInsideViewport).toBe(true);
      expect(scopeLayout.allScopeButtonsTouch).toBe(true);

      await mobilePage
        .getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”")
        .fill("心理学");
      await expect(
        mobilePage.getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”")
      ).toHaveValue("心理学");
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下设置输入控件保持可触达", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage, { hasCredential: true, hasAiCredential: true });
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "设置");
      await openSettingsCategory(mobilePage, "AI 设置");

      const dialog = mobilePage.getByRole("dialog", { name: "设置" });
      await expect(dialog).toBeVisible();

      const settingsLayout = await dialog.evaluate((modal) => {
        const content = modal.querySelector<HTMLElement>(".settings-modal-content");
        const closeButton = modal.querySelector<HTMLElement>(".settings-modal-close");
        const aiCard = modal.querySelector<HTMLElement>(".ai-settings-card");
        const credentialControls = Array.from(
          modal.querySelectorAll<HTMLElement>(".ai-settings-card .credential-input input, .ai-settings-card .credential-input select")
        );
        const actionButtons = Array.from(
          modal.querySelectorAll<HTMLElement>(".ai-settings-card .settings-card-actions > button")
        );
        if (!content || !closeButton || !aiCard || credentialControls.length === 0 || actionButtons.length === 0) {
          throw new Error("设置短视口 AI 控件缺失");
        }

        const modalRect = modal.getBoundingClientRect();
        const contentRect = content.getBoundingClientRect();
        const closeRect = closeButton.getBoundingClientRect();
        return {
          allActionButtonsTouch: actionButtons.every((button) => {
            const rect = button.getBoundingClientRect();
            return rect.width >= 44 && rect.height >= 44;
          }),
          allCredentialControlsTouch: credentialControls.every((control) => {
            const rect = control.getBoundingClientRect();
            return rect.width >= 44 && rect.height >= 44;
          }),
          closeHeight: Math.round(closeRect.height),
          closeWidth: Math.round(closeRect.width),
          contentBottom: Math.round(contentRect.bottom),
          contentCanScroll: content.scrollHeight > content.clientHeight,
          contentOverflowY: window.getComputedStyle(content).overflowY,
          contentTop: Math.round(contentRect.top),
          modalBottom: Math.round(modalRect.bottom),
          modalLeft: Math.round(modalRect.left),
          modalRight: Math.round(modalRect.right),
          modalTop: Math.round(modalRect.top),
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          viewportHeight: window.innerHeight,
          viewportWidth: window.innerWidth
        };
      });

      expect(settingsLayout.modalTop).toBe(0);
      expect(settingsLayout.modalBottom).toBe(settingsLayout.viewportHeight);
      expect(settingsLayout.modalLeft).toBe(0);
      expect(settingsLayout.modalRight).toBe(settingsLayout.viewportWidth);
      expect(settingsLayout.contentTop).toBeGreaterThanOrEqual(0);
      expect(settingsLayout.contentBottom).toBeLessThanOrEqual(settingsLayout.viewportHeight);
      expect(settingsLayout.contentCanScroll).toBe(true);
      expect(settingsLayout.contentOverflowY).toBe("auto");
      expect(settingsLayout.closeWidth).toBeGreaterThanOrEqual(44);
      expect(settingsLayout.closeHeight).toBeGreaterThanOrEqual(44);
      expect(settingsLayout.allCredentialControlsTouch).toBe(true);
      expect(settingsLayout.allActionButtonsTouch).toBe(true);
      expect(settingsLayout.overflowX).toBe(false);

      const mobileAiProviderSettings = mobilePage.getByRole("region", { name: "AI 设置", exact: true });
      await mobileAiProviderSettings.locator('input[value="gpt-4o-mini"]').fill("gpt-4.1-mini");
      await expect(mobileAiProviderSettings.locator('input[value="gpt-4.1-mini"]')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下选书决策输入弹窗保持可滚动可操作", async ({ browser }, testInfo) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage);
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "发现");
      await mobilePage.getByLabel("本地候选").getByRole("button", { name: "去候选书架决策" }).click();
      await expect(mobilePage.getByRole("heading", { name: "候选书架", exact: true })).toBeVisible();
      await mobilePage.getByTestId("generate-book-decision").click();

      const dialog = mobilePage.getByRole("dialog", { name: "调整选书决策输入范围" });
      await expect(dialog).toBeVisible();
      const stepOneLayout = await readMobileBlockingDialogLayout(mobilePage, ".book-decision-input-dialog");
      expectMobileBlockingDialogLayout(stepOneLayout);
      expect(stepOneLayout.undersizedTargets).toEqual([]);

      const next = dialog.getByRole("button", { name: "下一步" });
      await next.click();
      await expect(dialog).toContainText("步骤 2 / 3");
      const stepTwoLayout = await readMobileBlockingDialogLayout(mobilePage, ".book-decision-input-dialog");
      expectMobileBlockingDialogLayout(stepTwoLayout);
      expect(stepTwoLayout.undersizedTargets).toEqual([]);

      const candidates = dialog.getByRole("region", { name: "候选书选择" });
      const candidate = candidates.getByRole("checkbox", { name: "月亮与六便士", exact: true });
      const requiredStatus = dialog.getByRole("status");
      const requiredMessage = "请至少选择 1 本候选书，再继续。";
      await expect(candidates).toContainText("已选 0 / 8");
      await expect(next).toBeDisabled();
      await expect(next).toHaveAccessibleDescription(requiredMessage);
      await expect(next).toBeInViewport({ ratio: 1 });
      await expect(requiredStatus).toHaveText(requiredMessage);
      await expect(requiredStatus).toBeInViewport({ ratio: 1 });
      await mobilePage.screenshot({ path: testInfo.outputPath("book-decision-empty-390x360.png"), animations: "disabled" });

      await candidate.check();
      await expect(candidate).toBeChecked();
      await expect(requiredStatus).toBeEmpty();
      await expect(next).toBeEnabled();
      await next.click();
      await expect(dialog).toContainText("步骤 3 / 3");
      const stepThreeLayout = await readMobileBlockingDialogLayout(mobilePage, ".book-decision-input-dialog");
      expectMobileBlockingDialogLayout(stepThreeLayout);
      expect(stepThreeLayout.undersizedTargets).toEqual([]);

      const recentFactor = dialog.getByRole("checkbox", { name: "近期阅读上下文" });
      const recentRange = dialog.getByRole("combobox", { name: "近期阅读时间范围" });
      const generate = dialog.getByRole("button", { name: "生成决策", exact: true });
      await expect(recentRange).toBeDisabled();
      await recentFactor.check();
      await expect(recentFactor).toBeChecked();
      await expect(recentRange).toBeEnabled();
      await recentRange.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(recentRange).toBeInViewport({ ratio: 1 });
      await expect(generate).toBeInViewport({ ratio: 1 });
      await recentRange.selectOption("60");
      await expect(dialog).toContainText("近 60 天有 16 本阅读记录");

      await recentFactor.uncheck();
      await expect(recentRange).toBeDisabled();
      await expect(recentRange).toHaveValue("60");
      await recentFactor.check();
      await dialog.getByRole("button", { name: "上一步" }).click();
      await expect(candidate).toBeChecked();
      await next.click();
      await expect(recentFactor).toBeChecked();
      await expect(recentRange).toBeEnabled();
      await expect(recentRange).toHaveValue("60");
      await expect(generate).toBeEnabled();
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下阅读指南输入弹窗保持可滚动可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage);
      await mobilePage.goto("/");
      await openShelfSubNav(mobilePage, "微信书架");
      await mobilePage.getByLabel("书架条目", { exact: true }).getByRole("button", { name: /深度工作/ }).click();
      await expect(mobilePage.getByLabel("本书管理")).toBeVisible();
      await mobilePage.getByLabel("本书管理").getByRole("button", { name: /本书阅读指南/ }).click();
      await expect(mobilePage.getByLabel("阅读指南输入范围")).toBeVisible();
      await mobilePage.getByRole("button", { name: "调整输入范围" }).click();

      const dialog = mobilePage.getByRole("dialog", { name: "调整阅读指南输入范围" });
      await expect(dialog).toBeVisible();
      const layout = await readMobileBlockingDialogLayout(mobilePage, ".reading-route-dialog");
      expectMobileBlockingDialogLayout(layout);
      expect(layout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: "全选候选" }).click();
      await expect(dialog).toContainText("1 / 1 本候选已纳入");
      await dialog.getByRole("button", { name: "完成" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(mobilePage.getByLabel("阅读指南输入范围")).toContainText("1 / 1 本候选已纳入");
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下行动反馈编辑弹窗保持可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage);
      await mobilePage.goto("/");
      await openShelfSubNav(mobilePage, "微信书架");
      await mobilePage.getByLabel("书架条目", { exact: true }).getByRole("button", { name: /深度工作/ }).click();
      await expect(mobilePage.getByLabel("本书管理")).toBeVisible();
      await mobilePage.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();
      await expect(mobilePage.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
      await mobilePage.getByLabel("下一步行动").scrollIntoViewIfNeeded();
      await mobilePage.getByLabel("下一步行动").getByRole("button", { name: "记录反馈" }).click();

      const dialog = mobilePage.getByRole("dialog", { name: "编辑状态与记录" });
      await expect(dialog).toBeVisible();
      const layout = await readMobileOverlayDialogLayout(mobilePage, {
        actionsSelector: ".ai-action-feedback-dialog-actions",
        backdropSelector: ".dialog-backdrop",
        dialogSelector: ".ai-action-feedback-dialog"
      });
      expectMobileOverlayDialogLayout(layout);
      expect(layout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: "已完成" }).click();
      await dialog.getByRole("button", { name: "保存反馈" }).click();
      await expect(mobilePage.getByLabel("下一步行动")).toContainText("已完成 1 / 共 1 项");
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下更新前确认弹窗保持可滚动可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage);
      await mobilePage.goto("/");
      await openReadingReviewSubNav(mobilePage, "阅读指南");

      const deepWorkAsset = mobilePage.locator(".ai-asset-card").filter({ hasText: "深度工作" });
      await expect(deepWorkAsset).toContainText("建议更新");
      await deepWorkAsset.click();
      await expect(mobilePage.getByLabel("书籍阅读成果详情")).toBeVisible();
      await mobilePage.getByRole("tab", { name: /跨书路线 2/ }).click();
      await mobilePage.getByLabel("以本书为起点的跨书路线").getByRole("button", { name: "查看路线" }).click();
      await expect(mobilePage.getByLabel("AI 结果版本详情")).toContainText("准备更新指南");
      await mobilePage.getByRole("button", { name: "准备更新指南" }).click();

      const dialog = mobilePage.getByRole("dialog", { name: "更新前确认" });
      await expect(dialog).toBeVisible();
      const layout = await readMobileOverlayDialogLayout(mobilePage, {
        actionsSelector: ".ai-asset-update-dialog-actions",
        backdropSelector: ".ai-asset-update-dialog-backdrop",
        dialogSelector: ".ai-asset-update-dialog"
      });
      expectMobileOverlayDialogLayout(layout);
      expect(layout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: "进入生成页确认更新" }).click();
      await expect(mobilePage.getByLabel("准备更新上下文")).toContainText("正在准备更新上一版阅读指南");
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下通用确认弹窗保持可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage, { hasCredential: true, hasAiCredential: true });
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "设置");
      await openSettingsCategory(mobilePage, "高级维护");
      await mobilePage.getByRole("button", { name: "清除 AI 输出缓存" }).click();

      const dialog = mobilePage.getByRole("dialog", { name: "确认清除 AI 输出缓存？" });
      await expect(dialog).toBeVisible();
      const layout = await readMobileOverlayDialogLayout(mobilePage, {
        actionsSelector: ".dialog-actions",
        backdropSelector: ".dialog-backdrop",
        dialogSelector: ".confirm-dialog"
      });
      expectMobileOverlayDialogLayout(layout);
      expect(layout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: "取消" }).click();
      await expect(dialog).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下更新说明弹窗保持可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage, { availableAppUpdate: true });
      await mobilePage.addInitScript(() => {
        const nativeSetTimeout = window.setTimeout.bind(window);
        window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
          const nextTimeout = timeout === 5000 ? 0 : timeout;
          return nativeSetTimeout(handler, nextTimeout, ...args);
        }) as typeof window.setTimeout;
      });
      await mobilePage.goto("/");

      const dialog = mobilePage.getByRole("dialog", { name: "1.0.14 已可下载" });
      await expect(dialog).toBeVisible();
      const layout = await readMobileOverlayDialogLayout(mobilePage, {
        actionsSelector: ".update-dialog-actions",
        backdropSelector: ".update-dialog-backdrop",
        dialogSelector: ".update-dialog"
      });
      expectMobileOverlayDialogLayout(layout);
      expect(layout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: "查看详情" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(mobilePage.getByRole("dialog", { name: "设置" })).toBeVisible();
      await expect(mobilePage.getByRole("region", { name: "应用更新", exact: true })).toContainText("1.0.14");
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下批量导出弹窗保持可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage, { longBulkExportList: true });
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "笔记");
      await mobilePage.getByRole("button", { name: "批量导出" }).click();

      const dialog = mobilePage.getByRole("dialog", { name: "批量导出向导" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("导出策略").getByText("先同步缺失笔记再导出").click();

      const layout = await readMobileFormOverlayDialogLayout(mobilePage, {
        actionsSelector: ".bulk-export-actions",
        backdropSelector: ".bulk-export-backdrop",
        dialogSelector: ".bulk-export-dialog"
      });
      expectMobileOverlayDialogLayout(layout);
      expect(layout.undersizedTargets).toEqual([]);

      await expect(dialog.getByRole("button", { name: "开始导出" })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下书籍复盘导出弹窗保持可操作", async ({ browser }, testInfo) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage, {
        manyBookReviewSummaries: true,
        bookReviewExportDelayMs: 450
      });
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "书籍复盘");
      await mobilePage.getByRole("button", { name: "导出书籍复盘" }).click();

      const dialog = mobilePage.getByRole("dialog", { name: "导出书籍复盘" });
      await expect(dialog).toBeVisible();
      const steps = dialog.getByRole("list", { name: "导出步骤" });
      const currentStep = steps.locator('[aria-current="step"]');
      const selectHeading = dialog.getByRole("heading", { name: "批量导出书籍复盘", exact: true });
      await expect(steps).toBeInViewport({ ratio: 1 });
      await expect(currentStep).toHaveText(/选择复盘/);
      await expect(selectHeading).toBeFocused();
      await mobilePage.keyboard.press("Shift+Tab");
      await expect(dialog.getByRole("button", { name: "取消", exact: true })).toBeFocused();
      await mobilePage.keyboard.press("Tab");
      await expect(selectHeading).toBeFocused();
      await expect(dialog.getByLabel("可导出的书籍复盘").locator("label")).toHaveCount(18);

      const selectLayout = await readMobileFormOverlayDialogLayout(mobilePage, {
        actionsSelector: ".bulk-export-actions",
        backdropSelector: ".book-review-export-backdrop",
        dialogSelector: ".book-review-export-dialog"
      });
      expectMobileOverlayDialogLayout(selectLayout);
      expect(selectLayout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: "选择当前筛选" }).click();
      await expect(dialog).toContainText("已选 18 本");
      await dialog.getByRole("button", { name: "下一步" }).click();
      await expect(currentStep).toHaveText(/目标与内容/);
      await expect(dialog.getByRole("heading", { name: "目标与内容", exact: true })).toBeFocused();
      const settingsLayout = await readMobileFormOverlayDialogLayout(mobilePage, {
        actionsSelector: ".bulk-export-actions",
        backdropSelector: ".book-review-export-backdrop",
        dialogSelector: ".book-review-export-dialog"
      });
      expectMobileOverlayDialogLayout(settingsLayout);
      expect(settingsLayout.undersizedTargets).toEqual([]);

      const settingsBody = dialog.locator(".book-review-export-body");
      await expect(settingsBody).toHaveCSS("overflow-y", "auto");
      const bodyScrollState = await settingsBody.evaluate((element) => ({
        canScroll: element.scrollHeight > element.clientHeight,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight
      }));
      expect(bodyScrollState.canScroll).toBe(true);
      await settingsBody.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect.poll(() => settingsBody.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await expect(dialog.getByText("本地缓存边界", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "开始导出" }).click();

      const running = dialog.getByLabel("书籍复盘批量导出执行中");
      await expect(running).toBeVisible();
      await expect(dialog.getByRole("button", { name: "关闭书籍复盘导出" })).toBeDisabled();
      const runningLayout = await running.evaluate((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth
      }));
      expect(runningLayout.scrollWidth).toBeLessThanOrEqual(runningLayout.clientWidth + 1);
      await expectNoHorizontalOverflow(mobilePage);
      await expect(dialog.getByLabel("书籍复盘导出结果")).toContainText("全部导出成功");
      await expect(currentStep).toHaveText(/导出结果/);
      await expect(dialog.getByRole("heading", { name: "导出结果", exact: true })).toBeFocused();
      await expect(dialog.getByRole("button", { name: "完成", exact: true })).toBeInViewport({ ratio: 1 });
      await mobilePage.screenshot({ path: testInfo.outputPath("book-review-export-result-390x360.png"), animations: "disabled" });
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下阅读报告生成弹窗保持可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage, { manyStatsItems: true });
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "统计");
      const reportEntryButton = mobilePage.getByTestId("generate-report-image");
      const reportEntryButtonRect = await reportEntryButton.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return {
          height: Math.round(rect.height),
          width: Math.round(rect.width)
        };
      });
      expect(reportEntryButtonRect.height).toBeGreaterThanOrEqual(44);
      expect(reportEntryButtonRect.width).toBeGreaterThanOrEqual(44);
      await reportEntryButton.click();

      const dialog = mobilePage.getByRole("dialog", { name: "阅读报告生成" });
      await expect(dialog).toBeVisible();
      const typeLayout = await readMobileBlockingDialogLayout(mobilePage, ".monthly-report-poster-dialog");
      expectMobileBlockingDialogLayout(typeLayout);
      expect(typeLayout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: /下一步：选择月报时间/ }).click();
      await expect(dialog.getByLabel("阅读报告周期选择")).toBeVisible();
      const timeLayout = await readMobileBlockingDialogLayout(mobilePage, ".monthly-report-poster-dialog");
      expectMobileBlockingDialogLayout(timeLayout);
      expect(timeLayout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: "生成报告预览" }).click();
      await expect(dialog.locator(".monthly-report-poster-preview-shell")).toBeVisible();
      const previewLayout = await readMobileBlockingDialogLayout(mobilePage, ".monthly-report-poster-dialog");
      expectMobileBlockingDialogLayout(previewLayout);
      expect(previewLayout.undersizedTargets).toEqual([]);
      await dialog.getByRole("button", { name: "重新选择时间" }).click();
      await expect(dialog.getByLabel("阅读报告周期选择")).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("触屏短视口下统计时间跳转弹窗保持可操作", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: E2E_ORIGIN,
      viewport: { width: 390, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    const mobilePage = await context.newPage();

    try {
      await installTauriMock(mobilePage);
      await mobilePage.goto("/");
      await openPrimaryNav(mobilePage, "统计");
      await mobilePage.getByLabel("统计时间锚点").getByRole("button", { name: "跳转" }).click();

      const dialog = mobilePage.getByRole("dialog", { name: "跳到月份" });
      await expect(dialog).toBeVisible();
      const layout = await readMobileStandaloneDialogLayout(mobilePage, {
        backdropSelector: ".reading-route-dialog-backdrop",
        dialogSelector: ".reading-stats-jump-dialog"
      });
      expectMobileStandaloneDialogLayout(layout);
      expect(layout.undersizedTargets).toEqual([]);

      await dialog.getByRole("button", { name: /2026 年/ }).click();
      await dialog.getByRole("button", { name: "1 月", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(mobilePage.getByLabel("统计时间锚点")).toContainText("2026 年 1 月");
    } finally {
      await context.close();
    }
  });

  test("窄屏底部导航承载主入口并收敛低频功能到我的", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page);
    await page.goto("/");

    const bottomNav = page.getByRole("navigation", { name: "移动端主导航" });
    await expect(bottomNav).toBeVisible();
    await expect(bottomNav.getByRole("button")).toHaveCount(5);
    await expect(bottomNav.getByRole("button", { name: "总览" })).toHaveAttribute("aria-current", "page");
    await expectNoHorizontalOverflow(page);

    await bottomNav.getByRole("button", { name: "书架" }).click();
    await expect(page.getByRole("heading", { name: "微信书架", level: 2, exact: true })).toBeVisible();
    await expect(bottomNav.getByRole("button", { name: "书架" })).toHaveAttribute("aria-current", "page");

    await bottomNav.getByRole("button", { name: "笔记" }).click();
    await expect(page.getByRole("heading", { name: "笔记中心", level: 2, exact: true })).toBeVisible();
    await expect(bottomNav.getByRole("button", { name: "笔记" })).toHaveAttribute("aria-current", "page");

    await bottomNav.getByRole("button", { name: "复盘" }).click();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["书籍复盘"]);
    await expect(bottomNav.getByRole("button", { name: "复盘" })).toHaveAttribute("aria-current", "page");

    await bottomNav.getByRole("button", { name: "我的" }).click();
    await expect(page.locator(".topbar h2")).toHaveText("我的");
    await expect(page.getByRole("heading", { name: "本机阅读工作台" })).toBeVisible();
    await expect(page.getByLabel("快捷入口")).toContainText("统计");
    await expect(page.getByLabel("快捷入口")).toContainText("发现");
    await expect(page.getByLabel("快捷入口")).toContainText("设置");
    await expect(page.getByLabel("快捷入口")).toContainText("本地数据");
    await expect(bottomNav.getByRole("button", { name: "我的" })).toHaveAttribute("aria-current", "page");

    await page.getByRole("button", { name: /统计 阅读时间和偏好/ }).click();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["阅读统计"]);
    await expect(bottomNav.getByRole("button", { name: "我的" })).toHaveAttribute("aria-current", "page");

    await bottomNav.getByRole("button", { name: "我的" }).click();
    await page.getByRole("button", { name: /设置 账户、AI、外观/ }).click();
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();

    await expectNoHorizontalOverflow(page);
    const bottomNavLayout = await page.evaluate(() => {
      const nav = document.querySelector(".bottom-nav");
      const workspace = document.querySelector(".workspace");
      const toastViewport = document.querySelector(".toast-viewport");
      const assistantLauncher = document.querySelector(".reading-assistant-launcher");

      if (
        !(nav instanceof HTMLElement) ||
        !(workspace instanceof HTMLElement) ||
        !(toastViewport instanceof HTMLElement) ||
        !(assistantLauncher instanceof HTMLElement)
      ) {
        throw new Error("移动端底部导航布局元素缺失");
      }

      const navRect = nav.getBoundingClientRect();
      const workspaceRect = workspace.getBoundingClientRect();
      const assistantLauncherRect = assistantLauncher.getBoundingClientRect();
      const workspacePaddingBottom = Number.parseFloat(
        window.getComputedStyle(workspace).paddingBottom,
      );
      const toastBottom = window.getComputedStyle(toastViewport).bottom;

      return {
        assistantLauncherBottom: Math.round(assistantLauncherRect.bottom),
        assistantLauncherHeight: Math.round(assistantLauncherRect.height),
        assistantLauncherWidth: Math.round(assistantLauncherRect.width),
        navBottom: Math.round(navRect.bottom),
        navHeight: Math.round(navRect.height),
        navTop: Math.round(navRect.top),
        viewportHeight: window.innerHeight,
        workspaceBottom: Math.round(workspaceRect.bottom),
        workspacePaddingBottom,
        toastBottom,
      };
    });

    expect(bottomNavLayout.assistantLauncherWidth).toBeGreaterThanOrEqual(44);
    expect(bottomNavLayout.assistantLauncherHeight).toBeGreaterThanOrEqual(44);
    expect(bottomNavLayout.assistantLauncherBottom).toBeLessThanOrEqual(bottomNavLayout.navTop);
    expect(bottomNavLayout.navBottom).toBe(bottomNavLayout.viewportHeight);
    expect(bottomNavLayout.navHeight).toBeGreaterThanOrEqual(64);
    expect(bottomNavLayout.workspaceBottom).toBeLessThanOrEqual(bottomNavLayout.navTop);
    expect(bottomNavLayout.workspacePaddingBottom).toBeGreaterThanOrEqual(28);
    expect(bottomNavLayout.toastBottom).not.toBe("auto");
  });

  test("触屏窄屏主页面高频控件保留 44px 热区", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page, {
      manyBookReviewSummaries: true,
      manyCandidateBooks: true
    });
    await page.goto("/");
    const bottomNav = page.getByRole("navigation", { name: "移动端主导航" });
    const expectTargetsClear = (targets: Awaited<ReturnType<typeof readVisibleTouchTargets>>) => {
      expect(targets.undersizedTargets).toEqual([]);
      expect(targets.bottomNavBlockedTargets).toEqual([]);
    };
    const scrollWorkspaceToBottom = async () => {
      await page.locator(".workspace").evaluate((workspace) => {
        workspace.scrollTop = workspace.scrollHeight;
      });
    };

    const dashboardTargets = await readVisibleTouchTargets(page, [
      ".dashboard-summary .text-button",
      ".dashboard-summary .sync-button",
      ".dashboard-quick-actions button",
      ".daily-workbench-primary",
      ".daily-workbench-secondary-item"
    ]);
    expectTargetsClear(dashboardTargets);

    await scrollWorkspaceToBottom();
    const dashboardBottomTargets = await readVisibleTouchTargets(page, [
      ".dashboard-summary .text-button",
      ".dashboard-summary .sync-button",
      ".text-button",
      ".secondary-action"
    ]);
    expectTargetsClear(dashboardBottomTargets);

    await bottomNav.getByRole("button", { name: "书架" }).click();
    await expect(page.getByRole("heading", { name: "微信书架", level: 2, exact: true })).toBeVisible();
    const shelfTargets = await readVisibleTouchTargets(page, [
      ".bookshelf-toolbar .sync-button",
      ".bookshelf-filter-tabs button",
      ".bookshelf-search-row .search-field",
      ".bookshelf-results .shelf-card-menu-trigger"
    ]);
    expectTargetsClear(shelfTargets);

    await scrollWorkspaceToBottom();
    const shelfBottomTargets = await readVisibleTouchTargets(page, [
      ".bookshelf-results .shelf-card-menu-trigger",
      ".bookshelf-load-more .secondary-action"
    ]);
    expectTargetsClear(shelfBottomTargets);

    await bottomNav.getByRole("button", { name: "笔记" }).click();
    await expect(page.getByRole("heading", { name: "笔记中心", level: 2, exact: true })).toBeVisible();
    const notesTargets = await readVisibleTouchTargets(page, [
      ".notes-hero-actions .sync-button",
      ".note-list-toolbar-actions .sync-button",
      ".note-list-toolbar-actions .filter-tabs button",
      ".notes-page .search-field"
    ]);
    expectTargetsClear(notesTargets);

    await scrollWorkspaceToBottom();
    const notesBottomTargets = await readVisibleTouchTargets(page, [
      ".notes-page .text-button",
      ".notes-page .secondary-action"
    ]);
    expectTargetsClear(notesBottomTargets);

    await bottomNav.getByRole("button", { name: "复盘" }).click();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["书籍复盘"]);
    const reviewTargets = await readVisibleTouchTargets(page, [
      ".book-review-search .search-field",
      ".book-review-search .text-button",
      ".book-review-page-header > button",
      ".reading-workflow-template-card"
    ]);
    expectTargetsClear(reviewTargets);

    await scrollWorkspaceToBottom();
    const reviewBottomTargets = await readVisibleTouchTargets(page, [
      ".reading-hub-page .text-button",
      ".reading-hub-page .secondary-action"
    ]);
    expectTargetsClear(reviewBottomTargets);

    await bottomNav.getByRole("button", { name: "我的" }).click();
    await expect(page.locator(".topbar h2")).toHaveText("我的");
    const mineTargets = await readVisibleTouchTargets(page, [
      ".mine-sync-button",
      ".mine-shortcut-card",
      ".mine-link-item"
    ]);
    expectTargetsClear(mineTargets);
  });

  test("窄屏设置层全屏承载分类并覆盖底部导航", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page);
    await page.goto("/");

    const bottomNav = page.getByRole("navigation", { name: "移动端主导航" });
    await bottomNav.getByRole("button", { name: "我的" }).click();
    await page.getByRole("button", { name: /设置 账户、AI、外观/ }).click();

    const dialog = page.getByRole("dialog", { name: "设置" });
    await expect(dialog).toBeVisible();
    await expect(page.getByLabel("设置分类")).toContainText("账户与同步");
    await expect(page.getByLabel("设置分类")).toContainText("AI 设置");
    await expectNoHorizontalOverflow(page);

    const mobileSettingsLayout = await page.evaluate(() => {
      const dialogElement = document.querySelector(".settings-modal");
      const nav = document.querySelector(".settings-modal-nav");
      const navList = document.querySelector(".settings-modal-nav nav");
      const content = document.querySelector(".settings-modal-content");
      const bottomNavigation = document.querySelector(".bottom-nav");

      if (
        !(dialogElement instanceof HTMLElement) ||
        !(nav instanceof HTMLElement) ||
        !(navList instanceof HTMLElement) ||
        !(content instanceof HTMLElement) ||
        !(bottomNavigation instanceof HTMLElement)
      ) {
        throw new Error("移动端设置层布局元素缺失");
      }

      const dialogRect = dialogElement.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      const navStyle = window.getComputedStyle(navList);
      const contentStyle = window.getComputedStyle(content);
      const bottomNavStyle = window.getComputedStyle(bottomNavigation);

      return {
        dialogTop: Math.round(dialogRect.top),
        dialogBottom: Math.round(dialogRect.bottom),
        dialogWidth: Math.round(dialogRect.width),
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
        navBottom: Math.round(navRect.bottom),
        navOverflowX: navStyle.overflowX,
        contentTop: Math.round(content.getBoundingClientRect().top),
        contentBottom: Math.round(content.getBoundingClientRect().bottom),
        contentOverflowY: contentStyle.overflowY,
        bottomNavZIndex: Number.parseInt(bottomNavStyle.zIndex, 10),
        dialogZIndex: Number.parseInt(window.getComputedStyle(dialogElement.parentElement!).zIndex, 10),
      };
    });

    expect(mobileSettingsLayout.dialogTop).toBe(0);
    expect(mobileSettingsLayout.dialogBottom).toBe(mobileSettingsLayout.viewportHeight);
    expect(mobileSettingsLayout.dialogWidth).toBe(mobileSettingsLayout.viewportWidth);
    expect(mobileSettingsLayout.contentTop).toBeGreaterThanOrEqual(mobileSettingsLayout.navBottom);
    expect(mobileSettingsLayout.contentBottom).toBeLessThanOrEqual(mobileSettingsLayout.viewportHeight);
    expect(["auto", "scroll"]).toContain(mobileSettingsLayout.navOverflowX);
    expect(["auto", "scroll"]).toContain(mobileSettingsLayout.contentOverflowY);
    expect(mobileSettingsLayout.dialogZIndex).toBeGreaterThan(mobileSettingsLayout.bottomNavZIndex);

    await openSettingsCategory(page, "高级维护");
    await expect(page.getByRole("heading", { name: "高级维护" })).toBeVisible();
  });

  for (const { width, theme, fontScale } of [
    { width: 1440, theme: "light", fontScale: "normal" },
    { width: 1024, theme: "dark", fontScale: "extraLarge" },
    { width: 390, theme: "light", fontScale: "extraLarge" },
    { width: 390, theme: "dark", fontScale: "extraLarge" }
  ]) {
    test(`P1 微信书架样板 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installTauriMock(page);
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, fontScale });
      await page.goto("/");
      if (width === 390) {
        await page.getByRole("navigation", { name: "移动端主导航" }).getByRole("button", { name: "书架" }).click();
      } else {
        await openShelfSubNav(page, "微信书架");
      }

      const shelf = page.getByRole("region", { name: "书架", exact: true });
      const mainTitles = page.getByRole("main").getByRole("heading", { level: 2 });
      await expect(mainTitles).toHaveText(["微信书架"]);
      await expect(shelf.locator(".browse-page-header").getByRole("button", { name: "同步书架" })).toBeEnabled();
      const results = shelf.getByLabel("书架条目列表");
      const filters = shelf.getByLabel("书架筛选");
      const search = shelf.getByRole("textbox", { name: "按书名、作者或分类筛选书架" });
      const grid = shelf.getByRole("button", { name: "网格", exact: true });
      const list = shelf.getByRole("button", { name: "列表", exact: true });
      const firstBook = results.getByRole("button", { name: /深度工作/ });
      const capture = async (view: string) => {
        const path = testInfo.outputPath(`bookshelf-${width}-${theme}-${view}.png`);
        await page.screenshot({ path, animations: "disabled" });
        await testInfo.attach(view, { path, contentType: "image/png" });
      };
      const columnCount = () => results.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(/\s+/).length);

      await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", theme);
      await expect(grid).toHaveAttribute("aria-pressed", "true");
      await expect(firstBook).toContainText("电子书 · 置顶");
      await expect(firstBook).toBeInViewport({ ratio: 0.5 });
      expect(await columnCount()).toBe(width === 390 ? 1 : width === 1024 ? 2 : 4);
      expect((await search.boundingBox())!.y).toBeLessThan((await filters.boundingBox())!.y);
      expect((await results.boundingBox())!.y).toBeLessThan((await shelf.getByLabel("书架统计").boundingBox())!.y);
      for (const [label, target] of [
        ["搜索输入区", shelf.locator(".bookshelf-search-row .search-field")],
        ["网格", grid],
        ["列表", list],
        ["同步书架", shelf.getByRole("button", { name: "同步书架" })]
      ] as const) {
        expect((await target.boundingBox())!.height, label).toBeGreaterThanOrEqual(44);
      }
      await expectNoHorizontalOverflow(page);
      await capture("grid");

      await list.press("Enter");
      await expect(list).toBeFocused();
      await expect(list).toHaveAttribute("aria-pressed", "true");
      await expect(results).toHaveAttribute("data-view", "list");
      expect(await columnCount()).toBe(1);
      await expect(results.getByRole("article")).toHaveCount(18);
      await expectNoHorizontalOverflow(page);
      await capture("list");

      await filters.getByRole("tab", { name: "有声书" }).click();
      await search.fill("音频节目");
      await expect(results.getByRole("article")).toHaveCount(1);
      await expect(results).toContainText("中国通史");
      await grid.click();
      await expect(search).toHaveValue("音频节目");
      await expect(filters.getByRole("tab", { name: "有声书" })).toHaveAttribute("aria-selected", "true");
      await expect(results.getByRole("article")).toHaveCount(1);
      await search.press("Enter");
      const menu = results.getByRole("button", { name: "中国通史 更多操作" });
      await expect(menu).toBeFocused();
      await menu.press("Enter");
      const copy = results.getByRole("menuitem", { name: "复制标题" });
      await expect(copy).toBeVisible();
      await copy.press("Escape");
      await expect(menu).toBeFocused();
      await expect(copy).toHaveCount(0);

      await search.fill("no-matching-title");
      await expect(shelf.getByLabel("筛选无结果")).toBeVisible();
      await shelf.getByRole("button", { name: "清空搜索" }).click();
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("");
      await expect(results.getByRole("article")).toHaveCount(1);
      await expectNoHorizontalOverflow(page);
    });
  }

  test("P2 微信书架宽屏分栏支持键盘、完整详情返回及筛选", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installTauriMock(page);
    await page.goto("/");
    await openShelfSubNav(page, "微信书架");
    const shelf = page.getByRole("region", { name: "书架", exact: true });
    const search = shelf.getByRole("textbox", { name: "按书名、作者或分类筛选书架" });
    const book = shelf.getByRole("button", { name: /深度工作/ });
    const preview = shelf.getByRole("complementary", { name: "书籍预览" });
    const initialDetailCalls = await getInvokeCount(page, "get_book_detail");

    await book.press("Enter");
    await expect(preview).toBeFocused();
    await expect(book).toHaveAttribute("aria-expanded", "true");
    await expect(preview.getByRole("heading", { name: "深度工作", exact: true })).toBeVisible();
    expect(await getInvokeCount(page, "get_book_detail")).toBe(initialDetailCalls);
    const results = await shelf.getByLabel("书架条目列表").boundingBox();
    const panel = await preview.boundingBox();
    expect(panel!.x).toBeGreaterThanOrEqual(results!.x + results!.width + 12);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: testInfo.outputPath("bookshelf-split-1440.png"), animations: "disabled" });

    await page.keyboard.press("Tab");
    await expect(preview.getByRole("button", { name: "关闭书籍预览" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await expect(book).toBeFocused();

    await search.fill("深度工作");
    await shelf.getByRole("button", { name: "列表", exact: true }).click();
    await book.click();
    await preview.getByRole("button", { name: "在微信读书打开" }).click();
    await expect(preview.getByRole("status")).toHaveText("E2E 环境不会打开桌面客户端。");
    expect(await getLastInvokeArgs(page, "open_book_in_weread")).toMatchObject({ bookId: "book-deep-work" });
    await preview.getByRole("button", { name: "查看完整详情" }).click();
    const back = page.getByRole("button", { name: "返回书架", exact: true });
    await expect(back).toBeVisible();
    await expect(shelf).not.toBeVisible();
    await expect.poll(() => getLastInvokeArgs(page, "get_book_detail")).toMatchObject({ bookId: "book-deep-work" });
    await back.click();
    await expect(search).toHaveValue("深度工作");
    await expect(shelf.getByLabel("书架条目列表")).toHaveAttribute("data-view", "list");
    await expect(book).toBeFocused();
    await expect(preview).toBeVisible();

    await search.fill("no-matching-title");
    await expect(preview).toHaveCount(0);
    await expect(search).toBeFocused();
    await search.clear();
    await expect(book).toHaveAttribute("aria-expanded", "false");
  });

  test("P2 微信书架跨分栏断点不跳页，窄窗沿用详情", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1220, height: 570 });
    await installTauriMock(page);
    await page.addInitScript(() => {
      localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify({ themeMode: "dark", fontScale: "extraLarge" }));
    });
    await page.goto("/");
    await openShelfSubNav(page, "微信书架");
    const shelf = page.getByRole("region", { name: "书架", exact: true });
    const book = shelf.getByRole("button", { name: /深度工作/ });
    const preview = shelf.getByRole("complementary", { name: "书籍预览" });
    const search = shelf.getByRole("textbox", { name: "按书名、作者或分类筛选书架" });
    await search.fill("深度工作");
    await book.click();
    await expect(preview).toBeFocused();
    await expectNoHorizontalOverflow(page);
    await expect(preview.getByRole("button", { name: "查看完整详情" })).toBeInViewport();
    const [panel, launcher] = await Promise.all([
      preview.boundingBox(),
      page.locator(".reading-assistant-launcher").boundingBox()
    ]);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(launcher!.x - 4);
    await preview.getByRole("button", { name: "在微信读书打开" }).click({ trial: true });
    await page.screenshot({ path: testInfo.outputPath("bookshelf-split-1220-dark.png"), animations: "disabled" });
    await page.setViewportSize({ width: 1219, height: 570 });
    await expect(preview).toHaveCount(0);
    await expect(book).toBeFocused();
    await expect(book).not.toHaveAttribute("aria-expanded", /./);
    await book.press("Enter");
    await page.getByRole("button", { name: "返回书架", exact: true }).click();
    await expect(search).toHaveValue("深度工作");
    await expect(book).toBeFocused();
    await page.setViewportSize({ width: 1220, height: 570 });
    await expect(book).toHaveAttribute("aria-expanded", "false");
    await expect(preview).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("P1 微信书架同步失败保留缓存和当前筛选", async ({ page }) => {
    await installTauriMock(page, { failShelfSyncOnce: true });
    await page.goto("/");
    await openShelfSubNav(page, "微信书架");
    const shelf = page.getByRole("region", { name: "书架", exact: true });
    const results = shelf.getByLabel("书架条目列表");
    const search = shelf.getByRole("textbox");
    await shelf.getByRole("button", { name: "列表", exact: true }).click();
    await search.fill("深度工作");
    await expect(results.getByRole("article")).toHaveCount(1);
    const sync = shelf.getByRole("button", { name: "同步书架" });
    await sync.click();
    await expect(shelf.getByText("书架首次同步失败，请重试。")).toBeVisible();
    await expect(results.getByRole("button", { name: /深度工作/ })).toBeVisible();
    await sync.click();
    await expect(shelf.getByText("书架首次同步失败，请重试。")).toHaveCount(0);
    await expect(sync).toBeEnabled();
    await expect(search).toHaveValue("深度工作");
    await expect(results).toHaveAttribute("data-view", "list");
    await expect(results.getByRole("article")).toHaveCount(1);
    expect(await getInvokeCount(page, "sync_shelf")).toBe(2);
  });

  test("窄屏书架优先呈现搜索并收敛筛选密度", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page);
    await page.goto("/");

    const bottomNav = page.getByRole("navigation", { name: "移动端主导航" });
    await bottomNav.getByRole("button", { name: "书架" }).click();
    await expect(page.getByRole("heading", { name: "微信书架", level: 2, exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const mobileShelfLayout = await page.evaluate(() => {
      const toolbar = document.querySelector(".bookshelf-toolbar");
      const searchRow = document.querySelector(".bookshelf-search-row");
      const filterStack = document.querySelector(".bookshelf-filter-stack");
      const summaryRow = document.querySelector(".shelf-summary-row");
      const typeTabs = document.querySelector(".bookshelf-filter-tabs--type");
      const categoryTabs = document.querySelector(".bookshelf-filter-tabs--category");
      const bookGrid = document.querySelector(".book-grid");
      const firstCard = document.querySelector(".shelf-card");
      const syncButton = document.querySelector(".bookshelf-toolbar .sync-button");

      if (
        !(toolbar instanceof HTMLElement) ||
        !(searchRow instanceof HTMLElement) ||
        !(filterStack instanceof HTMLElement) ||
        !(summaryRow instanceof HTMLElement) ||
        !(typeTabs instanceof HTMLElement) ||
        !(categoryTabs instanceof HTMLElement) ||
        !(bookGrid instanceof HTMLElement) ||
        !(firstCard instanceof HTMLElement) ||
        !(syncButton instanceof HTMLElement)
      ) {
        throw new Error("移动端书架布局元素缺失");
      }

      const countGridColumns = (element: HTMLElement) =>
        window
          .getComputedStyle(element)
          .gridTemplateColumns.split(/\s+/)
          .filter(Boolean).length;

      return {
        toolbarTop: Math.round(toolbar.getBoundingClientRect().top),
        searchTop: Math.round(searchRow.getBoundingClientRect().top),
        filterTop: Math.round(filterStack.getBoundingClientRect().top),
        summaryTop: Math.round(summaryRow.getBoundingClientRect().top),
        typeTabsOverflowX: window.getComputedStyle(typeTabs).overflowX,
        categoryTabsOverflowX: window.getComputedStyle(categoryTabs).overflowX,
        summaryOverflowX: window.getComputedStyle(summaryRow).overflowX,
        bookGridColumnCount: countGridColumns(bookGrid),
        firstCardRight: Math.round(firstCard.getBoundingClientRect().right),
        viewportWidth: window.innerWidth,
        syncButtonHeight: Math.round(syncButton.getBoundingClientRect().height),
      };
    });

    expect(mobileShelfLayout.toolbarTop).toBeLessThan(mobileShelfLayout.searchTop);
    expect(mobileShelfLayout.searchTop).toBeLessThan(mobileShelfLayout.filterTop);
    expect(mobileShelfLayout.filterTop).toBeLessThan(mobileShelfLayout.summaryTop);
    expect(["hidden", "visible", "clip"]).toContain(mobileShelfLayout.typeTabsOverflowX);
    expect(["hidden", "visible", "clip"]).toContain(mobileShelfLayout.categoryTabsOverflowX);
    expect(["hidden", "visible", "clip"]).toContain(mobileShelfLayout.summaryOverflowX);
    expect(mobileShelfLayout.bookGridColumnCount).toBe(1);
    expect(mobileShelfLayout.firstCardRight).toBeLessThanOrEqual(mobileShelfLayout.viewportWidth);
    expect(mobileShelfLayout.syncButtonHeight).toBeGreaterThanOrEqual(44);

    await page.getByPlaceholder("按书名、作者或分类筛选书架").fill("深度");
    await expect(page.getByLabel("书架条目列表")).toContainText("深度工作");
    await expectNoHorizontalOverflow(page);
  });

  for (const { width, theme, fontScale } of [
    { width: 1440, theme: "light", fontScale: "normal" },
    { width: 1024, theme: "dark", fontScale: "extraLarge" },
    { width: 390, theme: "light", fontScale: "extraLarge" },
    { width: 390, theme: "dark", fontScale: "extraLarge" },
  ]) {
    test(`P1 设置页样板 ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
      await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
      await page.addInitScript((preferences) => {
        localStorage.setItem("wxreadmaster.userPreferences.v1", JSON.stringify(preferences));
      }, { themeMode: theme, fontScale });
      await page.goto("/");
      await openPrimaryNav(page, "设置");

      const dialog = page.getByRole("dialog", { name: "设置" });
      const content = dialog.locator(".settings-modal-content");
      const heading = dialog.getByRole("heading", { level: 2 });
      const refresh = dialog.getByRole("button", { name: "刷新状态" });
      const scrollTop = () => content.evaluate((element) => element.scrollTop);
      await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", theme);
      await expect(heading).toHaveText("账户与同步");
      await expect(refresh).toBeEnabled();
      const credential = dialog.getByRole("region", { name: "凭据", exact: true });
      await expect(credential).toBeInViewport();
      const credentialColors = await credential.evaluate((card) => ({
        link: getComputedStyle(card.querySelector(".credential-help-link")!).color,
        background: getComputedStyle(card.closest(".settings-section")!).backgroundColor,
      }));
      expect(contrastRatio(parseCssColor(credentialColors.link), parseCssColor(credentialColors.background))).toBeGreaterThanOrEqual(4.5);
      await dialog.screenshot({ path: testInfo.outputPath(`account-${width}-${theme}.png`), animations: "disabled" });

      await openSettingsCategory(page, "AI 设置");
      await expect(heading).toHaveText("AI 设置");
      await expect(dialog.getByLabel("设置分类").getByRole("button", { name: /^AI 设置/ })).toHaveAttribute("aria-current", "page");
      const layout = await dialog.evaluate((modal) => {
        const rect = (selector: string) => modal.querySelector(selector)!.getBoundingClientRect();
        const title = rect(".settings-hero h2");
        const refresh = rect(".settings-refresh-button");
        const close = rect(".settings-modal-close");
        const pane = rect(".settings-modal-content");
        const card = rect(".settings-main .settings-card");
        const nav = modal.querySelector(".settings-modal-nav nav")!;
        const content = modal.querySelector(".settings-modal-content")!;
        return {
          titleAboveRefreshBottom: title.top < refresh.bottom && title.bottom > refresh.top,
          refreshWidth: refresh.width,
          refreshHeight: refresh.height,
          closeWidth: close.width,
          closeHeight: close.height,
          closeOverlapsRefresh: close.left < refresh.right && close.right > refresh.left && close.top < refresh.bottom && close.bottom > refresh.top,
          formStart: card.top - pane.top,
          navCanScrollHorizontally: nav.scrollWidth > nav.clientWidth,
          contentOverflowsHorizontally: content.scrollWidth > content.clientWidth + 1,
        };
      });
      expect(layout.titleAboveRefreshBottom).toBe(true);
      expect(layout.refreshWidth).toBeGreaterThanOrEqual(44);
      expect(layout.refreshHeight).toBeGreaterThanOrEqual(44);
      expect(layout.closeWidth).toBeGreaterThanOrEqual(44);
      expect(layout.closeHeight).toBeGreaterThanOrEqual(44);
      expect(layout.closeOverlapsRefresh).toBe(false);
      expect(layout.formStart).toBeLessThanOrEqual(width === 390 ? 145 : 125);
      expect(layout.navCanScrollHorizontally).toBe(width === 390);
      expect(layout.contentOverflowsHorizontally).toBe(false);
      await expectNoHorizontalOverflow(page);
      await dialog.screenshot({ path: testInfo.outputPath(`ai-${width}-${theme}.png`), animations: "disabled" });

      const model = dialog.locator('input[value="gpt-4o-mini"]');
      await model.fill("gpt-4.1-mini");
      await content.evaluate((element) => { element.scrollTop = 360; });
      await expect.poll(scrollTop).toBeGreaterThan(0);
      await openSettingsCategory(page, "导出设置");
      await expect(heading).toHaveText("导出设置");
      await expect.poll(scrollTop).toBe(0);
      await openSettingsCategory(page, "AI 设置");
      await expect(heading).toHaveText("AI 设置");
      await expect.poll(scrollTop).toBe(0);
      await expect(dialog.locator('input[value="gpt-4.1-mini"]')).toHaveCount(1);

      const refreshCount = await getInvokeCount(page, "get_settings_state");
      await refresh.click();
      await expect.poll(() => getInvokeCount(page, "get_settings_state")).toBe(refreshCount + 1);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });
  }

  test("设置刷新等待期间可切换、关闭并重新打开，且不重复读取", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true, hasAiCredential: true });
    await page.goto("/");

    const heldCommand = "get_notion_standard_database_provisioning";
    const release = await holdSettingsRead(page, heldCommand);

    await openPrimaryNav(page, "设置");
    const dialog = page.getByRole("dialog", { name: "设置" });
    const refresh = dialog.getByRole("button", { name: "刷新状态" });
    await expect.poll(() => getInvokeCount(page, heldCommand)).toBe(1);
    await expect(refresh).toBeDisabled();
    await openSettingsCategory(page, "AI 设置");
    await expect(dialog.getByRole("heading", { level: 2 })).toHaveText("AI 设置");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await openPrimaryNav(page, "设置");
    await expect(refresh).toBeDisabled();
    await openSettingsCategory(page, "导出设置");
    await expect(dialog.getByRole("heading", { level: 2 })).toHaveText("导出设置");
    expect(await getInvokeCount(page, heldCommand)).toBe(1);

    await release();
    await expect(refresh).toBeEnabled();
    await refresh.click();
    await expect.poll(() => getInvokeCount(page, heldCommand)).toBe(2);
    await expect(refresh).toBeEnabled();
  });

  test("设置刷新等待期间保存凭据，结束后补读一次", async ({ page }) => {
    await installTauriMock(page, { hasCredential: true });
    await page.goto("/");
    const heldCommand = "get_notion_standard_database_provisioning";
    const release = await holdSettingsRead(page, heldCommand);
    await openPrimaryNav(page, "设置");
    const dialog = page.getByRole("dialog", { name: "设置" });
    const refresh = dialog.getByRole("button", { name: "刷新状态" });
    await expect.poll(() => getInvokeCount(page, heldCommand)).toBe(1);
    await expect(refresh).toBeDisabled();

    const key = dialog.getByPlaceholder("粘贴 wrk-...，保存后不会再显示");
    await key.fill("sk-e2e-refresh-test");
    await dialog.getByRole("button", { name: "保存 API Key", exact: true }).click();
    await expect(key).toHaveValue("");
    expect(await getInvokeCount(page, heldCommand)).toBe(1);

    await release();
    await expect.poll(() => getInvokeCount(page, heldCommand)).toBe(2);
    await expect(refresh).toBeEnabled();
  });

  test("设置弹窗在桌面视窗内保持相对安全边距", async ({ page }) => {
    const viewport = { width: 1355, height: 944 };
    await page.setViewportSize(viewport);
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    const dialog = page.getByRole("dialog", { name: "设置" });
    await expect(dialog).toBeVisible();

    const dialogBox = await dialog.boundingBox();
    if (!dialogBox) {
      throw new Error("设置弹窗未渲染可测量区域");
    }

    expect(dialogBox.x).toBeGreaterThanOrEqual(32);
    expect(dialogBox.y).toBeGreaterThanOrEqual(32);
    expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(viewport.width - 32);
    expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(viewport.height - 32);
    await expectNoHorizontalOverflow(page);

    const contentScroll = await page.locator(".settings-modal-content").evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflowY: getComputedStyle(element).overflowY
    }));
    expect(contentScroll.clientHeight).toBeLessThanOrEqual(dialogBox.height);
    expect(["auto", "scroll"]).toContain(contentScroll.overflowY);
  });

  test("设置弹窗窗口控制和卡片操作区不挤占正文行", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "设置");
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();

    const closeButtonPlacement = await page
      .getByRole("button", { name: "关闭设置" })
      .evaluate((button) => ({
        isModalDirectAction: button.parentElement?.classList.contains("settings-modal") ?? false,
        parentClassName: button.parentElement?.className ?? ""
      }));
    expect(closeButtonPlacement).toEqual({
      isModalDirectAction: true,
      parentClassName: expect.stringContaining("settings-modal")
    });

    const expectCardAction = async (label: string, requireActionBar = true) => {
      const placement = await page
        .getByRole("button", { name: label })
        .evaluate((button) => ({
          insideCardActionBar: button.closest(".settings-card-actions") !== null,
          insideContentRow: button.closest(".settings-control-row") !== null
        }));
      expect(placement.insideContentRow).toBe(false);
      if (requireActionBar) {
        expect(placement.insideCardActionBar).toBe(true);
      }
    };

    await expectCardAction("保存 API Key");

    await openSettingsCategory(page, "导出设置");
    await expectCardAction("选择导出目录");
    await expectCardAction("保存导出目录");
    await expectCardAction("恢复默认");

    await openSettingsCategory(page, "高级维护");
    await expectCardAction("清除 AI 输出缓存");
    await expectCardAction("清除本地缓存");
    await expectCardAction("展开", false);
    await expectCardAction("导出本地备份");
    await expectCardAction("恢复最近备份");
    await expectCardAction("选择并迁移目录");
  });

  test("外观和使用偏好可持久化并应用到界面", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await installTauriMock(page);
    await page.goto("/");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-theme", "system");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", "dark");
    await expectDarkModeSurfaceContrast(page, [
      { label: "跟随系统深色总览状态摘要", locator: page.locator(".dashboard-summary") },
      { label: "跟随系统深色今日工作台面板", locator: page.locator(".daily-workbench-panel") },
      { label: "跟随系统深色最近阅读面板", locator: page.locator(".weread-overview-card") },
      { label: "跟随系统深色阅读队列面板", locator: page.locator(".dashboard-queue-panel") },
      { label: "跟随系统深色隐私提示", locator: page.locator(".privacy-note") }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "跟随系统深色侧栏收起按钮", locator: page.locator(".sidebar-toggle") }
    ]);

    await openPrimaryNav(page, "设置");
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
    await openSettingsCategory(page, "外观偏好");
    await expect(
      page.getByRole("region", { name: "外观与使用偏好", exact: true }).getByRole("heading", { name: "显示与默认行为" })
    ).toBeVisible();
    await page.getByLabel("主题模式").selectOption("dark");
    await page.getByLabel("字体大小").selectOption("large");
    await page.getByLabel("信息密度").selectOption("compact");
    await page.getByLabel("默认启动页").selectOption("stats");
    await page.getByLabel("默认单本笔记视图").selectOption("cards");
    await page.getByLabel("默认统计周期").selectOption("annually");

    await expect(page.locator(".app-frame")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", "dark");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-font-scale", "large");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-density", "compact");
    await expectDarkModeSurfaceContrast(page, [
      { label: "设置页头部", locator: page.locator(".settings-hero") },
      { label: "设置页弹窗", locator: page.getByRole("dialog", { name: "设置" }) },
      { label: "设置页偏好卡片", locator: page.getByRole("region", { name: "外观与使用偏好", exact: true }) }
    ]);
    await closeSettingsDialog(page);

    await openPrimaryNav(page, "总览");
    await expectDarkModeSurfaceContrast(page, [
      { label: "总览状态摘要", locator: page.locator(".dashboard-summary") },
      { label: "今日工作台面板", locator: page.locator(".daily-workbench-panel") },
      { label: "最近阅读面板", locator: page.locator(".weread-overview-card") },
      { label: "阅读队列面板", locator: page.locator(".dashboard-queue-panel") }
    ]);

    await openShelfSubNav(page, "微信书架");
    await expectDarkModeSurfaceContrast(page, [
      { label: "书架工具栏", locator: page.locator(".bookshelf-toolbar") },
      { label: "书架卡片", locator: page.locator(".shelf-card").first() }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "书架类型筛选激活项", locator: page.getByLabel("书架筛选").getByRole("tab", { name: "全部" }) },
      { label: "书架类型筛选普通项", locator: page.getByLabel("书架筛选").getByRole("tab", { name: "电子书" }) },
      { label: "书架分类筛选激活项", locator: page.getByLabel("书架父分类").getByRole("button", { name: "全部", exact: true }) },
      { label: "书架分类筛选普通项", locator: page.getByLabel("书架父分类").getByRole("button", { name: /计算机/ }) },
      { label: "书架展开更多按钮", locator: page.locator(".category-filter-toggle") },
      { label: "书架卡片更多按钮", locator: page.locator(".shelf-card-menu-trigger").first() },
      { label: "书架搜索框", locator: page.locator(".bookshelf-search-row .search-field") },
      { label: "书架搜索输入", locator: page.getByPlaceholder("按书名、作者或分类筛选书架") }
    ]);

    await openPrimaryNav(page, "统计");
    await expectDarkModeSurfaceContrast(page, [
      { label: "统计周期工具栏", locator: page.locator(".stats-period-toolbar") },
      { label: "统计指标", locator: page.getByLabel("统计摘要").locator(".stats-tile").first() }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "统计周期激活项", locator: page.locator(".period-tabs button.is-active").first() },
      { label: "统计同步按钮", locator: page.locator(".stats-sync-action") }
    ]);

    await openPrimaryNav(page, "发现");
    await expectDarkModeSurfaceContrast(page, [
      { label: "发现搜索面板", locator: page.locator(".discovery-search-panel") },
      { label: "发现辅助卡片", locator: page.locator(".discovery-card").first() },
      { label: "发现本地书架入口", locator: page.locator(".discovery-shelf-seeds") }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "发现最近阅读入口卡片", locator: page.locator(".shelf-seed-card").first() },
      { label: "发现本地候选入口卡片", locator: page.locator(".discovery-assist-list button").first() },
      { label: "发现主题 chip", locator: page.getByLabel("主题 chips").getByRole("button", { name: "AI" }).first() }
    ]);
    await page.getByRole("button", { name: "深度工作" }).first().click();
    await expectDarkModeSurfaceContrast(page, [
      { label: "发现相似探索头图", locator: page.locator(".discovery-similar-hero") },
      { label: "发现相似探索种子书", locator: page.locator(".similar-seed-card") }
    ]);
    await page.getByRole("button", { name: "返回发现" }).click();

    await page.reload();
    await expect(page.locator(".app-frame")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", "dark");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-font-scale", "large");
    await expect(page.locator(".app-frame")).toHaveAttribute("data-density", "compact");
    await expect(page.getByRole("heading", { name: "阅读统计", level: 2 })).toBeVisible();
    await expect(page.getByLabel("统计时间锚点").getByRole("heading")).toHaveText(/\d{4} 年$/);
    await expect(page.getByRole("tab", { name: /年度/ })).toHaveAttribute("aria-selected", "true");

    await openPrimaryNav(page, "设置");
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
    await openSettingsCategory(page, "外观偏好");
    await expect(page.getByLabel("主题模式")).toHaveValue("dark");
    await expect(page.getByLabel("字体大小")).toHaveValue("large");
    await expect(page.getByLabel("信息密度")).toHaveValue("compact");
    await expect(page.getByLabel("默认启动页")).toHaveValue("stats");
    await expect(page.getByLabel("默认单本笔记视图")).toHaveValue("cards");
    await expect(page.getByLabel("默认统计周期")).toHaveValue("annually");
    await closeSettingsDialog(page);

    await openPrimaryNav(page, "笔记");
    await expectDarkModeSurfaceContrast(page, [
      { label: "笔记头部", locator: page.locator(".notes-hero") },
      { label: "笔记复盘面板", locator: page.locator(".notes-review-panel") },
      { label: "笔记书籍卡片", locator: page.locator(".notebook-card").first() }
    ]);
    await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
    await expect(page.getByLabel("单本笔记视图").getByRole("tab", { name: "卡片" })).toHaveAttribute("aria-selected", "true");
    await expectDarkModeSurfaceContrast(page, [
      { label: "单本笔记头部", locator: page.locator(".book-notes-header") },
      { label: "单本笔记浏览方式面板", locator: page.locator(".book-notes-view-panel") },
      { label: "笔记卡片", locator: page.locator(".note-card").first() }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "单本笔记视图切换容器", locator: page.locator(".segmented-control") },
      { label: "单本笔记视图切换激活项", locator: page.getByLabel("笔记视图切换").getByRole("tab", { name: "卡片" }) },
      { label: "单本笔记视图切换普通项", locator: page.getByLabel("笔记视图切换").getByRole("tab", { name: "章节" }) },
      { label: "笔记卡片元信息", locator: page.locator(".note-card-meta span").first() }
    ]);
    await page.getByLabel("笔记视图切换").getByRole("tab", { name: "章节" }).click();
    await expectDarkModeSurfaceContrast(page, [
      { label: "单本笔记章节列表分组", locator: page.locator(".note-group").first() }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "单本笔记章节筛选", locator: page.getByLabel("章节筛选").getByRole("tab", { name: "全部章节" }) },
      { label: "单本笔记章节目录按钮", locator: page.getByLabel("章节视图工具").getByRole("button", { name: "章节目录" }) }
    ]);

    await page.getByRole("button", { name: "返回笔记中心" }).click();
    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /深度工作/);
    await page.getByLabel("本书管理").getByRole("button", { name: /本书阅读指南/ }).click();
    await expectDarkModeSurfaceContrast(page, [
      { label: "AI 阅读指南头图", locator: page.locator(".reading-route-hero") },
      { label: "AI 阅读指南来源统计", locator: page.locator(".ai-summary-source-card").first() }
    ]);

    await openPrimaryNav(page, "书籍复盘");
    await expectDarkModeSurfaceContrast(page, [
      { label: "书籍复盘管理页容器", locator: page.locator(".reading-hub-books") },
      { label: "书籍复盘搜索框", locator: page.locator(".book-review-search .search-field") },
      { label: "书籍复盘已生成面板", locator: page.locator(".reading-hub-generated-panel") },
      { label: "书籍复盘已生成卡片", locator: page.locator(".reading-hub-book-card").first() },
      { label: "书籍复盘建议生成面板", locator: page.locator(".review-candidate-panel") },
      { label: "书籍复盘建议生成卡片", locator: page.locator(".review-candidate-card").first() }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "书籍复盘概览指标", locator: page.locator(".book-review-asset-overview-metrics span").first() },
      { label: "书籍复盘概览按钮", locator: page.locator(".book-review-asset-overview-next .secondary-action") },
      { label: "书籍复盘已生成数量徽章", locator: page.locator(".reading-hub-section-heading > span").first() },
      { label: "书籍复盘候选数量徽章", locator: page.locator(".review-candidate-heading > span").first() }
    ]);
    await page.getByRole("button", { name: /深度工作/ }).click();
    await expectDarkModeSurfaceContrast(page, [
      { label: "书籍复盘主题标签区", locator: page.locator(".ai-summary-section").filter({ hasText: "主题标签" }) },
      { label: "书籍复盘代表性摘录区", locator: page.getByRole("region", { name: "代表性摘录" }) },
      { label: "书籍复盘代表性摘录卡片", locator: page.locator(".ai-quote-card").first() },
      { label: "书籍复盘来源统计", locator: page.locator(".ai-summary-source-card").first() }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "书籍复盘主题标签", locator: page.locator(".ai-summary-tags span").first() },
      { label: "书籍复盘来源统计 pill", locator: page.locator(".ai-summary-stats span").first() }
    ]);

    await openReadingReviewSubNav(page, "阅读报告");
    await expectDarkModeSurfaceContrast(page, [
      { label: "阅读报告周期工具条", locator: page.locator(".reading-review-page .stats-period-toolbar") },
      { label: "阅读报告数据依据", locator: page.locator(".ai-summary-source-card").first() }
    ]);
    await expectDarkModeControlContrast(page, [
      { label: "阅读报告面板标题徽章", locator: page.locator(".review-panel .stats-card-heading > span").first() },
      { label: "阅读报告阶段摘要徽章", locator: page.locator(".review-stage-summary span").first() },
      { label: "阅读报告代表主题徽章", locator: page.locator(".review-stage-tags span").first() }
    ]);

    await expectNoHorizontalOverflow(page);
  });

  test("窄屏笔记卡片遇到长路径文本时不出现水平溢出", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page, { longNoteCardContent: true });
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
    await page.getByRole("tab", { name: "卡片" }).click();

    await expect(page.getByRole("heading", { name: "卡片视图" })).toBeVisible();
    await expect(page.getByLabel("笔记卡片")).toContainText("ll_envScriptsactivatebat");
    await expectNoHorizontalOverflow(page);
  });

  test("笔记卡片列表保持多列瀑布流布局", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
    await page.getByRole("tab", { name: "卡片" }).click();

    await expect(page.getByRole("heading", { name: "卡片视图" })).toBeVisible();
    const layout = await page.locator(".note-card-grid").evaluate((element) => {
      const style = window.getComputedStyle(element);
      return {
        display: style.display,
        columnCount: style.columnCount,
        columnWidth: style.columnWidth,
        columnGap: style.columnGap
      };
    });

    expect(layout.display).toBe("block");
    expect(layout.columnCount).toBe("auto");
    expect(layout.columnWidth).toBe("280px");
    expect(layout.columnGap).toBe("14px");
  });

  test("卡片视图当前组操作保持右侧聚合布局", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "笔记");
    await page.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
    await page.getByRole("tab", { name: "卡片" }).click();
    await page.getByRole("button", { name: "随机一组" }).click();
    await expect(page.getByRole("button", { name: "显示全部" })).toBeVisible();

    const layout = await page.getByLabel("卡片视图工具").evaluate((toolbar) => {
      const findButton = (text: string) =>
        Array.from(toolbar.querySelectorAll("button")).find((button) => button.textContent?.includes(text));
      const randomButton = findButton("随机一组");
      const exportButton = findButton("导出当前组");
      const showAllButton = findButton("显示全部");

      if (!randomButton || !exportButton || !showAllButton) {
        throw new Error("卡片视图当前组操作按钮缺失");
      }

      const toolbarRect = toolbar.getBoundingClientRect();
      const randomRect = randomButton.getBoundingClientRect();
      const exportRect = exportButton.getBoundingClientRect();
      const showAllRect = showAllButton.getBoundingClientRect();

      return {
        randomToExportGap: exportRect.left - randomRect.right,
        exportToShowAllGap: showAllRect.left - exportRect.right,
        centerYDelta: Math.max(
          Math.abs(randomRect.top + randomRect.height / 2 - (exportRect.top + exportRect.height / 2)),
          Math.abs(exportRect.top + exportRect.height / 2 - (showAllRect.top + showAllRect.height / 2))
        ),
        rightInset: toolbarRect.right - showAllRect.right
      };
    });

    expect(layout.centerYDelta).toBeLessThanOrEqual(2);
    expect(layout.randomToExportGap).toBeGreaterThanOrEqual(8);
    expect(layout.randomToExportGap).toBeLessThanOrEqual(24);
    expect(layout.exportToShowAllGap).toBeGreaterThanOrEqual(8);
    expect(layout.exportToShowAllGap).toBeLessThanOrEqual(24);
    expect(layout.rightInset).toBeLessThanOrEqual(20);
  });

  test("空态提供明确下一步动作", async ({ page }) => {
    await installTauriMock(page, { emptyData: true });
    await page.goto("/");

    const todayActions = page.getByLabel("今日阅读工作台");
    await expect(todayActions).toContainText("同步书架缓存");
    await expect(todayActions).not.toContainText("准备同步笔记");
    await expect(todayActions.locator(".daily-workbench-primary")).toHaveCount(1);
    await expect(todayActions.locator(".daily-workbench-secondary-item")).toHaveCount(0);
    await expect(page.getByLabel("今日卡片")).toHaveCount(0);

    await openShelfSubNav(page, "微信书架");
    await expect(page.getByLabel("书架为空").getByRole("button", { name: "同步书架" })).toBeVisible();

    await openPrimaryNav(page, "笔记");
    await expect(page.getByLabel("笔记为空").getByRole("button", { name: "同步笔记" })).toBeVisible();
    await expect(page.getByRole("region", { name: "笔记中心" }).getByRole("button", { name: "同步笔记", exact: true })).toHaveCount(1);

    await openPrimaryNav(page, "统计");
    await expect(page.getByLabel("统计为空").getByRole("button", { name: "同步统计" })).toBeVisible();
    await expect(page.getByRole("region", { name: "阅读统计" }).getByRole("button", { name: "同步统计", exact: true })).toHaveCount(1);
    await expect(page.getByLabel("统计摘要")).toHaveCount(0);

    await openPrimaryNav(page, "书籍复盘");
    await expect(page.getByLabel("暂无书籍复盘").getByRole("button", { name: "去笔记中心" })).toBeVisible();
    await expect(page.getByLabel("建议生成复盘").getByRole("button", { name: "去同步笔记" })).toBeVisible();

    await openPrimaryNav(page, "阅读报告");
    const report = page.getByRole("region", { name: "阅读报告", exact: true });
    const syncStats = report.getByRole("button", { name: "同步统计", exact: true });
    await expect(report.getByLabel("复盘统计为空").getByRole("button", { name: "同步统计" })).toBeVisible();
    await expect(syncStats).toHaveCount(1);
    await expect(report.locator(".review-data-context")).toHaveCount(0);
    await expect(report.getByRole("button", { name: "生成复盘", exact: true })).toBeDisabled();
    expect(await getInvokeCount(page, "summarize_reading_stats")).toBe(0);

    await openShelfSubNav(page, "候选书架");
    await expect(page.getByLabel("候选书架为空")).toContainText("还没有候选书");
    await expect(page.getByLabel("候选书架为空")).toContainText("选书决策需要先保存至少 1 本候选。");
    await expect(page.getByLabel("候选书架为空").getByRole("button", { name: "去发现页保存候选" })).toBeVisible();
    await expect(page.getByRole("region", { name: "候选书架", exact: true })
      .getByRole("button", { name: "去发现页保存候选", exact: true })).toHaveCount(1);
    await expect(page.getByTestId("generate-book-decision")).toHaveCount(0);

    await openShelfSubNav(page, "微信书架");
    await page.getByLabel("书架为空").getByRole("button", { name: "同步书架" }).click();
    await page.getByRole("button", { name: /^深度工作/ }).click();
    await page.getByRole("button", { name: "查看完整详情", exact: true }).click();
    await page.getByLabel("本书管理").getByRole("button", { name: /本书阅读指南/ }).click();
    await page.getByRole("button", { name: "调整输入范围" }).click();
    await expect(page.getByRole("dialog", { name: "调整阅读指南输入范围" }).getByRole("button", { name: "去发现页保存候选" })).toBeVisible();
  });

  test("统计同步失败时错误态提供重试路径", async ({ page }) => {
    await installTauriMock(page, { failReadingStatsSync: true });
    await page.goto("/");

    await openPrimaryNav(page, "统计");
    await page.getByRole("button", { name: "同步统计" }).click();

    await expect(page.getByLabel("统计同步错误")).toContainText("统计同步失败，请稍后重试。");
    await expect(page.getByLabel("统计同步错误").getByRole("button", { name: "重试同步" })).toBeVisible();
  });

  test("书籍详情页可以把发现页书籍加入候选", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openPrimaryNav(page, "发现");
    await page.getByPlaceholder("输入书名、作者、主题，或试试“听书/网文/全文”").fill("三体");
    await page.getByRole("button", { name: /^搜索$/ }).click();
    await page.locator(".search-results .discovery-book-card").filter({
      has: page.getByRole("heading", { name: "黑暗森林" })
    }).getByRole("button", { name: "打开详情" }).click();

    await expect(page.getByRole("heading", { name: "黑暗森林" })).toBeVisible();
    await page.getByLabel("本书管理").getByRole("button", { name: /^加入候选/ }).click();

    await expect(page.getByLabel("通知").getByText("已保存《黑暗森林》到本地候选")).toBeVisible();
    await expect(page.getByLabel("本书管理").getByRole("button", { name: /已在候选/ })).toBeDisabled();
    expect(await getLastInvokeArgs(page, "patch_reading_item_state")).toMatchObject({
      itemId: "dark-forest",
      patch: {
        isCandidate: true,
        candidateSource: "weread",
        sourceMeta: '{"savedFrom":"book_detail"}'
      },
      meta: {
        itemKind: "book",
        title: "黑暗森林",
        author: "刘慈欣",
        category: "科幻"
      }
    });
  });

  test("书籍详情公开点评支持筛选和游标分页去重", async ({ page }) => {
    await installTauriMock(page, { publicReviewsMode: "pagination" });
    await page.goto("/");

    await openDeepWorkDetailForAudit(page);
    const panel = page.getByRole("region", { name: "公开点评" });
    await expect(panel).toContainText("全部点评一。");
    await expect(panel.locator(".public-review-item")).toHaveCount(2);

    await panel.getByRole("button", { name: "最新", exact: true }).click();
    await expect(panel).toContainText("最新点评一。");
    await expect(panel).not.toContainText("全部点评一。");
    await expect(panel.locator(".public-review-item")).toHaveCount(2);

    await panel.getByRole("button", { name: "加载更多点评" }).click();
    await expect(panel).toContainText("最新点评三，来自下一页。");
    await expect(panel.locator(".public-review-item")).toHaveCount(3);
    await expect(panel.getByRole("button", { name: "加载更多点评" })).toHaveCount(0);
    expect(await getLastInvokeArgs(page, "get_public_reviews")).toEqual({
      bookId: "book-deep-work",
      reviewListType: 3,
      count: 10,
      maxIdx: 2,
      synckey: 17
    });
  });

  test("手机端书籍详情长目录默认折叠且展开后内部滚动", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTauriMock(page, { longBookDetailChapters: true });
    await page.goto("/");

    await openShelfSubNav(page, "微信书架");
    await page.getByLabel("书架条目", { exact: true }).getByRole("button", { name: /深度工作/ }).click();
    await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
    await expect(page.getByLabel("阅读进度")).toContainText("当前章节：第34章 测试章节 34");

    const directory = page.getByRole("region", { name: "目录" });
    const chapterList = directory.locator(".chapter-list");

    await expect(directory).toContainText("55 个章节");
    await expect(directory.getByRole("button", { name: "展开目录" })).toBeVisible();
    await expect(chapterList).toHaveCount(0);

    const collapsedLayout = await directory.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const toggle = element.querySelector<HTMLElement>(".chapter-toggle-button");
      if (!toggle) {
        throw new Error("目录展开按钮缺失");
      }

      return {
        height: Math.round(rect.height),
        toggleHeight: Math.round(toggle.getBoundingClientRect().height)
      };
    });
    expect(collapsedLayout.height).toBeLessThan(200);
    expect(collapsedLayout.toggleHeight).toBeGreaterThanOrEqual(44);

    await directory.getByRole("button", { name: "展开目录" }).click();
    await expect(directory.getByRole("button", { name: "收起目录" })).toBeVisible();
    await expect(chapterList).toBeVisible();

    await expect.poll(async () =>
      chapterList.evaluate((element) => Math.round((element as HTMLElement).scrollTop))
    ).toBeGreaterThan(0);

    await directory.evaluate((element) => {
      element.scrollIntoView({ block: "start", inline: "nearest" });
    });

    const expandedLayout = await directory.evaluate(() => {
      const list = document.querySelector<HTMLElement>(".chapter-panel .chapter-list");
      const current = document.querySelector<HTMLElement>(".chapter-panel li.is-current");
      const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
      if (!list || !current || !bottomNav) {
        throw new Error("目录列表、当前章节或底部栏缺失");
      }

      const listRect = list.getBoundingClientRect();
      const currentRect = current.getBoundingClientRect();
      const navRect = bottomNav.getBoundingClientRect();
      const styles = window.getComputedStyle(list);

      return {
        currentVisible: currentRect.top >= listRect.top && currentRect.bottom <= listRect.bottom,
        listBottom: Math.round(listRect.bottom),
        listHeight: Math.round(listRect.height),
        listOverflowY: styles.overflowY,
        listScrollTop: Math.round(list.scrollTop),
        navTop: Math.round(navRect.top),
        viewportHeight: window.innerHeight
      };
    });

    expect(expandedLayout.listOverflowY).toMatch(/^(auto|scroll)$/);
    expect(expandedLayout.listScrollTop).toBeGreaterThan(0);
    expect(expandedLayout.currentVisible).toBe(true);
    expect(expandedLayout.listHeight).toBeLessThan(expandedLayout.viewportHeight * 0.6);
    expect(expandedLayout.listBottom).toBeLessThanOrEqual(expandedLayout.navTop);

    await chapterList.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });

    const footerClearance = await page.evaluate(() => {
      const lastItem = document.querySelector<HTMLElement>(".chapter-panel .chapter-list li:last-child");
      const launcher = document.querySelector<HTMLElement>(".reading-assistant-launcher");
      if (!lastItem || !launcher) {
        throw new Error("目录末项或悬浮助手缺失");
      }

      const lastRect = lastItem.getBoundingClientRect();
      const launcherRect = launcher.getBoundingClientRect();
      return {
        lastBottom: Math.round(lastRect.bottom),
        launcherTop: Math.round(launcherRect.top),
        overlapsLauncher: lastRect.bottom > launcherRect.top
      };
    });

    expect(footerClearance.overlapsLauncher).toBe(false);
    expect(footerClearance.lastBottom).toBeLessThanOrEqual(footerClearance.launcherTop);

    await directory.getByRole("button", { name: "收起目录" }).click();
    await expect(directory.getByRole("button", { name: "展开目录" })).toBeVisible();
    await expect(chapterList).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("已读完成书籍详情页不提供加入候选入口", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");

    await openShelfSubNav(page, "微信书架");
    await openBookDetailFromShelf(page, /三体/);

    await expect(page.getByRole("heading", { name: "三体" })).toBeVisible();
    await expect(page.getByLabel("候选入口").getByRole("button", { name: /已读完/ })).toBeDisabled();
    await expect(page.getByLabel("候选入口")).toContainText("已读完");
    await expect(page.getByLabel("候选入口")).toContainText("建议进入复盘或阅读指南");
  });

  test.describe("页面滚动视觉回归", () => {
    test.describe.configure({ timeout: 180_000 });

    test("桌面主要页面逐屏滚动检查", async ({ page }) => {
      await page.setViewportSize({ width: 1366, height: 900 });
      await installTauriMock(page, {
        manyBookReviewSummaries: true,
        manyCandidateBooks: true,
        manyStatsItems: true
      });
      await page.goto("/");

      const results = await auditMainAppVisualPages(page, "desktop-main");
      expect(results).toHaveLength(14);
    });

    test("窄屏主要页面逐屏滚动检查", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await installTauriMock(page, {
        manyBookReviewSummaries: true,
        manyCandidateBooks: true,
        manyStatsItems: true
      });
      await page.goto("/");

      const results = await auditMainAppVisualPages(page, "narrow-main");
      expect(results).toHaveLength(14);
    });

    test("设置弹窗各分类逐屏滚动检查", async ({ page }) => {
      await page.setViewportSize({ width: 1366, height: 900 });
      await installTauriMock(page);
      await page.goto("/");
      await auditSettingsVisualCategories(page, "desktop-settings");
      await closeSettingsDialog(page);

      await page.setViewportSize({ width: 390, height: 844 });
      await openPrimaryNav(page, "设置");
      await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
      await auditSettingsVisualCategories(page, "narrow-settings");
    });
  });
});

async function readOverlayZIndexes(page: Page, backdropSelector: string) {
  return page.evaluate((selector) => {
    const readZIndex = (targetSelector: string) => {
      const element = document.querySelector(targetSelector);
      if (!(element instanceof HTMLElement)) {
        return -1;
      }

      const parsed = Number.parseInt(window.getComputedStyle(element).zIndex, 10);
      return Number.isNaN(parsed) ? 0 : parsed;
    };

    return {
      assistantLauncher: readZIndex(".reading-assistant-launcher"),
      backdrop: readZIndex(selector),
      bottomNav: readZIndex(".bottom-nav")
    };
  }, backdropSelector);
}

async function readSettingsSupportLayout(dialog: Locator) {
  return dialog.evaluate((dialogElement) => {
    const grid = dialogElement.querySelector<HTMLElement>(".settings-support-grid");
    const images = Array.from(dialogElement.querySelectorAll<HTMLElement>(".settings-support-qr"));
    if (!grid || images.length !== 2) {
      throw new Error("关于与支持布局元素缺失");
    }

    const gridColumnCount = window.getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    return {
      allImagesInsideHorizontalViewport: images.every((image) => {
        const rect = image.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= window.innerWidth;
      }),
      allImagesLargeEnough: images.every((image) => {
        const rect = image.getBoundingClientRect();
        return rect.width >= 240 && rect.height >= 240;
      }),
      gridColumnCount
    };
  });
}

type ReportPreviewMode = "poster" | "cards" | "wide";

async function openMonthlyReportPreview(page: Page) {
  await openPrimaryNav(page, "统计");
  await page.getByTestId("generate-report-image").click();

  const dialog = page.getByRole("dialog", { name: "阅读报告生成" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /下一步：选择月报时间/ }).click();
  await expect(dialog.getByLabel("阅读报告周期选择")).toBeVisible();
  await dialog.getByRole("button", { name: "生成报告预览" }).click();
  await expect(dialog.locator(".monthly-report-poster-preview-shell")).toBeVisible();
  await expect(dialog.locator(".monthly-report-preview-empty")).toHaveCount(0);

  return dialog;
}

async function expectReportPreviewModeCentered(dialog: Locator, mode: ReportPreviewMode) {
  const targetSelectorByMode: Record<ReportPreviewMode, string> = {
    poster: ".monthly-report-poster",
    cards: ".monthly-report-card-set",
    wide: ".monthly-report-wide"
  };
  const layout = await dialog.evaluate(
    (dialogElement, { mode, targetSelector }) => {
      const shell = dialogElement.querySelector<HTMLElement>(".monthly-report-poster-preview-shell");
      const target = dialogElement.querySelector<HTMLElement>(targetSelector);
      const footer = dialogElement.querySelector<HTMLElement>(".monthly-report-poster-dialog-actions");
      if (!shell || !target || !footer) {
        throw new Error(`阅读报告 ${mode} 预览布局元素缺失`);
      }

      const shellRect = shell.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const footerRect = footer.getBoundingClientRect();
      const shellCenterX = shellRect.left + shellRect.width / 2;
      const targetCenterX = targetRect.left + targetRect.width / 2;

      return {
        centerDelta: Math.abs(shellCenterX - targetCenterX),
        footerBottom: Math.round(footerRect.bottom),
        footerTop: Math.round(footerRect.top),
        mode,
        shellBottom: Math.round(shellRect.bottom),
        shellOverflowY: window.getComputedStyle(shell).overflowY,
        targetLayoutHeight: Math.round(target.offsetHeight),
        targetLayoutWidth: Math.round(target.offsetWidth),
        targetLeft: Math.round(targetRect.left),
        targetRatio: Number((target.offsetWidth / target.offsetHeight).toFixed(3)),
        targetRight: Math.round(targetRect.right),
        targetWidth: Math.round(targetRect.width),
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth
      };
    },
    { mode, targetSelector: targetSelectorByMode[mode] }
  );

  const centerTolerance = mode === "cards" ? 24 : 16;
  expect(layout.centerDelta, `${mode} preview center delta`).toBeLessThanOrEqual(centerTolerance);
  expect(layout.targetWidth, `${mode} preview width`).toBeGreaterThan(0);
  expect(layout.targetLeft, `${mode} preview left`).toBeGreaterThanOrEqual(0);
  expect(layout.targetRight, `${mode} preview right`).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.footerTop, `${mode} footer top`).toBeGreaterThanOrEqual(layout.shellBottom - 1);
  expect(layout.footerBottom, `${mode} footer bottom`).toBeLessThanOrEqual(layout.viewportHeight);
  if (mode === "wide") {
    expect(layout.targetLayoutWidth, `${mode} layout width`).toBeGreaterThanOrEqual(1000);
    expect(layout.targetRatio, `${mode} layout ratio`).toBeGreaterThan(1.76);
    expect(layout.targetRatio, `${mode} layout ratio`).toBeLessThan(1.79);
  }
  if (mode === "cards" && layout.viewportWidth > 900) {
    expect(layout.shellOverflowY, `${mode} shell overflow`).toMatch(/^(hidden|auto|scroll)$/);
  } else {
    expect(layout.shellOverflowY, `${mode} shell overflow`).toMatch(/^(auto|scroll)$/);
  }
}

type VisualAppScenario = {
  id: string;
  label: string;
  open: (page: Page) => Promise<void>;
  scrollTarget?: string;
};

async function auditMainAppVisualPages(page: Page, suite: string): Promise<VisualScrollAuditResult[]> {
  const scenarios: VisualAppScenario[] = [
    {
      id: "dashboard",
      label: "总览",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "总览");
        await expect(currentPage.getByLabel("今日阅读工作台")).toBeVisible();
      }
    },
    {
      id: "weread-shelf",
      label: "微信书架",
      open: async (currentPage) => {
        await openShelfSubNav(currentPage, "微信书架");
        await expect(currentPage.getByLabel("书架条目", { exact: true })).toBeVisible();
      }
    },
    {
      id: "candidate-shelf",
      label: "候选书架",
      open: async (currentPage) => {
        await openShelfSubNav(currentPage, "候选书架");
        await expect(currentPage.getByRole("heading", { name: "候选书架", exact: true })).toBeVisible();
      }
    },
    {
      id: "notes",
      label: "笔记中心",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "笔记");
        await expect(currentPage.getByLabel("有笔记的书")).toBeVisible();
      }
    },
    {
      id: "book-notes",
      label: "单本笔记",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "笔记");
        await currentPage.getByLabel("有笔记的书").getByRole("button", { name: /深度工作/ }).click();
        await expect(currentPage.getByLabel("单本笔记视图")).toBeVisible();
      }
    },
    {
      id: "stats",
      label: "统计",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "统计");
        await expect(currentPage.getByLabel("统计摘要")).toBeVisible();
      }
    },
    {
      id: "discovery",
      label: "发现",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "发现");
        await expect(currentPage.locator(".discovery-search-panel")).toBeVisible();
      }
    },
    {
      id: "book-detail",
      label: "书籍详情",
      open: openDeepWorkDetailForAudit
    },
    {
      id: "book-ai-summary",
      label: "书籍复盘",
      open: async (currentPage) => {
        await openDeepWorkDetailForAudit(currentPage);
        await currentPage.getByLabel("本书管理").getByRole("button", { name: /书籍复盘/ }).click();
        await expect(currentPage.getByRole("heading", { name: "《深度工作》书籍复盘" })).toBeVisible();
      }
    },
    {
      id: "reading-route",
      label: "阅读指南",
      open: async (currentPage) => {
        await openDeepWorkDetailForAudit(currentPage);
        await currentPage.getByLabel("本书管理").getByRole("button", { name: /本书阅读指南/ }).click();
        await expect(currentPage.getByLabel("本书阅读指南")).toBeVisible();
      }
    },
    {
      id: "reading-hub-review",
      label: "书籍复盘",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "书籍复盘");
        await expect(currentPage.locator(".reading-hub-books")).toBeVisible();
      }
    },
    {
      id: "reading-hub-guide",
      label: "阅读指南",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "阅读指南");
        await expect(currentPage.getByLabel("阅读指南成果列表")).toBeVisible();
      }
    },
    {
      id: "reading-report",
      label: "阅读报告",
      open: async (currentPage) => {
        await openPrimaryNav(currentPage, "阅读报告");
        await expect(currentPage.getByRole("heading", { name: "阅读报告", exact: true })).toBeVisible();
      }
    },
    {
      id: "book-decision",
      label: "选书决策",
      open: async (currentPage) => {
        await openShelfSubNav(currentPage, "候选书架");
        await currentPage.getByTestId("generate-book-decision").click();
        await selectBookDecisionCandidate(currentPage, "月亮与六便士");
        await currentPage.getByRole("button", { name: "下一步" }).click();
        await currentPage.getByRole("button", { name: "生成决策" }).click();
        await expect(currentPage.getByLabel("取舍对比")).toBeVisible();
      }
    }
  ];

  const results: VisualScrollAuditResult[] = [];
  for (const scenario of scenarios) {
    await scenario.open(page);
    results.push(
      await auditVisualScroll(page, {
        id: scenario.id,
        label: scenario.label,
        scrollTarget: scenario.scrollTarget,
        suite
      })
    );
  }

  console.log(
    `[visual-scroll] ${suite}: ${results
      .map((result) => `${result.label}:${result.screenshotCount}`)
      .join(", ")}`
  );
  return results;
}

async function openBookDetailFromShelf(page: Page, title: RegExp) {
  const card = page.getByLabel("书架条目", { exact: true }).getByRole("button", { name: title });
  const usesPreview = (await card.getAttribute("aria-expanded")) !== null;
  await card.click();
  if (usesPreview) {
    await page.getByRole("complementary", { name: "书籍预览" }).getByRole("button", { name: "查看完整详情" }).click();
  }
  await expect(page.getByRole("button", { name: "返回书架", exact: true })).toBeVisible();
}

async function openDeepWorkDetailForAudit(page: Page) {
  await openShelfSubNav(page, "微信书架");
  await openBookDetailFromShelf(page, /深度工作/);
  await expect(page.getByRole("heading", { name: "深度工作" })).toBeVisible();
}

async function auditSettingsVisualCategories(page: Page, suite: string) {
  const categories = ["账户与同步", "AI 设置", "外观偏好", "导出设置", "应用更新", "高级维护"];
  if ((await page.getByRole("dialog", { name: "设置" }).count()) === 0) {
    await openPrimaryNav(page, "设置");
  }
  await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();

  const results: VisualScrollAuditResult[] = [];
  for (const category of categories) {
    await openSettingsCategory(page, category);
    results.push(
      await auditVisualScroll(page, {
        id: `settings-${category}`,
        label: `设置-${category}`,
        scrollTarget: ".settings-modal-content",
        suite
      })
    );
  }

  console.log(
    `[visual-scroll] ${suite}: ${results
      .map((result) => `${result.label}:${result.screenshotCount}`)
      .join(", ")}`
  );
}

async function installTauriMock(page: Page, options: MockTauriOptions = {}) {
  await page.addInitScript(
    ({
      hasCredential,
      hasImaCredential,
      longNoteCardContent,
      longBulkExportList,
      longBookDetailChapters,
      manyBookReviewSummaries,
      bookReviewExportFailure,
      bookReviewPairFailure,
      bookReviewExportDelayMs,
      bulkExportFailure,
      bulkExportCommandFailure,
      failBulkExportPreflightOnce,
      emptyData,
      hasAiCredential,
      cachedBookDecision,
      staleBookDecision,
      internalBookDecisionActions,
      manyCandidateBooks,
      manyStatsItems,
      duplicateDashboardActions,
      emptyCandidateStates,
      emptyReviewSignals,
      noRecentReadingEntries,
      failReadingStatsSync,
      missingReadingReviewCache,
      failShelfSyncOnce,
      recentProgressPartialFailure,
      longStatsAction,
      manyReadingAssistantThreads,
      availableAppUpdate,
      bookNotesMode,
      notebookLayoutFixture,
      publicReviewsMode,
      notionProvisioningMode,
      notionCoverBackfillMode,
      notionAnalysisNetworkError,
      t7SelectorStates,
      noteSynthesisMode,
      noteSynthesisPreviewFailure,
      noteSyncCoverageMode,
      noteSyncMode,
      embeddingIndexMode
    }) => {
      const nowSeconds = 1_725_955_200;
      const currentNowSeconds = Math.floor(Date.now() / 1000);
      const longNoteCardToken =
        "ll_envScriptsactivatebatll_envScriptsactivatebatll_envScriptsactivatebatll_envScriptsactivatebat";
      const highlightText = longNoteCardContent
        ? `如果你使用的是 Windows 虚拟环境，运行 ${longNoteCardToken} 进入环境。`
        : "真正有价值的成果，来自长时间无干扰的专注。";
      const thoughtText = longNoteCardContent
        ? `要停止使用虚拟环境，可以先记录这段命令：${longNoteCardToken}`
        : "这条原则可以直接放进每日阅读复盘。";
      const credential = hasCredential
        ? { hasCredential: true, lastValidatedAt: String(nowSeconds) }
        : { hasCredential: false };
      const imaCredential = hasImaCredential
        ? { hasCredential: true, lastValidatedAt: String(nowSeconds) }
        : { hasCredential: false };
      const hasSavedAiCredential = hasAiCredential ?? hasCredential;
      const readableLastReadAt = (offsetSeconds) => noRecentReadingEntries ? 0 : currentNowSeconds - offsetSeconds;
      let readingAssistantPreferences = {
        usePersonalizedContext: true,
        useReadingMemory: false,
        allowRawBookNotes: false,
        saveConversationHistory: true
      };
      let aiState = {
        credential: hasSavedAiCredential
          ? { hasCredential: true, lastValidatedAt: String(nowSeconds - 1800) }
          : { hasCredential: false },
        provider: {
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini"
        }
      };
      let embeddingState = {
        credential: { hasCredential: false },
        provider: {
          baseUrl: "https://api.openai.com/v1",
          model: "text-embedding-3-small",
          providerLabel: "OpenAI-compatible",
          batchSize: 16,
          remoteNoteEmbeddingEnabled: false
        }
      };
      let embeddingIndexState = {};
      let noteSyncPollCount = 0;
      let noteSyncCancelRequested = false;
      const buildNoteSyncJob = (status) => ({
        id: "note-sync-e2e",
        accountScope: "weread:e2e",
        scope: "library",
        reason: "readingAssistantNoteSearch",
        status,
        confirmedByUser: true,
        willSearchAfterCompletion: true,
        totalBooks: 2,
        completedBooks: status === "completed" ? 2 : status === "cancelled" ? 1 : 0,
        receivedNotes: status === "completed" ? 4 : status === "cancelled" ? 2 : 0,
        committedNotes: status === "completed" ? 4 : status === "cancelled" ? 1 : 0,
        failedBooks: 0,
        coverageRevision: status === "completed" ? "notes-e2e-2" : undefined,
        createdAt: "100",
        updatedAt: String(100 + noteSyncPollCount),
        finishedAt: status === "completed" || status === "cancelled" ? "120" : undefined
      });
      const buildNoteSyncBooks = (status) => [
        {
          bookId: "book-deep-work",
          title: "深度工作",
          status: status === "cancelled" ? "completed" : status === "completed" ? "completed" : "syncing",
          pageIndex: status === "cancelled" ? 1 : status === "completed" ? 2 : 1,
          receivedNotes: status === "cancelled" ? 2 : status === "completed" ? 2 : 1,
          committedNotes: status === "cancelled" ? 1 : status === "completed" ? 2 : 0,
          updatedAt: "110"
        },
        {
          bookId: "book-clean-code",
          title: "代码整洁之道",
          status: status === "completed" ? "completed" : "queued",
          pageIndex: status === "completed" ? 1 : 0,
          receivedNotes: status === "completed" ? 2 : 0,
          committedNotes: status === "completed" ? 2 : 0,
          updatedAt: "110"
        }
      ];
      const noteSyncCoverage = {
        scope: "library",
        knownBookCount: 8,
        syncedBookCount: 6,
        partialBookCount: 6,
        localNoteCount: 1024,
        retrievableNoteCount: 960,
        sourceCoverage: "partial",
        lastSuccessfulSyncAt: "2026-08-06T00:00:00.000Z",
        coverageRevision: "cov-e2e-library",
        remoteCompleteness: "unknown",
        indexState: {
          lexical: "ready",
          embedding: "notConfigured",
          embeddingFreshness: "unknown"
        },
        syncState: {
          section: "notes",
          status: "success",
          lastSuccessAt: "2026-08-06T00:00:00.000Z",
          lastAttemptAt: "2026-08-06T00:00:00.000Z"
        }
      };
      const createEmbeddingProfile = (status) => ({
        id: "embedding-profile-e2e",
        providerKind: "openai-compatible",
        modelId: embeddingState.provider.model,
        dimensions: 1536,
        providerLabel: embeddingState.provider.providerLabel,
        consentConfirmedAt: embeddingState.provider.consentConfirmedAt,
        status,
        totalDocumentCount: 24,
        indexedDocumentCount: status === "ready" ? 24 : 0,
        createdAt: "2026-08-06T00:10:00.000Z",
        updatedAt: "2026-08-06T00:11:00.000Z",
        ...(status === "ready" ? { completedAt: "2026-08-06T00:11:00.000Z" } : {})
      });
      const baseReadingAssistantThreadSummaries = [
        {
          id: "assistant-history-book-notes",
          scope: "bookNotes",
          entityId: "book-deep-work",
          title: "深度工作复盘追问",
          createdAt: String(nowSeconds - 3600),
          updatedAt: String(nowSeconds - 1800),
          messageCount: 2
        },
        {
          id: "assistant-history-stats",
          scope: "readingStats",
          title: "统计阅读节奏",
          createdAt: String(nowSeconds - 3000),
          updatedAt: String(nowSeconds - 1200),
          messageCount: 2
        },
        {
          id: "assistant-history-candidates",
          scope: "candidateShelf",
          title: "候选书决策",
          createdAt: String(nowSeconds - 2400),
          updatedAt: String(nowSeconds - 600),
          messageCount: 2
        }
      ];
      const largeReadingAssistantScopes = [
        { scope: "global", label: "全局" },
        { scope: "bookDetail", entityId: "book-deep-work", label: "当前书" },
        { scope: "bookNotes", entityId: "book-deep-work", label: "笔记" },
        { scope: "readingStats", label: "统计" },
        { scope: "candidateShelf", label: "候选书" }
      ];
      const largeReadingAssistantThreadSummaries = Array.from({ length: 50 }, (_, index) => {
        const number = String(index + 1).padStart(2, "0");
        const scopeInfo = largeReadingAssistantScopes[index % largeReadingAssistantScopes.length];
        const isOtherBookDetailThread =
          scopeInfo.scope === "bookDetail" &&
          Math.floor(index / largeReadingAssistantScopes.length) % 2 === 1;
        const entityId = isOtherBookDetailThread ? "book-clean-code" : scopeInfo.entityId;
        const label = isOtherBookDetailThread ? "其他书" : scopeInfo.label;
        return {
          id: `assistant-history-pressure-${number}`,
          scope: scopeInfo.scope,
          entityId,
          title: `压力线程 ${number} ${label}`,
          createdAt: String(nowSeconds - 7200 + index * 60),
          updatedAt: String(nowSeconds - index * 60),
          messageCount: 2
        };
      });
      const readingAssistantThreadSummaries = manyReadingAssistantThreads
        ? largeReadingAssistantThreadSummaries
        : baseReadingAssistantThreadSummaries;
      const baseReadingAssistantThreadDetails = {
        "assistant-history-book-notes": {
          ...baseReadingAssistantThreadSummaries[0],
          contextSummary: {},
          messages: [
            {
              id: "assistant-history-book-notes-user",
              role: "user",
              content: "深度工作历史问题",
              status: "answered",
              usedContext: [],
              createdAt: String(nowSeconds - 3590)
            },
            {
              id: "assistant-history-book-notes-assistant",
              role: "assistant",
              content: "深度工作历史回答",
              status: "answered",
              usedContext: [],
              output: {
                suggestions: [],
                recommendedBooks: [],
                basisNotice: "基于历史对话。"
              },
              createdAt: String(nowSeconds - 3580)
            }
          ]
        },
        "assistant-history-stats": {
          ...baseReadingAssistantThreadSummaries[1],
          contextSummary: {},
          messages: [
            {
              id: "assistant-history-stats-user",
              role: "user",
              content: "统计历史问题",
              status: "answered",
              usedContext: [],
              createdAt: String(nowSeconds - 2990)
            },
            {
              id: "assistant-history-stats-assistant",
              role: "assistant",
              content: "统计历史回答",
              status: "answered",
              usedContext: [],
              output: {
                suggestions: [],
                recommendedBooks: [],
                basisNotice: "基于历史对话。"
              },
              createdAt: String(nowSeconds - 2980)
            }
          ]
        },
        "assistant-history-candidates": {
          ...baseReadingAssistantThreadSummaries[2],
          contextSummary: {},
          messages: [
            {
              id: "assistant-history-candidates-user",
              role: "user",
              content: "候选书历史问题",
              status: "answered",
              usedContext: [],
              createdAt: String(nowSeconds - 2390)
            },
            {
              id: "assistant-history-candidates-assistant",
              role: "assistant",
              content: "候选书历史回答",
              status: "answered",
              usedContext: [],
              output: {
                suggestions: [],
                recommendedBooks: [],
                basisNotice: "基于历史对话。"
              },
              createdAt: String(nowSeconds - 2380)
            }
          ]
        }
      };
      const largeReadingAssistantThreadDetails = Object.fromEntries(
        largeReadingAssistantThreadSummaries.map((summary, index) => {
          const number = String(index + 1).padStart(2, "0");
          return [
            summary.id,
            {
              ...summary,
              contextSummary: {},
              messages: [
                {
                  id: `${summary.id}-user`,
                  role: "user",
                  content: `压力线程 ${number} 用户问题`,
                  status: "answered",
                  usedContext: [],
                  createdAt: String(nowSeconds - 7200 + index * 60 + 10)
                },
                {
                  id: `${summary.id}-assistant`,
                  role: "assistant",
                  content: `压力线程 ${number} 历史回答`,
                  status: "answered",
                  usedContext: [],
                  output: {
                    suggestions: [],
                    recommendedBooks: [],
                    basisNotice: "基于压力历史 mock。"
                  },
                  createdAt: String(nowSeconds - 7200 + index * 60 + 20)
                }
              ]
            }
          ];
        })
      );
      const readingAssistantThreadDetails = manyReadingAssistantThreads
        ? largeReadingAssistantThreadDetails
        : baseReadingAssistantThreadDetails;
      let hasReturnedBookReviewExportFailure = false;
      let imaExportCount = 0;
      let bookNotesRequestCount = 0;
      let noteSynthesisJob = null;
      let hasPublishedNoteSynthesisAsset = false;
      const noteSynthesisJobBase = {
        id: "note-synthesis-e2e",
        bookId: "book-code-review",
        sourceSnapshotHash: "note-synthesis-snapshot-e2e",
        totalCount: 3,
        processedCount: 0,
        batchCount: 1,
        completedBatchCount: 0,
        failedBatchCount: 0,
        providerModel: "gpt-4o-mini",
        providerLabel: "OpenAI",
        consentConfirmedAt: "2026-08-04T13:45:00.000Z",
        failedBatches: [],
        coverage: {
          totalCount: 3,
          processedCount: 0,
          pendingCount: 3,
          skippedEmptyCount: 0,
          skippedDuplicateCount: 0,
          failedItemCount: 0,
          fullSnapshot: true
        },
        createdAt: "2026-08-04T13:45:00.000Z",
        updatedAt: "2026-08-04T13:45:00.000Z"
      };
      const noteSynthesisPreview = {
        bookId: "book-code-review",
        totalCount: 3,
        highlightCount: 2,
        thoughtCount: 1,
        estimatedBatchCount: 1,
        estimatedCharCount: 120,
        currentSourceHash: "note-synthesis-snapshot-e2e",
        providerModel: "gpt-4o-mini",
        providerLabel: "OpenAI"
      };
      let shouldFailNoteSynthesisPreview = Boolean(noteSynthesisPreviewFailure);
      const noteSynthesisSummary = {
        bookId: "book-code-review",
        promptVersion: "book-notes-summary-full-v1",
        inputHash: "note-synthesis-full-v1-e2e",
        providerModel: "gpt-4o-mini",
        source: "cache",
        summary: {
          overview: "正式 full-v1 资产：归纳了代码整洁之道的全部快照笔记。",
          keyIdeas: ["命名和函数应持续保持清晰"],
          myFocus: ["把重构节奏写入日常复盘"],
          actionItems: ["为一个模块安排小步重构"],
          themeTags: ["整洁代码", "重构"],
          representativeQuotes: [
            {
              quote: "让代码更容易被下一位维护者理解。",
              reason: "来自完整快照中的代表性笔记。",
              chapter: "第一章",
              noteType: "划线"
            }
          ],
          reflectionQuestions: ["今天是否让一个函数更清晰？"],
          sourceStats: {
            highlightCount: 2,
            thoughtCount: 1,
            bookmarkCount: 0,
            chapterCount: 1,
            includedHighlightCount: 2,
            includedThoughtCount: 1
          },
          generatedAt: "2026-08-04T13:46:00.000Z",
          promptVersion: "book-notes-summary-full-v1",
          basisNotice: "基于已冻结的本地笔记快照生成。"
        },
        cachedUpdatedAt: "2026-08-04T13:46:00.000Z"
      };
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => undefined
        }
      });
      const syncStates = [
        {
          section: "shelf",
          status: "success",
          lastSuccessAt: String(nowSeconds),
          lastAttemptAt: String(nowSeconds)
        },
        {
          section: "notes",
          status: "success",
          lastSuccessAt: String(nowSeconds - 3_600),
          lastAttemptAt: String(nowSeconds - 3_600)
        },
        {
          section: "stats",
          status: "success",
          lastSuccessAt: String(nowSeconds - 7_200),
          lastAttemptAt: String(nowSeconds - 7_200)
        },
        {
          section: "discovery",
          status: "success",
          lastSuccessAt: String(nowSeconds - 10_800),
          lastAttemptAt: String(nowSeconds - 10_800)
        }
      ];
      const fullBookshelf = {
        snapshot: {
          entries: [
            {
              id: "book-deep-work",
              type: "book",
              title: "深度工作",
              author: "卡尔·纽波特",
              category: "效率",
              isTop: true,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(86_400)
            },
            {
              id: "book-three-body",
              type: "book",
              title: "三体",
              author: "刘慈欣",
              category: "科幻",
              isTop: false,
              isSecret: false,
              isFinished: true,
              lastReadAt: readableLastReadAt(172_800)
            },
            {
              id: "album-history",
              type: "album",
              title: "中国通史",
              author: "音频节目",
              category: "历史",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(259_200)
            },
            {
              id: "mp-collection",
              type: "mp",
              title: "文章收藏",
              category: "公众号",
              isTop: false,
              isSecret: true,
              lastReadAt: currentNowSeconds - 345_600
            },
            {
              id: "book-code-review",
              type: "book",
              title: "代码整洁之道",
              author: "Robert C. Martin",
              category: "计算机-编程设计",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(432_000)
            },
            {
              id: "book-money",
              type: "book",
              title: "小狗钱钱",
              author: "博多·舍费尔",
              category: "经济理财",
              isTop: false,
              isSecret: false,
              isFinished: true,
              lastReadAt: readableLastReadAt(475_200)
            },
            {
              id: "book-ai-primer",
              type: "book",
              title: "人工智能入门",
              author: "技术作者",
              category: "计算机-人工智能",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(518_400)
            },
            {
              id: "book-category-education",
              type: "book",
              title: "教育心理学",
              author: "教育作者",
              category: "教育",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(604_800)
            },
            {
              id: "book-category-design",
              type: "book",
              title: "设计入门",
              author: "设计作者",
              category: "设计",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(691_200)
            },
            {
              id: "book-category-art",
              type: "book",
              title: "艺术史",
              author: "艺术作者",
              category: "艺术",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(777_600)
            },
            {
              id: "book-category-law",
              type: "book",
              title: "法律常识",
              author: "法律作者",
              category: "法律",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(864_000)
            },
            {
              id: "book-category-health",
              type: "book",
              title: "健康管理",
              author: "健康作者",
              category: "健康",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(950_400)
            },
            {
              id: "book-category-travel",
              type: "book",
              title: "旅行笔记",
              author: "旅行作者",
              category: "旅行",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(1_036_800)
            },
            {
              id: "book-category-food",
              type: "book",
              title: "饮食文化",
              author: "饮食作者",
              category: "饮食",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(1_123_200)
            },
            {
              id: "book-category-philosophy",
              type: "book",
              title: "哲学导论",
              author: "哲学作者",
              category: "哲学",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(1_209_600)
            },
            {
              id: "book-category-science",
              type: "book",
              title: "科学通识",
              author: "科学作者",
              category: "科学",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(1_296_000)
            },
            {
              id: "book-category-society",
              type: "book",
              title: "社会观察",
              author: "社会作者",
              category: "社会",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(1_382_400)
            },
            {
              id: "book-category-language",
              type: "book",
              title: "语言学习",
              author: "语言作者",
              category: "语言",
              isTop: false,
              isSecret: false,
              isFinished: false,
              lastReadAt: readableLastReadAt(1_468_800)
            }
          ],
          summary: {
            totalVisibleEntries: 18,
            bookCount: 16,
            albumCount: 1,
            mpCount: 1,
            publicCount: 17,
            secretCount: 1
          }
        },
        syncState: syncStates[0]
      };
      const emptyBookshelf = {
        snapshot: {
          entries: [],
          summary: {
            totalVisibleEntries: 0,
            bookCount: 0,
            albumCount: 0,
            mpCount: 0,
            publicCount: 0,
            secretCount: 0
          }
        },
        syncState: syncStates[0]
      };
      let bookshelf = emptyData ? emptyBookshelf : fullBookshelf;
      const fullNotebookOverview = {
        books: [
          {
            bookId: "book-deep-work",
            title: "深度工作",
            author: "卡尔·纽波特",
            reviewCount: 1,
            noteCount: 2,
            bookmarkCount: 1,
            totalNoteCount: 4,
            readingProgress: 42,
            sort: nowSeconds
          },
          {
            bookId: "book-three-body",
            title: "三体",
            author: "刘慈欣",
            reviewCount: 3,
            noteCount: 5,
            bookmarkCount: 0,
            totalNoteCount: 8,
            readingProgress: 100,
            sort: nowSeconds - 100
          }
        ],
        summary: {
          totalBookCount: 2,
          totalNoteCount: 6
        },
        syncState: syncStates[1]
      };
      const emptyNotebookOverview = {
        books: [],
        summary: {
          totalBookCount: 0,
          totalNoteCount: 0
        },
        syncState: syncStates[1]
      };
      if (notebookLayoutFixture) {
        const sample = fullNotebookOverview.books[0];
        for (let index = 0; index < 8; index += 1) {
          fullNotebookOverview.books.push({
            ...sample,
            bookId: `layout-book-${index}`,
            title: `排版样书 ${index + 1}`,
            sort: nowSeconds - 200 - index
          });
        }
        fullNotebookOverview.summary.totalBookCount = fullNotebookOverview.books.length;
        fullNotebookOverview.summary.totalNoteCount += 8 * sample.totalNoteCount;
      }
      let notebookOverview = emptyData || emptyReviewSignals ? emptyNotebookOverview : fullNotebookOverview;
      const fullStats = {
        stats: {
          mode: "monthly",
          baseTime: nowSeconds,
          readDays: 12,
          totalReadTimeSeconds: 18_900,
          dayAverageReadTimeSeconds: 1_575,
          compare: 0.18,
          buckets: [
            { startTime: nowSeconds - 259_200, readTimeSeconds: 1_800 },
            { startTime: nowSeconds - 172_800, readTimeSeconds: 3_600 },
            { startTime: nowSeconds - 86_400, readTimeSeconds: 2_400 }
          ],
          longestItems: [
            {
              id: "book-deep-work",
              title: "深度工作",
              author: "卡尔·纽波特",
              type: "book",
              readTimeSeconds: 7_200,
              tags: ["效率", "专注"]
            },
            {
              id: "album-history",
              title: "中国通史",
              type: "album",
              readTimeSeconds: 6_120
            }
          ],
          categories: [
            {
              categoryId: "efficiency",
              title: "效率",
              parentTitle: "非虚构",
              readingTimeSeconds: 9_000,
              readingCount: 3
            },
            {
              categoryId: "sci-fi",
              title: "科幻",
              parentTitle: "文学",
              readingTimeSeconds: 5_400,
              readingCount: 2
            }
          ]
        },
        syncState: syncStates[2]
      };

      if (manyStatsItems) {
        fullStats.stats.longestItems = [
          ...fullStats.stats.longestItems,
          ...Array.from({ length: 30 }, (_, index) => {
            const authors = [
              "刘慈欣",
              "卡尔·纽波特",
              "毛姆",
              "张玮",
              "当年明月",
              "陈磊",
              "余华",
              "王小波",
              "彼得·德鲁克",
              "尤瓦尔·赫拉利",
              "村上春树",
              "东野圭吾",
              "罗翔",
              "李娟",
              "史蒂芬·平克",
              "阿西莫夫",
              "加西亚·马尔克斯",
              "茨威格",
              "樊登",
              "吴军",
              "马伯庸",
              "何帆",
              "严肃",
              "梁文道",
              "万维钢",
              "费孝通",
              "钱穆",
              "黄仁宇",
              "许倬云",
              "陈寅恪",
              "顾诚"
            ];
            const categories = ["科幻", "效率", "文学", "历史", "传记"];
            return {
              id: `long-stats-${index + 1}`,
              title: `长读样本 ${index + 1}`,
              author: authors[index % authors.length],
              type: "book",
              readTimeSeconds: 5_800 - index * 180,
              tags: [categories[index % categories.length]]
            };
          })
        ];
        fullStats.stats.categories = [
          ...fullStats.stats.categories,
          ...Array.from({ length: 18 }, (_, index) => ({
            categoryId: `stats-category-${index + 1}`,
            title: [
              "历史",
              "传记",
              "商业",
              "计算机",
              "心理",
              "社会",
              "艺术",
              "哲学",
              "科学",
              "旅行",
              "教育",
              "管理",
              "经济",
              "政治",
              "生活",
              "健康",
              "技术",
              "写作"
            ][index],
            parentTitle: index % 2 === 0 ? "非虚构" : "文学",
            readingTimeSeconds: 4_800 - index * 240,
            readingCount: index + 1
          }))
        ];
      }
      let stats = emptyData ? { stats: null, syncState: syncStates[2] } : fullStats;

      function readingStatsResponseFor(request = {}) {
        if (!stats.stats) {
          return stats;
        }

        const mode = request.mode || stats.stats.mode || "monthly";
        return {
          ...stats,
          stats: {
            ...stats.stats,
            mode,
            baseTime: mode === "overall" ? 0 : request.baseTime || stats.stats.baseTime
          }
        };
      }

      function bookDetail(bookId) {
        const isThreeBody = bookId === "book-three-body" || bookId === "three-body";
        const isDarkForest = bookId === "dark-forest";
        const isMoon = bookId === "rec-moon";
        const isCleanCode = bookId === "book-code-review";
        const isMoney = bookId === "book-money";
        const isLiuCixin = isThreeBody || isDarkForest;
        const detailChapters = longBookDetailChapters
          ? Array.from({ length: 55 }, (_, index) => {
              const chapterNumber = index + 1;
              return {
                bookId,
                chapterUid: chapterNumber,
                chapterIdx: chapterNumber,
                title: index === 0 ? "封面" : `第${chapterNumber}章 测试章节 ${chapterNumber}`,
                wordCount: 600 + index * 17,
                level: chapterNumber % 9 === 0 ? 2 : 1,
                paid: true
              };
            })
          : [
              {
                bookId,
                chapterUid: 1,
                chapterIdx: 1,
                title: "第一章 专注力",
                wordCount: 12_000,
                level: 1,
                paid: true
              },
              {
                bookId,
                chapterUid: 2,
                chapterIdx: 2,
                title: "第二章 深度习惯",
                wordCount: 14_000,
                level: 1,
                paid: true
              }
            ];
        return {
          detail: {
            bookId,
            title: isThreeBody
              ? "三体"
              : isDarkForest
                ? "黑暗森林"
                : isMoon
                ? "月亮与六便士"
                : isCleanCode
                  ? "代码整洁之道"
                  : isMoney
                    ? "小狗钱钱"
                    : "深度工作",
            author: isLiuCixin
              ? "刘慈欣"
              : isMoon
                ? "毛姆"
                : isCleanCode
                  ? "Robert C. Martin"
                  : isMoney
                    ? "博多·舍费尔"
                    : "卡尔·纽波特",
            translator: isLiuCixin || isCleanCode || isMoney ? undefined : "宋伟",
            intro: isThreeBody
              ? "一部关于文明、宇宙和选择的科幻小说。"
              : isDarkForest
                ? "三体系列第二部，继续展开文明博弈与宇宙社会学。"
              : isMoon
                ? "关于艺术、选择和人生代价的经典小说。"
              : isCleanCode
                ? "关于代码质量、命名和持续整理的工程实践。"
              : isMoney
                ? "关于金钱观、储蓄和目标管理的财商启蒙读物。"
                : "在碎片化世界中训练深度专注能力的方法论。",
            category: isLiuCixin ? "科幻" : isMoon ? "文学" : isCleanCode ? "计算机" : isMoney ? "经济理财" : "效率",
            publisher: isLiuCixin ? "重庆出版社" : "江西人民出版社",
            publishTime: "2024-01",
            isbn: "9780000000000",
            wordCount: isThreeBody ? 230_000 : isDarkForest ? 350_000 : 180_000,
            ratingPercent: isThreeBody ? 94 : isDarkForest ? 96 : 88,
            ratingCount: isThreeBody ? 120_000 : isDarkForest ? 99_000 : 36_000
          },
          progress: {
            bookId,
            chapterUid: longBookDetailChapters ? 34 : 2,
            chapterOffset: 120,
            progressPercent: isThreeBody || isMoney ? 100 : 42,
            updatedAt: nowSeconds - 86_400,
            recordReadingTimeSeconds: isThreeBody ? 18_000 : isMoney ? 3_600 : 7_200,
            finishTime: isThreeBody || isMoney ? nowSeconds - 172_800 : undefined,
            isStarted: true,
            isFinished: isThreeBody || isMoney
          },
          chapters: detailChapters,
          deepLink: `weread://reading?bId=${bookId}`
        };
      }

      function publicReviewsResponse(reviewListType, maxIdx, synckey) {
        const isLatest = reviewListType === 3;
        const isSecondPage = isLatest && maxIdx === 2 && synckey === 17;
        const reviews = isLatest
          ? isSecondPage
            ? [
                { reviewId: "review-latest-2", content: "最新点评二，重复项。", author: { name: "读者乙" } },
                { reviewId: "review-latest-3", content: "最新点评三，来自下一页。", author: { name: "读者丙" } }
              ]
            : [
                { reviewId: "review-latest-1", content: "最新点评一。", author: { name: "读者甲" } },
                { reviewId: "review-latest-2", content: "最新点评二。", author: { name: "读者乙" } }
              ]
          : [
              { reviewId: "review-all-1", content: "全部点评一。", author: { name: "读者甲" } },
              { reviewId: "review-all-2", content: "全部点评二。", author: { name: "读者乙" } }
            ];
        return {
          result: {
            bookId: "book-deep-work",
            reviewListType,
            totalCount: 3,
            hasMore: isLatest && !isSecondPage,
            has5Star: true,
            has1Star: true,
            hasRecent: true,
            nextMaxIdx: isLatest ? 2 : undefined,
            synckey: isLatest ? 17 : undefined,
            reviews
          }
        };
      }

      function searchResponse() {
        return {
          result: {
            sid: "sid-e2e",
            scope: 0,
            hasMore: false,
            nextMaxIdx: 2,
            groups: [
              {
                title: "电子书",
                scope: 10,
                scopeCount: 2,
                currentCount: 2,
                books: [
                  {
                    bookId: "three-body",
                    title: "三体",
                    author: "刘慈欣",
                    intro: "文化大革命如火如荼进行的同时，军方探寻外星文明。",
                    category: "科幻",
                    ratingPercent: 94,
                    ratingCount: 120_000,
                    ratingTitle: "神作",
                    readingCount: 880_000,
                    searchIdx: 1
                  },
                  {
                    bookId: "dark-forest",
                    title: "黑暗森林",
                    author: "刘慈欣",
                    intro: "三体系列第二部。",
                    category: "科幻",
                    ratingPercent: 96,
                    ratingCount: 99_000,
                    readingCount: 760_000,
                    searchIdx: 2
                  }
                ]
              }
            ]
          },
          syncState: syncStates[3]
        };
      }

      const recommendations = {
        result: {
          books: [
            {
              bookId: "rec-moon",
              title: "月亮与六便士",
              author: "毛姆",
              category: "文学",
              ratingPercent: 89,
              ratingCount: 48_000,
              readingCount: 320_000,
              reason: "你常读文学和思考类作品"
            }
          ],
          hasMore: false,
          nextMaxIdx: 1
        },
        syncState: syncStates[3]
      };

      const similar = {
        result: {
          sessionId: "similar-session",
          books: [
            {
              bookId: "ball-lightning",
              title: "球状闪电",
              author: "刘慈欣",
              category: "科幻",
              ratingPercent: 90,
              ratingCount: 44_000,
              readingCount: 300_000,
              reason: "同作者科幻作品"
            }
          ],
          hasMore: false,
          nextMaxIdx: 1
        },
        syncState: syncStates[3]
      };
      const extraCandidateStates = manyCandidateBooks
        ? Array.from({ length: 9 }, (_, index) => {
            const order = index + 2;
            return [
              `candidate-extra-${order}`,
              {
                itemId: `candidate-extra-${order}`,
                itemType: "candidate",
                status: "toRead",
                title: order === 9 ? "追风筝的人" : `候选书 ${order}`,
                author: order === 9 ? "卡勒德·胡赛尼" : `作者 ${order}`,
                category: "本地候选",
                note: "扩展候选池",
                createdAt: String(nowSeconds - 500 + order),
                updatedAt: String(nowSeconds - 250 + order)
              }
            ];
          })
        : [];
      const readingItemStates = new Map(
        emptyData
          ? []
          : [
              ...(emptyReviewSignals
                ? []
                : [
                    [
                      "book-code-review",
                      {
                        itemId: "book-code-review",
                        itemType: "book",
                        status: "reviewing",
                        title: "代码整洁之道",
                        author: "Robert C. Martin",
                        category: "计算机",
                        note: "需要整理原则",
                        createdAt: String(nowSeconds - 600),
                        updatedAt: String(nowSeconds - 300)
                      }
                    ]
                  ]),
              ...(duplicateDashboardActions
                ? [
                    [
                      "book-deep-work",
                      {
                        itemId: "book-deep-work",
                        itemType: "book",
                        status: "reviewing",
                        title: "深度工作",
                        author: "卡尔·纽波特",
                        category: "效率",
                        note: "最近阅读同时待整理",
                        createdAt: String(nowSeconds - 550),
                        updatedAt: String(nowSeconds - 200)
                      }
                    ]
                  ]
                : []),
              ...(emptyCandidateStates
                ? []
                : [
                    [
                      "rec-moon",
                      {
                        itemId: "rec-moon",
                        itemType: "candidate",
                        status: "toRead",
                        title: "月亮与六便士",
                        author: "毛姆",
                        category: "文学",
                        note: "发现页保存的本地候选",
                        createdAt: String(nowSeconds - 500),
                        updatedAt: String(nowSeconds - 250)
                      }
                    ]
                  ]),
              ...(t7SelectorStates
                ? [
                    [
                      "album-history",
                      {
                        itemId: "album-history",
                        itemType: "album",
                        status: "organized",
                        itemKind: "album",
                        isCandidate: true,
                        candidateSource: "light",
                        lifeStatus: "reading",
                        organizeStatus: "to_organize",
                        title: "中国通史",
                        author: "音频节目",
                        category: "历史",
                        note: "来自 AI 阅读助手推荐：旧字段不应覆盖结构化来源。",
                        createdAt: String(nowSeconds - 450),
                        updatedAt: String(nowSeconds - 100)
                      }
                    ],
                    [
                      "book-deep-work",
                      {
                        itemId: "book-deep-work",
                        itemType: "book",
                        status: "reviewing",
                        itemKind: "book",
                        isCandidate: false,
                        lifeStatus: "reading",
                        organizeStatus: "none",
                        title: "深度工作",
                        author: "卡尔·纽波特",
                        category: "效率",
                        createdAt: String(nowSeconds - 700),
                        updatedAt: String(nowSeconds - 90)
                      }
                    ]
                  ]
                : []),
              ...extraCandidateStates
            ]
      );

      const notionProperties = [
        { id: "title-property-id", name: "名称", type: "title" },
        { id: "author-property-id", name: "作者", type: "rich_text" },
        { id: "book-id-property-id", name: "Book ID", type: "rich_text" },
        { id: "cover-property-id", name: "封面", type: "files" },
        { id: "reading-status-property-id", name: "阅读状态", type: "status" },
        { id: "progress-property-id", name: "进度", type: "number" },
        { id: "tags-property-id", name: "标签", type: "multi_select" },
        { id: "weread-url-property-id", name: "微信读书", type: "url" },
        { id: "irrelevant-date-property-id", name: "无关日期", type: "date" }
      ];
      const notionSuggestedMappings = [
        {
          logicalField: "title",
          propertyId: "title-property-id",
          propertyNameSnapshot: "名称",
          propertyType: "title",
          enabled: true
        },
        {
          logicalField: "author",
          propertyId: "author-property-id",
          propertyNameSnapshot: "作者",
          propertyType: "rich_text",
          enabled: true
        },
        {
          logicalField: "bookId",
          propertyId: "book-id-property-id",
          propertyNameSnapshot: "Book ID",
          propertyType: "rich_text",
          enabled: true
        },
        {
          logicalField: "cover",
          propertyId: "cover-property-id",
          propertyNameSnapshot: "封面",
          propertyType: "files",
          enabled: true
        },
        {
          logicalField: "readingStatus",
          propertyId: "reading-status-property-id",
          propertyNameSnapshot: "阅读状态",
          propertyType: "status",
          enabled: true
        },
        {
          logicalField: "progress",
          propertyId: "progress-property-id",
          propertyNameSnapshot: "进度",
          propertyType: "number",
          enabled: true
        },
        {
          logicalField: "tags",
          propertyId: "tags-property-id",
          propertyNameSnapshot: "标签",
          propertyType: "multi_select",
          enabled: true
        },
        {
          logicalField: "wereadUrl",
          propertyId: "weread-url-property-id",
          propertyNameSnapshot: "微信读书",
          propertyType: "url",
          enabled: true
        }
      ];
      const notionAnalysis = {
        compatibility: "full",
        databaseId: "01234567-89ab-cdef-0123-456789abcdef",
        databaseName: "阅读成果测试库",
        databaseUrl: "https://www.notion.so/0123456789abcdef0123456789abcdef",
        titleProperty: notionProperties[0],
        properties: notionProperties,
        suggestedMappings: notionSuggestedMappings,
        issues: [],
        schemaCheckedAt: String(nowSeconds),
        schemaFingerprint: "notion-schema-e2e"
      };
      const readyNotionViews = [
        { key: "recent", name: "最近导入", type: "table", status: "updated", viewId: "view-recent" },
        { key: "notes", name: "书籍笔记", type: "table", status: "created", viewId: "view-notes" },
        { key: "reviewQueue", name: "待复盘", type: "table", status: "created", viewId: "view-review-queue" },
        { key: "reviews", name: "复盘与报告", type: "table", status: "created", viewId: "view-reviews" }
      ];
      const partialNotionViews = [
        readyNotionViews[0],
        readyNotionViews[1],
        {
          key: "reviewQueue",
          name: "待复盘",
          type: "table",
          status: "conflict",
          warning: "发现同名自定义视图，已保留远端现状。"
        },
        {
          key: "reviews",
          name: "复盘与报告",
          type: "table",
          status: "failed",
          warning: "Notion 服务暂时不可用，请稍后重试。"
        }
      ];
      let notionProvisioning = notionProvisioningMode === "recoveryRequired"
        ? {
            provisioningId: "provisioning-recovery-e2e",
            phase: "databaseCreated",
            status: "recoveryRequired",
            databaseId: notionAnalysis.databaseId,
            url: notionAnalysis.databaseUrl,
            title: "阅读成果库",
            viewInitialization: "notStarted",
            warnings: [],
            lastError: {
              step: "saveConnection",
              code: "notion_schema_unavailable",
              message: "读取数据库字段失败，请继续初始化。",
              retryable: true,
              resultUnknown: false
            }
          }
        : notionProvisioningMode === "unknown"
          ? {
              provisioningId: "provisioning-unknown-e2e",
              phase: "databaseCreateUnknown",
              status: "unknown",
              title: "阅读成果库",
              viewInitialization: "notStarted",
              warnings: [],
              lastError: {
                step: "createDatabase",
                code: "notion_request_timeout",
                message: "创建请求超时，结果未知。",
                retryable: false,
                resultUnknown: true
              }
            }
          : notionProvisioningMode === "partial"
            ? {
                provisioningId: "provisioning-partial-e2e",
                phase: "partial",
                status: "partial",
                databaseId: notionAnalysis.databaseId,
                dataSourceId: "data-source-e2e",
                url: notionAnalysis.databaseUrl,
                title: "阅读成果库",
                viewInitialization: "partial",
                views: partialNotionViews,
                warnings: ["部分推荐视图尚未初始化。"],
                lastError: {
                  step: "initializeViews",
                  code: "notion_view_initialization_partial",
                  message: "部分推荐视图尚未初始化。",
                  retryable: true,
                  resultUnknown: false
                }
              }
            : null;
      let notionCoverBackfillCanceled = false;
      let settingsState = {
        credential,
        syncStates,
        localData: {
          dataDir: "C:/Users/RHZ/AppData/Roaming/wxreadmaster",
          defaultDataDir: "C:/Users/RHZ/AppData/Roaming/wxreadmaster",
          databasePath: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/app.db",
          databaseSizeBytes: 48_128,
          cacheRowCount: 24,
          isCustomDataDir: false,
          lastDataOperationError: "迁移失败：目标目录不可写",
          tableCounts: [
            { table: "shelf_entries", rowCount: 4 },
            { table: "book_details", rowCount: 2 },
            { table: "notebook_books", rowCount: 2 },
            { table: "reading_stats", rowCount: 1 },
            { table: "ai_outputs", rowCount: 3 },
            { table: "reading_item_states", rowCount: readingItemStates.size },
            { table: "raw_cache", rowCount: 15 }
          ]
        },
        exportData: {
          exportDir: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports",
          defaultExportDir: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports",
          isCustomExportDir: false
        },
        integrationData: {
          obsidian: {
            hasConfiguredVault: true,
            vaultDir: "D:/ReadingVault",
            attachmentMode: "siblingAssets",
            openAfterExport: false
          },
          notion: {
            credential: { hasCredential: true, lastValidatedAt: String(nowSeconds) },
            coverMode: "pageCover",
            parentId: notionAnalysis.databaseId,
            parentType: "database",
            databaseConnection: {
              databaseId: notionAnalysis.databaseId,
              databaseName: notionAnalysis.databaseName,
              databaseUrl: notionAnalysis.databaseUrl,
              titlePropertyId: "title-property-id",
              titlePropertyNameSnapshot: "名称",
              mappings: notionSuggestedMappings,
              schemaCheckedAt: String(nowSeconds),
              schemaFingerprint: notionAnalysis.schemaFingerprint
            }
          },
          ...(hasImaCredential
            ? {
                ima: {
                  credential: imaCredential,
                  noteFolderId: "ima-notes-e2e",
                  knowledgeBaseId: "ima-knowledge-base-e2e",
                  publishToKnowledgeBase: true,
                  assetRoutes: {},
                  adapterVersion: "ima-e2e-v1",
                  checkedAdapterVersion: "ima-e2e-v1",
                  latestVersion: "ima-e2e-v1",
                  compatibilityStatus: "compatible",
                  canAttemptWrite: true,
                  isWriteCompatible: true
                }
              }
            : {})
        },
        network: {
          isCustomWereadProxy: false
        },
        appVersion: "0.1.0",
        supportsNativeUpdater: false
      };

      function bulkPreflight(selectedBookIds?: string[], excludeWithoutExportableNotes = true) {
        const selected = Array.isArray(selectedBookIds) && selectedBookIds.length > 0
          ? new Set(selectedBookIds)
          : undefined;
        const baseItems = [
          {
            bookId: "book-deep-work",
            title: "深度工作",
            author: "卡尔·纽波特",
            totalNoteCount: 3,
            cachedExportableCount: 2,
            hasCachedNotes: true,
            hasCachedAiReview: true,
            status: "ready",
            reason: "本地已缓存可导出的划线或想法。"
          },
          {
            bookId: "book-three-body",
            title: "三体",
            author: "刘慈欣",
            totalNoteCount: 5,
            cachedExportableCount: 0,
            hasCachedNotes: false,
            hasCachedAiReview: false,
            status: "needsSync",
            reason: "需要同步/读取后才能导出。"
          },
          {
            bookId: "book-bookmark-only",
            title: "只有书签的书",
            author: "书签作者",
            totalNoteCount: 4,
            cachedExportableCount: 0,
            hasCachedNotes: false,
            hasCachedAiReview: false,
            status: "noContent",
            reason: "本地笔记概览显示无可导出内容。"
          }
        ];
        const extraItems = longBulkExportList
          ? Array.from({ length: 28 }, (_, index) => ({
              bookId: `book-bulk-${index + 1}`,
              title: `批量导出测试书 ${index + 1}`,
              author: `测试作者 ${index + 1}`,
              totalNoteCount: index + 1,
              cachedExportableCount: index % 3 === 0 ? 0 : 1,
              hasCachedNotes: index % 3 !== 0,
              hasCachedAiReview: index % 5 === 0,
              status: index % 3 === 0 ? "needsSync" : "ready",
              reason: index % 3 === 0 ? "需要同步/读取后才能导出。" : "本地已缓存可导出的划线或想法。"
            }))
          : [];
        const items = [...baseItems, ...extraItems]
          .filter((item) => !excludeWithoutExportableNotes || item.bookId !== "book-bookmark-only")
          .filter((item) => !selected || selected.has(item.bookId));

        return {
          totalBooks: items.length,
          readyCount: items.filter((item) => item.status === "ready").length,
          needsSyncCount: items.filter((item) => item.status === "needsSync").length,
          noContentCount: 0,
          cachedAiReviewCount: items.filter((item) => item.hasCachedAiReview).length,
          items
        };
      }

      let hasReturnedBulkExportFailure = false;
      let hasReturnedBulkExportCommandFailure = false;

      function bulkExportResponse(request = {}) {
        const strategy = request.strategy || "localCachedOnly";
        const selectedIds = Array.isArray(request.selectedBookIds) ? request.selectedBookIds : undefined;
        const preflight = bulkPreflight(selectedIds, request.excludeWithoutExportableNotes !== false);
        const items = preflight.items.map((item) => {
          if (item.status === "ready") {
            return {
              bookId: item.bookId,
              title: item.title,
              status: "exported",
              notesFile: "notes/deep-work-1725955200.md",
              aiReviewFile: "reviews/deep-work-ai-summary-1725955200.md",
              reason: "已导出本地笔记 Markdown。"
            };
          }

          if (strategy === "syncMissingNotes") {
            if (
              bulkExportFailure &&
              item.bookId === "book-three-body" &&
              !hasReturnedBulkExportFailure
            ) {
              return {
                bookId: item.bookId,
                title: item.title,
                status: "failed",
                reason: "微信读书接口暂时无法连接，请稍后重试。"
              };
            }

            return {
              bookId: item.bookId,
              title: item.title,
              status: "exported",
              notesFile: "notes/three-body-1725955200.md",
              reason: "已同步缺失笔记并导出 Markdown。"
            };
          }

          return {
            bookId: item.bookId,
            title: item.title,
            status: "skipped",
            reason: item.reason
          };
        });

        if (bulkExportFailure && strategy === "syncMissingNotes") {
          hasReturnedBulkExportFailure = true;
        }

        return {
          exportId: "wxreadmaster-bulk-export-1725955200",
          path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/wxreadmaster-bulk-export-1725955200",
          exportedAt: String(nowSeconds),
          files: [
            "notes/deep-work-1725955200.md",
            ...(strategy === "syncMissingNotes" ? ["notes/three-body-1725955200.md"] : []),
            "reviews/deep-work-ai-summary-1725955200.md",
            "index.md",
            "export-report.md"
          ],
          report: {
            exportedAt: String(nowSeconds),
            strategy,
            concurrency: Math.min(3, Math.max(1, Number(request.concurrency || 2))),
            items
          }
        };
      }

      function bookDecisionResponse(args = {}, source = "generated") {
        const candidates = args.candidates || [];
        return {
          scopeId: "candidates:e2e",
          promptVersion: "book-decision-v2",
          inputHash: "e2e-book-decision-hash",
          providerModel: aiState.provider.model,
          source,
          decision: {
            decisionOverview: "推荐下一本先读《月亮与六便士》，因为它能承接当前候选池里的文学主题，投入也比继续扩展新书更可控。",
            topCandidates: [
              {
                bookId: "rec-moon",
                title: "月亮与六便士",
                author: "毛姆",
                rank: 1,
                whyNow: "当前候选池已经有文学主题，先读它可以形成关于选择代价的复盘。",
                tradeoff: "取舍理由：暂缓《三体》，避免同时推进两条长篇阅读线。",
                estimatedEffort: "3 个 45 分钟阅读时段",
                prerequisiteAction: "先打开详情确认是否继续读。",
                reviewTrigger: "读完第一章后写 3 条关于选择代价的问题。",
                basis: "来自本地候选和已生成结构化信号。"
              }
            ],
            deferredCandidates: [
              {
                bookId: "three-body",
                title: "三体",
                reason: "暂缓到文学主题完成后，避免长篇阅读线互相抢占时间。"
              }
            ],
            nextActions: internalBookDecisionActions
              ? ["openDetails", "scheduleReadingBlock", "postReadReview"]
              : ["今天打开《月亮与六便士》详情并确认是否开始。", "读完第一章后写 3 条选择代价问题。"],
            sourceStats: {
              candidateCount: Math.max(1, candidates.length),
              summaryCount: 1,
              statsSignalCount: 1,
              localStatusCount: Math.max(1, candidates.length)
            },
            referenceFactors: args.referenceFactors || [],
            recentReadingWindowDays: args.recentReadingWindowDays,
            generatedAt: String(nowSeconds),
            promptVersion: "book-decision-v2",
            basisNotice:
              "基于本地候选、已生成复盘和结构化统计信号生成，不代表微信读书远端推荐，也不会写回微信读书。"
          },
          cachedUpdatedAt: String(nowSeconds)
        };
      }

      function bookReviewSummaryList() {
        const baseItems = [
          {
            bookId: "book-deep-work",
            title: "深度工作",
            author: "卡尔·纽波特",
            overview: "这本书的笔记集中在深度专注、减少干扰和把原则落到日常复盘。",
            cachedUpdatedAt: String(nowSeconds - 60),
            providerModel: aiState.provider.model,
            feedbackCount: 1
          }
        ];

        if (!manyBookReviewSummaries) {
          return baseItems;
        }

        return [
          ...baseItems,
          ...Array.from({ length: 17 }, (_, index) => {
            const order = index + 2;
            return {
              bookId: `book-review-sample-${order}`,
              title: `复盘样本 ${order}`,
              author: `作者 ${order}`,
              overview: `用于验证书籍复盘导出弹窗在多条缓存记录下的滚动、搜索和选择行为，当前样本序号 ${order}。`,
              cachedUpdatedAt: String(nowSeconds - 60 - order * 90),
              providerModel: order % 2 === 0 ? aiState.provider.model : "gpt-4.1-mini",
              feedbackCount: order % 3 === 0 ? 2 : 0
            };
          })
        ];
      }

      function aiAssetSummariesResponse() {
        return [
          {
            bookId: "book-deep-work",
            title: "深度工作",
            author: "卡尔·纽波特",
            cover: null,
            progress: 42,
            readingStage: "deepening",
            readingStageLabel: "深入",
            localStatus: "reading",
            hasSingleGuide: true,
            crossRouteCount: 1,
            hasBookReview: true,
            refreshState: "suggested",
            refreshReason: "stage_changed",
            updatedAt: String(nowSeconds - 120)
          }
        ];
      }

      function aiAssetDetailResponse(bookId) {
        if (bookId !== "book-deep-work") {
          return null;
        }

        return {
          bookId: "book-deep-work",
          title: "深度工作",
          author: "卡尔·纽波特",
          cover: null,
          progress: 42,
          readingStage: "deepening",
          readingStageLabel: "深入",
          localStatus: "reading",
          currentGuide: {
            feature: "reading-route",
            scopeId: "book:book-deep-work",
            inputHash: "route-single-hash",
            promptVersion: "reading-route-v2",
            generatedAt: String(nowSeconds - 600),
            updatedAt: String(nowSeconds - 300),
            source: "cache",
            title: "《深度工作》本书阅读指南",
            providerModel: aiState.provider.model
          },
          mainCrossRoutes: [
            {
              feature: "reading-route",
              scopeId: "book:book-deep-work:candidates:moon-and-principles",
              inputHash: "route-main-cross-hash",
              promptVersion: "reading-route-v2",
              generatedAt: String(nowSeconds - 540),
              updatedAt: String(nowSeconds - 240),
              source: "generated",
              title: "深度工作 -> 月亮与六便士 -> 原则",
              providerModel: aiState.provider.model
            }
          ],
          participantCrossRoutes: [
            {
              feature: "reading-route",
              scopeId: "book:book-atomic-habits:candidates:deep-work",
              inputHash: "route-participant-hash",
              promptVersion: "reading-route-v2",
              generatedAt: String(nowSeconds - 500),
              updatedAt: String(nowSeconds - 200),
              source: "cache",
              title: "掌控习惯 -> 深度工作",
              providerModel: aiState.provider.model
            }
          ],
          currentBookReview: {
            feature: "book-review",
            scopeId: "book-deep-work",
            inputHash: "book-review-hash",
            promptVersion: "book-notes-summary-v3",
            generatedAt: String(nowSeconds - 720),
            updatedAt: String(nowSeconds - 180),
            source: "cache",
            title: "《深度工作》书籍复盘",
            providerModel: aiState.provider.model
          }
        };
      }

      function aiAssetVersionDetailResponse(args) {
        if (args.feature === "book-review") {
          return {
            feature: "book-review",
            scopeId: "book-deep-work",
            inputHash: "book-review-hash",
            promptVersion: "book-notes-summary-v3",
            generatedAt: String(nowSeconds - 720),
            updatedAt: String(nowSeconds - 180),
            source: "cache",
            title: "《深度工作》书籍复盘",
            providerModel: aiState.provider.model,
            readingStage: "deepening",
            readingStageLabel: "深入",
            progress: 42,
            refreshReason: "notes_changed",
            basisNotice: "基于本地笔记缓存生成，不代表整本书全文内容。",
            sourceStats: {},
            bookSummary: {
              overview: "这本书的笔记集中在深度专注、减少干扰和把原则落到日常复盘。",
              keyIdeas: ["深度工作需要长时间无干扰投入"],
              myFocus: ["关注每日复盘和可执行习惯"],
              actionItems: ["为阅读和工作分别保留固定深度时段"],
              themeTags: ["专注", "复盘"],
              representativeQuotes: [
                {
                  quote: "真正有价值的成果，来自长时间无干扰的专注。",
                  reason: "直接体现本书笔记的核心关注点。",
                  chapter: "第一章 专注力",
                  noteType: "划线"
                }
              ],
              reflectionQuestions: ["我每天是否保留了不被打断的深度时段？"],
              feedbackOutcomeSummary: {
                summary: "上次反馈已确认固定深度时段有价值，本次保留为可执行行动。",
                appliedChanges: ["保留深度时段行动", "减少泛化复盘建议"]
              },
              sourceStats: {
                highlightCount: 1,
                thoughtCount: 1,
                bookmarkCount: 1,
                chapterCount: 1,
                includedHighlightCount: 1,
                includedThoughtCount: 1
              },
              generatedAt: String(nowSeconds - 720),
              promptVersion: "book-notes-summary-v3",
              basisNotice: "基于本地笔记缓存生成，不代表整本书全文内容。"
            }
          };
        }

        const isCrossRoute = String(args.scopeId || "").includes("candidates");

        return {
          feature: "reading-route",
          scopeId: args.scopeId || "book:book-deep-work",
          inputHash: args.inputHash || "route-single-hash",
          promptVersion: "reading-route-v2",
          generatedAt: String(nowSeconds - 600),
          updatedAt: String(nowSeconds - 300),
          source: "cache",
          title: "《深度工作》本书阅读指南",
          providerModel: aiState.provider.model,
          readingStage: "deepening",
          readingStageLabel: "深入",
          progress: 42,
          refreshReason: "stage_changed",
          basisNotice: "基于本地缓存、已生成复盘和用户选择的候选书生成。",
          sourceStats: {},
          readingRoute: {
            routeOverview: isCrossRoute
              ? "先用《深度工作》稳定方法论，再用《月亮与六便士》拓展长期投入主题。"
              : "先围绕《深度工作》完成关键阅读，再整理一份可执行的本书复盘。",
            books: [
              {
                bookId: "book-deep-work",
                title: "深度工作",
                author: "卡尔·纽波特",
                order: 1,
                role: "当前书",
                readingPurpose: "把深度工作方法读完并转成个人执行规则。",
                estimatedEffort: "2 个 45 分钟阅读时段",
                localStatus: "reading",
                basis: "当前进度 42%，优先完成核心方法阅读。"
              },
              ...(isCrossRoute
                ? [
                    {
                      bookId: "rec-moon",
                      title: "月亮与六便士",
                      author: "毛姆",
                      order: 2,
                      role: "主题拓展",
                      readingPurpose: "观察个人选择、创造与代价之间的关系。",
                      estimatedEffort: "3 个普通阅读时段",
                      localStatus: "toRead",
                      basis: "来自用户显式保存的本地候选。"
                    }
                  ]
                : [])
            ],
            dependencies: isCrossRoute
              ? [
                  {
                    fromBookId: "book-deep-work",
                    toBookId: "rec-moon",
                    reason: "先建立稳定阅读节奏，再进入需要持续思考的文学主题。"
                  }
                ]
              : [],
            reviewCheckpoints: [
              {
                timing: "读完第 3 章后",
                question: "哪些方法可以立刻纳入自己的工作节奏？",
                suggestedOutput: "写 3 条本书行动清单。"
              }
            ],
            nextActions: ["今天安排 45 分钟读完第 2 章，并标出 3 条可以直接实践的专注规则。"],
            sourceStats: {
              currentBookCount: 1,
              candidateCount: isCrossRoute ? 1 : 0,
              summaryCount: 1,
              statsSignalCount: 1,
              localStatusCount: 1
            },
            generatedAt: String(nowSeconds - 600),
            promptVersion: "reading-route-v2",
            basisNotice: "基于本地缓存、已生成复盘和用户选择的候选书生成。"
          }
        };
      }

      function aiAssetVersionHistoryResponse(args) {
        const current = aiAssetVersionDetailResponse(args);
        return [
          {
            feature: current.feature,
            scopeId: current.scopeId,
            inputHash: current.inputHash,
            promptVersion: current.promptVersion,
            generatedAt: current.generatedAt,
            updatedAt: current.updatedAt,
            source: current.source,
            title: current.title,
            providerModel: current.providerModel,
            readingStage: current.readingStage,
            readingStageLabel: current.readingStageLabel,
            progress: current.progress,
            refreshReason: current.refreshReason,
            isCurrent: true
          }
        ];
      }

      window.__e2eInvokeCounts = {};
      window.__e2eInvokeArgs = {};
      window.__e2eTauriCallbacks = new Map();
      window.__e2eTauriEventListeners = new Map();
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: (event, id) => {
          const listeners = window.__e2eTauriEventListeners.get(event) || [];
          window.__e2eTauriEventListeners.set(
            event,
            listeners.filter((listenerId) => listenerId !== id)
          );
          window.__e2eTauriCallbacks.delete(id);
        }
      };
      window.__e2eEmitTauriEvent = (event, payload) => {
        const listeners = window.__e2eTauriEventListeners.get(event) || [];
        for (const listenerId of listeners) {
          const callback = window.__e2eTauriCallbacks.get(listenerId);
          callback?.({ event, id: listenerId, payload });
        }
      };
      window.__TAURI_INTERNALS__ = {
        transformCallback: (callback, once = false) => {
          const id = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
          window.__e2eTauriCallbacks.set(id, (event) => {
            if (once) {
              window.__e2eTauriCallbacks.delete(id);
            }
            callback?.(event);
          });
          return id;
        },
        unregisterCallback: (id) => {
          window.__e2eTauriCallbacks.delete(id);
        },
        invoke: async (cmd, args = {}) => {
          window.__e2eInvokeCounts[cmd] = (window.__e2eInvokeCounts[cmd] || 0) + 1;
          window.__e2eInvokeArgs[cmd] = args;
          switch (cmd) {
            case "plugin:event|listen": {
              const listeners = window.__e2eTauriEventListeners.get(args.event) || [];
              window.__e2eTauriEventListeners.set(args.event, [...listeners, args.handler]);
              return args.handler;
            }
            case "plugin:event|unlisten": {
              window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener(args.event, args.eventId);
              return null;
            }
            case "get_credential_status":
              return credential;
            case "validate_credential":
              return {
                isValid: typeof args.apiKey === "string" && args.apiKey.startsWith("sk-"),
                checkedAt: String(nowSeconds),
                message: "E2E mock validation"
              };
            case "save_credential":
              return { hasCredential: true, lastValidatedAt: String(nowSeconds) };
            case "remove_credential":
              return { hasCredential: false };
            case "get_ai_settings_state":
              return aiState;
            case "validate_ai_credential":
              return {
                isValid: typeof args.apiKey === "string" && args.apiKey.startsWith("sk-"),
                checkedAt: String(nowSeconds),
                message: "E2E mock AI validation"
              };
            case "save_ai_credential":
            case "save_ai_settings":
              if (args.apiKey) {
                aiState = {
                  credential: { hasCredential: true, lastValidatedAt: String(nowSeconds) },
                  provider: {
                    baseUrl: args.baseUrl || "https://api.openai.com/v1",
                    model: args.model || "gpt-4o-mini"
                  }
                };
              } else {
                aiState = {
                  ...aiState,
                  provider: {
                    baseUrl: args.baseUrl || aiState.provider.baseUrl,
                    model: args.model || aiState.provider.model
                  }
                };
              }
              return aiState;
            case "test_ai_connection":
              return {
                isValid: Boolean(args.apiKey || aiState.credential.hasCredential),
                checkedAt: String(nowSeconds),
                message: Boolean(args.apiKey || aiState.credential.hasCredential)
                  ? "AI Provider 连通性测试通过。"
                  : "还没有保存 AI API Key，也没有输入新的 AI API Key。"
              };
            case "get_embedding_settings_state":
              return embeddingState;
            case "save_embedding_settings": {
              const request = args.request || {};
              embeddingState = {
                credential: {
                  hasCredential: Boolean(request.apiKey || embeddingState.credential.hasCredential)
                },
                provider: {
                  baseUrl: request.baseUrl || embeddingState.provider.baseUrl,
                  model: request.model || embeddingState.provider.model,
                  providerLabel: request.providerLabel || embeddingState.provider.providerLabel,
                  batchSize: request.batchSize || embeddingState.provider.batchSize,
                  remoteNoteEmbeddingEnabled: Boolean(request.remoteNoteEmbeddingEnabled),
                  ...(request.consentConfirmedAt
                    ? { consentConfirmedAt: request.consentConfirmedAt }
                    : {})
                }
              };
              return embeddingState;
            }
            case "test_embedding_connection":
              return {
                isValid: Boolean(args.apiKey || embeddingState.credential.hasCredential),
                model: args.settings?.model || embeddingState.provider.model,
                dimensions: 1536,
                checkedAt: "2026-08-06T00:09:00.000Z",
                message: "Embedding Provider 连通性测试通过，模型维度为 1536。"
              };
            case "remove_embedding_credential":
              embeddingState = {
                ...embeddingState,
                credential: { hasCredential: false }
              };
              return embeddingState;
            case "get_embedding_index_state":
              return embeddingIndexState;
            case "get_note_sync_coverage":
              if (noteSyncCoverageMode === "fail") {
                throw new Error("覆盖摘要读取失败");
              }
              return {
                ...noteSyncCoverage,
                scope: args.scope === "book" ? `book:${args.bookId || "book-deep-work"}` : args.scope || "library"
              };
            case "start_note_sync":
              noteSyncPollCount = 0;
              noteSyncCancelRequested = false;
              return {
                created: true,
                job: buildNoteSyncJob("queued")
              };
            case "get_note_sync_job": {
              noteSyncPollCount += 1;
              const status = noteSyncCancelRequested
                ? noteSyncPollCount > 2 ? "cancelled" : "cancel_requested"
                : noteSyncMode === "completed" && noteSyncPollCount > 1
                  ? "completed"
                  : "running";
              return {
                job: buildNoteSyncJob(status),
                books: buildNoteSyncBooks(status)
              };
            }
            case "cancel_note_sync":
              noteSyncCancelRequested = true;
              return {
                accepted: true,
                jobId: "note-sync-e2e",
                status: "cancel_requested"
              };
            case "search_reading_assistant_notes": {
              const request = args.request || {};
              const afterSync = request.syncIntent === "syncBeforeSearch";
              return {
                scope: "library",
                searchedBookCount: 2,
                queryText: request.query || "专注",
                mode: "lexical",
                coverage: "exhaustiveMatch",
                availableItemCount: afterSync ? 4 : 1,
                matchedItemCount: afterSync ? 2 : 1,
                matchedCountMeaning: "exactLexicalMatches",
                includedItemCount: afterSync ? 2 : 1,
                truncated: false,
                hasMore: false,
                noteTypes: ["highlight"],
                syncCoverage: afterSync ? "complete" : "partial",
                coverageRevision: afterSync ? "notes-e2e-2" : "cov-e2e-library",
                searchCorpusRevision: afterSync ? "notes-e2e-2" : "corpus-e2e-1",
                lastSyncAt: afterSync ? "2026-09-06T00:01:00.000Z" : "2026-09-05T00:01:00.000Z",
                items: afterSync
                  ? [
                      {
                        documentId: "note-synced-1",
                        sourceId: "highlight-synced-1",
                        bookId: "book-deep-work",
                        bookTitle: "深度工作",
                        noteType: "highlight",
                        chapterTitle: "第一章",
                        text: "同步后的笔记内容",
                        createdAt: nowSeconds
                      },
                      {
                        documentId: "note-synced-2",
                        sourceId: "highlight-synced-2",
                        bookId: "book-clean-code",
                        bookTitle: "代码整洁之道",
                        noteType: "highlight",
                        chapterTitle: "第二章",
                        text: "同步后的另一条笔记内容",
                        createdAt: nowSeconds
                      }
                    ]
                  : [
                      {
                        documentId: "note-local-1",
                        sourceId: "highlight-local-1",
                        bookId: "book-deep-work",
                        bookTitle: "深度工作",
                        noteType: "highlight",
                        chapterTitle: "第一章",
                        text: "本地已同步笔记内容",
                        createdAt: nowSeconds - 100
                      }
                    ]
              };
            }
            case "start_embedding_index": {
              const profile = createEmbeddingProfile(embeddingIndexMode === "lifecycle" ? "ready" : "building");
              embeddingIndexState = profile.status === "ready"
                ? { ready: profile, latest: profile }
                : { active: profile, latest: profile };
              return profile;
            }
            case "resume_embedding_index": {
              const profile = createEmbeddingProfile("ready");
              embeddingIndexState = { ready: profile, latest: profile };
              return profile;
            }
            case "cancel_embedding_index": {
              const profile = createEmbeddingProfile("cancelled");
              embeddingIndexState = { latest: profile };
              return profile;
            }
            case "clear_embedding_index":
              embeddingIndexState = {};
              return embeddingIndexState;
            case "probe_ai_provider_capabilities":
              return {
                basic: "passed",
                jsonObject: "passed",
                jsonSchema: "failed",
                recommendedPolicy: "jsonObjectFirst",
                checkedAt: String(nowSeconds),
                message: "基础连通和通用 JSON 可用，建议使用宽松兼容。"
              };
            case "get_reading_assistant_preferences":
              return readingAssistantPreferences;
            case "save_reading_assistant_preferences":
              readingAssistantPreferences = { ...readingAssistantPreferences, ...args.preferences };
              return readingAssistantPreferences;
            case "list_reading_assistant_threads":
              return readingAssistantThreadSummaries;
            case "get_reading_assistant_thread":
              return readingAssistantThreadDetails[args.threadId] || null;
            case "clear_reading_assistant_history":
              return null;
            case "cancel_reading_assistant_stream":
              return null;
            case "ask_reading_assistant_stream": {
              const assistantRequest = args.request?.request || {};
              const assistantMessage = String(assistantRequest.message || "");
              if (assistantMessage.includes("检索笔记同步")) {
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-note-search-sync",
                  userMessageId: "assistant-user-message-note-search-sync",
                  messageId: "assistant-message-note-search-sync",
                  answer: "先展示本地已同步笔记；确认后再同步可访问笔记并重搜。",
                  suggestions: [],
                  recommendedBooks: [],
                  action: {
                    type: "noteSearch",
                    payload: {
                      scope: "library",
                      searchedBookCount: 2,
                      queryText: "专注",
                      mode: "lexical",
                      coverage: "exhaustiveMatch",
                      availableItemCount: 1,
                      matchedItemCount: 1,
                      matchedCountMeaning: "exactLexicalMatches",
                      includedItemCount: 1,
                      truncated: false,
                      hasMore: false,
                      noteTypes: ["highlight"],
                      items: [
                        {
                          documentId: "note-local-1",
                          sourceId: "highlight-local-1",
                          bookId: "book-deep-work",
                          bookTitle: "深度工作",
                          noteType: "highlight",
                          chapterTitle: "第一章",
                          text: "本地已同步笔记内容",
                          createdAt: nowSeconds - 100
                        }
                      ]
                    }
                  },
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: null,
                  basisNotice: "基于本地笔记检索。"
                };
              }
              if (assistantMessage.includes("理财") && assistantMessage.includes("哪些")) {
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-category-books",
                  userMessageId: "assistant-user-message-category-books",
                  messageId: "assistant-message-category-books",
                  answer:
                    "统计缓存显示“经济理财”相关分类累计 4 本、3小时28分钟。当前本地明细可验证到 1 本，先列出可验证书目，不补写缺失书名：\n1. 《小狗钱钱》 - 博多·舍费尔",
                  suggestions: ["帮我只看经济理财里已读完的书。", "帮我解释经济理财类阅读偏好。"],
                  recommendedBooks: [],
                  action: {
                    type: "categoryBooks",
                    payload: {
                      categoryLabel: "经济理财",
                      matchedCategoryTitles: ["经济理财"],
                      queryStatus: "partial",
                      totalStatCount: 4,
                      totalStatReadingTimeText: "3小时28分钟",
                      listedCount: 1,
                      message: "当前本地明细可验证到 1 本。",
                      books: [
                        {
                          bookId: "book-money",
                          title: "小狗钱钱",
                          author: "博多·舍费尔",
                          category: "经济理财",
                          progressPercent: 100,
                          isFinished: true,
                          readingTimeText: "1小时",
                          source: "书架"
                        }
                      ]
                    }
                  },
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: null,
                  basisNotice: "基于本地统计和书架明细。"
                };
              }
              if (assistantMessage.includes("多少条笔记")) {
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-note-count",
                  userMessageId: "assistant-user-message-note-count",
                  messageId: "assistant-message-note-count",
                  answer: "本地可验证《深度工作》共有 592 条笔记，其中划线 530 条、想法 62 条。",
                  suggestions: ["帮我从有限抽样里找出反复出现的主题。"],
                  recommendedBooks: [],
                  action: {
                    type: "noteCount",
                    payload: {
                      bookId: assistantRequest.entityId || "book-deep-work",
                      title: "深度工作",
                      totalCount: 592,
                      highlightCount: 530,
                      thoughtCount: 62,
                      message: "本地可验证笔记数量。"
                    }
                  },
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: null,
                  basisNotice: "数量来自本地确定性查询，未调用 AI Provider。"
                };
              }
              if (assistantMessage.includes("阅读节奏")) {
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-edit",
                  userMessageId: "assistant-user-message-edit-original",
                  messageId: "assistant-message-edit-original",
                  answer: "阅读节奏说明：当前周期比较稳定。",
                  suggestions: ["把这个判断转成一个复盘问题。"],
                  recommendedBooks: [],
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: null,
                  basisNotice: "基于本地统计摘要。"
                };
              }
              if (assistantMessage.includes("复盘问题")) {
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-edit",
                  userMessageId: "assistant-user-message-edit-updated",
                  messageId: "assistant-message-edit-updated",
                  answer: "复盘问题说明：先处理一个关键问题。",
                  suggestions: [],
                  recommendedBooks: [],
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: null,
                  basisNotice: "基于本地统计摘要。"
                };
              }
              if (assistantMessage.includes("长时间生成取消")) {
                window.__e2eEmitTauriEvent("reading-assistant-stream", {
                  streamId: args.request?.streamId,
                  delta: "生成中片段",
                  content: "生成中片段"
                });
                await new Promise((resolve) => setTimeout(resolve, 800));
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-cancel",
                  userMessageId: "assistant-user-message-cancel",
                  messageId: "assistant-message-cancel",
                  answer: "取消后不应显示。",
                  suggestions: [],
                  recommendedBooks: [],
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: aiState.provider.model,
                  basisNotice: "基于取消生成测试。"
                };
              }
              if (assistantMessage.includes("新书推荐流式输出")) {
                window.__e2eEmitTauriEvent("reading-assistant-stream", {
                  streamId: args.request?.streamId,
                  delta: "新书推荐片段",
                  content: "新书推荐片段"
                });
                await new Promise((resolve) => setTimeout(resolve, 120));
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-new-book-streaming",
                  userMessageId: "assistant-user-message-new-book-streaming",
                  messageId: "assistant-message-new-book-streaming",
                  answer: "新书推荐片段最终完成。",
                  suggestions: ["把第一本加入候选前先搜索微信读书。"],
                  recommendedBooks: [
                    {
                      title: "可能性的艺术",
                      author: "作者甲",
                      reason: "承接近期统计里的决策和长期主义主题。",
                      fit: "适合在读完效率类书后换到更开阔的思考框架。",
                      risk: "如果当前只想读强工具书，节奏可能偏慢。"
                    }
                  ],
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: aiState.provider.model,
                  basisNotice: "基于新书推荐流式测试。"
                };
              }
              if (assistantMessage.includes("流式输出")) {
                window.__e2eEmitTauriEvent("reading-assistant-stream", {
                  streamId: args.request?.streamId,
                  delta: "流式片段",
                  content: "流式片段"
                });
                await new Promise((resolve) => setTimeout(resolve, 120));
                return {
                  threadId: assistantRequest.threadId || "assistant-thread-streaming",
                  userMessageId: "assistant-user-message-streaming",
                  messageId: "assistant-message-streaming",
                  answer: "流式片段最终完成。\n\n1. 保留段落换行\n2. 保留编号列表",
                  suggestions: [],
                  recommendedBooks: [],
                  usedContext: [],
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-assistant-chat-v1.3",
                  providerModel: aiState.provider.model,
                  basisNotice: "基于普通问答流式测试。"
                };
              }
              return {
                threadId: assistantRequest.threadId || "assistant-thread-book-notes",
                userMessageId: "assistant-user-message-book-notes",
                messageId: "assistant-message-book-review",
                answer: "这类笔记总结适合进入书籍复盘，而不是阅读指南。",
                suggestions: [],
                recommendedBooks: [],
                action: {
                  type: "bookReview",
                  payload: {
                    bookId: assistantRequest.entityId || "book-deep-work",
                    title: "深度工作",
                    author: "卡尔·纽波特",
                    message: "这类笔记总结应进入书籍复盘，不走阅读指南。",
                    ctaLabel: "生成书籍复盘"
                  }
                },
                usedContext: [
                  {
                    contextType: "rawBookNotes",
                    label: "原始笔记",
                    sourceRefs: ["notes:book-deep-work"],
                    itemCount: 20,
                    availableItemCount: 592,
                    coverage: "sampled",
                    truncated: true
                  }
                ],
                generatedAt: String(nowSeconds),
                promptVersion: "reading-assistant-chat-v1.3",
                providerModel: aiState.provider.model,
                basisNotice: "基于当前书籍笔记上下文回答。"
              };
            }
            case "remove_ai_credential":
              aiState = {
                ...aiState,
                credential: { hasCredential: false }
              };
              return aiState;
            case "preview_note_synthesis":
              if (noteSynthesisMode === "lifecycle" && args.bookId === "book-code-review") {
                if (shouldFailNoteSynthesisPreview) {
                  shouldFailNoteSynthesisPreview = false;
                  throw new Error("完整复盘预览首次读取失败");
                }
                return {
                  ...noteSynthesisPreview,
                  activeJob: noteSynthesisJob || undefined
                };
              }
              return null;
            case "get_active_note_synthesis_job":
              return noteSynthesisMode === "lifecycle" && args.bookId === "book-code-review"
                ? noteSynthesisJob
                : null;
            case "get_note_synthesis_job_summary":
              if (noteSynthesisMode !== "lifecycle" || args.bookId !== "book-code-review") {
                return {};
              }
              return {
                activeJob: noteSynthesisJob && ["queued", "snapshotting", "batching", "summarizing", "merging"].includes(noteSynthesisJob.status)
                  ? noteSynthesisJob
                  : undefined,
                latestCompletedJob: noteSynthesisJob?.status === "completed" ? noteSynthesisJob : undefined,
                latestTerminalJob: noteSynthesisJob && !["queued", "snapshotting", "batching", "summarizing", "merging"].includes(noteSynthesisJob.status)
                  ? noteSynthesisJob
                  : undefined
              };
            case "start_note_synthesis":
              if (noteSynthesisMode !== "lifecycle" || args.bookId !== "book-code-review") {
                throw new Error("M2 lifecycle mock is not enabled for this book.");
              }
              noteSynthesisJob = {
                ...noteSynthesisJobBase,
                status: "queued",
                consentConfirmedAt: args.consentConfirmedAt,
                updatedAt: "2026-08-04T13:45:01.000Z"
              };
              return { created: true, job: noteSynthesisJob };
            case "get_note_synthesis_job":
              if (!noteSynthesisJob || args.jobId !== noteSynthesisJob.id) {
                throw new Error("M2 task not found.");
              }
              return noteSynthesisJob;
            case "continue_note_synthesis":
              if (!noteSynthesisJob || args.jobId !== noteSynthesisJob.id) {
                throw new Error("M2 task not found.");
              }
              hasPublishedNoteSynthesisAsset = true;
              noteSynthesisJob = {
                ...noteSynthesisJob,
                status: "completed",
                processedCount: 3,
                completedBatchCount: 1,
                lastStartedAt: "2026-08-04T13:45:02.000Z",
                finishedAt: "2026-08-04T13:46:00.000Z",
                updatedAt: "2026-08-04T13:46:00.000Z",
                result: {
                  feature: "book-notes-summary",
                  promptVersion: "book-notes-summary-full-v1",
                  inputHash: "note-synthesis-full-v1-e2e"
                },
                coverage: {
                  ...noteSynthesisJob.coverage,
                  processedCount: 3,
                  pendingCount: 0
                }
              };
              return noteSynthesisJob;
            case "retry_failed_note_synthesis_batches":
              throw new Error("This deterministic M2 flow has no failed batches.");
            case "cancel_note_synthesis":
              if (!noteSynthesisJob || args.jobId !== noteSynthesisJob.id) {
                throw new Error("M2 task not found.");
              }
              noteSynthesisJob = {
                ...noteSynthesisJob,
                status: "cancelled",
                cancelRequestedAt: "2026-08-04T13:45:03.000Z",
                finishedAt: "2026-08-04T13:45:03.000Z",
                updatedAt: "2026-08-04T13:45:03.000Z"
              };
              return noteSynthesisJob;
            case "get_latest_book_notes_summary":
              if (hasPublishedNoteSynthesisAsset && args.bookId === "book-code-review") {
                return noteSynthesisSummary;
              }
              if (args.bookId === "book-three-body") {
                return null;
              }
            case "summarize_book_notes":
              return {
                bookId: args.bookId || "book-deep-work",
                promptVersion: "book-notes-summary-v3",
                inputHash: "e2e-summary-hash",
                providerModel: aiState.provider.model,
                source: args.regenerate ? "generated" : "cache",
                summary: {
                  overview: "这本书的笔记集中在深度专注、减少干扰和把原则落到日常复盘。",
                  keyIdeas: ["深度工作需要长时间无干扰投入", "高价值成果来自刻意安排的专注块"],
                  myFocus: ["关注每日复盘和可执行习惯"],
                  actionItems: ["为阅读和工作分别保留固定深度时段"],
                  themeTags: ["专注", "复盘", "习惯"],
                  representativeQuotes: [
                    {
                      quote: "真正有价值的成果，来自长时间无干扰的专注。",
                      reason: "直接体现本书笔记的核心关注点。",
                      chapter: "第一章 专注力",
                      noteType: "划线"
                    }
                  ],
                  reflectionQuestions: ["我每天是否保留了不被打断的深度时段？"],
                  sourceStats: {
                    highlightCount: 1,
                    thoughtCount: 1,
                    bookmarkCount: 1,
                    chapterCount: 1,
                    includedHighlightCount: 1,
                    includedThoughtCount: 1
                  },
                  generatedAt: String(nowSeconds),
                  promptVersion: "book-notes-summary-v3",
                  basisNotice: "基于本地笔记生成，不代表整本书全文内容。"
                },
                cachedUpdatedAt: String(nowSeconds - 60)
              };
            case "export_book_notes_summary_targets":
              return {
                exportId: "export-review-1",
                sourceKind: "bookReview",
                sourceId: args.bookId,
                exportedAt: String(nowSeconds),
                results: [
                  {
                    target: "markdown",
                    status: "succeeded",
                    title: "书籍复盘：代码整洁之道",
                    path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/deep-work-ai-summary.md"
                  }
                ]
              };
            case "export_book_notes_summary_markdown":
              return {
                fileName: "deep-work-ai-summary.md",
                path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/deep-work-ai-summary.md",
                exportedAt: String(nowSeconds)
              };
            case "get_ai_review_feedback":
            case "save_ai_review_feedback":
              return args.feedback || {
                actionItems: {},
                reflectionQuestions: {}
              };
            case "export_book_notes_summaries_targets": {
              const reviewSummaries = bookReviewSummaryList();
              const request = args.request || {};
              if (bookReviewExportDelayMs > 0) {
                await new Promise((resolve) => window.setTimeout(resolve, bookReviewExportDelayMs));
              }
              if (bookReviewExportFailure && !hasReturnedBookReviewExportFailure) {
                hasReturnedBookReviewExportFailure = true;
                throw { message: "导出目录暂时不可写，请稍后重试。" };
              }

              const isPairRetry = request.items?.some((item) =>
                Array.isArray(item.targets) && item.targets.length === 1 && item.targets[0] === "notion"
              );
              const items = (request.items || []).map((selection) => {
                const matched = reviewSummaries.find((item) => item.bookId === selection.bookId);
                const title = matched?.title || selection.bookId;
                const results = (selection.targets || []).map((target) => {
                  if (target === "markdown") {
                    return {
                      target,
                      status: "succeeded",
                      title: `书籍复盘：${title}`,
                      path: `C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/wxreadmaster-book-reviews-1725955200/${title}-ai-summary-1725955200.md`,
                      fileCount: 1
                    };
                  }
                  if (target === "obsidian") {
                    return {
                      target,
                      status: "succeeded",
                      title: `书籍复盘：${title}`,
                      path: `D:/ReadingVault/书籍复盘/${title}.md`,
                      fileCount: 1
                    };
                  }
                  if (bookReviewPairFailure && !isPairRetry) {
                    return {
                      target,
                      status: "failed",
                      error: { code: "notion_rate_limited", message: "Notion 暂时限流，请稍后重试。" }
                    };
                  }
                  return {
                    target,
                    status: "succeeded",
                    title: `书籍复盘：${title}`,
                    url: `https://www.notion.so/${selection.bookId}`,
                    pageId: `notion-${selection.bookId}`
                  };
                });
                return {
                  bookId: selection.bookId,
                  title,
                  author: matched?.author,
                  results
                };
              });
              const hasMarkdown = request.items?.some((item) => item.targets?.includes("markdown"));
              return {
                exportId: "wxreadmaster-book-reviews-1725955200",
                exportedAt: String(nowSeconds),
                ...(hasMarkdown
                  ? {
                      markdownBatch: {
                        path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/wxreadmaster-book-reviews-1725955200",
                        indexPath: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/wxreadmaster-book-reviews-1725955200/index.md"
                      }
                    }
                  : {}),
                items
              };
            }
            case "export_book_notes_summaries_markdown":
              const reviewSummaries = bookReviewSummaryList();
              const selectedReviewIds = Array.isArray(args.bookIds) && args.bookIds.length > 0
                ? args.bookIds
                : reviewSummaries.map((item) => item.bookId);
              if (bookReviewExportFailure && !hasReturnedBookReviewExportFailure) {
                hasReturnedBookReviewExportFailure = true;
                throw { message: "导出目录暂时不可写，请稍后重试。" };
              }
              const selectedReviewFiles = selectedReviewIds.map((bookId) => {
                const matched = reviewSummaries.find((item) => item.bookId === bookId);
                const title = matched?.title || bookId;
                return `${title}-ai-summary-1725955200.md`;
              });
              return {
                exportId: "wxreadmaster-book-reviews-1725955200",
                path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/wxreadmaster-book-reviews-1725955200",
                exportedAt: String(nowSeconds),
                files: [...selectedReviewFiles, "index.md"],
                itemCount: selectedReviewIds.length
              };
            case "list_book_notes_summaries":
              if (emptyData && notebookOverview.books.length === 0) {
                return [];
              }
              return bookReviewSummaryList();
            case "list_ai_asset_summaries":
              return emptyData ? [] : aiAssetSummariesResponse();
            case "get_ai_asset_detail":
              return aiAssetDetailResponse(args.bookId);
            case "get_ai_asset_version_detail":
              return aiAssetVersionDetailResponse(args);
            case "get_ai_asset_version_history":
              return aiAssetVersionHistoryResponse(args);
            case "summarize_reading_stats":
            case "get_latest_reading_stats_review":
              if (cmd === "get_latest_reading_stats_review" && missingReadingReviewCache) {
                return null;
              }
              return {
                mode: args.mode || "monthly",
                baseTime: nowSeconds,
                promptVersion: "reading-stats-review-v1",
                inputHash: "e2e-stats-review-hash",
                providerModel: aiState.provider.model,
                source: args.regenerate ? "generated" : "cache",
                review: {
                  overview: "本月阅读集中在少数高投入内容，整体节奏稳定。",
                  rhythmInsights: ["阅读时间集中在连续的三个分桶。"],
                  preferenceInsights: ["效率类内容占比较高。"],
                  focusItems: ["深度工作是本周期最长阅读内容。"],
                  nextActions: [
                    longStatsAction
                      ? "把“长读”变成可复制：参考5月6日的节奏，在下月每周固定安排1次不少于30分钟的连续阅读时段，优先放在你更容易沉浸的条目形态（如本月的专辑类）。"
                      : "保留固定深度阅读时段。"
                  ],
                  sourceStats: {
                    mode: args.mode || "monthly",
                    baseTime: nowSeconds,
                    readDays: 12,
                    totalReadTimeSeconds: 18_900,
                    dayAverageReadTimeSeconds: 1_575,
                    bucketCount: 3,
                    longestItemCount: 1,
                    categoryCount: 2
                  },
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-stats-review-v1",
                  basisNotice: "基于结构化阅读统计生成，不包含笔记正文或书籍全文。"
                },
                cachedUpdatedAt: String(nowSeconds - 30)
              };
            case "export_reading_stats_review_targets":
              const requestedReviewTargets = Array.isArray(args.request?.targets)
                ? args.request.targets
                : ["markdown"];
              if (requestedReviewTargets.includes("ima")) {
                imaExportCount += 1;
              }
              const reviewMode = args.mode || "monthly";
              const reviewBaseTime = reviewMode === "overall" ? 0 : args.baseTime || nowSeconds;
              return {
                exportId: "export-reading-stats-review-1",
                sourceKind: "readingStatsReview",
                sourceId: `${reviewMode}:${reviewBaseTime}`,
                exportedAt: String(nowSeconds),
                results: requestedReviewTargets.map((target) =>
                  target === "ima"
                    ? {
                        target,
                        status: "succeeded",
                        title: `长期阅读画像 · 2024-09-10 12:00:00 +08:00 · IMA-${imaExportCount}`,
                        operationId: `ima-export-e2e-${imaExportCount}`,
                        resourceId: `ima-note-e2e-${imaExportCount}`,
                        warning:
                          reviewMode === "overall"
                            ? "已创建新的总计历史快照，旧快照未修改。"
                            : undefined
                      }
                    : {
                        target,
                        status: "succeeded",
                        title: reviewMode === "overall" ? "长期阅读画像" : "月度周期复盘",
                        path:
                          reviewMode === "overall"
                            ? "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/overall-reading-review-1725955200.md"
                            : "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/monthly-reading-review-1725955200.md"
                      }
                )
              };
            case "export_reading_stats_review_markdown":
              return {
                fileName: "monthly-reading-review-1725955200.md",
                path:
                  "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/monthly-reading-review-1725955200.md",
                exportedAt: String(nowSeconds)
              };
            case "get_latest_reading_route":
            case "summarize_reading_route":
              const readingRouteCandidates = args.request?.candidates || [];
              const hasReadingRouteCandidates = readingRouteCandidates.length > 0;
              return {
                bookId: args.request?.book?.bookId || "book-deep-work",
                scopeId: hasReadingRouteCandidates ? "book:book-deep-work:candidates:e2e" : "book:book-deep-work",
                promptVersion: "reading-route-v2.1",
                inputHash: "e2e-reading-route-hash",
                providerModel: aiState.provider.model,
                source: cmd === "summarize_reading_route" ? "generated" : "cache",
                route: {
                  routeOverview: hasReadingRouteCandidates
                    ? "先用《深度工作》稳定方法论，再用候选书拓展到个人选择与长期投入。"
                    : "先围绕《深度工作》完成关键阅读，再整理一份可执行的本书复盘。",
                  books: hasReadingRouteCandidates
                    ? [
                        {
                          bookId: "book-deep-work",
                          title: "深度工作",
                          author: "卡尔·纽波特",
                          order: 1,
                          role: "方法基座",
                          readingPurpose: "先确认专注训练和复盘方法。",
                          estimatedEffort: "2 个深度阅读时段",
                          localStatus: "reviewing",
                          basis: "来自当前书和已生成复盘摘要。"
                        },
                        {
                          bookId: "rec-moon",
                          title: "月亮与六便士",
                          author: "毛姆",
                          order: 2,
                          role: "主题拓展",
                          readingPurpose: "观察个人选择、创造与代价之间的关系。",
                          estimatedEffort: "3-4 个普通阅读时段",
                          localStatus: "toRead",
                          basis: "来自用户显式保存的本地候选。"
                        }
                      ]
                    : [
                        {
                          bookId: "book-deep-work",
                          title: "深度工作",
                          author: "卡尔·纽波特",
                          order: 1,
                          role: "当前书",
                          readingPurpose: "把深度工作方法读完并转成个人执行规则。",
                          estimatedEffort: "2 个 45 分钟阅读时段",
                          localStatus: "reviewing",
                          basis: "当前进度 42%，优先完成第 2 章到第 3 章的核心方法阅读。"
                        }
                      ],
                  dependencies: hasReadingRouteCandidates
                    ? [
                        {
                          fromBookId: "book-deep-work",
                          toBookId: "rec-moon",
                          reason: "先建立稳定阅读节奏，再进入需要持续思考的文学主题。"
                        }
                      ]
                    : [],
                  reviewCheckpoints: [
                    {
                      timing: hasReadingRouteCandidates ? "读完《深度工作》复盘后" : "读完第 3 章后",
                      question: hasReadingRouteCandidates ? "哪些专注方法能迁移到文学阅读？" : "哪些方法可以立刻纳入自己的工作节奏？",
                      suggestedOutput: hasReadingRouteCandidates ? "写一段路线复盘。" : "写 3 条本书行动清单，并为每条补 1 个执行场景。"
                    }
                  ],
                  nextActions: hasReadingRouteCandidates
                    ? ["确认候选书范围", "读完第一本后生成或更新单本复盘"]
                    : ["今天安排 45 分钟读完第 2 章，并标出 3 条可以直接实践的专注规则。", "再决定是否加入候选书扩展主题"],
                  sourceStats: {
                    currentBookCount: 1,
                    candidateCount: readingRouteCandidates.length,
                    summaryCount: 1,
                    statsSignalCount: 1,
                    localStatusCount: hasReadingRouteCandidates ? 2 : 1
                  },
                  generatedAt: String(nowSeconds),
                  promptVersion: "reading-route-v2.1",
                  basisNotice:
                    "基于本地缓存、已生成复盘和用户选择的候选书生成，不代表微信读书远端计划，也不会写回微信读书。"
                },
                cachedUpdatedAt: String(nowSeconds - 20)
              };
            case "export_reading_route_targets":
              return {
                exportId: "export-reading-route-1",
                sourceKind: "readingRoute",
                sourceId: args.request?.bookId || "book-deep-work",
                exportedAt: String(nowSeconds),
                results: [
                  {
                    target: "markdown",
                    status: "succeeded",
                    title: "本书阅读指南：深度工作",
                    path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/deep-work-reading-route.md"
                  }
                ]
              };
            case "export_reading_route_markdown":
              return {
                fileName: "deep-work-reading-route.md",
                path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/deep-work-reading-route.md",
                exportedAt: String(nowSeconds)
              };
            case "export_report_image":
              return {
                fileName: args.fileName || "reading-report.png",
                path: `D:/wxreadmaster-exports/reports/${args.fileName || "reading-report.png"}`,
                exportedAt: String(nowSeconds)
              };
            case "get_latest_book_decision":
              return cachedBookDecision ? bookDecisionResponse(args, "cache") : null;
            case "summarize_book_decision":
              if (staleBookDecision) {
                return {
                  ...bookDecisionResponse(
                    {
                      ...args,
                      referenceFactors: ["finished"],
                      recentReadingWindowDays: 30
                    },
                    "staleCache"
                  ),
                  inputHash: "e2e-stale-book-decision-hash",
                  errorMessage: "模型服务暂时不可用，请稍后重试。"
                };
              }
              return bookDecisionResponse(args, "generated");
            case "export_book_decision_targets":
              return {
                exportId: "export-book-decision-1",
                sourceKind: "bookDecision",
                sourceId: "candidates:e2e",
                exportedAt: String(nowSeconds),
                results: [
                  {
                    target: "markdown",
                    status: "succeeded",
                    title: "月亮与六便士 选书决策",
                    path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/book-decision-1725955200.md"
                  }
                ]
              };
            case "export_book_decision_markdown":
              return {
                fileName: "book-decision-1725955200.md",
                path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/book-decision-1725955200.md",
                exportedAt: String(nowSeconds)
              };
            case "get_bookshelf":
              return hasCredential ? bookshelf : { ...bookshelf, snapshot: { entries: [], summary: bookshelf.snapshot.summary } };
            case "sync_shelf":
              if (failShelfSyncOnce && window.__e2eInvokeCounts[cmd] === 1) {
                throw { message: "书架首次同步失败，请重试。" };
              }
              bookshelf = fullBookshelf;
              return hasCredential ? bookshelf : { ...bookshelf, snapshot: { entries: [], summary: bookshelf.snapshot.summary } };
            case "get_book_detail":
              if (recentProgressPartialFailure && args.bookId === "book-three-body") {
                throw { message: "三体进度暂时不可用。" };
              }
              return bookDetail(args.bookId || "book-deep-work");
            case "get_public_reviews":
              if (publicReviewsMode === "pagination") {
                return publicReviewsResponse(args.reviewListType ?? 0, args.maxIdx, args.synckey);
              }
              throw new Error("公开点评 mock 未启用");
            case "open_book_in_weread":
              return {
                opened: false,
                deepLink: `weread://reading?bId=${args.bookId || "book-deep-work"}`,
                message: "E2E 环境不会打开桌面客户端。"
              };
            case "open_weread_note_source": {
              const location = args.location || {};
              const hasRange = Boolean(location.chapterUid && location.range);
              return {
                opened: true,
                deepLink: hasRange
                  ? `weread://bestbookmark?bookId=${location.bookId}&chapterUid=${location.chapterUid}&rangeStart=120&rangeEnd=160`
                  : `weread://reading?bId=${location.bookId}${location.chapterUid ? `&chapterUid=${location.chapterUid}` : ""}`,
                precision: hasRange ? "range" : location.chapterUid ? "chapter" : "book"
              };
            }
            case "get_notebook_overview":
              return notebookOverview;
            case "export_book_notes_targets":
              return {
                exportId: "export-notes-1",
                sourceKind: "bookNotes",
                sourceId: args.bookId,
                exportedAt: String(nowSeconds),
                results: [
                  {
                    target: "markdown",
                    status: "succeeded",
                    title: "单本笔记：深度工作",
                    path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/deep-work-notes.md"
                  }
                ]
              };
            case "get_book_notes": {
              bookNotesRequestCount += 1;
              if (bookNotesMode === "delayed") {
                await new Promise((resolve) => window.setTimeout(resolve, 300));
              }
              if (bookNotesMode === "failOnce" && bookNotesRequestCount === 1) {
                throw { message: "真实笔记首次读取失败。" };
              }
              const resolvedBookId = args.bookId || "book-deep-work";
              const resolvedBook =
                notebookOverview.books.find((item) => item.bookId === resolvedBookId) ??
                notebookOverview.books[0];
              if (bookNotesMode === "empty") {
                return {
                  bookId: resolvedBookId,
                  book: resolvedBook,
                  highlights: [],
                  thoughts: [],
                  chapters: [],
                  chapterGroups: [],
                  bookmarkCount: 0,
                  exportableCount: 0,
                  bookmarkContentNotice: "当前微信读书接口只提供书签数量，不提供书签内容。"
                };
              }
              if (bookNotesMode === "manyChapters") {
                const chapterGroups = Array.from({ length: 18 }, (_, index) => {
                  const chapterUid = index + 1;
                  const title = index === 0 ? "第一章 专注力" : index === 6
                    ? "第七章 一段用来验证目录截断和正文自然换行的较长中文章节标题"
                    : `章节 ${chapterUid} · 阅读记录`;
                  return {
                    chapterUid,
                    title,
                    highlights: [{
                      bookmarkId: `h-${chapterUid}`, bookId: resolvedBookId, chapterUid,
                      chapterTitle: title, markText: `摘录 ${chapterUid}：${highlightText}`,
                      createTime: nowSeconds + chapterUid, range: "120-160"
                    }],
                    thoughts: index % 3 === 0 ? [{
                      reviewId: `t-${chapterUid}`, bookId: resolvedBookId, chapterUid,
                      chapterName: title, content: thoughtText, createTime: nowSeconds + chapterUid + 100
                    }] : []
                  };
                });
                const highlights = chapterGroups.flatMap((group) => group.highlights);
                const thoughts = chapterGroups.flatMap((group) => group.thoughts);
                return {
                  bookId: resolvedBookId, book: resolvedBook, chapterGroups, highlights, thoughts,
                  chapters: [], bookmarkCount: 1, exportableCount: highlights.length + thoughts.length,
                  bookmarkContentNotice: "书签只记录数量，不提供正文。"
                };
              }
              return {
                bookId: resolvedBookId,
                book: resolvedBook,
                highlights: [
                  {
                    bookmarkId: "highlight-1",
                    bookId: resolvedBookId,
                    chapterUid: 1,
                    chapterTitle: "第一章 专注力",
                    markText: highlightText,
                    createTime: nowSeconds - 4_000,
                    range: "120-160"
                  }
                ],
                thoughts: [
                  {
                    reviewId: "thought-1",
                    bookId: resolvedBookId,
                    content: thoughtText,
                    createTime: nowSeconds - 3_000,
                    star: 5,
                    chapterName: "第一章 专注力",
                    isFinish: false
                  }
                ],
                chapters: [],
                chapterGroups: [
                  {
                    chapterUid: 1,
                    title: "第一章 专注力",
                    highlights: [
                      {
                        bookmarkId: "highlight-1",
                        bookId: resolvedBookId,
                        chapterUid: 1,
                        chapterTitle: "第一章 专注力",
                        markText: highlightText,
                        createTime: nowSeconds - 4_000,
                        range: "120-160"
                      }
                    ],
                    thoughts: [
                      {
                        reviewId: "thought-1",
                        bookId: resolvedBookId,
                        content: thoughtText,
                        createTime: nowSeconds - 3_000,
                        star: 5,
                        chapterName: "第一章 专注力",
                        isFinish: false
                      }
                    ]
                  }
                ],
                bookmarkCount: 1,
                exportableCount: 2,
                bookmarkContentNotice: "当前微信读书接口只提供书签数量，不提供书签内容；导出仅包含划线和想法/点评。"
              };
            }
            case "export_book_notes_markdown":
              return {
                bookId: args.bookId || "book-deep-work",
                fileName: "深度工作.md",
                path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/深度工作.md",
                exportableCount: 2,
                bookmarkContentNotice: "书签内容不可导出。"
              };
            case "preflight_bulk_export":
              if (failBulkExportPreflightOnce && window.__e2eInvokeCounts[cmd] === 1) {
                throw { message: "读取本地导出清单失败，请稍后重试。" };
              }
              return bulkPreflight(args.selectedBookIds, args.excludeWithoutExportableNotes !== false);
            case "export_bulk_notes":
              if (bulkExportCommandFailure && !hasReturnedBulkExportCommandFailure) {
                hasReturnedBulkExportCommandFailure = true;
                throw { message: "导出目录暂时不可写，请稍后重试。" };
              }
              if (
                args.request?.strategy === "syncMissingNotes" &&
                (window.__e2eDelayBulkExport || window.__e2eDelayBulkExportUntilCancel)
              ) {
                window.setTimeout(() => {
                  window.__e2eEmitTauriEvent("bulk-export-progress", {
                    phase: "syncing",
                    total: 2,
                    completed: 1,
                    exported: 1,
                    failed: 0,
                    skipped: 0,
                    canceled: 0,
                    active: [{ bookId: "book-three-body", title: "三体" }],
                    latest: {
                      bookId: "book-deep-work",
                      title: "深度工作",
                      status: "exported",
                      reason: "已导出本地笔记 Markdown。"
                    },
                    message: "正在同步缺失笔记：三体。"
                  });
                }, 50);
                const delayUntilCancel = window.__e2eDelayBulkExportUntilCancel;
                window.__e2eDelayBulkExport = false;
                window.__e2eDelayBulkExportUntilCancel = false;
                await new Promise((resolve) => {
                  const startedAt = Date.now();
                  const timer = window.setInterval(() => {
                    if (window.__e2eCancelBulkExport || (!delayUntilCancel && Date.now() - startedAt > 1_000)) {
                      window.clearInterval(timer);
                      resolve(undefined);
                    }
                  }, 20);
                });
                if (!window.__e2eCancelBulkExport) {
                  return bulkExportResponse(args.request || {});
                }
                window.__e2eCancelBulkExport = false;
                return {
                  ...bulkExportResponse(args.request || {}),
                  report: {
                    ...bulkExportResponse(args.request || {}).report,
                    items: [
                      {
                        bookId: "book-deep-work",
                        title: "深度工作",
                        status: "exported",
                        notesFile: "notes/deep-work-1725955200.md",
                        aiReviewFile: "reviews/deep-work-ai-summary-1725955200.md",
                        reason: "已导出本地笔记 Markdown。"
                      },
                      {
                        bookId: "book-three-body",
                        title: "三体",
                        status: "canceled",
                        reason: "用户已取消，未开始同步。"
                      }
                    ]
                  }
                };
              }
              return bulkExportResponse(args.request || {});
            case "cancel_bulk_export":
              window.__e2eCancelBulkExport = true;
              return null;
            case "get_reading_stats":
              return readingStatsResponseFor(args);
            case "sync_reading_stats":
              if (failReadingStatsSync) {
                throw { message: "统计同步失败，请稍后重试。" };
              }
              stats = fullStats;
              return readingStatsResponseFor(args);
            case "search_books":
              return searchResponse();
            case "get_recommendations":
              return recommendations;
            case "get_similar_books":
              if (args.bookId === "three-body") {
                throw new Error("微信读书相似推荐接口暂时不可用");
              }
              return similar;
            case "list_reading_item_states":
              return Array.from(readingItemStates.values());
            case "get_reading_item_state":
              return readingItemStates.get(args.itemId) || null;
            case "patch_reading_item_state": {
              const patch = args.patch || {};
              const existing = readingItemStates.get(args.itemId);
              const itemKind = args.meta?.itemKind || existing?.itemKind || "book";
              const next = {
                itemId: args.itemId,
                itemType: existing?.itemType || (itemKind === "localBook" ? "book" : itemKind),
                status: existing?.status || "toRead",
                itemKind,
                isCandidate: existing?.isCandidate ?? false,
                lifeStatus: existing?.lifeStatus || "none",
                organizeStatus: existing?.organizeStatus || "none",
                ...existing,
                ...args.meta,
                ...patch,
                userNote: patch.clearUserNote ? undefined : (patch.userNote ?? existing?.userNote),
                sourceMeta: patch.sourceMeta ?? existing?.sourceMeta,
                createdAt: existing?.createdAt || String(nowSeconds),
                updatedAt: String(nowSeconds + Object.keys(window.__e2eInvokeCounts).length)
              };
              readingItemStates.set(args.itemId, next);
              return next;
            }
            case "remove_reading_item_state": {
              const existing = readingItemStates.get(args.itemId) || null;
              readingItemStates.delete(args.itemId);
              return existing;
            }
            case "get_settings_state":
              return settingsState;
            case "get_notion_credential_status":
              return settingsState.integrationData.notion.credential;
            case "save_notion_credential":
              settingsState = {
                ...settingsState,
                integrationData: {
                  ...settingsState.integrationData,
                  notion: {
                    ...settingsState.integrationData.notion,
                    credential: { hasCredential: true, lastValidatedAt: String(nowSeconds) }
                  }
                }
              };
              return settingsState.integrationData.notion.credential;
            case "validate_notion_credential":
              return {
                ...settingsState.integrationData.notion.credential,
                hasCredential: true,
                lastValidatedAt: String(nowSeconds)
              };
            case "analyze_notion_database":
              if (notionAnalysisNetworkError) {
                throw {
                  code: "gateway_network_error",
                  message: "无法连接 Notion API，请检查网络、系统代理或 VPN 后重试。",
                  detail:
                    "检查 Notion 数据库失败：error sending request for url (https://api.notion.com/v1/databases/example)"
                };
              }
              return {
                ...notionAnalysis,
                databaseId: args.databaseId || notionAnalysis.databaseId
              };
            case "preflight_notion_cover_backfill":
              return {
                preflightId: "cover-preflight-e2e",
                databaseId: notionAnalysis.databaseId,
                databaseName: notionAnalysis.databaseName,
                schemaFingerprint: notionAnalysis.schemaFingerprint,
                connectionSchemaChanged: false,
                coverProperty: notionCoverBackfillMode === "blocked"
                  ? {
                      action: "conflict",
                      propertyId: "cover-property-id",
                      propertyName: "封面",
                      propertyType: "rich_text",
                      message: "字段“封面”不是 Files & media 类型，已拒绝自动修改或覆盖。"
                    }
                  : {
                      action: "reuse",
                      propertyId: "cover-property-id",
                      propertyName: "封面",
                      propertyType: "files",
                      message: "将复用现有 Files & media 字段“封面”。"
                    },
                bookIdPropertyId: "book-id-property-id",
                bookIdPropertyName: "Book ID",
                totalPages: 4,
                pagesWithBookId: 4,
                pagesWithLocalCover: 3,
                missingLocalCover: 1,
                missingCoverProperty: 2,
                missingPageCover: 2,
                preservedCoverProperty: 2,
                preservedPageCover: 2,
                eligiblePages: notionCoverBackfillMode === "blocked" ? 0 : 3,
                canRun: notionCoverBackfillMode !== "blocked",
                blockers: notionCoverBackfillMode === "blocked"
                  ? ["字段“封面”不是 Files & media 类型，已拒绝自动修改或覆盖。"]
                  : [],
                warnings: ["已有人工封面将保留。"]
              };
            case "run_notion_cover_backfill": {
              const operationId = "cover-backfill-e2e";
              window.__e2eEmitTauriEvent("notion-cover-backfill-progress", {
                operationId,
                phase: "updatingPages",
                total: 4,
                completed: 1,
                updated: 1,
                partial: 0,
                preserved: 0,
                skipped: 0,
                failed: 0,
                canceled: 0,
                currentPageId: "page-2",
                currentTitle: "第二本书",
                message: "正在处理：第二本书"
              });
              if (notionCoverBackfillMode === "cancel") {
                await new Promise((resolve) => setTimeout(resolve, 400));
              }
              const wasCanceled = notionCoverBackfillMode === "cancel" && notionCoverBackfillCanceled;
              return {
                operationId,
                preflightId: args.request.preflightId,
                databaseId: notionAnalysis.databaseId,
                coverPropertyId: "cover-property-id",
                coverPropertyName: "封面",
                total: 4,
                completed: wasCanceled ? 1 : 4,
                updated: wasCanceled ? 1 : 2,
                partial: wasCanceled ? 0 : 1,
                preserved: 0,
                skipped: wasCanceled ? 0 : 1,
                failed: 0,
                canceled: wasCanceled ? 3 : 0,
                wasCanceled,
                schemaUpgraded: false,
                startedAt: "2026-08-03T00:00:00Z",
                completedAt: "2026-08-03T00:01:00Z",
                items: [],
                warnings: wasCanceled ? ["任务由用户取消。"] : []
              };
            }
            case "cancel_notion_cover_backfill":
              notionCoverBackfillCanceled = true;
              return null;
            case "get_notion_standard_database_provisioning":
              return notionProvisioning;
            case "continue_notion_standard_database_provisioning": {
              if (!notionProvisioning || notionProvisioning.provisioningId !== args.provisioningId) {
                throw new Error("Notion provisioning mock 不存在");
              }
              const connection = {
                databaseId: notionAnalysis.databaseId,
                databaseName: "阅读成果库",
                databaseUrl: notionAnalysis.databaseUrl,
                titlePropertyId: "title-property-id",
                titlePropertyNameSnapshot: "名称",
                mappings: notionSuggestedMappings,
                schemaCheckedAt: String(nowSeconds),
                schemaFingerprint: "notion-standard-schema-e2e"
              };
              settingsState = {
                ...settingsState,
                integrationData: {
                  ...settingsState.integrationData,
                  notion: {
                    ...settingsState.integrationData.notion,
                    parentId: connection.databaseId,
                    parentType: "database",
                    databaseConnection: connection
                  }
                }
              };
              notionProvisioning = {
                provisioningId: args.provisioningId,
                phase: "complete",
                status: "complete",
                databaseId: connection.databaseId,
                dataSourceId: "data-source-e2e",
                url: connection.databaseUrl,
                title: "阅读成果库",
                connection,
                state: settingsState,
                views: readyNotionViews.map((view) => ({
                  ...view,
                  status: view.key === "recent" ? "reused" : "created"
                })),
                viewInitialization: "complete",
                warnings: [],
                lastError: null
              };
              return notionProvisioning;
            }
            case "resolve_notion_standard_database_provisioning":
              if (args.resolution === "confirmNotCreated" && args.confirm === true) {
                notionProvisioning = null;
                return null;
              }
              return notionProvisioning;
            case "save_notion_database_connection": {
              const connection = args.connection;
              settingsState = {
                ...settingsState,
                integrationData: {
                  ...settingsState.integrationData,
                  notion: {
                    ...settingsState.integrationData.notion,
                    parentId: connection.databaseId,
                    parentType: "database",
                    databaseConnection: connection
                  }
                }
              };
              return settingsState;
            }
            case "create_notion_standard_outcomes_database": {
              const connection = {
                databaseId: notionAnalysis.databaseId,
                databaseName: "阅读成果库",
                databaseUrl: notionAnalysis.databaseUrl,
                titlePropertyId: "title-property-id",
                titlePropertyNameSnapshot: "名称",
                mappings: notionSuggestedMappings,
                schemaCheckedAt: String(nowSeconds),
                schemaFingerprint: "notion-standard-schema-e2e"
              };
              settingsState = {
                ...settingsState,
                integrationData: {
                  ...settingsState.integrationData,
                  notion: {
                    ...settingsState.integrationData.notion,
                    parentId: connection.databaseId,
                    parentType: "database",
                    databaseConnection: connection
                  }
                }
              };
              notionProvisioning = {
                provisioningId: "provisioning-created-e2e",
                phase: "complete",
                status: "complete",
                databaseId: connection.databaseId,
                dataSourceId: "data-source-e2e",
                url: connection.databaseUrl,
                title: "阅读成果库",
                connection,
                state: settingsState,
                views: readyNotionViews,
                viewInitialization: "complete",
                warnings: [],
                lastError: null
              };
              return notionProvisioning;
            }
            case "get_remote_app_update_manifest":
              return {
                version: availableAppUpdate ? "1.0.14" : settingsState.appVersion,
                notes: availableAppUpdate
                  ? "移动端触控布局优化。\n\n- 修复底部导航遮挡主内容\n- 改善短视口弹窗和选区浮层可操作性\n- 统一关键按钮触控热区"
                  : "",
                publishedAt: "2026-07-19T08:00:00Z"
              };
            case "choose_custom_export_directory":
              return {
                path: "D:/wxreadmaster-exports"
              };
            case "save_custom_export_directory":
              settingsState = {
                ...settingsState,
                exportData: {
                  ...settingsState.exportData,
                  exportDir: args.targetDir || "D:/wxreadmaster-exports",
                  isCustomExportDir: true
                }
              };
              return {
                path: settingsState.exportData.exportDir,
                state: settingsState
              };
            case "reset_custom_export_directory":
              settingsState = {
                ...settingsState,
                exportData: {
                  ...settingsState.exportData,
                  exportDir: settingsState.exportData.defaultExportDir,
                  isCustomExportDir: false
                }
              };
              return {
                state: settingsState
              };
            case "export_diagnostics":
              return {
                fileName: "wxreadmaster-diagnostics-1725955200.md",
                path:
                  "C:/Users/RHZ/AppData/Roaming/wxreadmaster/exports/wxreadmaster-diagnostics-1725955200.md",
                exportedAt: String(nowSeconds)
              };
            case "export_local_data_backup":
              return {
                backupId: "wxreadmaster-backup-1725955200",
                path: "C:/Users/RHZ/AppData/Roaming/wxreadmaster/backups/wxreadmaster-backup-1725955200",
                exportedAt: String(nowSeconds),
                files: ["reading-cache.sqlite3", "reading-cache.sqlite3-wal"]
              };
            case "restore_local_data_backup":
              if (!args.confirm) {
                throw { message: "恢复本地备份需要显式确认。" };
              }
              return {
                restoredFrom: args.backupPath,
                restoredAt: String(nowSeconds),
                state: settingsState
              };
            case "choose_custom_data_directory":
              return {
                path: args.targetDir || "D:/wxreadmaster-data",
                state: settingsState
              };
            case "migrate_local_data_directory":
              if (!args.confirm) {
                throw { message: "迁移本地数据目录需要显式确认。" };
              }
              settingsState = {
                ...settingsState,
                localData: {
                  ...settingsState.localData,
                  dataDir: args.targetDir,
                  databasePath: `${args.targetDir}/reading-cache.sqlite3`,
                  isCustomDataDir: true
                }
              };
              return {
                previousDataDir: "C:/Users/RHZ/AppData/Roaming/wxreadmaster",
                dataDir: args.targetDir,
                migratedAt: String(nowSeconds),
                files: ["reading-cache.sqlite3", "reading-cache.sqlite3-wal"],
                state: settingsState,
                restartRequired: true
              };
            case "clear_ai_output_cache":
              if (!args.confirm) {
                throw { message: "清除 AI 输出缓存需要显式确认。" };
              }
              settingsState = {
                ...settingsState,
                localData: {
                  ...settingsState.localData,
                  cacheRowCount: Math.max(0, settingsState.localData.cacheRowCount - 3),
                  tableCounts: settingsState.localData.tableCounts.map((item) =>
                    item.table === "ai_outputs" ? { ...item, rowCount: 0 } : item
                  )
                }
              };
              return {
                deletedRows: 3,
                state: settingsState
              };
            case "clear_local_cache":
              return {
                deletedRows: 24,
                state: {
                  ...settingsState,
                  localData: {
                    ...settingsState.localData,
                    cacheRowCount: 0,
                    tableCounts: settingsState.localData.tableCounts.map((item) => ({
                      ...item,
                      rowCount: 0
                    }))
                  }
                }
              };
            default:
              throw new Error(`Unhandled mock command: ${cmd}`);
          }
        },
        runCallback: (id, event) => window.__e2eTauriCallbacks.get(id)?.(event),
        callbacks: window.__e2eTauriCallbacks,
        convertFileSrc: (filePath) => filePath,
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main" }
        }
      };
    },
    {
      hasCredential: options.hasCredential ?? true,
      hasImaCredential: options.hasImaCredential ?? false,
      availableAppUpdate: options.availableAppUpdate ?? false,
      hasAiCredential: options.hasAiCredential,
      longNoteCardContent: options.longNoteCardContent ?? false,
      longBulkExportList: options.longBulkExportList ?? false,
      longBookDetailChapters: options.longBookDetailChapters ?? false,
      manyBookReviewSummaries: options.manyBookReviewSummaries ?? false,
      bookReviewExportFailure: options.bookReviewExportFailure ?? false,
      bookReviewPairFailure: options.bookReviewPairFailure ?? false,
      bookReviewExportDelayMs: options.bookReviewExportDelayMs ?? 0,
      bulkExportFailure: options.bulkExportFailure ?? false,
      bulkExportCommandFailure: options.bulkExportCommandFailure ?? false,
      failBulkExportPreflightOnce: options.failBulkExportPreflightOnce ?? false,
      emptyData: options.emptyData ?? false,
      cachedBookDecision: options.cachedBookDecision ?? false,
      staleBookDecision: options.staleBookDecision ?? false,
      internalBookDecisionActions: options.internalBookDecisionActions ?? false,
      manyCandidateBooks: options.manyCandidateBooks ?? false,
      manyStatsItems: options.manyStatsItems ?? false,
      duplicateDashboardActions: options.duplicateDashboardActions ?? false,
      emptyCandidateStates: options.emptyCandidateStates ?? false,
      emptyReviewSignals: options.emptyReviewSignals ?? false,
      noRecentReadingEntries: options.noRecentReadingEntries ?? false,
      failReadingStatsSync: options.failReadingStatsSync ?? false,
      missingReadingReviewCache: options.missingReadingReviewCache ?? false,
      failShelfSyncOnce: options.failShelfSyncOnce ?? false,
      recentProgressPartialFailure: options.recentProgressPartialFailure ?? false,
      longStatsAction: options.longStatsAction ?? false,
      manyReadingAssistantThreads: options.manyReadingAssistantThreads ?? false,
      bookNotesMode: options.bookNotesMode ?? "ready",
      notebookLayoutFixture: options.notebookLayoutFixture ?? false,
      publicReviewsMode: options.publicReviewsMode,
      noteSynthesisMode: options.noteSynthesisMode,
      noteSynthesisPreviewFailure: options.noteSynthesisPreviewFailure ?? false,
      noteSyncCoverageMode: options.noteSyncCoverageMode,
      noteSyncMode: options.noteSyncMode,
      embeddingIndexMode: options.embeddingIndexMode,
      notionProvisioningMode: options.notionProvisioningMode ?? "none",
      notionCoverBackfillMode: options.notionCoverBackfillMode,
      notionAnalysisNetworkError: options.notionAnalysisNetworkError ?? false,
      t7SelectorStates: options.t7SelectorStates ?? false
    }
  );
}

async function readMobileBlockingDialogLayout(page: Page, dialogSelector: string) {
  return page.locator(dialogSelector).evaluate((dialog) => {
    const backdrop = dialog.closest<HTMLElement>(".reading-route-dialog-backdrop");
    const footer = dialog.querySelector<HTMLElement>(".reading-route-dialog-footer");
    const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
    if (!backdrop || !footer || !bottomNav) {
      throw new Error("移动端弹窗布局元素缺失");
    }

    const dialogRect = dialog.getBoundingClientRect();
    const footerRect = footer.getBoundingClientRect();
    const navRect = bottomNav.getBoundingClientRect();
    const touchTargets = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        [
          "button:not([disabled])",
          "input[type='search']:not([disabled])",
          "select:not([disabled])",
          ".book-decision-factor",
          ".book-decision-candidate label",
          ".reading-route-candidate-grid button:not([disabled])"
        ].join(", ")
      )
    ).filter((element, index, elements) => elements.indexOf(element) === index);
    const undersizedTargets = touchTargets
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          className: String(element.getAttribute("class") ?? ""),
          height: Math.round(rect.height),
          label: String(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40),
          tagName: element.tagName.toLowerCase(),
          width: Math.round(rect.width)
        };
      })
      .filter((target) => target.width > 0 && target.height > 0 && (target.width < 44 || target.height < 44));

    return {
      backdropZIndex: Number.parseInt(window.getComputedStyle(backdrop).zIndex || "0", 10),
      bottomNavZIndex: Number.parseInt(window.getComputedStyle(bottomNav).zIndex || "0", 10),
      dialogBottom: Math.round(dialogRect.bottom),
      dialogCanScroll: dialog.scrollHeight > dialog.clientHeight,
      dialogLeft: Math.round(dialogRect.left),
      dialogOverflowY: window.getComputedStyle(dialog).overflowY,
      dialogRight: Math.round(dialogRect.right),
      dialogTop: Math.round(dialogRect.top),
      footerBottom: Math.round(footerRect.bottom),
      footerTop: Math.round(footerRect.top),
      navTop: Math.round(navRect.top),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      undersizedTargets,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth
    };
  });
}

async function readVisibleTouchTargets(page: Page, selectors: string[]) {
  return page.evaluate((targetSelectors) => {
    const compact = (value: string | null | undefined) =>
      String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
    const isVisible = (element: HTMLElement) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();

      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth
      );
    };
    const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
    const bottomNavTop = bottomNav ? Math.round(bottomNav.getBoundingClientRect().top) : null;
    const readVisibleBounds = (element: HTMLElement, rect: DOMRect) => {
      let visibleTop = Math.max(0, rect.top);
      let visibleBottom = Math.min(window.innerHeight, rect.bottom, bottomNavTop ?? window.innerHeight);
      let current = element.parentElement;

      while (current) {
        const style = window.getComputedStyle(current);
        if (/(auto|scroll|hidden|clip)/.test(`${style.overflowY} ${style.overflowX}`)) {
          const currentRect = current.getBoundingClientRect();
          visibleTop = Math.max(visibleTop, currentRect.top);
          visibleBottom = Math.min(visibleBottom, currentRect.bottom);
        }
        current = current.parentElement;
      }

      return {
        visibleBottom: Math.round(visibleBottom),
        visibleHeight: Math.round(Math.max(0, visibleBottom - visibleTop)),
        visibleTop: Math.round(visibleTop)
      };
    };

    const targets = targetSelectors.flatMap((selector) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .filter(isVisible)
        .map((element) => {
          const rect = element.getBoundingClientRect();
          const visibleBounds = readVisibleBounds(element, rect);
          const probeX = Math.round(Math.min(Math.max(rect.left + rect.width / 2, 1), window.innerWidth - 1));
          const probeY = Math.round(
            Math.min(
              visibleBounds.visibleTop + visibleBounds.visibleHeight / 2,
              (bottomNavTop ?? window.innerHeight) - 2,
              window.innerHeight - 1
            )
          );
          const hitElement =
            visibleBounds.visibleHeight > 0 ? document.elementFromPoint(probeX, probeY) : null;

          return {
            bottomNavHitBlocked:
              visibleBounds.visibleHeight > 0 &&
              hitElement instanceof HTMLElement &&
              hitElement !== element &&
              !element.contains(hitElement),
            className: compact(element.getAttribute("class")),
            bottom: Math.round(rect.bottom),
            height: Math.round(rect.height),
            label: compact(
              element.getAttribute("aria-label") ||
                element.textContent ||
                element.getAttribute("placeholder")
            ),
            selector,
            tagName: element.tagName.toLowerCase(),
            top: Math.round(rect.top),
            visibleHeightAboveBottomNav: visibleBounds.visibleHeight,
            width: Math.round(rect.width)
          };
        })
        .filter((target) => target.visibleHeightAboveBottomNav >= 44)
    );

    return {
      bottomNavTop,
      bottomNavBlockedTargets: targets.filter(
        (target) => target.visibleHeightAboveBottomNav < 44 || target.bottomNavHitBlocked
      ),
      targets,
      undersizedTargets: targets.filter(
        (target) => target.width > 0 && target.height > 0 && (target.width < 44 || target.height < 44)
      )
    };
  }, selectors);
}

function expectMobileBlockingDialogLayout(layout: Awaited<ReturnType<typeof readMobileBlockingDialogLayout>>) {
  expect(layout.dialogLeft).toBeGreaterThanOrEqual(0);
  expect(layout.dialogRight).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.dialogTop).toBeGreaterThanOrEqual(0);
  expect(layout.dialogBottom).toBeLessThanOrEqual(layout.viewportHeight);
  expect(layout.footerTop).toBeGreaterThanOrEqual(0);
  expect(layout.footerBottom).toBeLessThanOrEqual(layout.viewportHeight);
  expect(["auto", "scroll", "hidden"]).toContain(layout.dialogOverflowY);
  expect(layout.backdropZIndex).toBeGreaterThan(layout.bottomNavZIndex);
  expect(layout.overflowX).toBe(false);
}

async function readMobileOverlayDialogLayout(
  page: Page,
  selectors: {
    actionsSelector: string;
    backdropSelector: string;
    dialogSelector: string;
  }
) {
  return page.locator(selectors.dialogSelector).evaluate((dialog, currentSelectors) => {
    const backdrop = document.querySelector<HTMLElement>(currentSelectors.backdropSelector);
    const actions = dialog.querySelector<HTMLElement>(currentSelectors.actionsSelector);
    const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
    if (!backdrop || !actions || !bottomNav) {
      throw new Error("移动端覆盖弹窗布局元素缺失");
    }

    const dialogRect = dialog.getBoundingClientRect();
    const actionsRect = actions.getBoundingClientRect();
    const navRect = bottomNav.getBoundingClientRect();
    const touchTargets = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        [
          "button:not([disabled])",
          "textarea:not([disabled])",
          "input:not([disabled])",
          "select:not([disabled])"
        ].join(", ")
      )
    );
    const undersizedTargets = touchTargets
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          className: String(element.getAttribute("class") ?? ""),
          height: Math.round(rect.height),
          label: String(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40),
          tagName: element.tagName.toLowerCase(),
          width: Math.round(rect.width)
        };
      })
      .filter((target) => target.width > 0 && target.height > 0 && (target.width < 44 || target.height < 44));

    return {
      actionsBottom: Math.round(actionsRect.bottom),
      actionsTop: Math.round(actionsRect.top),
      backdropZIndex: Number.parseInt(window.getComputedStyle(backdrop).zIndex || "0", 10),
      bottomNavZIndex: Number.parseInt(window.getComputedStyle(bottomNav).zIndex || "0", 10),
      dialogBottom: Math.round(dialogRect.bottom),
      dialogCanScroll: dialog.scrollHeight > dialog.clientHeight,
      dialogLeft: Math.round(dialogRect.left),
      dialogOverflowY: window.getComputedStyle(dialog).overflowY,
      dialogRight: Math.round(dialogRect.right),
      dialogTop: Math.round(dialogRect.top),
      navTop: Math.round(navRect.top),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      undersizedTargets,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth
    };
  }, selectors);
}

function expectMobileOverlayDialogLayout(layout: Awaited<ReturnType<typeof readMobileOverlayDialogLayout>>) {
  expect(layout.dialogLeft).toBeGreaterThanOrEqual(0);
  expect(layout.dialogRight).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.dialogTop).toBeGreaterThanOrEqual(0);
  expect(layout.dialogBottom).toBeLessThanOrEqual(layout.viewportHeight);
  expect(layout.actionsTop).toBeGreaterThanOrEqual(0);
  expect(layout.actionsBottom).toBeLessThanOrEqual(layout.viewportHeight);
  expect(["auto", "scroll", "hidden"]).toContain(layout.dialogOverflowY);
  expect(layout.backdropZIndex).toBeGreaterThan(layout.bottomNavZIndex);
  expect(layout.overflowX).toBe(false);
}

async function readMobileFormOverlayDialogLayout(
  page: Page,
  selectors: {
    actionsSelector: string;
    backdropSelector: string;
    dialogSelector: string;
  }
) {
  return page.locator(selectors.dialogSelector).evaluate((dialog, currentSelectors) => {
    const backdrop = document.querySelector<HTMLElement>(currentSelectors.backdropSelector);
    const actions = dialog.querySelector<HTMLElement>(currentSelectors.actionsSelector);
    const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
    if (!backdrop || !actions || !bottomNav) {
      throw new Error("移动端表单弹窗布局元素缺失");
    }

    const dialogRect = dialog.getBoundingClientRect();
    const actionsRect = actions.getBoundingClientRect();
    const navRect = bottomNav.getBoundingClientRect();
    const directControls = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        [
          "button:not([disabled])",
          "textarea:not([disabled])",
          "input:not([disabled]):not([type='checkbox']):not([type='radio'])",
          "select:not([disabled])"
        ].join(", ")
      )
    ).map((element) =>
      element.matches("input, textarea, select") ? element.closest<HTMLElement>("label") ?? element : element
    );
    const labeledChoiceControls = Array.from(
      dialog.querySelectorAll<HTMLInputElement>(
        "input[type='checkbox']:not([disabled]), input[type='radio']:not([disabled])"
      )
    )
      .map((input) => input.closest<HTMLElement>("label") ?? input)
      .filter((element, index, elements) => elements.indexOf(element) === index);
    const touchTargets = [...directControls, ...labeledChoiceControls];
    const undersizedTargets = touchTargets
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          className: String(element.getAttribute("class") ?? ""),
          height: Math.round(rect.height),
          label: String(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40),
          tagName: element.tagName.toLowerCase(),
          width: Math.round(rect.width)
        };
      })
      .filter((target) => target.width > 0 && target.height > 0 && (target.width < 44 || target.height < 44));

    return {
      actionsBottom: Math.round(actionsRect.bottom),
      actionsTop: Math.round(actionsRect.top),
      backdropZIndex: Number.parseInt(window.getComputedStyle(backdrop).zIndex || "0", 10),
      bottomNavZIndex: Number.parseInt(window.getComputedStyle(bottomNav).zIndex || "0", 10),
      dialogBottom: Math.round(dialogRect.bottom),
      dialogCanScroll: dialog.scrollHeight > dialog.clientHeight,
      dialogLeft: Math.round(dialogRect.left),
      dialogOverflowY: window.getComputedStyle(dialog).overflowY,
      dialogRight: Math.round(dialogRect.right),
      dialogTop: Math.round(dialogRect.top),
      navTop: Math.round(navRect.top),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      undersizedTargets,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth
    };
  }, selectors);
}

async function readMobileStandaloneDialogLayout(
  page: Page,
  selectors: {
    backdropSelector: string;
    dialogSelector: string;
  }
) {
  return page.locator(selectors.dialogSelector).evaluate((dialog, currentSelectors) => {
    const backdrop = document.querySelector<HTMLElement>(currentSelectors.backdropSelector);
    const bottomNav = document.querySelector<HTMLElement>(".bottom-nav");
    if (!backdrop || !bottomNav) {
      throw new Error("移动端独立弹窗布局元素缺失");
    }

    const dialogRect = dialog.getBoundingClientRect();
    const touchTargets = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        [
          "button:not([disabled])",
          "textarea:not([disabled])",
          "input:not([disabled])",
          "select:not([disabled])"
        ].join(", ")
      )
    );
    const undersizedTargets = touchTargets
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          className: String(element.getAttribute("class") ?? ""),
          height: Math.round(rect.height),
          label: String(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40),
          tagName: element.tagName.toLowerCase(),
          width: Math.round(rect.width)
        };
      })
      .filter((target) => target.width > 0 && target.height > 0 && (target.width < 44 || target.height < 44));

    return {
      backdropZIndex: Number.parseInt(window.getComputedStyle(backdrop).zIndex || "0", 10),
      bottomNavZIndex: Number.parseInt(window.getComputedStyle(bottomNav).zIndex || "0", 10),
      dialogBottom: Math.round(dialogRect.bottom),
      dialogCanScroll: dialog.scrollHeight > dialog.clientHeight,
      dialogLeft: Math.round(dialogRect.left),
      dialogOverflowY: window.getComputedStyle(dialog).overflowY,
      dialogRight: Math.round(dialogRect.right),
      dialogTop: Math.round(dialogRect.top),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      undersizedTargets,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth
    };
  }, selectors);
}

function expectMobileStandaloneDialogLayout(layout: Awaited<ReturnType<typeof readMobileStandaloneDialogLayout>>) {
  expect(layout.dialogLeft).toBeGreaterThanOrEqual(0);
  expect(layout.dialogRight).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.dialogTop).toBeGreaterThanOrEqual(0);
  expect(layout.dialogBottom).toBeLessThanOrEqual(layout.viewportHeight);
  expect(["auto", "scroll", "hidden"]).toContain(layout.dialogOverflowY);
  expect(layout.backdropZIndex).toBeGreaterThan(layout.bottomNavZIndex);
  expect(layout.overflowX).toBe(false);
}

async function openPrimaryNav(page: Page, label: string) {
  if (label === "书籍复盘" || label === "阅读指南" || label === "阅读报告") {
    await openReadingReviewSubNav(page, label);
    return;
  }

  await ensurePrimaryNavOpen(page);
  const navigationButton = page
    .locator(".sidebar")
    .getByRole("button", { name: label, exact: true });
  await expect(navigationButton).toBeVisible();
  await navigationButton.click();

  if (label === "设置") {
    await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
  }
}

async function openReadingAssistantFromStats(page: Page) {
  await openPrimaryNav(page, "统计");
  await page.getByLabel("打开 AI 阅读助手").click();
  const readingAssistant = page.getByRole("complementary", { name: "AI 阅读助手" });
  await expect(readingAssistant).toBeVisible();
  return readingAssistant;
}

async function sendReadingAssistantMessage(readingAssistant: Locator, message: string) {
  await readingAssistant.getByPlaceholder("问一个阅读问题").fill(message);
  await readingAssistant.getByRole("button", { name: "发送" }).click();
}

async function closeSettingsDialog(page: Page) {
  await page.getByRole("button", { name: "关闭设置" }).click();
  await expect(page.getByRole("dialog", { name: "设置" })).toHaveCount(0);
}

async function openSettingsCategory(page: Page, label: string) {
  await page.getByLabel("设置分类").getByRole("button", { name: label }).click();
}

async function openSettingsDiagnostics(page: Page) {
  await page.getByLabel("本地诊断").getByRole("button", { name: "展开" }).click();
}

async function closeSettingsDiagnostics(page: Page) {
  await page.getByLabel("本地诊断").getByRole("button", { name: "收起" }).click();
}

async function openShelfSubNav(page: Page, label: string) {
  await ensurePrimaryNavOpen(page);
  const shelfSubNav = page.getByLabel("书架子菜单");
  if ((await shelfSubNav.count()) === 0) {
    await page.locator(".sidebar").getByRole("button", { name: "书架", exact: true }).click();
  }

  await page.getByLabel("书架子菜单").getByRole("button", { name: label }).click();
}

async function openReadingReviewSubNav(page: Page, label: string) {
  await ensurePrimaryNavOpen(page);
  const reviewSubNav = page.getByLabel("复盘子菜单");
  if ((await reviewSubNav.count()) === 0) {
    await page.locator(".sidebar").getByRole("button", { name: "复盘", exact: true }).click();
    await expect(reviewSubNav).toBeVisible();
  }

  await reviewSubNav.getByRole("button", { name: label }).click();
}

async function ensurePrimaryNavOpen(page: Page) {
  const mobileTrigger = page.getByRole("button", { name: "打开主导航", exact: true });
  if (await mobileTrigger.isVisible()) {
    await mobileTrigger.click();
    await expect(page.locator(".sidebar")).toBeVisible();
  }
}

async function selectBookDecisionCandidate(page: Page, bookTitle: string) {
  await page.getByRole("button", { name: "下一步" }).click();
  const candidateSection = page.getByLabel("候选书选择");
  await expect(candidateSection).toContainText("已选 0 / 8");
  await candidateSection.getByRole("checkbox", { name: bookTitle }).check();
  await expect(candidateSection).toContainText("已选 1 / 8");
}

async function holdSettingsRead(page: Page, command: string) {
  await page.evaluate((command) => {
    const internals = window.__TAURI_INTERNALS__;
    const originalInvoke = internals.invoke.bind(internals);
    const gate = new Promise<void>((resolve) => {
      document.addEventListener("e2e-release-settings-read", () => resolve(), { once: true });
    });
    internals.invoke = async (...args) => {
      const response = originalInvoke(...args);
      return args[0] === command ? Promise.all([gate, response]).then(([, value]) => value) : response;
    };
  }, command);
  return () => page.evaluate(() => { document.dispatchEvent(new Event("e2e-release-settings-read")); });
}

async function getInvokeCount(page: Page, command: string) {
  return page.evaluate((cmd) => window.__e2eInvokeCounts?.[cmd] ?? 0, command);
}

async function getLastInvokeArgs(page: Page, command: string) {
  return page.evaluate((cmd) => window.__e2eInvokeArgs?.[cmd] ?? {}, command);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - window.innerWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

async function readDailyWorkbenchLayout(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector(".daily-workbench-panel");
    const primary = document.querySelector(".daily-workbench-primary");
    const secondary = document.querySelector(".daily-workbench-secondary");
    const title = primary?.querySelector("strong");
    const firstDetail = primary?.querySelector(".daily-workbench-detail");
    const workspace = document.querySelector(".workspace");
    const recentFirstRow = document.querySelector(".weread-overview-list > button");

    if (
      !(panel instanceof HTMLElement) ||
      !(primary instanceof HTMLElement) ||
      !(secondary instanceof HTMLElement) ||
      !(title instanceof HTMLElement) ||
      !(firstDetail instanceof HTMLElement) ||
      !(workspace instanceof HTMLElement) ||
      !(recentFirstRow instanceof HTMLElement)
    ) {
      throw new Error("今日工作台布局元素缺失");
    }

    const panelRect = panel.getBoundingClientRect();
    const titleRect = title.getBoundingClientRect();
    const firstDetailRect = firstDetail.getBoundingClientRect();
    const countGridColumns = (element: HTMLElement) =>
      window
        .getComputedStyle(element)
        .gridTemplateColumns.split(/\s+/)
        .filter(Boolean).length;

    return {
      viewportWidth: window.innerWidth,
      panelLeft: Math.round(panelRect.left),
      panelRight: Math.round(panelRect.right),
      primaryTop: primary.getBoundingClientRect().top,
      primaryBottom: primary.getBoundingClientRect().bottom,
      recentFirstRowTop: recentFirstRow.getBoundingClientRect().top,
      recentFirstRowBottom: recentFirstRow.getBoundingClientRect().bottom,
      workspaceTop: workspace.getBoundingClientRect().top,
      workspaceBottom: workspace.getBoundingClientRect().bottom,
      primaryGridColumnCount: countGridColumns(primary),
      secondaryGridColumnCount: countGridColumns(secondary),
      titleBottom: Math.round(titleRect.bottom),
      firstDetailTop: Math.round(firstDetailRect.top)
    };
  });
}

async function readDailyReadingCardLayout(page: Page) {
  return page.evaluate(() => {
    const card = document.querySelector(".daily-reading-card");
    const copy = document.querySelector(".daily-reading-card-copy");
    const footer = card?.querySelector("footer");
    const button = footer?.querySelector("button");

    if (
      !(card instanceof HTMLElement) ||
      !(copy instanceof HTMLElement) ||
      !(footer instanceof HTMLElement) ||
      !(button instanceof HTMLElement)
    ) {
      throw new Error("今日卡片布局元素缺失");
    }

    const cardRect = card.getBoundingClientRect();
    const copyRect = copy.getBoundingClientRect();
    const footerRect = footer.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();

    return {
      viewportWidth: window.innerWidth,
      panelLeft: Math.round(cardRect.left),
      panelRight: Math.round(cardRect.right),
      cardWidth: Math.round(cardRect.width),
      buttonWidth: Math.round(buttonRect.width),
      copyBottom: Math.round(copyRect.bottom),
      footerTop: Math.round(footerRect.top),
      gridColumnCount: window
        .getComputedStyle(card)
        .gridTemplateColumns.split(/\s+/)
        .filter(Boolean).length
    };
  });
}

async function readDashboardLocalProgressLayout(page: Page) {
  return page.evaluate(() => {
    const card = document.querySelector(".dashboard-local-progress-card");
    const metricGrid = document.querySelector(".dashboard-local-progress-grid");

    if (!(card instanceof HTMLElement) || !(metricGrid instanceof HTMLElement)) {
      throw new Error("本地进展布局元素缺失");
    }

    const cardRect = card.getBoundingClientRect();
    const countGridColumns = (element: HTMLElement) =>
      window
        .getComputedStyle(element)
        .gridTemplateColumns.split(/\s+/)
        .filter(Boolean).length;

    return {
      viewportWidth: window.innerWidth,
      panelLeft: Math.round(cardRect.left),
      panelRight: Math.round(cardRect.right),
      gridColumnCount: countGridColumns(card),
      metricGridColumnCount: countGridColumns(metricGrid)
    };
  });
}

async function expectBookDecisionTradeoffPillsCompact(page: Page) {
  const pills = page.getByLabel("取舍对比").locator(".book-decision-top-card > span");
  await expect(pills.first()).toBeVisible();

  const layouts = await pills.evaluateAll((elements) =>
    elements.map((element) => {
      const pillRect = element.getBoundingClientRect();
      const cardRect = element.closest(".book-decision-top-card")?.getBoundingClientRect();
      return {
        text: element.textContent?.trim() || "",
        height: Math.round(pillRect.height),
        width: Math.round(pillRect.width),
        cardWidth: Math.round(cardRect?.width ?? 0)
      };
    })
  );

  expect(layouts.length).toBeGreaterThanOrEqual(1);
  for (const layout of layouts) {
    expect(layout.height, `${layout.text} pill height`).toBeLessThanOrEqual(28);
    expect(layout.width, `${layout.text} pill width`).toBeLessThanOrEqual(96);
    expect(layout.width, `${layout.text} pill should not stretch to card width`).toBeLessThan(layout.cardWidth * 0.65);
  }
}

async function expectDarkModeSurfaceContrast(
  page: Page,
  samples: Array<{ label: string; locator: ReturnType<Page["locator"]> }>
) {
  await expect(page.locator(".app-frame")).toHaveAttribute("data-theme", /^(dark|system)$/);
  await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", "dark");

  for (const sample of samples) {
    await expect(sample.locator).toBeVisible();
    const colors = await sample.locator.evaluate((element) => {
      const heading = element.querySelector("h2, h3, h4, strong");
      const body = element.querySelector("p:not(.section-kicker), small");
      return {
        background: getComputedStyle(element).backgroundColor,
        heading: heading ? getComputedStyle(heading).color : "",
        body: body ? getComputedStyle(body).color : ""
      };
    });
    const background = parseCssColor(colors.background);
    expect(relativeLuminance(background), `${sample.label} background ${colors.background}`).toBeLessThan(0.25);

    if (colors.heading) {
      expect(
        contrastRatio(parseCssColor(colors.heading), background),
        `${sample.label} heading ${colors.heading} on ${colors.background}`
      ).toBeGreaterThanOrEqual(4.5);
    }
    if (colors.body) {
      expect(
        contrastRatio(parseCssColor(colors.body), background),
        `${sample.label} body ${colors.body} on ${colors.background}`
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
}

async function expectDarkModeControlContrast(
  page: Page,
  samples: Array<{ label: string; locator: ReturnType<Page["locator"]> }>
) {
  await expect(page.locator(".app-frame")).toHaveAttribute("data-effective-theme", "dark");

  for (const sample of samples) {
    await expect(sample.locator).toBeVisible();
    const colors = await sample.locator.evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      color: getComputedStyle(element).color
    }));
    const background = parseCssColor(colors.background);
    expect(relativeLuminance(background), `${sample.label} background ${colors.background}`).toBeLessThan(0.25);
    expect(
      contrastRatio(parseCssColor(colors.color), background),
      `${sample.label} text ${colors.color} on ${colors.background}`
    ).toBeGreaterThanOrEqual(4.5);
  }
}

function parseCssColor(value: string) {
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) {
    throw new Error(`Unsupported CSS color: ${value}`);
  }

  return {
    red: Number(match[1]),
    green: Number(match[2]),
    blue: Number(match[3])
  };
}

function relativeLuminance(color: { red: number; green: number; blue: number }) {
  const [red, green, blue] = [color.red, color.green, color.blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(
  first: { red: number; green: number; blue: number },
  second: { red: number; green: number; blue: number }
) {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);

  return (lighter + 0.05) / (darker + 0.05);
}
