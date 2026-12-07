import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ReadingAssistantBookReviewAction,
  ReadingAssistantBookCatalogAction,
  ReadingAssistantCategoryBooksAction,
  ReadingAssistantMarkdownLite,
  ReadingAssistantNoteSyncCoverageCard,
  ReadingAssistantNoteSyncPrompt,
  getNoteSyncPromptStatusLabel,
  ReadingAssistantNoteCountAction,
  ReadingAssistantNoteSearchAction,
  ReadingAssistantNoteSynthesisStatus,
  mergeReadingAssistantNoteSearchPages,
  ReadingAssistantRecommendedBookCard,
  formatReadingAssistantUsedContext,
  getReadingAssistantContextLabel
} from "./ReadingAssistantPanel";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn()
}));

describe("ReadingAssistantNoteSyncCoverageCard", () => {
  it("renders local note coverage and keeps the remote boundary explicit", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSyncCoverageCard
        coverage={{
          scope: "library",
          knownBookCount: 285,
          syncedBookCount: 282,
          partialBookCount: 3,
          localNoteCount: 10787,
          retrievableNoteCount: 10787,
          sourceCoverage: "partial",
          lastSuccessfulSyncAt: "2026-09-05T10:20:00+08:00",
          coverageRevision: "cov-20260905-001",
          remoteCompleteness: "unknown",
          indexState: {
            lexical: "ready",
            embedding: "notConfigured",
            embeddingFreshness: "unknown"
          },
          syncState: {
            section: "notes",
            status: "success",
            lastSuccessAt: "2026-09-05T10:20:00+08:00"
          }
        }}
        loading={false}
      />
    );

    expect(markup).toContain("笔记检索覆盖");
    expect(markup).toContain("本地已保存 10,787 条笔记");
    expect(markup).toContain("可检索 10,787 条");
    expect(markup).toContain("部分书籍已同步");
    expect(markup).toContain("词法检索已就绪");
    expect(markup).toContain("未配置语义模型，可继续使用词法检索");
    expect(markup).toContain("仅覆盖本地已同步数据，不会自动同步远端笔记");
  });

  it("explains that lexical retrieval remains available without embeddings", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSyncCoverageCard
        coverage={{
          scope: "book",
          knownBookCount: 1,
          syncedBookCount: 1,
          partialBookCount: 0,
          localNoteCount: 12,
          retrievableNoteCount: 10,
          sourceCoverage: "localSyncedOnly",
          coverageRevision: "cov-book-1",
          remoteCompleteness: "unknown",
          indexState: {
            lexical: "likeFallback",
            embedding: "notConfigured",
            embeddingFreshness: "unknown"
          }
        }}
        loading={false}
      />
    );

    expect(markup).toContain("词法检索可用（LIKE 回退）");
    expect(markup).toContain("未配置语义模型，可继续使用词法检索");
    expect(markup).toContain("本地已保存 12 条笔记");
    expect(markup).toContain("可检索 10 条");
  });

  it("surfaces sync and semantic index failures without hiding coverage counts", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSyncCoverageCard
        coverage={{
          scope: "library",
          knownBookCount: 2,
          syncedBookCount: 1,
          partialBookCount: 1,
          localNoteCount: 8,
          retrievableNoteCount: 8,
          sourceCoverage: "partial",
          coverageRevision: "cov-failed",
          remoteCompleteness: "unknown",
          indexState: {
            lexical: "missing",
            embedding: "failed",
            embeddingFreshness: "stale"
          },
          syncState: {
            section: "notes",
            status: "failed",
            lastAttemptAt: "2026-09-05T10:20:00+08:00",
            errorMessage: "网络不可用"
          }
        }}
        loading={false}
      />
    );

    expect(markup).toContain("最近同步失败：网络不可用");
    expect(markup).toContain("词法索引不可用");
    expect(markup).toContain("语义索引失败");
    expect(markup).toContain("本地已保存 8 条笔记");
  });

  it("renders loading and read errors as recoverable states", () => {
    const loadingMarkup = renderToStaticMarkup(
      <ReadingAssistantNoteSyncCoverageCard loading />
    );
    const errorMarkup = renderToStaticMarkup(
      <ReadingAssistantNoteSyncCoverageCard loading={false} error="覆盖摘要暂时不可用" />
    );

    expect(loadingMarkup).toContain("正在读取本地笔记覆盖");
    expect(errorMarkup).toContain("笔记覆盖暂不可用");
    expect(errorMarkup).toContain("覆盖摘要暂时不可用");
  });
});

