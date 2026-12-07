use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::AppHandle;

use crate::{
    db,
    errors::AppError,
    repositories::note_sync::{
        CreateNoteSyncJob, NoteSyncBookPatch, NoteSyncBookRecord, NoteSyncBookSeed,
        NoteSyncJobPatch, NoteSyncJobRecord, NoteSyncJobStatus, NoteSyncRepository,
    },
    services::{credentials::CredentialService, notes::NotesService},
};

const NOTE_SYNC_STALE_AFTER_SECONDS: i64 = 300;
const NOTE_SYNC_EXECUTION_LEASE_SECONDS: i64 = 300;
static NOTE_SYNC_EXECUTION_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartNoteSyncRequest {
    pub scope: String,
    pub book_id: Option<String>,
    pub reason: String,
    pub confirmed_by_user: bool,
    pub will_search_after_completion: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSyncBookProgress {
    pub book_id: String,
    pub title: Option<String>,
    pub status: String,
    pub page_index: i64,
    pub received_notes: i64,
    pub committed_notes: i64,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSyncJobResponse {
    pub job: NoteSyncJobView,
    pub books: Vec<NoteSyncBookProgress>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSyncStartResponse {
    pub created: bool,
    pub job: NoteSyncJobView,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSyncCancelResponse {
    pub accepted: bool,
    pub job_id: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSyncJobView {
    pub id: String,
    pub account_scope: String,
    pub scope: String,
    pub requested_book_id: Option<String>,
    pub reason: String,
    pub status: String,
    pub confirmed_by_user: bool,
    pub will_search_after_completion: bool,
    pub total_books: i64,
    pub completed_books: i64,
    pub received_notes: i64,
    pub committed_notes: i64,
    pub failed_books: i64,
    pub coverage_revision: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub cancel_requested_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub finished_at: Option<String>,
}

pub struct NoteSyncService {
    app: AppHandle,
}

impl NoteSyncService {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    pub async fn start(
        &self,
        request: StartNoteSyncRequest,
    ) -> Result<NoteSyncStartResponse, AppError> {
        validate_start_request(&request)?;
        let account_scope = account_scope(&self.app)?;
        let now = current_unix_seconds();
        let job_id = format!("note-sync-{now}-{}", unique_suffix());
        let requested_book_id = if request.scope == "book" {
            request.book_id.as_deref()
        } else {
            None
        };
        let existing = {
            let connection = self.open_connection()?;
            let repository = NoteSyncRepository::new(&connection);
            repository
                .recover_stale_jobs(&now, NOTE_SYNC_STALE_AFTER_SECONDS)
                .map_err(AppError::from)?;
            repository
                .find_active_job(&account_scope, &request.scope, requested_book_id)
                .map_err(AppError::from)?
        };
        if let Some(existing) = existing {
            if existing.status == NoteSyncJobStatus::Queued && existing.execution_id.is_none() {
                self.spawn_job(existing.id.clone());
                return Ok(NoteSyncStartResponse {
                    created: false,
                    job: map_job(existing),
                });
            }
            return Err(AppError::InvalidPayload(
                "当前账号和范围已有进行中的笔记同步任务，请先等待或取消原任务。".to_string(),
            ));
        }

        let books = self.resolve_books(&request).await?;
        let connection = self.open_connection()?;
        let repository = NoteSyncRepository::new(&connection);

        let job = repository
            .create_job(&CreateNoteSyncJob {
                id: job_id.clone(),
                account_scope,
                scope: request.scope.clone(),
                requested_book_id: request.book_id.clone(),
                reason: request.reason.clone(),
                confirmed_by_user: request.confirmed_by_user,
                will_search_after_completion: request.will_search_after_completion,
                created_at: now.clone(),
                updated_at: now,
                books,
            })
            .map_err(|error| {
                if error.to_string().to_ascii_lowercase().contains("unique") {
                    AppError::InvalidPayload(
                        "当前账号和范围已有进行中的笔记同步任务，请先等待或取消原任务。"
                            .to_string(),
                    )
                } else {
                    AppError::from(error)
                }
            })?;

        self.spawn_job(job_id.clone());

        Ok(NoteSyncStartResponse {
            created: true,
            job: map_job(job),
        })
    }

    fn spawn_job(&self, job_id: String) {
        let app = self.app.clone();
        let execution_id = next_execution_id(&job_id);
        tauri::async_runtime::spawn(async move {
            let service = NoteSyncService::new(app);
            if let Err(error) = service.run(&job_id, &execution_id).await {
                let _ = service.mark_failed(&job_id, &execution_id, &error);
            }
        });
    }

    pub fn get_job(&self, job_id: &str) -> Result<NoteSyncJobResponse, AppError> {
        let connection = self.open_connection()?;
        let repository = NoteSyncRepository::new(&connection);
        let current_account_scope = account_scope(&self.app)?;
        let job = repository
            .get_job_for_account(job_id, &current_account_scope)
            .map_err(AppError::from)?
            .ok_or_else(|| AppError::InvalidPayload("笔记同步任务不存在。".to_string()))?;
        let books = repository.list_books(job_id).map_err(AppError::from)?;
        Ok(NoteSyncJobResponse {
            job: map_job(job),
            books: books.into_iter().map(map_book).collect(),
        })
    }

    pub fn cancel(&self, job_id: &str) -> Result<NoteSyncCancelResponse, AppError> {
        let connection = self.open_connection()?;
        let repository = NoteSyncRepository::new(&connection);
        let requested_at = current_unix_seconds();
        repository
            .recover_stale_jobs(&requested_at, NOTE_SYNC_STALE_AFTER_SECONDS)
            .map_err(AppError::from)?;
        let current_account_scope = account_scope(&self.app)?;
        let accepted = repository
            .request_cancel_for_account(job_id, &current_account_scope, &requested_at)
            .map_err(AppError::from)?;
        let job = repository
            .get_job_for_account(job_id, &current_account_scope)
            .map_err(AppError::from)?
            .ok_or_else(|| AppError::InvalidPayload("笔记同步任务不存在。".to_string()))?;
        if job.status == NoteSyncJobStatus::CancelRequested && job.execution_id.is_none() {
            repository
                .mark_cancelled_without_execution(job_id, &requested_at)
                .map_err(AppError::from)?;
        }
        let job = repository
            .get_job_for_account(job_id, &current_account_scope)
            .map_err(AppError::from)?
            .ok_or_else(|| AppError::InvalidPayload("笔记同步任务不存在。".to_string()))?;
        Ok(NoteSyncCancelResponse {
            accepted,
            job_id: job.id,
            status: job.status.as_str().to_string(),
        })
    }

    async fn run(&self, job_id: &str, execution_id: &str) -> Result<(), AppError> {
        let now = current_unix_seconds();
        let initial_lease_expires_at = lease_expires_at(&now);
        {
            let connection = self.open_connection()?;
            let repository = NoteSyncRepository::new(&connection);
            if !repository
                .claim_execution(job_id, execution_id, &now, &initial_lease_expires_at)
                .map_err(AppError::from)?
            {
                let job = repository
                    .get_job(job_id)
                    .map_err(AppError::from)?
                    .ok_or_else(|| AppError::InvalidPayload("笔记同步任务不存在。".to_string()))?;
                if job.status == NoteSyncJobStatus::CancelRequested && job.execution_id.is_none() {
                    repository
                        .mark_cancelled_without_execution(job_id, &current_unix_seconds())
                        .map_err(AppError::from)?;
                }
                return Ok(());
            }
        }

        let books = {
            let connection = self.open_connection()?;
            NoteSyncRepository::new(&connection)
                .list_books(job_id)
                .map_err(AppError::from)?
        };
        let mut completed_books = books
            .iter()
            .filter(|book| book.status == "completed")
            .count() as i64;
        let mut received_notes = books
            .iter()
            .filter(|book| book.status == "completed")
            .map(|book| book.received_notes)
            .sum::<i64>();
        let mut committed_notes = books
            .iter()
            .filter(|book| book.status == "completed")
            .map(|book| book.committed_notes)
            .sum::<i64>();
        let mut failed_books = 0_i64;

        for book in books {
            if self.is_cancel_requested(job_id)? {
                break;
            }
            if book.status == "completed" {
                continue;
            }

            let now = current_unix_seconds();
            {
                let connection = self.open_connection()?;
                let repository = NoteSyncRepository::new(&connection);
                if !repository
                    .refresh_execution_lease(job_id, execution_id, &now, &lease_expires_at(&now))
                    .map_err(AppError::from)?
                {
                    return Ok(());
                }
                if !repository
                    .update_book_for_execution(
                        job_id,
                        &book.book_id,
                        execution_id,
                        &NoteSyncBookPatch {
                            status: "syncing".to_string(),
                            page_index: book.page_index,
                            received_notes: book.received_notes,
                            committed_notes: book.committed_notes,
                            error_code: None,
                            error_message: None,
                            updated_at: now,
                        },
                    )
                    .map_err(AppError::from)?
                {
                    return Ok(());
                }
            }

            match NotesService::new(self.app.clone())
                .sync_book_notes_for_task(book.book_id.clone(), job_id, execution_id)
                .await
            {
                Ok(notes) => {
                    let count = (notes.highlights.len() + notes.thoughts.len()) as i64;
                    completed_books += 1;
                    received_notes += count;
                    committed_notes += count;
                    let connection = self.open_connection()?;
                    let repository = NoteSyncRepository::new(&connection);
                    let now = current_unix_seconds();
                    if !repository
                        .refresh_execution_lease(
                            job_id,
                            execution_id,
                            &now,
                            &lease_expires_at(&now),
                        )
                        .map_err(AppError::from)?
                    {
                        return Ok(());
                    }
                    if !repository
                        .update_book_for_execution(
                            job_id,
                            &book.book_id,
                            execution_id,
                            &NoteSyncBookPatch {
                                status: "completed".to_string(),
                                page_index: 1,
                                received_notes: count,
                                committed_notes: count,
                                error_code: None,
                                error_message: None,
                                updated_at: now,
                            },
                        )
                        .map_err(AppError::from)?
                    {
                        return Ok(());
                    }
                }
                Err(error) => {
                    failed_books += 1;
                    let connection = self.open_connection()?;
                    let repository = NoteSyncRepository::new(&connection);
                    let now = current_unix_seconds();
                    if !repository
                        .refresh_execution_lease(
                            job_id,
                            execution_id,
                            &now,
                            &lease_expires_at(&now),
                        )
                        .map_err(AppError::from)?
                    {
                        return Ok(());
                    }
                    if !repository
                        .update_book_for_execution(
                            job_id,
                            &book.book_id,
                            execution_id,
                            &NoteSyncBookPatch {
                                status: "failed".to_string(),
                                page_index: book.page_index,
                                received_notes: book.received_notes,
                                committed_notes: book.committed_notes,
                                error_code: Some(error.code().to_string()),
                                error_message: Some(error.user_message()),
                                updated_at: now,
                            },
                        )
                        .map_err(AppError::from)?
                    {
                        return Ok(());
                    }
                }
            }

            let connection = self.open_connection()?;
            if !NoteSyncRepository::new(&connection)
                .update_job_for_execution(
                    job_id,
                    execution_id,
                    &NoteSyncJobPatch {
                        status: None,
                        completed_books: Some(completed_books),
                        received_notes: Some(received_notes),
                        committed_notes: Some(committed_notes),
                        failed_books: Some(failed_books),
                        coverage_revision: None,
                        error_code: None,
                        error_message: None,
                        updated_at: current_unix_seconds(),
                        finished_at: None,
                    },
                )
                .map_err(AppError::from)?
            {
                return Ok(());
            }
        }

        let cancelled = self.is_cancel_requested(job_id)?;
        let status = if cancelled {
            NoteSyncJobStatus::Cancelled
        } else if failed_books > 0 {
            NoteSyncJobStatus::Partial
        } else {
            NoteSyncJobStatus::Completed
        };
        let finished_at = current_unix_seconds();
        let connection = self.open_connection()?;
        let repository = NoteSyncRepository::new(&connection);
        if cancelled {
            repository
                .mark_cancelled(job_id, execution_id, &finished_at)
                .map_err(AppError::from)?;
            return Ok(());
        }
        if !repository
            .update_job_for_execution(
                job_id,
                execution_id,
                &NoteSyncJobPatch {
                    status: Some(status),
                    completed_books: Some(completed_books),
                    received_notes: Some(received_notes),
                    committed_notes: Some(committed_notes),
                    failed_books: Some(failed_books),
                    coverage_revision: Some(format!("notes-{finished_at}")),
                    error_code: None,
                    error_message: None,
                    updated_at: finished_at.clone(),
                    finished_at: Some(finished_at.clone()),
                },
            )
            .map_err(AppError::from)?
        {
            // Cancellation may race with the final status update. In that case
            // the cancellation path owns the terminal transition.
            let _ = repository.mark_cancelled(job_id, execution_id, &finished_at);
        }
        Ok(())
    }

    fn is_cancel_requested(&self, job_id: &str) -> Result<bool, AppError> {
        let connection = self.open_connection()?;
        let repository = NoteSyncRepository::new(&connection);
        Ok(repository
            .get_job(job_id)
            .map_err(AppError::from)?
            .is_some_and(|job| job.status == NoteSyncJobStatus::CancelRequested))
    }

    fn mark_failed(
        &self,
        job_id: &str,
        execution_id: &str,
        error: &AppError,
    ) -> Result<(), AppError> {
        let finished_at = current_unix_seconds();
        let connection = self.open_connection()?;
        let repository = NoteSyncRepository::new(&connection);
        repository
            .update_job_for_execution(
                job_id,
                execution_id,
                &NoteSyncJobPatch {
                    status: Some(NoteSyncJobStatus::Failed),
                    completed_books: None,
                    received_notes: None,
                    committed_notes: None,
                    failed_books: None,
                    coverage_revision: None,
                    error_code: Some(error.code().to_string()),
                    error_message: Some(error.user_message()),
                    updated_at: finished_at.clone(),
                    finished_at: Some(finished_at),
                },
            )
            .map_err(AppError::from)?;
        Ok(())
    }

    async fn resolve_books(
        &self,
        request: &StartNoteSyncRequest,
    ) -> Result<Vec<NoteSyncBookSeed>, AppError> {
        match request.scope.as_str() {
            "book" => {
                let book_id = request
                    .book_id
                    .as_deref()
                    .filter(|value| !value.trim().is_empty())
                    .ok_or_else(|| {
                        AppError::InvalidPayload("当前书范围缺少 bookId。".to_string())
                    })?;
                let connection = self.open_connection()?;
                let title = connection
                    .query_row(
                        "SELECT title FROM notebook_books WHERE book_id = ?1",
                        [book_id],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(AppError::from)?;
                Ok(vec![NoteSyncBookSeed {
                    book_id: book_id.to_string(),
                    title,
                }])
            }
            "knownBooks" => {
                let connection = self.open_connection()?;
                let mut statement = connection
                    .prepare(
                        "
                        SELECT book_id, MAX(title) FROM (
                            SELECT book_id, title FROM notebook_books
                            UNION ALL
                            SELECT book_id, NULL AS title FROM highlights
                            UNION ALL
                            SELECT book_id, NULL AS title FROM thoughts
                        ) GROUP BY book_id ORDER BY book_id
                        ",
                    )
                    .map_err(AppError::from)?;
                let rows = statement
                    .query_map([], |row| {
                        Ok(NoteSyncBookSeed {
                            book_id: row.get(0)?,
                            title: row.get(1)?,
                        })
                    })
                    .map_err(AppError::from)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(AppError::from)?;
                Ok(rows)
            }
            "library" => {
                let overview = NotesService::new(self.app.clone())
                    .list_remote_notebook_books(None)
                    .await?;
                let books = overview
                    .into_iter()
                    .map(|book| NoteSyncBookSeed {
                        book_id: book.book_id,
                        title: Some(book.title),
                    })
                    .collect::<Vec<_>>();
                Ok(dedupe_book_seeds(books))
            }
            _ => Err(AppError::InvalidPayload(
                "笔记同步范围必须是 book、knownBooks 或 library。".to_string(),
            )),
        }
    }

    fn open_connection(&self) -> Result<Connection, AppError> {
        db::open_connection(&self.app).map_err(AppError::Storage)
    }
}

fn dedupe_book_seeds(books: Vec<NoteSyncBookSeed>) -> Vec<NoteSyncBookSeed> {
    let mut seen = std::collections::HashSet::new();
    books
        .into_iter()
        .filter(|book| seen.insert(book.book_id.clone()))
        .collect()
}

fn validate_start_request(request: &StartNoteSyncRequest) -> Result<(), AppError> {
    if !request.confirmed_by_user {
        return Err(AppError::InvalidPayload(
            "同步全部笔记前需要先确认数据范围。".to_string(),
        ));
    }
    if !matches!(request.scope.as_str(), "book" | "knownBooks" | "library") {
        return Err(AppError::InvalidPayload(
            "笔记同步范围必须是 book、knownBooks 或 library。".to_string(),
        ));
    }
    if request.reason.trim().is_empty() {
        return Err(AppError::InvalidPayload(
            "同步任务缺少触发原因。".to_string(),
        ));
    }
    Ok(())
}

fn account_scope(app: &AppHandle) -> Result<String, AppError> {
    let key = CredentialService::new(app.clone())
        .read_api_key()
        .map_err(AppError::from)?;
    let digest = Sha256::digest(key.as_bytes());
    Ok(format!("weread:{:x}", digest))
}

fn map_job(job: NoteSyncJobRecord) -> NoteSyncJobView {
    NoteSyncJobView {
        id: job.id,
        account_scope: job.account_scope,
        scope: job.scope,
        requested_book_id: job.requested_book_id,
        reason: job.reason,
        status: job.status.as_str().to_string(),
        confirmed_by_user: job.confirmed_by_user,
        will_search_after_completion: job.will_search_after_completion,
        total_books: job.total_books,
        completed_books: job.completed_books,
        received_notes: job.received_notes,
        committed_notes: job.committed_notes,
        failed_books: job.failed_books,
        coverage_revision: job.coverage_revision,
        error_code: job.error_code,
        error_message: job.error_message,
        cancel_requested_at: job.cancel_requested_at,
        created_at: job.created_at,
        updated_at: job.updated_at,
        finished_at: job.finished_at,
    }
}

fn map_book(book: NoteSyncBookRecord) -> NoteSyncBookProgress {
    NoteSyncBookProgress {
        book_id: book.book_id,
        title: book.title,
        status: book.status,
        page_index: book.page_index,
        received_notes: book.received_notes,
        committed_notes: book.committed_notes,
        error_code: book.error_code,
        error_message: book.error_message,
        updated_at: book.updated_at,
    }
}

fn current_unix_seconds() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

fn unique_suffix() -> String {
    static NEXT_SUFFIX: AtomicU64 = AtomicU64::new(0);
    let sequence = NEXT_SUFFIX.fetch_add(1, Ordering::Relaxed);
    let entropy = format!("{}-{sequence}", current_unix_seconds());
    format!("{:x}", Sha256::digest(entropy.as_bytes()))[..12].to_string()
}

fn lease_expires_at(now: &str) -> String {
    now.parse::<i64>()
        .unwrap_or_default()
        .saturating_add(NOTE_SYNC_EXECUTION_LEASE_SECONDS)
        .to_string()
}

fn next_execution_id(job_id: &str) -> String {
    let sequence = NOTE_SYNC_EXECUTION_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let entropy = format!(
        "note-sync-execution:{}:{}:{}",
        job_id,
        current_unix_seconds(),
        sequence
    );
    format!(
        "note-sync-execution-{}",
        &format!("{:x}", Sha256::digest(entropy.as_bytes()))[..16]
    )
}

#[cfg(test)]
mod tests {
    use super::{
        dedupe_book_seeds, validate_start_request, NoteSyncBookSeed, StartNoteSyncRequest,
    };

    #[test]
    fn start_requires_explicit_user_confirmation() {
        let request = StartNoteSyncRequest {
            scope: "library".to_string(),
            book_id: None,
            reason: "searchRequestedFreshData".to_string(),
            confirmed_by_user: false,
            will_search_after_completion: true,
        };

        let error = validate_start_request(&request).expect_err("confirmation should be required");
        assert_eq!(error.code(), "invalid_gateway_payload");
        assert!(error.user_message().contains("确认"));
    }

    #[test]
    fn start_rejects_unknown_scope() {
        let request = StartNoteSyncRequest {
            scope: "everything".to_string(),
            book_id: None,
            reason: "searchRequestedFreshData".to_string(),
            confirmed_by_user: true,
            will_search_after_completion: true,
        };

        assert!(validate_start_request(&request).is_err());
    }

    #[test]
    fn library_book_queue_deduplicates_repeated_remote_books() {
        let books = dedupe_book_seeds(vec![
            NoteSyncBookSeed {
                book_id: "book-1".to_string(),
                title: Some("第一本".to_string()),
            },
            NoteSyncBookSeed {
                book_id: "book-1".to_string(),
                title: Some("重复项".to_string()),
            },
            NoteSyncBookSeed {
                book_id: "book-2".to_string(),
                title: None,
            },
        ]);

        assert_eq!(books.len(), 2);
        assert_eq!(books[0].title.as_deref(), Some("第一本"));
        assert_eq!(books[1].book_id, "book-2");
    }
}
