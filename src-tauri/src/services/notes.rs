use std::{
    collections::BTreeSet,
    fs,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

use crate::{
    db,
    errors::AppError,
    export::{
        bulk::{
            build_bulk_export_preflight, bulk_external_targets, chunk_bulk_export_jobs,
            ima_batch_not_sent_result, ima_batch_should_stop, normalize_bulk_export_concurrency,
            serialize_bulk_export_index, serialize_bulk_export_report, BulkExportItemStatus,
            BulkExportPreflight, BulkExportPreflightItem, BulkExportReport, BulkExportResultItem,
            BulkExportStrategy,
        },
        dispatcher::export_document_targets_with_notion_blocks,
        document::ExportDocument,
        markdown::{serialize_book_ai_summary_markdown, serialize_book_notes_markdown},
        notion_blocks::build_book_notes_blocks,
        targets::{
            ExportTargetError, ExportTargetResult, ExportTargetStatus, ExternalExportTarget,
            MultiTargetExportRequest, MultiTargetExportResponse,
        },
    },
    mappers::notes::{
        build_book_notes_record, map_bookmark_list_response, map_mine_reviews_page,
        map_notebook_overview_page, BookNotesRecord, BookmarkListRecord, HighlightRecord,
        NotebookBookRecord, ThoughtRecord,
    },
    repositories::{
        cache::RawCacheRepository,
        sync_state::{SyncStateRecord, SyncStateRepository},
    },
    services::{
        ai::{
            AiCachedOutputRecord, BookAiSummary, BookAiSummaryResponse, BookAiSummarySource,
            BOOK_NOTES_SUMMARY_FEATURE, BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        },
        retrieval::rebuild_book_retrieval_documents,
        weread_deep_link::build_weread_source_link,
        weread_gateway::{WereadApi, WereadGateway},
    },
};

const NOTES_SECTION: &str = "notes";
const NOTES_CACHE_NAMESPACE: &str = "notes";
const NOTEBOOK_CACHE_KEY: &str = "notebook-overview";
const DEFAULT_NOTEBOOK_PAGE_SIZE: i64 = 100;
const DEFAULT_REVIEW_PAGE_SIZE: i64 = 20;
const MAX_PAGE_SIZE: i64 = 100;
const MAX_PAGES: usize = 500;
const BULK_EXPORT_PROGRESS_EVENT: &str = "bulk-export-progress";
const NO_EXPORTABLE_NOTES_AFTER_SYNC_MESSAGE: &str = "同步完成，但没有划线或想法可导出。";
const NO_EXPORTABLE_NOTES_AFTER_SYNC_SKIP_REASON: &str =
    "同步完成，但没有可导出的划线或想法，已跳过。";

static BULK_EXPORT_CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookOverviewSummary {
    pub total_book_count: i64,
    pub total_note_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookOverviewResponse {
    pub books: Vec<NotebookBookRecord>,
    pub summary: NotebookOverviewSummary,
    pub sync_state: Option<SyncStateRecord>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NoteSyncCoverageScope {
    Book(String),
    KnownBooks,
    Library,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteSyncIndexState {
    pub lexical: String,
    pub embedding: String,
    pub embedding_freshness: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteSyncCoverage {
    pub scope: String,
    pub known_book_count: usize,
    pub synced_book_count: usize,
    pub partial_book_count: usize,
    pub local_note_count: usize,
    pub retrievable_note_count: usize,
    pub source_coverage: String,
    pub last_successful_sync_at: Option<String>,
    pub coverage_revision: String,
    pub remote_completeness: String,
    pub index_state: NoteSyncIndexState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_state: Option<SyncStateRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportBookNotesMarkdownResponse {
    pub book_id: String,
    pub file_name: String,
    pub path: String,
    pub exportable_count: usize,
    pub bookmark_content_notice: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkExportRequest {
    pub strategy: BulkExportStrategy,
    pub selected_book_ids: Option<Vec<String>>,
    pub concurrency: Option<usize>,
    pub exclude_without_exportable_notes: Option<bool>,
    /// 多目标选择。缺省等价于仅 Markdown（旧前端兼容）；
    /// 选择 Obsidian / Notion / Ima 时，Markdown 仍写入批量目录作为兜底。
    pub targets: Option<MultiTargetExportRequest>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkExportResponse {
    pub export_id: String,
    pub path: String,
    pub exported_at: String,
    pub files: Vec<String>,
    pub report: BulkExportReport,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
enum BulkExportProgressPhase {
    Preparing,
    ExportingCached,
    Syncing,
    WritingReport,
    Completed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BulkExportProgressBook {
    book_id: String,
    title: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BulkExportProgressLatest {
    book_id: String,
    title: String,
    status: BulkExportItemStatus,
    reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BulkExportProgress {
    phase: BulkExportProgressPhase,
    total: usize,
    completed: usize,
    exported: usize,
    failed: usize,
    skipped: usize,
    canceled: usize,
    active: Vec<BulkExportProgressBook>,
    latest: Option<BulkExportProgressLatest>,
    message: String,
}

#[derive(Debug)]
struct BulkExportProgressTracker {
    total: usize,
    completed: usize,
    exported: usize,
    failed: usize,
    skipped: usize,
    canceled: usize,
    latest: Option<BulkExportProgressLatest>,
}

#[derive(Debug, Clone)]
struct BulkExportSyncJob {
    order: usize,
    item: BulkExportPreflightItem,
}

#[derive(Debug)]
struct PreparedBulkExportItem {
    order: usize,
    book_id: String,
    title: String,
    author: Option<String>,
    status: BulkExportItemStatus,
    notes_file: Option<String>,
    reason: String,
}

impl BulkExportProgressTracker {
    fn new(total: usize) -> Self {
        Self {
            total,
            completed: 0,
            exported: 0,
            failed: 0,
            skipped: 0,
            canceled: 0,
            latest: None,
        }
    }

    fn record(&mut self, item: &PreparedBulkExportItem) {
        self.completed += 1;
        match item.status {
            BulkExportItemStatus::Exported => self.exported += 1,
            BulkExportItemStatus::Failed => self.failed += 1,
            BulkExportItemStatus::Canceled => self.canceled += 1,
            BulkExportItemStatus::Skipped => self.skipped += 1,
            BulkExportItemStatus::Ready
            | BulkExportItemStatus::NeedsSync
            | BulkExportItemStatus::NoContent => {}
        }
        self.latest = Some(BulkExportProgressLatest {
            book_id: item.book_id.clone(),
            title: item.title.clone(),
            status: item.status.clone(),
            reason: item.reason.clone(),
        });
    }

    fn emit(
        &self,
        app: &AppHandle,
        phase: BulkExportProgressPhase,
        active: Vec<BulkExportProgressBook>,
        message: String,
    ) {
        let _ = app.emit(
            BULK_EXPORT_PROGRESS_EVENT,
            BulkExportProgress {
                phase,
                total: self.total,
                completed: self.completed,
                exported: self.exported,
                failed: self.failed,
                skipped: self.skipped,
                canceled: self.canceled,
                active,
                latest: self.latest.clone(),
                message,
            },
        );
    }
}

pub struct NotesService {
    app: AppHandle,
}

impl NotesService {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    pub async fn get_notebook_overview(
        &self,
        count: Option<i64>,
    ) -> Result<NotebookOverviewResponse, AppError> {
        let page_size = clamp_page_size(count, DEFAULT_NOTEBOOK_PAGE_SIZE);
        let started_at = current_unix_seconds();
        let mut connection = self.open_connection()?;
        SyncStateRepository::new(&connection)
            .mark_syncing(NOTES_SECTION, &started_at)
            .map_err(AppError::from)?;

        let result = match WereadGateway::new(self.app.clone()) {
            Ok(gateway) => fetch_all_notebooks(&gateway, page_size).await,
            Err(error) => Err(error),
        };

        match result {
            Ok((books, raw_pages)) => {
                let completed_at = current_unix_seconds();
                let mut books = dedupe_notebook_books(books);
                books.sort_by(|left, right| {
                    right
                        .total_note_count
                        .cmp(&left.total_note_count)
                        .then_with(|| right.sort.cmp(&left.sort))
                        .then_with(|| left.title.cmp(&right.title))
                });

                let transaction = connection.transaction().map_err(AppError::from)?;
                replace_notebook_books(&transaction, &books, &completed_at)?;
                RawCacheRepository::new(&transaction)
                    .put_json(
                        NOTES_CACHE_NAMESPACE,
                        NOTEBOOK_CACHE_KEY,
                        &json!({ "pages": raw_pages }),
                        &completed_at,
                    )
                    .map_err(AppError::from)?;
                SyncStateRepository::new(&transaction)
                    .mark_success(NOTES_SECTION, &completed_at)
                    .map_err(AppError::from)?;
                transaction.commit().map_err(AppError::from)?;

                Ok(NotebookOverviewResponse {
                    summary: summarize_notebook_books(&books),
                    books,
                    sync_state: SyncStateRepository::new(&connection)
                        .get(NOTES_SECTION)
                        .map_err(AppError::from)?,
                })
            }
            Err(error) => {
                let attempted_at = current_unix_seconds();
                let error_message = error
                    .diagnostic_message()
                    .unwrap_or_else(|| error.user_message());
                SyncStateRepository::new(&connection)
                    .mark_failed(NOTES_SECTION, &attempted_at, error.code(), &error_message)
                    .map_err(AppError::from)?;

                Err(error)
            }
        }
    }

    /// 仅枚举远端可访问书籍，不写入 notebook_books 或全局 notes 同步状态。
    /// 笔记同步任务使用此入口建立自己的书籍队列，避免覆盖用户已有的本地书籍目录。
    pub async fn list_remote_notebook_books(
        &self,
        count: Option<i64>,
    ) -> Result<Vec<NotebookBookRecord>, AppError> {
        let page_size = clamp_page_size(count, DEFAULT_NOTEBOOK_PAGE_SIZE);
        let gateway = WereadGateway::new(self.app.clone())?;
        let (books, _) = fetch_all_notebooks(&gateway, page_size).await?;
        let mut books = dedupe_notebook_books(books);
        sort_notebook_books(&mut books);
        Ok(books)
    }

    pub async fn get_book_notes(&self, book_id: String) -> Result<BookNotesRecord, AppError> {
        let normalized_book_id = normalize_book_id(&book_id)?;
        let started_at = current_unix_seconds();
        let mut connection = self.open_connection()?;
        SyncStateRepository::new(&connection)
            .mark_syncing(NOTES_SECTION, &started_at)
            .map_err(AppError::from)?;

        let result = match WereadGateway::new(self.app.clone()) {
            Ok(gateway) => fetch_book_notes(&gateway, &normalized_book_id).await,
            Err(error) => Err(error),
        };

        match result {
            Ok((bookmark_raw, bookmark_record, thoughts, review_raw_pages)) => {
                let completed_at = current_unix_seconds();
                let notes = commit_fetched_book_notes(
                    &mut connection,
                    &normalized_book_id,
                    bookmark_raw,
                    bookmark_record,
                    thoughts,
                    review_raw_pages,
                    &completed_at,
                    true,
                )?;
                Ok(notes)
            }
            Err(error) => {
                let attempted_at = current_unix_seconds();
                let error_message = error
                    .diagnostic_message()
                    .unwrap_or_else(|| error.user_message());
                SyncStateRepository::new(&connection)
                    .mark_failed(NOTES_SECTION, &attempted_at, error.code(), &error_message)
                    .map_err(AppError::from)?;

                Err(error)
            }
        }
    }

    /// 为可恢复的笔记同步任务写入单本书的源数据。
    /// 该入口不修改全局 notes 同步状态，避免后台任务与用户手动同步互相覆盖状态。
    pub async fn sync_book_notes_for_task(
        &self,
        book_id: String,
        job_id: &str,
        execution_id: &str,
    ) -> Result<BookNotesRecord, AppError> {
        let normalized_book_id = normalize_book_id(&book_id)?;
        let mut connection = self.open_connection()?;
        let gateway = WereadGateway::new(self.app.clone())?;
        let (bookmark_raw, bookmark_record, thoughts, review_raw_pages) =
            fetch_book_notes(&gateway, &normalized_book_id).await?;
        let completed_at = current_unix_seconds();
        commit_fetched_book_notes_with_execution(
            &mut connection,
            &normalized_book_id,
            bookmark_raw,
            bookmark_record,
            thoughts,
            review_raw_pages,
            &completed_at,
            false,
            job_id,
            execution_id,
        )
    }

    pub fn get_note_sync_coverage(
        &self,
        scope: String,
        book_id: Option<String>,
    ) -> Result<NoteSyncCoverage, AppError> {
        let scope = parse_note_sync_coverage_scope(&scope, book_id)?;
        let connection = self.open_connection()?;
        read_note_sync_coverage(&connection, scope)
    }

    pub async fn export_book_notes_markdown(
        &self,
        book_id: String,
    ) -> Result<ExportBookNotesMarkdownResponse, AppError> {
        let notes = self.get_book_notes(book_id).await?;
        let exported_at = current_unix_seconds();
        let markdown = serialize_book_notes_markdown(&notes, &exported_at);
        let export_dir = db::active_export_dir(&self.app).map_err(AppError::Storage)?;
        fs::create_dir_all(&export_dir).map_err(|error| AppError::Storage(error.to_string()))?;

        let title = notes
            .book
            .as_ref()
            .map(|book| book.title.as_str())
            .unwrap_or(notes.book_id.as_str());
        let file_name = format!(
            "{}-{}.md",
            sanitize_file_stem(title, &notes.book_id),
            exported_at
        );
        let path = export_dir.join(&file_name);
        fs::write(&path, markdown).map_err(|error| AppError::Storage(error.to_string()))?;

        Ok(ExportBookNotesMarkdownResponse {
            book_id: notes.book_id,
            file_name,
            path: path.to_string_lossy().to_string(),
            exportable_count: notes.exportable_count,
            bookmark_content_notice: notes.bookmark_content_notice,
        })
    }

    pub async fn export_book_notes_targets(
        &self,
        book_id: String,
        request: MultiTargetExportRequest,
    ) -> Result<MultiTargetExportResponse, AppError> {
        request.validate().map_err(AppError::InvalidPayload)?;
        let notes = self.get_book_notes(book_id).await?;
        let exported_at = current_unix_seconds();
        let document = ExportDocument::from_book_notes(&notes, &exported_at);
        let markdown = serialize_book_notes_markdown(&notes, &exported_at);
        let notion_blocks = build_book_notes_blocks(&notes, &exported_at);
        let file_stem = format!(
            "{}-{}",
            sanitize_file_stem(&document.title, &notes.book_id),
            exported_at
        );
        let results = export_document_targets_with_notion_blocks(
            &self.app,
            &document,
            &markdown,
            &file_stem,
            &request,
            Some(&notion_blocks),
        )
        .await;

        Ok(MultiTargetExportResponse {
            export_id: format!("book-notes-{}-{exported_at}", notes.book_id),
            source_kind: document.source_kind,
            source_id: notes.book_id,
            exported_at,
            results,
        })
    }

    pub fn preflight_bulk_export(
        &self,
        selected_book_ids: Option<Vec<String>>,
        exclude_without_exportable_notes: bool,
    ) -> Result<BulkExportPreflight, AppError> {
        let connection = self.open_connection()?;
        let books = read_all_notebook_books(&connection)?;
        let cached_notes = read_all_cached_book_notes(&connection)?;
        let cached_ai_review_book_ids = read_cached_ai_review_book_ids(&connection)?;

        Ok(build_bulk_export_preflight(
            &books,
            &cached_notes,
            &cached_ai_review_book_ids,
            selected_book_ids.as_deref(),
            exclude_without_exportable_notes,
        ))
    }

    pub async fn export_bulk_notes(
        &self,
        request: BulkExportRequest,
    ) -> Result<BulkExportResponse, AppError> {
        BULK_EXPORT_CANCEL_REQUESTED.store(false, Ordering::SeqCst);
        if let Some(targets) = request.targets.as_ref() {
            targets.validate().map_err(AppError::InvalidPayload)?;
        }
        let external_targets = bulk_external_targets(request.targets.as_ref());
        let concurrency = normalize_bulk_export_concurrency(request.concurrency);
        let selected_book_ids = request.selected_book_ids.clone();
        let exclude_without_exportable_notes =
            request.exclude_without_exportable_notes.unwrap_or(true);
        if request.strategy == BulkExportStrategy::SelectedBooksOnly
            && selected_book_ids
                .as_ref()
                .map(|ids| ids.is_empty())
                .unwrap_or(true)
        {
            return Err(AppError::InvalidPayload(
                "请先选择要导出的书籍。".to_string(),
            ));
        }

        let preflight = self
            .preflight_bulk_export(selected_book_ids.clone(), exclude_without_exportable_notes)?;
        let mut progress = BulkExportProgressTracker::new(preflight.total_books);
        progress.emit(
            &self.app,
            BulkExportProgressPhase::Preparing,
            Vec::new(),
            "正在准备批量导出任务。".to_string(),
        );
        let exported_at = current_unix_seconds();
        let export_id = format!("wxreadmaster-bulk-export-{exported_at}");
        let export_dir = db::active_export_dir(&self.app)
            .map_err(AppError::Storage)?
            .join(&export_id);
        let notes_dir = export_dir.join("notes");
        let reviews_dir = export_dir.join("reviews");
        fs::create_dir_all(&notes_dir).map_err(|error| AppError::Storage(error.to_string()))?;
        fs::create_dir_all(&reviews_dir).map_err(|error| AppError::Storage(error.to_string()))?;

        let mut prepared_items = Vec::new();
        let mut sync_jobs = Vec::new();

        for (order, item) in preflight.items.into_iter().enumerate() {
            match item.status {
                BulkExportItemStatus::Ready => {
                    let prepared = if item.cached_exportable_count == 0 && item.has_cached_ai_review
                    {
                        PreparedBulkExportItem {
                            order,
                            book_id: item.book_id,
                            title: item.title,
                            author: item.author,
                            status: BulkExportItemStatus::Exported,
                            notes_file: None,
                            reason: "已导出本地已生成复盘。".to_string(),
                        }
                    } else {
                        match self.export_cached_book_notes_into(
                            &item.book_id,
                            &notes_dir,
                            &exported_at,
                        ) {
                            Ok(file_name) => PreparedBulkExportItem {
                                order,
                                book_id: item.book_id,
                                title: item.title,
                                author: item.author,
                                status: BulkExportItemStatus::Exported,
                                notes_file: Some(format!("notes/{file_name}")),
                                reason: "已导出本地笔记 Markdown。".to_string(),
                            },
                            Err(error) => PreparedBulkExportItem {
                                order,
                                book_id: item.book_id,
                                title: item.title,
                                author: item.author,
                                status: BulkExportItemStatus::Failed,
                                notes_file: None,
                                reason: error.user_message(),
                            },
                        }
                    };
                    progress.record(&prepared);
                    progress.emit(
                        &self.app,
                        BulkExportProgressPhase::ExportingCached,
                        Vec::new(),
                        format!("已处理本地缓存：{}。", prepared.title),
                    );
                    prepared_items.push(prepared);
                }
                BulkExportItemStatus::NeedsSync
                    if request.strategy == BulkExportStrategy::SyncMissingNotes =>
                {
                    sync_jobs.push(BulkExportSyncJob { order, item });
                }
                BulkExportItemStatus::NeedsSync => {
                    let prepared = PreparedBulkExportItem {
                        order,
                        book_id: item.book_id,
                        title: item.title,
                        author: item.author,
                        status: BulkExportItemStatus::Skipped,
                        notes_file: None,
                        reason: item.reason,
                    };
                    progress.record(&prepared);
                    progress.emit(
                        &self.app,
                        BulkExportProgressPhase::ExportingCached,
                        Vec::new(),
                        format!("已跳过：{}。", prepared.title),
                    );
                    prepared_items.push(prepared);
                }
                _ => {
                    let prepared = PreparedBulkExportItem {
                        order,
                        book_id: item.book_id,
                        title: item.title,
                        author: item.author,
                        status: BulkExportItemStatus::Skipped,
                        notes_file: None,
                        reason: item.reason,
                    };
                    progress.record(&prepared);
                    progress.emit(
                        &self.app,
                        BulkExportProgressPhase::ExportingCached,
                        Vec::new(),
                        format!("已跳过：{}。", prepared.title),
                    );
                    prepared_items.push(prepared);
                }
            }
        }

        let mut pending_sync_jobs = sync_jobs;
        for chunk in chunk_bulk_export_jobs(&pending_sync_jobs, concurrency) {
            if BULK_EXPORT_CANCEL_REQUESTED.load(Ordering::SeqCst) {
                for job in chunk {
                    let prepared = canceled_bulk_export_item(job);
                    progress.record(&prepared);
                    progress.emit(
                        &self.app,
                        BulkExportProgressPhase::Syncing,
                        Vec::new(),
                        format!("已取消：{}。", prepared.title),
                    );
                    prepared_items.push(prepared);
                }
                continue;
            }

            let mut handles = Vec::new();
            let active = chunk
                .iter()
                .map(|job| BulkExportProgressBook {
                    book_id: job.item.book_id.clone(),
                    title: job.item.title.clone(),
                })
                .collect::<Vec<_>>();
            let active_titles = active
                .iter()
                .map(|book| book.title.as_str())
                .collect::<Vec<_>>()
                .join("、");
            progress.emit(
                &self.app,
                BulkExportProgressPhase::Syncing,
                active,
                format!("正在同步缺失笔记：{active_titles}。"),
            );

            for job in chunk {
                let app = self.app.clone();
                let book_id = job.item.book_id.clone();
                let notes_dir = notes_dir.clone();
                let exported_at = exported_at.clone();
                let handle = tauri::async_runtime::spawn(async move {
                    NotesService::new(app)
                        .sync_then_export_book_notes_into(&book_id, &notes_dir, &exported_at)
                        .await
                });
                handles.push((job, handle));
            }

            for (job, handle) in handles {
                let prepared = match handle.await {
                    Ok(Ok(file_name)) => PreparedBulkExportItem {
                        order: job.order,
                        book_id: job.item.book_id,
                        title: job.item.title,
                        author: job.item.author,
                        status: BulkExportItemStatus::Exported,
                        notes_file: Some(format!("notes/{file_name}")),
                        reason: "已同步缺失笔记并导出 Markdown。".to_string(),
                    },
                    Ok(Err(error)) => {
                        let message = error.user_message();
                        let (status, reason) = if message == NO_EXPORTABLE_NOTES_AFTER_SYNC_MESSAGE
                        {
                            (
                                BulkExportItemStatus::Skipped,
                                NO_EXPORTABLE_NOTES_AFTER_SYNC_SKIP_REASON.to_string(),
                            )
                        } else {
                            (BulkExportItemStatus::Failed, message)
                        };

                        PreparedBulkExportItem {
                            order: job.order,
                            book_id: job.item.book_id,
                            title: job.item.title,
                            author: job.item.author,
                            status,
                            notes_file: None,
                            reason,
                        }
                    }
                    Err(error) => PreparedBulkExportItem {
                        order: job.order,
                        book_id: job.item.book_id,
                        title: job.item.title,
                        author: job.item.author,
                        status: BulkExportItemStatus::Failed,
                        notes_file: None,
                        reason: format!("同步任务异常结束：{error}"),
                    },
                };

                progress.record(&prepared);
                progress.emit(
                    &self.app,
                    BulkExportProgressPhase::Syncing,
                    Vec::new(),
                    format!("已完成同步任务：{}。", prepared.title),
                );
                prepared_items.push(prepared);
            }
        }
        pending_sync_jobs.clear();

        prepared_items.sort_by_key(|item| item.order);

        let mut items = Vec::new();
        let mut files = Vec::new();
        for prepared in prepared_items {
            let mut status = prepared.status;
            let mut reason = prepared.reason;
            let mut ai_review_file = None;

            if let Some(notes_file) = prepared.notes_file.as_deref() {
                files.push(notes_file.to_string());
            }

            let ai_review_result = self.open_connection().and_then(|connection| {
                export_cached_ai_review_for_book(
                    &connection,
                    &prepared.book_id,
                    &reviews_dir,
                    &exported_at,
                )
            });
            match ai_review_result {
                Ok(Some(file_name)) => {
                    let relative_file = format!("reviews/{file_name}");
                    files.push(relative_file.clone());
                    ai_review_file = Some(relative_file);
                }
                Ok(None) => {
                    if status == BulkExportItemStatus::Exported && prepared.notes_file.is_none() {
                        status = BulkExportItemStatus::Skipped;
                        reason = "本地缓存已变化，没有可导出的内容。".to_string();
                    }
                }
                Err(error) => {
                    status = BulkExportItemStatus::Failed;
                    reason = format!("{reason}；已生成复盘导出失败：{}", error.user_message());
                }
            }

            items.push(BulkExportResultItem {
                book_id: prepared.book_id,
                title: prepared.title,
                author: prepared.author,
                status,
                notes_file: prepared.notes_file,
                ai_review_file,
                targets: Vec::new(),
                reason,
            });
        }

        // 外部目标串行写入。Ima 目标级失败会熔断后续 Ima 请求，其他目标继续。
        if !external_targets.is_empty() {
            let external_request = MultiTargetExportRequest {
                targets: external_targets.clone(),
                obsidian: request
                    .targets
                    .as_ref()
                    .and_then(|value| value.obsidian.clone()),
                notion: request
                    .targets
                    .as_ref()
                    .and_then(|value| value.notion.clone()),
                ima: request.targets.as_ref().and_then(|value| value.ima.clone()),
            };
            let mut ima_circuit_trigger: Option<String> = None;
            for item in items.iter_mut() {
                if item.status != BulkExportItemStatus::Exported || item.notes_file.is_none() {
                    continue;
                }
                if BULK_EXPORT_CANCEL_REQUESTED.load(Ordering::SeqCst) {
                    break;
                }
                progress.emit(
                    &self.app,
                    BulkExportProgressPhase::ExportingCached,
                    vec![BulkExportProgressBook {
                        book_id: item.book_id.clone(),
                        title: item.title.clone(),
                    }],
                    format!("正在写入外部目标：{}。", item.title),
                );
                let mut item_request = external_request.clone();
                if ima_circuit_trigger.is_some() {
                    item_request
                        .targets
                        .retain(|target| *target != ExternalExportTarget::Ima);
                }
                let mut target_results = if item_request.targets.is_empty() {
                    Vec::new()
                } else {
                    self.export_bulk_external_targets(&item.book_id, &exported_at, &item_request)
                        .await
                };
                if let Some(trigger_code) = ima_circuit_trigger.as_deref() {
                    if let Some(index) = external_request
                        .targets
                        .iter()
                        .position(|target| *target == ExternalExportTarget::Ima)
                    {
                        target_results.insert(
                            index.min(target_results.len()),
                            ima_batch_not_sent_result(trigger_code),
                        );
                    }
                } else if let Some(ima_result) = target_results
                    .iter()
                    .find(|result| result.target == ExternalExportTarget::Ima)
                {
                    if ima_batch_should_stop(ima_result) {
                        ima_circuit_trigger = Some(
                            ima_result
                                .error
                                .as_ref()
                                .map(|error| error.code.clone())
                                .unwrap_or_else(|| "IMA_REMOTE_UNKNOWN".to_string()),
                        );
                    }
                }
                let succeeded = target_results
                    .iter()
                    .filter(|result| result.status == ExportTargetStatus::Succeeded)
                    .count();
                let failed = target_results
                    .iter()
                    .filter(|result| result.status == ExportTargetStatus::Failed)
                    .count();
                let incomplete = target_results
                    .iter()
                    .filter(|result| {
                        matches!(
                            result.status,
                            ExportTargetStatus::Partial | ExportTargetStatus::Unknown
                        )
                    })
                    .count();
                if failed > 0 || incomplete > 0 {
                    item.reason = format!(
                        "{}；外部目标完成 {succeeded}/{} 个，失败 {failed} 个，待处理 {incomplete} 个。",
                        item.reason,
                        target_results.len()
                    );
                } else if succeeded > 0 {
                    item.reason = format!("{}；外部目标已完成 {succeeded} 个。", item.reason);
                }
                item.targets = target_results;
            }
        }

        let report = BulkExportReport {
            exported_at: exported_at.clone(),
            strategy: request.strategy,
            concurrency,
            items,
        };
        progress.emit(
            &self.app,
            BulkExportProgressPhase::WritingReport,
            Vec::new(),
            "正在写入批量导出索引和报告。".to_string(),
        );
        fs::write(
            export_dir.join("index.md"),
            serialize_bulk_export_index(&report),
        )
        .map_err(|error| AppError::Storage(error.to_string()))?;
        fs::write(
            export_dir.join("export-report.md"),
            serialize_bulk_export_report(&report),
        )
        .map_err(|error| AppError::Storage(error.to_string()))?;
        files.push("index.md".to_string());
        files.push("export-report.md".to_string());
        progress.emit(
            &self.app,
            BulkExportProgressPhase::Completed,
            Vec::new(),
            "批量导出完成。".to_string(),
        );

        Ok(BulkExportResponse {
            export_id,
            path: export_dir.display().to_string(),
            exported_at,
            files,
            report,
        })
    }

    pub fn cancel_bulk_export(&self) -> Result<(), AppError> {
        BULK_EXPORT_CANCEL_REQUESTED.store(true, Ordering::SeqCst);
        Ok(())
    }

    /// 为单本书写出批量请求中的外部目标（Obsidian / Notion / Ima）。
    /// Markdown 已由批量目录负责，此处只处理外部目标；读取缓存失败时
    /// 返回目标级失败结果而不是中断整个批量任务。
    async fn export_bulk_external_targets(
        &self,
        book_id: &str,
        exported_at: &str,
        request: &MultiTargetExportRequest,
    ) -> Vec<ExportTargetResult> {
        let notes = match self
            .open_connection()
            .and_then(|connection| read_local_book_notes(&connection, book_id))
        {
            Ok(notes) => notes,
            Err(error) => {
                let message = error.user_message();
                return request
                    .targets
                    .iter()
                    .map(|target| bulk_external_target_failure(*target, &message))
                    .collect();
            }
        };
        let document = ExportDocument::from_book_notes(&notes, exported_at);
        let markdown = serialize_book_notes_markdown(&notes, exported_at);
        let notion_blocks = build_book_notes_blocks(&notes, exported_at);
        let file_stem = format!(
            "{}-{}",
            sanitize_file_stem(&document.title, &notes.book_id),
            exported_at
        );
        export_document_targets_with_notion_blocks(
            &self.app,
            &document,
            &markdown,
            &file_stem,
            request,
            Some(&notion_blocks),
        )
        .await
    }

    fn export_cached_book_notes_into(
        &self,
        book_id: &str,
        export_dir: &Path,
        exported_at: &str,
    ) -> Result<String, AppError> {
        let connection = self.open_connection()?;
        let notes = read_local_book_notes(&connection, book_id)?;
        if notes.exportable_count == 0 {
            return Err(AppError::InvalidPayload(
                "已缓存笔记但没有划线或想法可导出。".to_string(),
            ));
        }

        write_book_notes_markdown_file(&notes, export_dir, exported_at)
    }

    async fn sync_then_export_book_notes_into(
        &self,
        book_id: &str,
        export_dir: &Path,
        exported_at: &str,
    ) -> Result<String, AppError> {
        let notes = self.get_book_notes(book_id.to_string()).await?;
        if notes.exportable_count == 0 {
            return Err(AppError::InvalidPayload(
                NO_EXPORTABLE_NOTES_AFTER_SYNC_MESSAGE.to_string(),
            ));
        }

        write_book_notes_markdown_file(&notes, export_dir, exported_at)
    }

    fn open_connection(&self) -> Result<rusqlite::Connection, AppError> {
        db::open_connection(&self.app).map_err(AppError::Storage)
    }
}

fn canceled_bulk_export_item(job: BulkExportSyncJob) -> PreparedBulkExportItem {
    PreparedBulkExportItem {
        order: job.order,
        book_id: job.item.book_id,
        title: job.item.title,
        author: job.item.author,
        status: BulkExportItemStatus::Canceled,
        notes_file: None,
        reason: "用户已取消，未开始同步。".to_string(),
    }
}

async fn fetch_all_notebooks(
    gateway: &WereadGateway,
    page_size: i64,
) -> Result<(Vec<NotebookBookRecord>, Vec<Value>), AppError> {
    let mut books = Vec::new();
    let mut raw_pages = Vec::new();
    let mut seen_cursors = BTreeSet::new();
    let mut last_sort: Option<i64> = None;

    for _ in 0..MAX_PAGES {
        let mut params = Map::new();
        params.insert("count".to_string(), json!(page_size));
        if let Some(cursor) = last_sort {
            params.insert("lastSort".to_string(), json!(cursor));
        }

        let raw = gateway
            .call(WereadApi::NotebookOverview, Value::Object(params))
            .await?;
        let page = map_notebook_overview_page(&raw);
        raw_pages.push(raw);
        books.extend(page.books);

        if !page.has_more {
            break;
        }

        match page.next_last_sort {
            Some(cursor) if seen_cursors.insert(cursor) => last_sort = Some(cursor),
            _ => break,
        }
    }

    Ok((books, raw_pages))
}

async fn fetch_book_notes(
    gateway: &WereadGateway,
    book_id: &str,
) -> Result<
    (
        Value,
        crate::mappers::notes::BookmarkListRecord,
        Vec<ThoughtRecord>,
        Vec<Value>,
    ),
    AppError,
> {
    let bookmark_raw = gateway
        .call(WereadApi::BookBookmarks, json!({ "bookId": book_id }))
        .await?;
    let bookmark_record = map_bookmark_list_response(book_id, &bookmark_raw);
    let (thoughts, review_raw_pages) =
        fetch_all_mine_reviews(gateway, book_id, DEFAULT_REVIEW_PAGE_SIZE).await?;

    Ok((bookmark_raw, bookmark_record, thoughts, review_raw_pages))
}

async fn fetch_all_mine_reviews(
    gateway: &WereadGateway,
    book_id: &str,
    page_size: i64,
) -> Result<(Vec<ThoughtRecord>, Vec<Value>), AppError> {
    let mut thoughts = Vec::new();
    let mut raw_pages = Vec::new();
    let mut seen_synckeys = BTreeSet::new();
    let mut synckey: Option<i64> = None;

    for _ in 0..MAX_PAGES {
        let mut params = Map::new();
        params.insert("bookid".to_string(), json!(book_id));
        params.insert("count".to_string(), json!(page_size));
        if let Some(cursor) = synckey {
            params.insert("synckey".to_string(), json!(cursor));
        }

        let raw = gateway
            .call(WereadApi::MineReviews, Value::Object(params))
            .await?;
        let page = map_mine_reviews_page(book_id, &raw);
        raw_pages.push(raw);
        thoughts.extend(page.thoughts);

        if !page.has_more {
            break;
        }

        match page.synckey {
            Some(cursor) if seen_synckeys.insert(cursor) => synckey = Some(cursor),
            _ => break,
        }
    }

    Ok((thoughts, raw_pages))
}

fn replace_notebook_books(
    connection: &rusqlite::Connection,
    books: &[NotebookBookRecord],
    updated_at: &str,
) -> Result<(), AppError> {
    connection
        .execute("DELETE FROM notebook_books", [])
        .map_err(AppError::from)?;

    for book in books {
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id,
                    title,
                    author,
                    cover,
                    review_count,
                    note_count,
                    bookmark_count,
                    total_note_count,
                    sort,
                    raw_json,
                    updated_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                ",
                rusqlite::params![
                    &book.book_id,
                    &book.title,
                    &book.author,
                    &book.cover,
                    book.review_count,
                    book.note_count,
                    book.bookmark_count,
                    book.total_note_count,
                    book.sort,
                    &book.raw_json,
                    updated_at
                ],
            )
            .map_err(AppError::from)?;
    }

    Ok(())
}

fn replace_highlights(
    connection: &rusqlite::Connection,
    book_id: &str,
    highlights: &[HighlightRecord],
    updated_at: &str,
) -> Result<(), AppError> {
    connection
        .execute("DELETE FROM highlights WHERE book_id = ?1", [book_id])
        .map_err(AppError::from)?;

    for highlight in highlights {
        connection
            .execute(
                "
                INSERT INTO highlights (
                    bookmark_id,
                    book_id,
                    chapter_uid,
                    chapter_title,
                    mark_text,
                    create_time,
                    range_text,
                    raw_json,
                    updated_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                ",
                rusqlite::params![
                    &highlight.bookmark_id,
                    &highlight.book_id,
                    highlight.chapter_uid,
                    &highlight.chapter_title,
                    &highlight.mark_text,
                    highlight.create_time,
                    &highlight.range_text,
                    &highlight.raw_json,
                    updated_at
                ],
            )
            .map_err(AppError::from)?;
    }

    Ok(())
}

fn replace_thoughts(
    connection: &rusqlite::Connection,
    book_id: &str,
    thoughts: &[ThoughtRecord],
    updated_at: &str,
) -> Result<(), AppError> {
    connection
        .execute("DELETE FROM thoughts WHERE book_id = ?1", [book_id])
        .map_err(AppError::from)?;

    for thought in thoughts {
        connection
            .execute(
                "
                INSERT INTO thoughts (
                    review_id,
                    book_id,
                    content,
                    abstract_text,
                    create_time,
                    star,
                    chapter_name,
                    chapter_uid,
                    range_text,
                    deep_link,
                    is_finish,
                    raw_json,
                    updated_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                ",
                rusqlite::params![
                    &thought.review_id,
                    &thought.book_id,
                    &thought.content,
                    &thought.abstract_text,
                    thought.create_time,
                    thought.star,
                    &thought.chapter_name,
                    thought.chapter_uid,
                    &thought.range_text,
                    &thought.deep_link,
                    thought.is_finish.map(bool_to_int),
                    &thought.raw_json,
                    updated_at
                ],
            )
            .map_err(AppError::from)?;
    }

    Ok(())
}

fn read_notebook_book(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<NotebookBookRecord>, AppError> {
    connection
        .query_row(
            "
            SELECT
                book_id,
                title,
                author,
                cover,
                review_count,
                note_count,
                bookmark_count,
                total_note_count,
                sort,
                raw_json
            FROM notebook_books
            WHERE book_id = ?1
            ",
            [book_id],
            map_notebook_book_row,
        )
        .optional()
        .map_err(AppError::from)
}

fn read_all_notebook_books(
    connection: &rusqlite::Connection,
) -> Result<Vec<NotebookBookRecord>, AppError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                book_id,
                title,
                author,
                cover,
                review_count,
                note_count,
                bookmark_count,
                total_note_count,
                sort,
                raw_json
            FROM notebook_books
            ORDER BY sort DESC, title ASC
            ",
        )
        .map_err(AppError::from)?;

    let rows = statement
        .query_map([], map_notebook_book_row)
        .map_err(AppError::from)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(AppError::from)?;

    Ok(rows)
}

fn read_local_book_notes(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<BookNotesRecord, AppError> {
    let book = read_notebook_book(connection, book_id)?;
    let highlights = read_highlights(connection, book_id)?;
    let thoughts = read_thoughts(connection, book_id)?;

    if book.is_none() && highlights.is_empty() && thoughts.is_empty() {
        return Err(AppError::InvalidPayload(
            "需要同步/读取后才能导出。".to_string(),
        ));
    }

    Ok(build_book_notes_record(
        book_id,
        book,
        highlights,
        thoughts,
        vec![],
    ))
}

fn read_all_cached_book_notes(
    connection: &rusqlite::Connection,
) -> Result<Vec<BookNotesRecord>, AppError> {
    let book_ids = connection
        .prepare(
            "
            SELECT book_id FROM highlights
            UNION
            SELECT book_id FROM thoughts
            ",
        )
        .map_err(AppError::from)?
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(AppError::from)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(AppError::from)?;

    book_ids
        .into_iter()
        .map(|book_id| read_local_book_notes(connection, &book_id))
        .collect()
}

fn parse_note_sync_coverage_scope(
    scope: &str,
    book_id: Option<String>,
) -> Result<NoteSyncCoverageScope, AppError> {
    match scope {
        "book" => {
            let book_id = book_id
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| AppError::InvalidPayload("当前书范围缺少 bookId。".to_string()))?;
            Ok(NoteSyncCoverageScope::Book(book_id))
        }
        "knownBooks" => Ok(NoteSyncCoverageScope::KnownBooks),
        "library" => Ok(NoteSyncCoverageScope::Library),
        _ => Err(AppError::InvalidPayload(
            "笔记覆盖范围必须是 book、knownBooks 或 library。".to_string(),
        )),
    }
}

fn read_note_sync_coverage(
    connection: &rusqlite::Connection,
    scope: NoteSyncCoverageScope,
) -> Result<NoteSyncCoverage, AppError> {
    let scope_key = match &scope {
        NoteSyncCoverageScope::Book(book_id) => format!("book:{book_id}"),
        NoteSyncCoverageScope::KnownBooks => "knownBooks".to_string(),
        NoteSyncCoverageScope::Library => "library".to_string(),
    };
    let book_ids = read_coverage_book_ids(connection, &scope)?;
    let known_book_count = book_ids.len();
    let local_book_ids = read_local_note_book_ids(connection, &scope)?;
    let synced_book_count = local_book_ids.len();
    let sync_state = SyncStateRepository::new(connection)
        .get(NOTES_SECTION)
        .map_err(AppError::from)?;
    let last_successful_sync_at = sync_state
        .as_ref()
        .and_then(|state| state.last_success_at.clone());

    let local_note_count = count_local_notes(connection, &scope)?;
    let retrievable_note_count = count_retrievable_notes(connection, &scope)?;
    let lexical = if db::retrieval_fts_available(connection) {
        "ready"
    } else {
        "likeFallback"
    };
    let (embedding, embedding_freshness) =
        read_embedding_coverage_state(connection, retrievable_note_count)?;

    // 当前表结构只记录 notes section 的全局同步状态，没有可靠的书籍级完成位。
    // 因此跨书范围不能把“有本地数据”误报为远端完整；有本地数据的书统一标记为 partial。
    let partial_book_count = match scope {
        NoteSyncCoverageScope::Book(_) => 0,
        NoteSyncCoverageScope::KnownBooks | NoteSyncCoverageScope::Library => {
            if last_successful_sync_at.is_some() {
                synced_book_count
            } else {
                0
            }
        }
    };
    let source_coverage = if known_book_count == 0 && local_note_count == 0 {
        "unknown"
    } else if last_successful_sync_at.is_none() {
        "localOnly"
    } else if partial_book_count > 0 || synced_book_count < known_book_count {
        "partial"
    } else {
        "localSyncedOnly"
    };

    let coverage_revision = build_coverage_revision(
        &scope_key,
        known_book_count,
        synced_book_count,
        local_note_count,
        retrievable_note_count,
        last_successful_sync_at.as_deref(),
        sync_state
            .as_ref()
            .and_then(|state| state.last_attempt_at.as_deref()),
    );

    Ok(NoteSyncCoverage {
        scope: scope_key,
        known_book_count,
        synced_book_count,
        partial_book_count,
        local_note_count,
        retrievable_note_count,
        source_coverage: source_coverage.to_string(),
        last_successful_sync_at,
        coverage_revision,
        remote_completeness: "unknown".to_string(),
        index_state: NoteSyncIndexState {
            lexical: lexical.to_string(),
            embedding,
            embedding_freshness,
        },
        sync_state,
    })
}

fn read_coverage_book_ids(
    connection: &rusqlite::Connection,
    scope: &NoteSyncCoverageScope,
) -> Result<Vec<String>, AppError> {
    match scope {
        NoteSyncCoverageScope::Book(book_id) => Ok(vec![book_id.clone()]),
        NoteSyncCoverageScope::KnownBooks => connection
            .prepare(
                "SELECT book_id FROM highlights
                 UNION SELECT book_id FROM thoughts
                 ORDER BY book_id",
            )
            .map_err(AppError::from)?
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(AppError::from)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(AppError::from),
        NoteSyncCoverageScope::Library => connection
            .prepare(
                "SELECT book_id FROM notebook_books
                 UNION SELECT book_id FROM highlights
                 UNION SELECT book_id FROM thoughts
                 ORDER BY book_id",
            )
            .map_err(AppError::from)?
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(AppError::from)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(AppError::from),
    }
}

fn read_local_note_book_ids(
    connection: &rusqlite::Connection,
    scope: &NoteSyncCoverageScope,
) -> Result<Vec<String>, AppError> {
    match scope {
        NoteSyncCoverageScope::Book(book_id) => connection
            .prepare(
                "SELECT book_id FROM (
                     SELECT book_id FROM highlights WHERE book_id = ?1
                     UNION SELECT book_id FROM thoughts WHERE book_id = ?1
                 ) ORDER BY book_id",
            )
            .map_err(AppError::from)?
            .query_map([book_id], |row| row.get::<_, String>(0))
            .map_err(AppError::from)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(AppError::from),
        NoteSyncCoverageScope::KnownBooks | NoteSyncCoverageScope::Library => connection
            .prepare(
                "SELECT book_id FROM (
                     SELECT book_id FROM highlights
                     UNION SELECT book_id FROM thoughts
                 ) ORDER BY book_id",
            )
            .map_err(AppError::from)?
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(AppError::from)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(AppError::from),
    }
}

fn count_local_notes(
    connection: &rusqlite::Connection,
    scope: &NoteSyncCoverageScope,
) -> Result<usize, AppError> {
    let count = match scope {
        NoteSyncCoverageScope::Book(book_id) => connection.query_row(
            "SELECT (SELECT COUNT(*) FROM highlights WHERE book_id = ?1)
                  + (SELECT COUNT(*) FROM thoughts WHERE book_id = ?1)",
            [book_id],
            |row| row.get::<_, i64>(0),
        ),
        NoteSyncCoverageScope::KnownBooks | NoteSyncCoverageScope::Library => connection.query_row(
            "SELECT (SELECT COUNT(*) FROM highlights)
                      + (SELECT COUNT(*) FROM thoughts)",
            [],
            |row| row.get::<_, i64>(0),
        ),
    }
    .map_err(AppError::from)?;
    Ok(count.max(0) as usize)
}

fn count_retrievable_notes(
    connection: &rusqlite::Connection,
    scope: &NoteSyncCoverageScope,
) -> Result<usize, AppError> {
    let count = match scope {
        NoteSyncCoverageScope::Book(book_id) => connection.query_row(
            "SELECT COUNT(*) FROM retrieval_documents
             WHERE book_id = ?1 AND deleted_at IS NULL
               AND source_type IN ('highlight', 'thought')",
            [book_id],
            |row| row.get::<_, i64>(0),
        ),
        NoteSyncCoverageScope::KnownBooks | NoteSyncCoverageScope::Library => connection.query_row(
            "SELECT COUNT(*) FROM retrieval_documents
                 WHERE deleted_at IS NULL AND source_type IN ('highlight', 'thought')",
            [],
            |row| row.get::<_, i64>(0),
        ),
    }
    .map_err(AppError::from)?;
    Ok(count.max(0) as usize)
}

fn read_embedding_coverage_state(
    connection: &rusqlite::Connection,
    retrievable_note_count: usize,
) -> Result<(String, String), AppError> {
    let profile = connection
        .query_row(
            "SELECT status, total_document_count, indexed_document_count
             FROM retrieval_index_profiles
             WHERE status IN ('ready', 'building', 'failed', 'cancelled')
             ORDER BY updated_at DESC, id DESC LIMIT 1",
            [],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            },
        )
        .optional()
        .map_err(AppError::from)?;
    let Some((status, total, indexed)) = profile else {
        return Ok(("notConfigured".to_string(), "unknown".to_string()));
    };
    let embedding = match status.as_str() {
        "ready" => "ready",
        "building" => "building",
        "failed" | "cancelled" => "failed",
        _ => "notConfigured",
    };
    let freshness = if status == "ready" {
        if indexed.max(0) as usize >= retrievable_note_count
            && total.max(0) as usize >= retrievable_note_count
        {
            "fresh"
        } else {
            "stale"
        }
    } else {
        "unknown"
    };
    Ok((embedding.to_string(), freshness.to_string()))
}

fn build_coverage_revision(
    scope: &str,
    known_book_count: usize,
    synced_book_count: usize,
    local_note_count: usize,
    retrievable_note_count: usize,
    last_success_at: Option<&str>,
    last_attempt_at: Option<&str>,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"note-coverage-v1\0");
    hasher.update(scope.as_bytes());
    hasher.update(format!(
        "|{known_book_count}|{synced_book_count}|{local_note_count}|{retrievable_note_count}|{}|{}",
        last_success_at.unwrap_or_default(),
        last_attempt_at.unwrap_or_default()
    ));
    let digest = format!("{:x}", hasher.finalize());
    format!("cov-{}", &digest[..16])
}

fn note_source_deep_link(
    book_id: &str,
    chapter_uid: Option<i64>,
    range: Option<&str>,
) -> Option<String> {
    build_weread_source_link(book_id, chapter_uid, range)
        .ok()
        .map(|link| link.deep_link)
}

fn read_highlights(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Vec<HighlightRecord>, AppError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                bookmark_id,
                book_id,
                chapter_uid,
                chapter_title,
                mark_text,
                create_time,
                range_text,
                raw_json
            FROM highlights
            WHERE book_id = ?1
            ORDER BY create_time ASC
            ",
        )
        .map_err(AppError::from)?;

    let rows = statement
        .query_map([book_id], |row| {
            let normalized_book_id: String = row.get(1)?;
            let chapter_uid = row.get(2)?;
            let range_text: Option<String> = row.get(6)?;
            let deep_link =
                note_source_deep_link(&normalized_book_id, chapter_uid, range_text.as_deref());
            Ok(HighlightRecord {
                bookmark_id: row.get(0)?,
                book_id: normalized_book_id,
                chapter_uid,
                chapter_title: row.get(3)?,
                mark_text: row.get(4)?,
                create_time: row.get(5)?,
                range_text,
                deep_link,
                raw_json: row.get(7)?,
            })
        })
        .map_err(AppError::from)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(AppError::from)?;

    Ok(rows)
}

fn read_thoughts(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Vec<ThoughtRecord>, AppError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                review_id,
                book_id,
                content,
                abstract_text,
                create_time,
                star,
                chapter_name,
                chapter_uid,
                range_text,
                deep_link,
                is_finish,
                raw_json
            FROM thoughts
            WHERE book_id = ?1
            ORDER BY create_time ASC
            ",
        )
        .map_err(AppError::from)?;

    let rows = statement
        .query_map([book_id], |row| {
            let is_finish: Option<i64> = row.get(10)?;
            let normalized_book_id: String = row.get(1)?;
            let chapter_uid = row.get(7)?;
            let range_text: Option<String> = row.get(8)?;
            let deep_link =
                note_source_deep_link(&normalized_book_id, chapter_uid, range_text.as_deref());
            Ok(ThoughtRecord {
                review_id: row.get(0)?,
                book_id: normalized_book_id,
                content: row.get(2)?,
                abstract_text: row.get(3)?,
                create_time: row.get(4)?,
                star: row.get(5)?,
                chapter_name: row.get(6)?,
                chapter_uid,
                range_text,
                deep_link,
                is_finish: is_finish.map(|value| value == 1),
                raw_json: row.get(11)?,
            })
        })
        .map_err(AppError::from)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(AppError::from)?;

    Ok(rows)
}

fn read_cached_ai_review_book_ids(
    connection: &rusqlite::Connection,
) -> Result<Vec<String>, AppError> {
    let mut statement = connection
        .prepare(
            "
            SELECT DISTINCT scope_id
            FROM ai_outputs
            WHERE feature = ?1 AND prompt_version = ?2
            ",
        )
        .map_err(AppError::from)?;

    let rows = statement
        .query_map(
            rusqlite::params![
                BOOK_NOTES_SUMMARY_FEATURE,
                BOOK_NOTES_SUMMARY_PROMPT_VERSION
            ],
            |row| row.get::<_, String>(0),
        )
        .map_err(AppError::from)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(AppError::from)?;

    Ok(rows)
}

fn read_latest_cached_ai_review(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<AiCachedOutputRecord>, AppError> {
    connection
        .query_row(
            "
            SELECT
                feature,
                scope_id,
                prompt_version,
                input_hash,
                output_json,
                source_count,
                provider_model,
                created_at,
                updated_at
            FROM ai_outputs
            WHERE feature = ?1 AND prompt_version = ?2 AND scope_id = ?3
            ORDER BY updated_at DESC
            LIMIT 1
            ",
            rusqlite::params![
                BOOK_NOTES_SUMMARY_FEATURE,
                BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                book_id
            ],
            |row| {
                let output_json: String = row.get(4)?;
                let output = serde_json::from_str::<Value>(&output_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        4,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;

                Ok(AiCachedOutputRecord {
                    feature: row.get(0)?,
                    scope_id: row.get(1)?,
                    prompt_version: row.get(2)?,
                    input_hash: row.get(3)?,
                    output,
                    source_count: row.get(5)?,
                    provider_model: row.get(6)?,
                    created_at: row.get(7)?,
                    updated_at: row.get(8)?,
                })
            },
        )
        .optional()
        .map_err(AppError::from)
}

fn write_book_notes_markdown_file(
    notes: &BookNotesRecord,
    export_dir: &Path,
    exported_at: &str,
) -> Result<String, AppError> {
    fs::create_dir_all(export_dir).map_err(|error| AppError::Storage(error.to_string()))?;
    let title = notes
        .book
        .as_ref()
        .map(|book| book.title.as_str())
        .unwrap_or(notes.book_id.as_str());
    let file_name = format!(
        "{}-{}.md",
        sanitize_file_stem(title, &notes.book_id),
        exported_at
    );
    let markdown = serialize_book_notes_markdown(notes, exported_at);
    fs::write(export_dir.join(&file_name), markdown)
        .map_err(|error| AppError::Storage(error.to_string()))?;

    Ok(file_name)
}

fn export_cached_ai_review_for_book(
    connection: &rusqlite::Connection,
    book_id: &str,
    export_dir: &Path,
    exported_at: &str,
) -> Result<Option<String>, AppError> {
    let Some(cached) = read_latest_cached_ai_review(connection, book_id)? else {
        return Ok(None);
    };
    let summary = serde_json::from_value::<BookAiSummary>(cached.output)
        .map_err(|error| AppError::Storage(error.to_string()))?;
    let notes = read_local_book_notes(connection, book_id)
        .unwrap_or_else(|_| build_book_notes_record(book_id, None, vec![], vec![], vec![]));
    let title = notes
        .book
        .as_ref()
        .map(|book| book.title.as_str())
        .unwrap_or(book_id);
    let author = notes.book.as_ref().and_then(|book| book.author.as_deref());
    let response = BookAiSummaryResponse {
        book_id: book_id.to_string(),
        prompt_version: cached.prompt_version,
        input_hash: cached.input_hash,
        provider_model: cached.provider_model,
        source: BookAiSummarySource::Cache,
        summary,
        cached_updated_at: Some(cached.updated_at),
        error_message: None,
    };
    let file_name = format!(
        "{}-ai-summary-{}.md",
        sanitize_file_stem(title, book_id),
        exported_at
    );
    let markdown =
        serialize_book_ai_summary_markdown(book_id, title, author, &response, exported_at, None);
    fs::create_dir_all(export_dir).map_err(|error| AppError::Storage(error.to_string()))?;
    fs::write(export_dir.join(&file_name), markdown)
        .map_err(|error| AppError::Storage(error.to_string()))?;

    Ok(Some(file_name))
}

fn summarize_notebook_books(books: &[NotebookBookRecord]) -> NotebookOverviewSummary {
    NotebookOverviewSummary {
        total_book_count: books.len() as i64,
        total_note_count: books.iter().map(|book| book.total_note_count).sum(),
    }
}

fn dedupe_notebook_books(books: Vec<NotebookBookRecord>) -> Vec<NotebookBookRecord> {
    let mut seen = BTreeSet::new();
    books
        .into_iter()
        .filter(|book| seen.insert(book.book_id.clone()))
        .collect()
}

fn sort_notebook_books(books: &mut [NotebookBookRecord]) {
    books.sort_by(|left, right| {
        right
            .total_note_count
            .cmp(&left.total_note_count)
            .then_with(|| right.sort.cmp(&left.sort))
            .then_with(|| left.title.cmp(&right.title))
    });
}

fn commit_fetched_book_notes(
    connection: &mut rusqlite::Connection,
    normalized_book_id: &str,
    bookmark_raw: Value,
    bookmark_record: BookmarkListRecord,
    thoughts: Vec<ThoughtRecord>,
    review_raw_pages: Vec<Value>,
    completed_at: &str,
    mark_global_sync: bool,
) -> Result<BookNotesRecord, AppError> {
    commit_fetched_book_notes_inner(
        connection,
        normalized_book_id,
        bookmark_raw,
        bookmark_record,
        thoughts,
        review_raw_pages,
        completed_at,
        mark_global_sync,
        None,
    )
}

fn commit_fetched_book_notes_with_execution(
    connection: &mut rusqlite::Connection,
    normalized_book_id: &str,
    bookmark_raw: Value,
    bookmark_record: BookmarkListRecord,
    thoughts: Vec<ThoughtRecord>,
    review_raw_pages: Vec<Value>,
    completed_at: &str,
    mark_global_sync: bool,
    job_id: &str,
    execution_id: &str,
) -> Result<BookNotesRecord, AppError> {
    commit_fetched_book_notes_inner(
        connection,
        normalized_book_id,
        bookmark_raw,
        bookmark_record,
        thoughts,
        review_raw_pages,
        completed_at,
        mark_global_sync,
        Some((job_id, execution_id)),
    )
}

fn commit_fetched_book_notes_inner(
    connection: &mut rusqlite::Connection,
    normalized_book_id: &str,
    bookmark_raw: Value,
    bookmark_record: BookmarkListRecord,
    thoughts: Vec<ThoughtRecord>,
    review_raw_pages: Vec<Value>,
    completed_at: &str,
    mark_global_sync: bool,
    execution_guard: Option<(&str, &str)>,
) -> Result<BookNotesRecord, AppError> {
    let highlights = dedupe_highlights(bookmark_record.highlights);
    let thoughts = dedupe_thoughts(thoughts);
    let chapters = bookmark_record.chapters;
    let book_from_remote = bookmark_record.book;
    let transaction = connection.transaction().map_err(AppError::from)?;
    if let Some((job_id, execution_id)) = execution_guard {
        let owned: i64 = transaction
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM note_sync_jobs
                    WHERE id = ?1 AND execution_id = ?2
                      AND status IN ('running', 'indexing', 'cancel_requested')
                )",
                rusqlite::params![job_id, execution_id],
                |row| row.get(0),
            )
            .map_err(AppError::from)?;
        if owned == 0 {
            return Err(AppError::Storage("笔记同步任务执行权已失效。".to_string()));
        }
    }
    replace_highlights(&transaction, normalized_book_id, &highlights, completed_at)?;
    replace_thoughts(&transaction, normalized_book_id, &thoughts, completed_at)?;
    RawCacheRepository::new(&transaction)
        .put_json(
            NOTES_CACHE_NAMESPACE,
            &format!("{normalized_book_id}:bookmarks"),
            &bookmark_raw,
            completed_at,
        )
        .map_err(AppError::from)?;
    RawCacheRepository::new(&transaction)
        .put_json(
            NOTES_CACHE_NAMESPACE,
            &format!("{normalized_book_id}:reviews"),
            &json!({ "pages": review_raw_pages }),
            completed_at,
        )
        .map_err(AppError::from)?;
    if mark_global_sync {
        SyncStateRepository::new(&transaction)
            .mark_success(NOTES_SECTION, completed_at)
            .map_err(AppError::from)?;
    }
    transaction.commit().map_err(AppError::from)?;

    // 检索语料和 FTS 都是可重建的派生数据。维护失败不能反向回滚
    // 已成功提交的源笔记与原始缓存。
    maintain_book_retrieval_index_non_blocking(connection, normalized_book_id, completed_at);

    let book = read_notebook_book(connection, normalized_book_id)?.or(book_from_remote);
    Ok(build_book_notes_record(
        normalized_book_id,
        book,
        highlights,
        thoughts,
        chapters,
    ))
}

fn dedupe_highlights(highlights: Vec<HighlightRecord>) -> Vec<HighlightRecord> {
    let mut seen = BTreeSet::new();
    highlights
        .into_iter()
        .filter(|highlight| seen.insert(highlight.bookmark_id.clone()))
        .collect()
}

fn dedupe_thoughts(thoughts: Vec<ThoughtRecord>) -> Vec<ThoughtRecord> {
    let mut seen = BTreeSet::new();
    thoughts
        .into_iter()
        .filter(|thought| seen.insert(thought.review_id.clone()))
        .collect()
}

fn map_notebook_book_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NotebookBookRecord> {
    Ok(NotebookBookRecord {
        book_id: row.get(0)?,
        title: row.get(1)?,
        author: row.get(2)?,
        cover: row.get(3)?,
        review_count: row.get(4)?,
        note_count: row.get(5)?,
        bookmark_count: row.get(6)?,
        total_note_count: row.get(7)?,
        reading_progress: None,
        marked_status: None,
        sort: row.get(8)?,
        raw_json: row.get(9)?,
    })
}

fn normalize_book_id(book_id: &str) -> Result<String, AppError> {
    let trimmed = book_id.trim();

    if trimmed.is_empty() {
        return Err(AppError::InvalidPayload("bookId 不能为空。".to_string()));
    }

    if !trimmed
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || character == '_' || character == '-')
    {
        return Err(AppError::InvalidPayload(
            "bookId 只能包含字母、数字、下划线或连字符。".to_string(),
        ));
    }

    Ok(trimmed.to_string())
}

fn clamp_page_size(value: Option<i64>, default_value: i64) -> i64 {
    value.unwrap_or(default_value).clamp(1, MAX_PAGE_SIZE)
}

fn sanitize_file_stem(title: &str, fallback: &str) -> String {
    let sanitized = title
        .chars()
        .filter(|character| {
            !matches!(
                character,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            )
        })
        .filter(|character| !character.is_control())
        .collect::<String>()
        .trim_matches(&[' ', '.'][..])
        .chars()
        .take(80)
        .collect::<String>();

    if sanitized.is_empty() {
        fallback.to_string()
    } else {
        sanitized
    }
}

fn bool_to_int(value: bool) -> i64 {
    if value {
        1
    } else {
        0
    }
}

fn bulk_external_target_failure(target: ExternalExportTarget, message: &str) -> ExportTargetResult {
    ExportTargetResult {
        target,
        status: ExportTargetStatus::Failed,
        title: None,
        path: None,
        url: None,
        page_id: None,
        operation_id: None,
        operation_stage: None,
        resource_id: None,
        file_count: None,
        warning: None,
        error: Some(ExportTargetError {
            code: "bulk_notes_read_failed".to_string(),
            message: "读取本地笔记缓存失败，未写入外部目标。".to_string(),
            detail: Some(message.to_string()),
        }),
    }
}

fn maintain_book_retrieval_index_non_blocking(
    connection: &rusqlite::Connection,
    book_id: &str,
    indexed_at: &str,
) {
    let _ = rebuild_book_retrieval_documents(connection, book_id, indexed_at);
}

fn current_unix_seconds() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

#[cfg(test)]
mod tests {
    use crate::{
        db::initialize_schema,
        mappers::notes::{
            map_notebook_overview_page, BookmarkListRecord, HighlightRecord, NoteChapterRecord,
            ThoughtRecord,
        },
        repositories::note_sync::{CreateNoteSyncJob, NoteSyncBookSeed, NoteSyncRepository},
        repositories::sync_state::SyncStateRepository,
        services::retrieval::{plan_note_retrieval, search_book_notes},
    };

    use super::{
        commit_fetched_book_notes, commit_fetched_book_notes_with_execution,
        maintain_book_retrieval_index_non_blocking, read_highlights, read_note_sync_coverage,
        read_notebook_book, read_thoughts, replace_highlights, replace_notebook_books,
        replace_thoughts, sanitize_file_stem, NoteSyncCoverageScope, NOTES_SECTION,
    };

    #[test]
    fn notes_persistence_writes_overview_highlights_and_thoughts() {
        let connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let page = map_notebook_overview_page(&serde_json::json!({
            "books": [{
                "bookId": "b1",
                "book": { "title": "书名" },
                "reviewCount": 1,
                "noteCount": 2,
                "bookmarkCount": 3
            }]
        }));

        replace_notebook_books(&connection, &page.books, "100").expect("books should save");
        let book = read_notebook_book(&connection, "b1")
            .expect("book should query")
            .expect("book should exist");

        replace_highlights(&connection, "b1", &[], "100").expect("highlights should clear");
        replace_thoughts(&connection, "b1", &[], "100").expect("thoughts should clear");

        assert_eq!(book.total_note_count, 6);
    }

    #[test]
    fn task_note_commit_writes_sources_without_touching_global_sync_state() {
        let mut connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let result = commit_fetched_book_notes(
            &mut connection,
            "b1",
            serde_json::json!({"updated": []}),
            BookmarkListRecord {
                book: None,
                chapters: vec![NoteChapterRecord {
                    book_id: "b1".to_string(),
                    chapter_uid: 1,
                    chapter_idx: 0,
                    title: "第一章".to_string(),
                    word_count: None,
                    level: 0,
                    raw_json: "{}".to_string(),
                }],
                highlights: vec![HighlightRecord {
                    bookmark_id: "h1".to_string(),
                    book_id: "b1".to_string(),
                    chapter_uid: Some(1),
                    chapter_title: Some("第一章".to_string()),
                    mark_text: "任务同步划线".to_string(),
                    create_time: Some(100),
                    range_text: None,
                    deep_link: None,
                    raw_json: "{}".to_string(),
                }],
            },
            vec![ThoughtRecord {
                review_id: "t1".to_string(),
                book_id: "b1".to_string(),
                content: "任务同步想法".to_string(),
                abstract_text: None,
                create_time: Some(101),
                star: None,
                chapter_name: Some("第一章".to_string()),
                chapter_uid: Some(1),
                range_text: None,
                deep_link: None,
                is_finish: None,
                raw_json: "{}".to_string(),
            }],
            vec![serde_json::json!({"reviews": []})],
            "200",
            false,
        )
        .expect("task commit should succeed");

        assert_eq!(result.highlights.len(), 1);
        assert_eq!(result.thoughts.len(), 1);
        assert_eq!(
            read_highlights(&connection, "b1")
                .expect("highlights should read")
                .len(),
            1
        );
        assert_eq!(
            read_thoughts(&connection, "b1")
                .expect("thoughts should read")
                .len(),
            1
        );
        assert!(SyncStateRepository::new(&connection)
            .get(NOTES_SECTION)
            .expect("sync state should read")
            .is_none());
    }

    #[test]
    fn stale_task_execution_cannot_commit_source_notes_after_takeover() {
        let mut connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&CreateNoteSyncJob {
                id: "sync-1".to_string(),
                account_scope: "account-1".to_string(),
                scope: "book".to_string(),
                requested_book_id: Some("b1".to_string()),
                reason: "test".to_string(),
                confirmed_by_user: true,
                will_search_after_completion: false,
                created_at: "100".to_string(),
                updated_at: "100".to_string(),
                books: vec![NoteSyncBookSeed {
                    book_id: "b1".to_string(),
                    title: Some("第一本".to_string()),
                }],
            })
            .expect("job should create");
        assert!(repository
            .claim_execution("sync-1", "execution-old", "101", "401")
            .expect("old execution should claim"));
        connection
            .execute(
                "UPDATE note_sync_jobs
                 SET execution_id = 'execution-new', lease_expires_at = '501'
                 WHERE id = 'sync-1'",
                [],
            )
            .expect("new execution should take over");

        let error = commit_fetched_book_notes_with_execution(
            &mut connection,
            "b1",
            serde_json::json!({"updated": []}),
            BookmarkListRecord {
                book: None,
                chapters: vec![],
                highlights: vec![HighlightRecord {
                    bookmark_id: "h-stale".to_string(),
                    book_id: "b1".to_string(),
                    chapter_uid: None,
                    chapter_title: None,
                    mark_text: "旧 worker 不应写入".to_string(),
                    create_time: Some(100),
                    range_text: None,
                    deep_link: None,
                    raw_json: "{}".to_string(),
                }],
            },
            vec![],
            vec![],
            "200",
            false,
            "sync-1",
            "execution-old",
        )
        .expect_err("stale execution should be rejected");
        assert_eq!(error.code(), "local_storage_error");
        assert!(read_highlights(&connection, "b1")
            .expect("highlights should read")
            .is_empty());
    }

    #[test]
    fn cached_notes_rebuild_links_from_structured_fields() {
        let connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let highlights = vec![HighlightRecord {
            bookmark_id: "h1".to_string(),
            book_id: "b1".to_string(),
            chapter_uid: Some(7),
            chapter_title: Some("第一章".to_string()),
            mark_text: "划线".to_string(),
            create_time: Some(100),
            range_text: Some("12-34".to_string()),
            deep_link: Some("https://untrusted.example/highlight".to_string()),
            raw_json: "{}".to_string(),
        }];
        let thoughts = vec![ThoughtRecord {
            review_id: "r1".to_string(),
            book_id: "b1".to_string(),
            content: "想法".to_string(),
            abstract_text: Some("原文".to_string()),
            create_time: Some(101),
            star: None,
            chapter_name: Some("第一章".to_string()),
            chapter_uid: Some(7),
            range_text: Some("40-60".to_string()),
            deep_link: Some("https://untrusted.example/thought".to_string()),
            is_finish: None,
            raw_json: "{}".to_string(),
        }];

        replace_highlights(&connection, "b1", &highlights, "100").expect("highlights should save");
        replace_thoughts(&connection, "b1", &thoughts, "100").expect("thoughts should save");

        let stored_highlights = read_highlights(&connection, "b1").expect("highlights should read");
        let stored_thoughts = read_thoughts(&connection, "b1").expect("thoughts should read");

        assert_eq!(
            stored_highlights[0].deep_link.as_deref(),
            Some("weread://bestbookmark?bookId=b1&chapterUid=7&rangeStart=12&rangeEnd=34")
        );
        assert_eq!(
            stored_thoughts[0].deep_link.as_deref(),
            Some("weread://bestbookmark?bookId=b1&chapterUid=7&rangeStart=40&rangeEnd=60")
        );
    }

    #[test]
    fn cached_thoughts_do_not_trust_stored_deep_links() {
        let connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let thought = ThoughtRecord {
            review_id: "r1".to_string(),
            book_id: "bad/book".to_string(),
            content: "想法仍保留".to_string(),
            abstract_text: Some("原文仍保留".to_string()),
            create_time: Some(101),
            star: None,
            chapter_name: Some("第一章".to_string()),
            chapter_uid: Some(7),
            range_text: Some("40-60".to_string()),
            deep_link: Some("https://untrusted.example/thought".to_string()),
            is_finish: None,
            raw_json: "{}".to_string(),
        };

        replace_thoughts(&connection, "bad/book", &[thought], "100").expect("thought should save");

        let stored_thoughts = read_thoughts(&connection, "bad/book").expect("thoughts should read");

        assert_eq!(stored_thoughts[0].content, "想法仍保留");
        assert_eq!(stored_thoughts[0].deep_link, None);
    }

    #[test]
    fn sanitize_file_stem_removes_windows_forbidden_characters() {
        assert_eq!(sanitize_file_stem("a:b/c*?", "fallback"), "abc");
        assert_eq!(sanitize_file_stem("...", "fallback"), "fallback");
    }

    #[test]
    fn retrieval_index_rebuilds_from_committed_note_sources() {
        let connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let highlight = HighlightRecord {
            bookmark_id: "h1".to_string(),
            book_id: "b1".to_string(),
            chapter_uid: Some(1),
            chapter_title: Some("第一章".to_string()),
            mark_text: "深度工作".to_string(),
            create_time: Some(100),
            range_text: None,
            deep_link: None,
            raw_json: "{}".to_string(),
        };
        replace_highlights(&connection, "b1", &[highlight], "100").expect("highlight should save");
        maintain_book_retrieval_index_non_blocking(&connection, "b1", "100");

        let plan = plan_note_retrieval("找出与深度有关的笔记");
        let result = search_book_notes(&connection, "b1", &plan, None, None)
            .expect("indexed notes should be searchable");
        assert_eq!(result.matched_item_count, 1);
        assert_eq!(result.hits[0].source_id, "h1");
    }

    #[test]
    fn retrieval_index_failure_does_not_rollback_note_sources() {
        let connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let thought = ThoughtRecord {
            review_id: "t1".to_string(),
            book_id: "b1".to_string(),
            content: "索引失败时想法仍应保留".to_string(),
            abstract_text: None,
            create_time: Some(100),
            star: None,
            chapter_name: Some("第一章".to_string()),
            chapter_uid: None,
            range_text: None,
            deep_link: None,
            is_finish: None,
            raw_json: "{}".to_string(),
        };
        replace_thoughts(&connection, "b1", &[thought], "100").expect("thought should save");
        connection
            .execute("DROP TABLE retrieval_documents", [])
            .expect("derived table should be removable");

        maintain_book_retrieval_index_non_blocking(&connection, "b1", "100");

        let stored = read_thoughts(&connection, "b1").expect("source notes should remain readable");
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].review_id, "t1");
        let sync_state = SyncStateRepository::new(&connection)
            .get(NOTES_SECTION)
            .expect("sync state should be queryable");
        assert!(sync_state.is_none());
    }

    #[test]
    fn note_sync_coverage_reports_local_sources_index_state_and_unknown_remote_completeness() {
        let connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");

        connection
            .execute(
                "INSERT INTO notebook_books (
                    book_id, title, review_count, note_count, bookmark_count,
                    total_note_count, raw_json, updated_at
                ) VALUES
                    ('b1', '第一本', 1, 2, 2, 3, '{}', '90'),
                    ('b2', '第二本', 0, 1, 1, 2, '{}', '90'),
                    ('b3', '未同步', 0, 0, 0, 4, '{}', '90')",
                [],
            )
            .expect("books should insert");
        connection
            .execute(
                "INSERT INTO highlights (
                    bookmark_id, book_id, mark_text, raw_json, updated_at
                ) VALUES
                    ('h1', 'b1', '一本划线', '{}', '100'),
                    ('h2', 'b1', '另一本划线', '{}', '100'),
                    ('h3', 'b2', '第二本划线', '{}', '100')",
                [],
            )
            .expect("highlights should insert");
        connection
            .execute(
                "INSERT INTO thoughts (
                    review_id, book_id, content, raw_json, updated_at
                ) VALUES ('t1', 'b1', '一个想法', '{}', '100')",
                [],
            )
            .expect("thought should insert");
        connection
            .execute(
                "INSERT INTO retrieval_documents (
                    id, source_type, source_id, book_id, content, normalized_content,
                    metadata_json, content_hash, source_updated_at, indexed_at
                ) VALUES
                    ('note:highlight:h1', 'highlight', 'h1', 'b1', '一本划线', '一本划线', '{}', 'h1', '100', '100'),
                    ('note:highlight:h2', 'highlight', 'h2', 'b1', '另一本划线', '另一本划线', '{}', 'h2', '100', '100'),
                    ('note:highlight:h3', 'highlight', 'h3', 'b2', '第二本划线', '第二本划线', '{}', 'h3', '100', '100'),
                    ('note:thought:t1', 'thought', 't1', 'b1', '一个想法', '一个想法', '{}', 't1', '100', '100'),
                    ('note:thought:deleted', 'thought', 'deleted', 'b2', '已删除', '已删除', '{}', 'deleted', '100', '100')",
                [],
            )
            .expect("retrieval documents should insert");
        connection
            .execute(
                "UPDATE retrieval_documents SET deleted_at = '101' WHERE id = 'note:thought:deleted'",
                [],
            )
            .expect("deleted document should update");
        connection
            .execute(
                "INSERT INTO retrieval_index_profiles (
                    id, provider_kind, model_id, dimensions, distance_metric,
                    normalization_version, chunking_version, content_hash_version,
                    status, total_document_count, indexed_document_count,
                    created_at, updated_at, completed_at
                ) VALUES ('p1', 'openai-compatible', 'embedding-test', 3, 'cosine',
                    'norm', 'chunk', 'hash', 'ready', 4, 4, '100', '100', '100')",
                [],
            )
            .expect("embedding profile should insert");
        SyncStateRepository::new(&connection)
            .mark_success(NOTES_SECTION, "100")
            .expect("sync state should save");

        let library = read_note_sync_coverage(&connection, NoteSyncCoverageScope::Library)
            .expect("library coverage should read");
        assert_eq!(library.known_book_count, 3);
        assert_eq!(library.synced_book_count, 2);
        assert_eq!(library.partial_book_count, 2);
        assert_eq!(library.local_note_count, 4);
        assert_eq!(library.retrievable_note_count, 4);
        assert_eq!(library.source_coverage, "partial");
        assert_eq!(library.remote_completeness, "unknown");
        assert_eq!(library.index_state.lexical, "ready");
        assert_eq!(library.index_state.embedding, "ready");
        assert_eq!(library.index_state.embedding_freshness, "fresh");
        assert_eq!(library.last_successful_sync_at.as_deref(), Some("100"));
        assert!(library.coverage_revision.starts_with("cov-"));

        let book =
            read_note_sync_coverage(&connection, NoteSyncCoverageScope::Book("b1".to_string()))
                .expect("book coverage should read");
        assert_eq!(book.known_book_count, 1);
        assert_eq!(book.synced_book_count, 1);
        assert_eq!(book.partial_book_count, 0);
        assert_eq!(book.local_note_count, 3);
        assert_eq!(book.retrievable_note_count, 3);
        assert_eq!(book.source_coverage, "localSyncedOnly");
    }

    #[test]
    fn note_sync_coverage_supports_unconfigured_embedding_model() {
        let connection = rusqlite::Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "INSERT INTO highlights (
                    bookmark_id, book_id, mark_text, raw_json, updated_at
                ) VALUES ('h1', 'b1', '本地划线', '{}', '100')",
                [],
            )
            .expect("highlight should insert");
        let coverage =
            read_note_sync_coverage(&connection, NoteSyncCoverageScope::Book("b1".to_string()))
                .expect("coverage should read without embedding profile");

        assert_eq!(coverage.local_note_count, 1);
        assert_eq!(coverage.retrievable_note_count, 0);
        assert_eq!(coverage.index_state.embedding, "notConfigured");
        assert_eq!(coverage.index_state.embedding_freshness, "unknown");
    }
}