describe("ReadingAssistantNoteSyncPrompt", () => {
  it("offers an explicit confirmation boundary for local-only results", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSyncPrompt
        action={{
          scope: "library",
          searchedBookCount: 2,
          queryText: "主题",
          mode: "lexical",
          coverage: "exhaustiveMatch",
          matchedItemCount: 0,
          includedItemCount: 0,
          truncated: false,
          hasMore: false,
          noteTypes: [],
          items: []
        }}
      />
    );

    expect(markup).toContain("当前结果基于本地已同步笔记");
    expect(markup).toContain("使用当前本地数据");
    expect(markup).toContain("同步全部可访问笔记后重搜");
  });

  it("exposes distinct labels for syncing, indexing, searching and cancellation", () => {
    const job = {
      id: "job-1",
      scope: "library" as const,
      reason: "readingAssistantNoteSearch",
      status: "cancel_requested" as const,
      confirmedByUser: true,
      willSearchAfterCompletion: true,
      totalBooks: 8,
      completedBooks: 3,
      receivedNotes: 100,
      committedNotes: 96,
      failedBooks: 0,
      createdAt: "100",
      updatedAt: "110"
    };

    expect(getNoteSyncPromptStatusLabel("syncingNotes", job)).toContain("3/8");
    expect(getNoteSyncPromptStatusLabel("updatingRetrievalIndex", job)).toContain("检索索引");
    expect(getNoteSyncPromptStatusLabel("searchingLocalNotes", job)).toContain("重搜");
    expect(getNoteSyncPromptStatusLabel("completed", job)).toContain("已停止");
  });

  it("does not present an unreliable page number as sync progress", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSyncPrompt
        action={{
          scope: "library",
          searchedBookCount: 1,
          queryText: "主题",
          mode: "lexical",
          coverage: "exhaustiveMatch",
          matchedItemCount: 0,
          includedItemCount: 0,
          truncated: false,
          hasMore: false,
          noteTypes: [],
          items: []
        }}
      />
    );

    expect(markup).not.toContain("第 0 页");
  });
});

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn()
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: vi.fn()
}));

describe("ReadingAssistantBookReviewAction", () => {
  it("uses distinct labels for AI assets and reading memory", () => {
    expect(getReadingAssistantContextLabel("aiAssetSummary")).toBe("资产摘要");
    expect(getReadingAssistantContextLabel("readingMemory")).toBe("阅读记忆");
    expect(getReadingAssistantContextLabel("bookCatalog")).toBe("分类书目");
    expect(getReadingAssistantContextLabel("aiAssetSummary")).not.toBe(
      getReadingAssistantContextLabel("readingMemory")
    );
  });

  it("renders the book review target and action button", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantBookReviewAction
        action={{
          bookId: "book_1",
          title: "富爸爸穷爸爸",
          author: "罗伯特·清崎",
          message: "这类笔记总结应进入书籍复盘，不走阅读指南。",
          ctaLabel: "生成书籍复盘"
        }}
        onOpenBookReview={() => undefined}
      />
    );

    expect(markup).toContain("这类笔记总结应进入书籍复盘，不走阅读指南。");
    expect(markup).toContain("富爸爸穷爸爸");
    expect(markup).toContain("罗伯特·清崎");
    expect(markup).toContain("生成书籍复盘");
    expect(markup).toContain("reading-assistant-book-review-button");
  });

  it("keeps the target visible when navigation is unavailable", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantBookReviewAction
        action={{
          bookId: "book_1",
          title: "富爸爸穷爸爸",
          message: "这类笔记总结应进入书籍复盘，不走阅读指南。",
          ctaLabel: "生成书籍复盘"
        }}
      />
    );

    expect(markup).toContain("富爸爸穷爸爸");
    expect(markup).not.toContain("reading-assistant-book-review-button");
  });
});

describe("ReadingAssistant M2 note synthesis status", () => {
  it("renders queued progress and only exposes an explicit continue action", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSynthesisStatus
        job={{
          id: "job-1",
          bookId: "book-1",
          status: "queued",
          sourceSnapshotHash: "hash",
          totalCount: 12,
          processedCount: 0,
          batchCount: 2,
          completedBatchCount: 0,
          failedBatchCount: 0,
          providerModel: "test-model",
          providerLabel: "Test Provider",
          consentConfirmedAt: "100",
          failedBatches: [],
          coverage: {
            totalCount: 12,
            processedCount: 0,
            pendingCount: 12,
            skippedEmptyCount: 0,
            skippedDuplicateCount: 0,
            failedItemCount: 0,
            fullSnapshot: false
          },
          createdAt: "100",
          updatedAt: "100"
        }}
        loading={false}
        onContinue={() => undefined}
        onRetry={() => undefined}
        onCancel={() => undefined}
      />
    );

    expect(markup).toContain("全量归纳已创建，等待继续");
    expect(markup).toContain("已处理 0 / 12 条");
    expect(markup).toContain("继续归纳");
    expect(markup).toContain("取消");
    expect(markup).not.toContain("重试失败批次");
  });

  it("renders failed batches with retry and never offers terminal continue", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSynthesisStatus
        job={{
          id: "job-2",
          bookId: "book-1",
          status: "failed",
          sourceSnapshotHash: "hash",
          totalCount: 12,
          processedCount: 6,
          batchCount: 2,
          completedBatchCount: 1,
          failedBatchCount: 1,
          providerModel: "test-model",
          providerLabel: "Test Provider",
          consentConfirmedAt: "100",
          failedBatches: [{ batchIndex: 1, sourceCount: 6, attemptCount: 1 }],
          coverage: {
            totalCount: 12,
            processedCount: 6,
            pendingCount: 6,
            skippedEmptyCount: 0,
            skippedDuplicateCount: 0,
            failedItemCount: 0,
            fullSnapshot: false
          },
          createdAt: "100",
          updatedAt: "100"
        }}
        loading={false}
        onContinue={() => undefined}
        onRetry={() => undefined}
        onCancel={() => undefined}
      />
    );

    expect(markup).toContain("失败批次：2");
    expect(markup).toContain("重试失败批次");
    expect(markup).not.toContain("继续归纳");
  });

  it("keeps a completed task actionable for opening the book review", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSynthesisStatus
        job={{
          id: "job-3",
          bookId: "book-1",
          status: "completed",
          sourceSnapshotHash: "hash",
          totalCount: 12,
          processedCount: 12,
          batchCount: 2,
          completedBatchCount: 2,
          failedBatchCount: 0,
          providerModel: "test-model",
          providerLabel: "Test Provider",
          consentConfirmedAt: "100",
          failedBatches: [],
          coverage: {
            totalCount: 12,
            processedCount: 12,
            pendingCount: 0,
            skippedEmptyCount: 0,
            skippedDuplicateCount: 0,
            failedItemCount: 0,
            fullSnapshot: true
          },
          createdAt: "100",
          updatedAt: "100"
        }}
        loading={false}
        onContinue={() => undefined}
        onRetry={() => undefined}
        onCancel={() => undefined}
        onOpenBookReview={() => undefined}
      />
    );

    expect(markup).toContain("全量归纳已完成");
    expect(markup).toContain("查看书籍复盘");
    expect(markup).not.toContain("继续归纳");
  });
});

describe("ReadingAssistant M0 note context", () => {
  it("formats sampled raw notes with included and available counts", () => {
    expect(
      formatReadingAssistantUsedContext({
        contextType: "rawBookNotes",
        label: "原始笔记",
        sourceRefs: ["notes:book_1"],
        itemCount: 20,
        availableItemCount: 592,
        coverage: "sampled",
        truncated: true
      })
    ).toBe("原始笔记 · 已调用 20 / 本地 592 · 抽样");
  });

  it("keeps the legacy context format when no available count exists", () => {
    expect(
      formatReadingAssistantUsedContext({
        contextType: "rawBookNotes",
        label: "原始笔记片段",
        sourceRefs: ["notes:book_1"],
        itemCount: 20
      })
    ).toBe("原始笔记片段 · 20");
  });

  it("renders deterministic note counts", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteCountAction
        action={{
          bookId: "book_1",
          title: "深度工作",
          totalCount: 592,
          highlightCount: 530,
          thoughtCount: 62,
          message: "本地可验证笔记数量"
        }}
      />
    );

    expect(markup).toContain("《深度工作》");
    expect(markup).toContain("592");
    expect(markup).toContain("530");
    expect(markup).toContain("62");
    expect(markup).toContain("笔记总数");
  });
});

describe("ReadingAssistantRecommendedBookCard", () => {
  it("keeps recommendation actions below the book detail sections", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantRecommendedBookCard
        book={{
          title: "创业维艰",
          author: "本·霍洛维茨",
          reason: "硅谷顶级创业者的实战回忆录，聚焦公司生死存亡时刻的真实决策。",
          fit: "能补足《奥尔特曼传》的组织管理视角，适合在技术阅读之间切换语境。",
          risk: "管理案例密度较高，不适合想轻松阅读时打开。"
        }}
      />
    );

    expect(markup).toContain("reading-assistant-recommendation-footer");
    expect(markup).toContain("为什么推荐");
    expect(markup).toContain("适合你");
    expect(markup).toContain("取舍");
    expect(markup).toContain("搜索确认");
    expect(markup).toContain("加入本地候选");
    expect(markup.indexOf("reading-assistant-recommendation-body")).toBeLessThan(
      markup.indexOf("reading-assistant-recommendation-actions")
    );
  });
});

describe("ReadingAssistantMarkdownLite", () => {
  it("marks compact section labels and their following lists", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantMarkdownLite
        content={"当前可验证口径：全部历史。\n\n下一步：\n- 确认作者和版本。\n- 加入本地候选。"}
      />
    );

    expect(markup).toContain("reading-assistant-markdown-lite-label");
    expect(markup).toContain("reading-assistant-markdown-lite-list is-after-label");
    expect(markup).toContain("确认作者和版本");
    expect(markup).toContain("加入本地候选");
  });
});

describe("ReadingAssistantCategoryBooksAction", () => {
  it("renders local category books with separate stats count", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantCategoryBooksAction
        action={{
          categoryLabel: "经济理财",
          matchedCategoryTitles: ["经济理财"],
          queryStatus: "partial",
          totalStatCount: 4,
          totalStatReadingTimeText: "3小时28分钟",
          listedCount: 1,
          message: "当前本地明细可验证到 1 本。",
          books: [
            {
              bookId: "book_money",
              title: "小狗钱钱",
              author: "博多·舍费尔",
              category: "经济理财",
              progressPercent: 100,
              isFinished: true,
              readingTimeText: "1小时",
              source: "书架"
            }
          ]
        }}
      />
    );

    expect(markup).toContain("经济理财 · 本地可列 1 本 / 统计 4 本");
    expect(markup).toContain("小狗钱钱");
    expect(markup).toContain("博多·舍费尔");
    expect(markup).toContain("已读完");
    expect(markup).toContain("统计阅读时长 3小时28分钟");
  });

  it("distinguishes a reading record from a completed book", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantCategoryBooksAction
        action={{
          categoryLabel: "经济理财",
          matchedCategoryTitles: ["经济理财"],
          queryStatus: "found",
          listedCount: 1,
          message: "当前本地明细可验证到 1 本。",
          books: [
            {
              bookId: "book_started",
              title: "慢慢变富",
              category: "经济理财",
              progressPercent: 42,
              isFinished: false,
              source: "书架"
            }
          ]
        }}
      />
    );

    expect(markup).toContain("有阅读记录");
    expect(markup).not.toContain("已读完");
  });

  it("renders openable local books as buttons", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantCategoryBooksAction
        action={{
          categoryLabel: "经济理财",
          matchedCategoryTitles: ["经济理财"],
          queryStatus: "found",
          totalStatCount: 1,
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
              source: "书架"
            }
          ]
        }}
        onOpenBookDetail={() => undefined}
        canOpenBookDetail={() => true}
      />
    );

    expect(markup).toContain("<button");
    expect(markup).toContain("reading-assistant-category-book is-clickable");
    expect(markup).toContain("小狗钱钱");
  });

  it("renders note search coverage and keeps protected note text hidden", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSearchAction
        action={{
          scope: "book",
          bookId: "book_1",
          title: "深度工作",
          searchedBookCount: 1,
          diagnostic: "本次使用本地词法检索；精确短语和需要完整匹配的查询不会混入语义结果。",
          queryText: "宽恕",
          mode: "lexical",
          coverage: "exhaustiveMatch",
          availableItemCount: 4,
          matchedItemCount: 2,
          matchedCountMeaning: "exactLexicalMatches",
          includedItemCount: 1,
          truncated: true,
          hasMore: false,
          noteTypes: ["highlight", "thought"],
          items: [
            {
              documentId: "note:highlight:h1",
              sourceId: "h1",
              bookId: "book_1",
              noteType: "highlight",
              chapterTitle: "第二章"
            }
          ]
        }}
      />
    );

    expect(markup).toContain("词面全部匹配");
    expect(markup).toContain("本次使用本地词法检索");
    expect(markup).toContain("本地可检索 4 条 · 匹配 2 条 · 展示 1 条");
    expect(markup).toContain("第二章");
    expect(markup).toContain("开启原始笔记展示后可查看正文");
  });

  it("labels hybrid counts as candidates instead of complete matches", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSearchAction
        action={{
          scope: "library",
          searchedBookCount: 3,
          queryText: "理财",
          mode: "hybrid",
          coverage: "sampled",
          availableItemCount: 10787,
          matchedItemCount: 490,
          matchedCountMeaning: "hybridCandidates",
          includedItemCount: 0,
          truncated: true,
          hasMore: false,
          noteTypes: ["highlight", "thought"],
          items: []
        }}
      />
    );

    expect(markup).toContain("本地可检索 10787 条 · 候选 490 条 · 展示 0 条");
  });

  it("keeps legacy exhaustive lexical actions labeled as matches", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSearchAction
        action={{
          scope: "book",
          bookId: "book_1",
          searchedBookCount: 1,
          queryText: "宽恕",
          mode: "lexical",
          coverage: "exhaustiveMatch",
          matchedItemCount: 2,
          includedItemCount: 1,
          truncated: true,
          hasMore: false,
          noteTypes: ["highlight"],
          items: []
        }}
      />
    );

    expect(markup).toContain("词面全部匹配 · 词法检索 · 匹配 2 条 · 展示 1 条");
  });

  it("labels hybrid fallback note searches as local lexical retrieval", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSearchAction
        action={{
          scope: "book",
          bookId: "book_1",
          searchedBookCount: 1,
          queryText: "宽恕",
          mode: "hybridFallback",
          coverage: "sampled",
          matchedItemCount: 1,
          includedItemCount: 1,
          truncated: false,
          hasMore: false,
          noteTypes: ["highlight"],
          items: []
        }}
      />
    );

    expect(markup).toContain("本地词法回退");
  });

  it("renders structured retrieval diagnostics and keeps the reason actionable", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSearchAction
        action={{
          scope: "library",
          searchedBookCount: 3,
          queryText: "消费主义焦虑",
          mode: "hybridFallback",
          coverage: "sampled",
          matchedItemCount: 2,
          includedItemCount: 2,
          truncated: false,
          hasMore: false,
          noteTypes: ["highlight"],
          diagnostic: {
            scope: "library",
            strategy: "hybridFallback",
            availableItemCount: 12,
            matchedItemCount: 2,
            includedItemCount: 2,
            coverage: "sampled",
            indexStatus: "ready",
            reason: "providerSettingsChanged"
          },
          items: []
        }}
      />
    );

    expect(markup).toContain("语义索引与当前 Provider 设置不一致");
  });

  it("renders library note search scope and book provenance", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantNoteSearchAction
        action={{
          scope: "library",
          searchedBookCount: 2,
          queryText: "消费主义焦虑",
          mode: "hybrid",
          coverage: "sampled",
          matchedItemCount: 1,
          includedItemCount: 1,
          truncated: false,
          hasMore: false,
          noteTypes: ["highlight"],
          items: [
            {
              documentId: "note:highlight:h1",
              sourceId: "h1",
              bookId: "book_1",
              bookTitle: "纳瓦尔宝典",
              noteType: "highlight"
            }
          ]
        }}
      />
    );

    expect(markup).toContain("我的笔记");
    expect(markup).toContain("涉及 2 本书");
    expect(markup).toContain("《纳瓦尔宝典》");
  });

  it("deduplicates replayed note pages and derives the displayed count", () => {
    const current = {
      scope: "book" as const,
      bookId: "book_1",
      searchedBookCount: 1,
      queryText: "宽恕",
      mode: "lexical" as const,
      coverage: "exhaustiveMatch" as const,
      matchedItemCount: 3,
      includedItemCount: 1,
      truncated: true,
      hasMore: true,
      nextCursor: "sort:1:100:note:highlight:h1",
      noteTypes: ["highlight" as const],
      items: [
        {
          documentId: "note:highlight:h1",
          sourceId: "h1",
          bookId: "book_1",
          noteType: "highlight" as const
        }
      ]
    };
    const next = {
      ...current,
      includedItemCount: 2,
      hasMore: false,
      nextCursor: undefined,
      items: [
        current.items[0],
        {
          documentId: "note:thought:t1",
          sourceId: "t1",
          bookId: "book_1",
          noteType: "thought" as const
        }
      ]
    };

    expect(mergeReadingAssistantNoteSearchPages(current, next)).toMatchObject({
      includedItemCount: 2,
      truncated: true,
      hasMore: false,
      nextCursor: undefined,
      items: [
        { documentId: "note:highlight:h1" },
        { documentId: "note:thought:t1" }
      ]
    });
  });

  it("keeps category books static when the book is not available in the shelf", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantCategoryBooksAction
        action={{
          categoryLabel: "经济理财",
          matchedCategoryTitles: ["经济理财"],
          queryStatus: "partial",
          totalStatCount: 1,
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
              source: "统计缓存"
            }
          ]
        }}
        onOpenBookDetail={() => undefined}
        canOpenBookDetail={() => false}
      />
    );

    expect(markup).not.toContain("<button");
    expect(markup).not.toContain("is-clickable");
    expect(markup).toContain("小狗钱钱");
  });

  it("keeps the missing-details boundary visible", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantCategoryBooksAction
        action={{
          categoryLabel: "经济理财",
          matchedCategoryTitles: ["经济理财"],
          queryStatus: "partial",
          totalStatCount: 34,
          listedCount: 0,
          message: "统计有聚合，但本地无明细。",
          books: []
        }}
      />
    );

    expect(markup).toContain("经济理财 · 本地可列 0 本 / 统计 34 本");
    expect(markup).toContain("统计总数不会被展开成伪书名");
  });
});

describe("ReadingAssistantBookCatalogAction", () => {
  it("renders local title matches without treating metadata-only books as read", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantBookCatalogAction
        action={{
          queryKind: "title",
          queryText: "富爸爸",
          queryStatus: "found",
          matchedMetadataCount: 3,
          matchedReadingCount: 2,
          listedCount: 2,
          truncated: false,
          message: "本机书目中找到 2 本相关书籍。",
          books: [
            {
              bookId: "book_finished",
              title: "富爸爸穷爸爸",
              author: "罗伯特·清崎",
              matchReason: "titlePrefix",
              readStatus: "finished",
              progressPercent: 98,
              totalNoteCount: 426,
              highlightCount: 405,
              thoughtCount: 15,
              sources: ["shelf", "progress", "notebookBooks"]
            },
            {
              bookId: "book_started",
              title: "富爸爸投资指南",
              author: "罗伯特·清崎",
              matchReason: "titlePrefix",
              readStatus: "started",
              progressPercent: 13,
              sources: ["shelf", "progress"]
            }
          ],
          diagnostics: {
            catalogCoverage: "complete",
            missingReasons: [],
            sourceUpdatedAt: { catalog: "200", progress: "210", noteSummary: "220" }
          }
        }}
        onOpenBookDetail={() => undefined}
        canOpenBookDetail={() => true}
      />
    );

    expect(markup).toContain("富爸爸”相关书籍 · 有阅读证据 2 本");
    expect(markup).toContain("本地匹配 3 本");
    expect(markup).toContain("富爸爸穷爸爸");
    expect(markup).toContain("已读完");
    expect(markup).toContain("426 条笔记");
    expect(markup).toContain("富爸爸投资指南");
    expect(markup).toContain("有阅读记录");
    expect(markup).toContain("笔记统计未同步");
    expect(markup).toContain("标题前缀匹配");
    expect(markup).toContain("reading-assistant-category-book is-clickable");
  });

  it("renders metadata matches that still need reading confirmation", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantBookCatalogAction
        action={{
          queryKind: "title",
          queryText: "富爸爸",
          queryStatus: "partial",
          matchedMetadataCount: 3,
          matchedReadingCount: 0,
          listedCount: 0,
          truncated: false,
          message: "本机书目中找到 3 本匹配的书，但没有符合已读完条件的记录。",
          books: [],
          unconfirmedBooks: [
            {
              bookId: "archived_book",
              title: "富爸爸穷爸爸",
              author: "罗伯特·清崎",
              matchReason: "titlePrefix",
              readStatus: "unknown",
              progressPercent: 99,
              sources: ["detail", "progress"]
            }
          ],
          diagnostics: {
            catalogCoverage: "complete",
            missingReasons: [],
            sourceUpdatedAt: { catalog: "200", progress: "210" }
          }
        }}
        onOpenBookDetail={() => undefined}
        canOpenBookDetail={() => true}
      />
    );

    expect(markup).toContain("匹配但待确认 1 本");
    expect(markup).toContain("匹配到书目，但暂时没有符合本次阅读状态条件的记录");
    expect(markup).toContain("富爸爸穷爸爸");
    expect(markup).toContain("99%");
    expect(markup).toContain("reading-assistant-category-book is-clickable");
  });

  it("offers a shelf sync CTA when the local catalog is incomplete", () => {
    const markup = renderToStaticMarkup(
      <ReadingAssistantBookCatalogAction
        action={{
          queryKind: "title",
          queryText: "富爸爸",
          queryStatus: "partial",
          matchedMetadataCount: 0,
          matchedReadingCount: 0,
          listedCount: 0,
          truncated: false,
          message: "本地书目缓存不可用。",
          books: [],
          diagnostics: {
            catalogCoverage: "unavailable",
            missingReasons: ["bookMetadataNotSynced"]
          }
        }}
        onSyncShelf={() => undefined}
      />
    );

    expect(markup).toContain("本地书目缓存不完整");
    expect(markup).toContain("同步书架");
    expect(markup).toContain("reading-assistant-catalog-sync-button");
  });
});
