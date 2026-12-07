use rusqlite::{params, Connection, OptionalExtension};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoteSyncJobStatus {
    Queued,
    Running,
    Indexing,
    Completed,
    Partial,
    Failed,
    CancelRequested,
    Cancelled,
}

impl NoteSyncJobStatus {
    fn parse(value: &str) -> rusqlite::Result<Self> {
        match value {
            "queued" => Ok(Self::Queued),
            "running" => Ok(Self::Running),
            "indexing" => Ok(Self::Indexing),
            "completed" => Ok(Self::Completed),
            "partial" => Ok(Self::Partial),
            "failed" => Ok(Self::Failed),
            "cancel_requested" => Ok(Self::CancelRequested),
            "cancelled" => Ok(Self::Cancelled),
            other => Err(rusqlite::Error::FromSqlConversionFailure(
                5,
                rusqlite::types::Type::Text,
                format!("unknown note sync status: {other}").into(),
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Running => "running",
            Self::Indexing => "indexing",
            Self::Completed => "completed",
            Self::Partial => "partial",
            Self::Failed => "failed",
            Self::CancelRequested => "cancel_requested",
            Self::Cancelled => "cancelled",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteSyncBookSeed {
    pub book_id: String,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreateNoteSyncJob {
    pub id: String,
    pub account_scope: String,
    pub scope: String,
    pub requested_book_id: Option<String>,
    pub reason: String,
    pub confirmed_by_user: bool,
    pub will_search_after_completion: bool,
    pub created_at: String,
    pub updated_at: String,
    pub books: Vec<NoteSyncBookSeed>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteSyncJobRecord {
    pub id: String,
    pub account_scope: String,
    pub scope: String,
    pub requested_book_id: Option<String>,
    pub reason: String,
    pub status: NoteSyncJobStatus,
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
    pub execution_id: Option<String>,
    pub lease_expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteSyncBookRecord {
    pub job_id: String,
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteSyncJobPatch {
    pub status: Option<NoteSyncJobStatus>,
    pub completed_books: Option<i64>,
    pub received_notes: Option<i64>,
    pub committed_notes: Option<i64>,
    pub failed_books: Option<i64>,
    pub coverage_revision: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub updated_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteSyncBookPatch {
    pub status: String,
    pub page_index: i64,
    pub received_notes: i64,
    pub committed_notes: i64,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub updated_at: String,
}

pub struct NoteSyncRepository<'conn> {
    connection: &'conn Connection,
}

impl<'conn> NoteSyncRepository<'conn> {
    pub fn new(connection: &'conn Connection) -> Self {
        Self { connection }
    }

    pub fn create_job(&self, request: &CreateNoteSyncJob) -> rusqlite::Result<NoteSyncJobRecord> {
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute(
            "
            INSERT INTO note_sync_jobs (
                id, account_scope, scope, requested_book_id, reason, status,
                confirmed_by_user, will_search_after_completion, total_books,
                created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, 'queued', ?6, ?7, ?8, ?9, ?10)
            ",
            rusqlite::params![
                &request.id,
                &request.account_scope,
                &request.scope,
                &request.requested_book_id,
                &request.reason,
                request.confirmed_by_user,
                request.will_search_after_completion,
                request.books.len() as i64,
                &request.created_at,
                &request.updated_at,
            ],
        )?;

        for book in &request.books {
            transaction.execute(
                "
                INSERT INTO note_sync_job_books (
                    job_id, book_id, title, status, updated_at
                ) VALUES (?1, ?2, ?3, 'queued', ?4)
                ",
                rusqlite::params![&request.id, &book.book_id, &book.title, &request.updated_at],
            )?;
        }

        transaction.commit()?;
        self.get_job(&request.id)?
            .ok_or(rusqlite::Error::QueryReturnedNoRows)
    }

    pub fn get_job(&self, job_id: &str) -> rusqlite::Result<Option<NoteSyncJobRecord>> {
        self.connection
            .query_row(
                "
                SELECT id, account_scope, scope, requested_book_id, reason, status,
                       confirmed_by_user, will_search_after_completion, total_books,
                       completed_books, received_notes, committed_notes, failed_books,
                       coverage_revision, error_code, error_message, cancel_requested_at,
                       created_at, updated_at, finished_at, execution_id, lease_expires_at
                FROM note_sync_jobs
                WHERE id = ?1
                ",
                [job_id],
                map_job_record,
            )
            .optional()
    }

    pub fn get_job_for_account(
        &self,
        job_id: &str,
        account_scope: &str,
    ) -> rusqlite::Result<Option<NoteSyncJobRecord>> {
        self.connection
            .query_row(
                "
                SELECT id, account_scope, scope, requested_book_id, reason, status,
                       confirmed_by_user, will_search_after_completion, total_books,
                       completed_books, received_notes, committed_notes, failed_books,
                       coverage_revision, error_code, error_message, cancel_requested_at,
                       created_at, updated_at, finished_at, execution_id, lease_expires_at
                FROM note_sync_jobs
                WHERE id = ?1 AND account_scope = ?2
                ",
                params![job_id, account_scope],
                map_job_record,
            )
            .optional()
    }

    pub fn find_active_job(
        &self,
        account_scope: &str,
        scope: &str,
        requested_book_id: Option<&str>,
    ) -> rusqlite::Result<Option<NoteSyncJobRecord>> {
        self.connection
            .query_row(
                "
                SELECT id, account_scope, scope, requested_book_id, reason, status,
                       confirmed_by_user, will_search_after_completion, total_books,
                       completed_books, received_notes, committed_notes, failed_books,
                       coverage_revision, error_code, error_message, cancel_requested_at,
                       created_at, updated_at, finished_at, execution_id, lease_expires_at
                FROM note_sync_jobs
                WHERE account_scope = ?1
                  AND scope = ?2
                  AND COALESCE(requested_book_id, '') = COALESCE(?3, '')
                  AND status IN ('queued', 'running', 'indexing', 'cancel_requested')
                ORDER BY created_at DESC
                LIMIT 1
                ",
                params![account_scope, scope, requested_book_id],
                map_job_record,
            )
            .optional()
    }

    pub fn list_books(&self, job_id: &str) -> rusqlite::Result<Vec<NoteSyncBookRecord>> {
        let mut statement = self.connection.prepare(
            "
            SELECT job_id, book_id, title, status, page_index, received_notes,
                   committed_notes, error_code, error_message, updated_at
            FROM note_sync_job_books
            WHERE job_id = ?1
            ORDER BY rowid
            ",
        )?;
        let records = statement.query_map([job_id], map_book_record)?.collect();
        records
    }

    pub fn request_cancel(&self, job_id: &str, requested_at: &str) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_jobs
            SET status = 'cancel_requested', cancel_requested_at = ?2, updated_at = ?2
            WHERE id = ?1
              AND status IN ('queued', 'running', 'indexing')
            ",
            rusqlite::params![job_id, requested_at],
        )?;
        Ok(changed > 0)
    }

    pub fn request_cancel_for_account(
        &self,
        job_id: &str,
        account_scope: &str,
        requested_at: &str,
    ) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_jobs
            SET status = 'cancel_requested', cancel_requested_at = ?3, updated_at = ?3
            WHERE id = ?1
              AND account_scope = ?2
              AND status IN ('queued', 'running', 'indexing')
            ",
            rusqlite::params![job_id, account_scope, requested_at],
        )?;
        Ok(changed > 0)
    }

    pub fn claim_execution(
        &self,
        job_id: &str,
        execution_id: &str,
        now: &str,
        lease_expires_at: &str,
    ) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_jobs
            SET status = 'running', execution_id = ?2, lease_expires_at = ?4,
                updated_at = ?3
            WHERE id = ?1
              AND status = 'queued'
              AND cancel_requested_at IS NULL
              AND (
                  execution_id IS NULL
                  OR lease_expires_at IS NULL
                  OR CAST(lease_expires_at AS INTEGER) <= CAST(?3 AS INTEGER)
              )
            ",
            params![job_id, execution_id, now, lease_expires_at],
        )?;
        Ok(changed == 1)
    }

    pub fn refresh_execution_lease(
        &self,
        job_id: &str,
        execution_id: &str,
        now: &str,
        lease_expires_at: &str,
    ) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_jobs
            SET lease_expires_at = ?3, updated_at = ?4
            WHERE id = ?1 AND execution_id = ?2
              AND status IN ('running', 'cancel_requested')
            ",
            params![job_id, execution_id, lease_expires_at, now],
        )?;
        Ok(changed == 1)
    }

    pub fn update_job_for_execution(
        &self,
        job_id: &str,
        execution_id: &str,
        patch: &NoteSyncJobPatch,
    ) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_jobs
            SET status = COALESCE(?3, status),
                completed_books = COALESCE(?4, completed_books),
                received_notes = COALESCE(?5, received_notes),
                committed_notes = COALESCE(?6, committed_notes),
                failed_books = COALESCE(?7, failed_books),
                coverage_revision = COALESCE(?8, coverage_revision),
                error_code = COALESCE(?9, error_code),
                error_message = COALESCE(?10, error_message),
                updated_at = ?11,
                finished_at = COALESCE(?12, finished_at),
                execution_id = CASE
                    WHEN ?3 IN ('completed', 'partial', 'failed', 'cancelled') THEN NULL
                    ELSE execution_id
                END,
                lease_expires_at = CASE
                    WHEN ?3 IN ('completed', 'partial', 'failed', 'cancelled') THEN NULL
                    ELSE lease_expires_at
                END
            WHERE id = ?1 AND execution_id = ?2
              AND (?3 IS NULL OR status <> 'cancel_requested')
            ",
            params![
                job_id,
                execution_id,
                patch.status.map(NoteSyncJobStatus::as_str),
                patch.completed_books,
                patch.received_notes,
                patch.committed_notes,
                patch.failed_books,
                patch.coverage_revision,
                patch.error_code,
                patch.error_message,
                patch.updated_at,
                patch.finished_at,
            ],
        )?;
        Ok(changed == 1)
    }

    pub fn update_book_for_execution(
        &self,
        job_id: &str,
        book_id: &str,
        execution_id: &str,
        patch: &NoteSyncBookPatch,
    ) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_job_books
            SET status = ?4,
                page_index = ?5,
                received_notes = ?6,
                committed_notes = ?7,
                error_code = ?8,
                error_message = ?9,
                updated_at = ?10
            WHERE job_id = ?1 AND book_id = ?2
              AND EXISTS (
                  SELECT 1 FROM note_sync_jobs
                  WHERE id = ?1 AND execution_id = ?3
              )
            ",
            params![
                job_id,
                book_id,
                execution_id,
                &patch.status,
                patch.page_index,
                patch.received_notes,
                patch.committed_notes,
                &patch.error_code,
                &patch.error_message,
                &patch.updated_at,
            ],
        )?;
        Ok(changed == 1)
    }

    pub fn mark_cancelled(
        &self,
        job_id: &str,
        execution_id: &str,
        at: &str,
    ) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_jobs
            SET status = 'cancelled', updated_at = ?3, finished_at = ?3,
                execution_id = NULL, lease_expires_at = NULL
            WHERE id = ?1 AND execution_id = ?2 AND status = 'cancel_requested'
            ",
            params![job_id, execution_id, at],
        )?;
        Ok(changed == 1)
    }

    pub fn mark_cancelled_without_execution(
        &self,
        job_id: &str,
        at: &str,
    ) -> rusqlite::Result<bool> {
        let changed = self.connection.execute(
            "
            UPDATE note_sync_jobs
            SET status = 'cancelled', updated_at = ?2, finished_at = ?2,
                execution_id = NULL, lease_expires_at = NULL
            WHERE id = ?1 AND status = 'cancel_requested' AND execution_id IS NULL
            ",
            params![job_id, at],
        )?;
        Ok(changed == 1)
    }

    pub fn recover_stale_jobs(
        &self,
        now: &str,
        stale_after_seconds: i64,
    ) -> rusqlite::Result<usize> {
        let transaction = self.connection.unchecked_transaction()?;
        let cancelled = transaction.execute(
            "
            UPDATE note_sync_jobs
            SET status = 'cancelled', finished_at = ?1, updated_at = ?1,
                execution_id = NULL, lease_expires_at = NULL
            WHERE status = 'cancel_requested'
              AND (
                  execution_id IS NULL
                  OR (
                      lease_expires_at IS NOT NULL
                      AND CAST(lease_expires_at AS INTEGER) <= CAST(?1 AS INTEGER)
                  )
              )
            ",
            params![now],
        )?;
        let requeued = transaction.execute(
            "
            UPDATE note_sync_jobs
            SET status = 'queued', execution_id = NULL, lease_expires_at = NULL,
                updated_at = ?1
            WHERE status IN ('running', 'indexing')
              AND cancel_requested_at IS NULL
              AND (
                  (lease_expires_at IS NOT NULL
                   AND CAST(lease_expires_at AS INTEGER) <= CAST(?1 AS INTEGER))
                  OR
                  (lease_expires_at IS NULL
                   AND CAST(updated_at AS INTEGER) <= CAST(?1 AS INTEGER) - ?2)
              )
            ",
            params![now, stale_after_seconds.max(0)],
        )?;
        transaction.commit()?;
        Ok(cancelled + requeued)
    }
}

fn map_job_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSyncJobRecord> {
    Ok(NoteSyncJobRecord {
        id: row.get(0)?,
        account_scope: row.get(1)?,
        scope: row.get(2)?,
        requested_book_id: row.get(3)?,
        reason: row.get(4)?,
        status: NoteSyncJobStatus::parse(&row.get::<_, String>(5)?)?,
        confirmed_by_user: row.get::<_, i64>(6)? != 0,
        will_search_after_completion: row.get::<_, i64>(7)? != 0,
        total_books: row.get(8)?,
        completed_books: row.get(9)?,
        received_notes: row.get(10)?,
        committed_notes: row.get(11)?,
        failed_books: row.get(12)?,
        coverage_revision: row.get(13)?,
        error_code: row.get(14)?,
        error_message: row.get(15)?,
        cancel_requested_at: row.get(16)?,
        created_at: row.get(17)?,
        updated_at: row.get(18)?,
        finished_at: row.get(19)?,
        execution_id: row.get(20)?,
        lease_expires_at: row.get(21)?,
    })
}

fn map_book_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSyncBookRecord> {
    Ok(NoteSyncBookRecord {
        job_id: row.get(0)?,
        book_id: row.get(1)?,
        title: row.get(2)?,
        status: row.get(3)?,
        page_index: row.get(4)?,
        received_notes: row.get(5)?,
        committed_notes: row.get(6)?,
        error_code: row.get(7)?,
        error_message: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    use crate::db::initialize_schema;

    use super::{
        CreateNoteSyncJob, NoteSyncBookSeed, NoteSyncJobPatch, NoteSyncJobStatus,
        NoteSyncRepository,
    };

    fn request() -> CreateNoteSyncJob {
        CreateNoteSyncJob {
            id: "sync-1".to_string(),
            account_scope: "account-1".to_string(),
            scope: "library".to_string(),
            requested_book_id: None,
            reason: "searchRequestedFreshData".to_string(),
            confirmed_by_user: true,
            will_search_after_completion: true,
            created_at: "100".to_string(),
            updated_at: "100".to_string(),
            books: vec![
                NoteSyncBookSeed {
                    book_id: "book-1".to_string(),
                    title: Some("第一本".to_string()),
                },
                NoteSyncBookSeed {
                    book_id: "book-2".to_string(),
                    title: None,
                },
            ],
        }
    }

    #[test]
    fn create_job_persists_queue_and_book_items() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");

        let repository = NoteSyncRepository::new(&connection);
        let job = repository
            .create_job(&request())
            .expect("job should create");

        assert_eq!(job.status, NoteSyncJobStatus::Queued);
        assert_eq!(job.total_books, 2);
        assert_eq!(
            repository
                .list_books("sync-1")
                .expect("books should read")
                .len(),
            2
        );
    }

    #[test]
    fn active_job_scope_is_rejected_without_overwriting_existing_job() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");

        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("first job should create");

        let mut second = request();
        second.id = "sync-2".to_string();
        let error = repository
            .create_job(&second)
            .expect_err("active duplicate should fail");
        assert!(error.to_string().contains("UNIQUE"));
        assert!(repository
            .get_job("sync-1")
            .expect("job should read")
            .is_some());
    }

    #[test]
    fn cancel_request_is_recorded_without_finishing_the_job() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");

        assert!(repository
            .request_cancel("sync-1", "120")
            .expect("cancel request should save"));
        let job = repository
            .get_job("sync-1")
            .expect("job should read")
            .expect("job should exist");
        assert_eq!(job.status, NoteSyncJobStatus::CancelRequested);
        assert_eq!(job.cancel_requested_at.as_deref(), Some("120"));
        assert!(job.finished_at.is_none());
    }

    #[test]
    fn task_lookup_and_cancel_are_scoped_to_the_current_account() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");

        assert!(repository
            .get_job_for_account("sync-1", "account-1")
            .expect("current account should read job")
            .is_some());
        assert!(repository
            .get_job_for_account("sync-1", "account-2")
            .expect("other account lookup should be isolated")
            .is_none());
        assert!(!repository
            .request_cancel_for_account("sync-1", "account-2", "120")
            .expect("other account cancel should be ignored"));

        let job = repository
            .get_job("sync-1")
            .expect("job should read")
            .expect("job should exist");
        assert_eq!(job.status, NoteSyncJobStatus::Queued);
        assert!(job.cancel_requested_at.is_none());
    }

    #[test]
    fn recover_stale_jobs_only_requeues_expired_running_jobs() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);

        repository
            .create_job(&request())
            .expect("stale job should create");
        let mut fresh_request = request();
        fresh_request.id = "sync-2".to_string();
        fresh_request.account_scope = "account-2".to_string();
        repository
            .create_job(&fresh_request)
            .expect("fresh job should create");

        assert!(repository
            .claim_execution("sync-1", "execution-old", "100", "149")
            .expect("stale job should claim"));
        assert!(repository
            .claim_execution("sync-2", "execution-fresh", "180", "229")
            .expect("fresh job should claim"));

        assert_eq!(
            repository
                .recover_stale_jobs("200", 50)
                .expect("stale jobs should recover"),
            1
        );
        assert_eq!(
            repository
                .get_job("sync-1")
                .expect("stale job should read")
                .expect("stale job should exist")
                .status,
            NoteSyncJobStatus::Queued
        );
        assert_eq!(
            repository
                .get_job("sync-2")
                .expect("fresh job should read")
                .expect("fresh job should exist")
                .status,
            NoteSyncJobStatus::Running
        );
    }

    #[test]
    fn cancellation_cannot_be_overwritten_by_a_late_start_claim() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");

        repository
            .request_cancel("sync-1", "120")
            .expect("cancel request should save");

        assert!(!repository
            .claim_execution("sync-1", "execution-late", "121", "421")
            .expect("late claim should be rejected"));
        assert_eq!(
            repository
                .get_job("sync-1")
                .expect("job should read")
                .expect("job should exist")
                .status,
            NoteSyncJobStatus::CancelRequested
        );
    }

    #[test]
    fn cancellation_cannot_be_overwritten_by_terminal_updates() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");
        assert!(repository
            .claim_execution("sync-1", "execution-1", "101", "401")
            .expect("execution should claim"));
        repository
            .request_cancel("sync-1", "120")
            .expect("cancel request should save");

        let changed = repository
            .update_job_for_execution(
                "sync-1",
                "execution-1",
                &NoteSyncJobPatch {
                    status: Some(NoteSyncJobStatus::Completed),
                    completed_books: Some(2),
                    received_notes: Some(4),
                    committed_notes: Some(4),
                    failed_books: Some(0),
                    coverage_revision: Some("notes-121".to_string()),
                    error_code: None,
                    error_message: None,
                    updated_at: "121".to_string(),
                    finished_at: Some("121".to_string()),
                },
            )
            .expect("terminal update should execute");

        assert!(!changed);
        assert_eq!(
            repository
                .get_job("sync-1")
                .expect("job should read")
                .expect("job should exist")
                .status,
            NoteSyncJobStatus::CancelRequested
        );
    }

    #[test]
    fn stale_recovery_revokes_old_execution_before_requeue() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");
        assert!(repository
            .claim_execution("sync-1", "execution-old", "100", "150")
            .expect("old execution should claim"));

        assert_eq!(
            repository
                .recover_stale_jobs("200", 50)
                .expect("stale job should recover"),
            1
        );
        let recovered = repository
            .get_job("sync-1")
            .expect("job should read")
            .expect("job should exist");
        assert_eq!(recovered.status, NoteSyncJobStatus::Queued);
        assert!(recovered.execution_id.is_none());
        assert!(recovered.lease_expires_at.is_none());

        let changed = repository
            .update_job_for_execution(
                "sync-1",
                "execution-old",
                &NoteSyncJobPatch {
                    status: Some(NoteSyncJobStatus::Running),
                    completed_books: None,
                    received_notes: None,
                    committed_notes: None,
                    failed_books: None,
                    coverage_revision: None,
                    error_code: None,
                    error_message: None,
                    updated_at: "201".to_string(),
                    finished_at: None,
                },
            )
            .expect("stale update should execute");
        assert!(!changed);

        assert!(repository
            .claim_execution("sync-1", "execution-new", "201", "501")
            .expect("new execution should claim"));
        assert!(!repository
            .update_job_for_execution(
                "sync-1",
                "execution-old",
                &NoteSyncJobPatch {
                    status: Some(NoteSyncJobStatus::Completed),
                    completed_books: None,
                    received_notes: None,
                    committed_notes: None,
                    failed_books: None,
                    coverage_revision: None,
                    error_code: None,
                    error_message: None,
                    updated_at: "202".to_string(),
                    finished_at: Some("202".to_string()),
                },
            )
            .expect("stale terminal update should execute"));
        assert_eq!(
            repository
                .get_job("sync-1")
                .expect("job should read")
                .expect("job should exist")
                .status,
            NoteSyncJobStatus::Running
        );
    }

    #[test]
    fn failed_update_does_not_override_cancel_requested_status() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");
        assert!(repository
            .claim_execution("sync-1", "execution-1", "101", "401")
            .expect("execution should claim"));
        repository
            .request_cancel("sync-1", "120")
            .expect("cancel request should save");

        let changed = repository
            .update_job_for_execution(
                "sync-1",
                "execution-1",
                &NoteSyncJobPatch {
                    status: Some(NoteSyncJobStatus::Failed),
                    completed_books: None,
                    received_notes: None,
                    committed_notes: None,
                    failed_books: Some(1),
                    coverage_revision: None,
                    error_code: Some("network".to_string()),
                    error_message: Some("network failed".to_string()),
                    updated_at: "121".to_string(),
                    finished_at: Some("121".to_string()),
                },
            )
            .expect("failed update should execute");

        assert!(!changed);
        assert_eq!(
            repository
                .get_job("sync-1")
                .expect("job should read")
                .expect("job should exist")
                .status,
            NoteSyncJobStatus::CancelRequested
        );
    }

    #[test]
    fn terminal_update_releases_execution_lease() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");
        assert!(repository
            .claim_execution("sync-1", "execution-1", "101", "401")
            .expect("execution should claim"));

        assert!(repository
            .update_job_for_execution(
                "sync-1",
                "execution-1",
                &NoteSyncJobPatch {
                    status: Some(NoteSyncJobStatus::Completed),
                    completed_books: Some(2),
                    received_notes: Some(4),
                    committed_notes: Some(4),
                    failed_books: Some(0),
                    coverage_revision: Some("notes-121".to_string()),
                    error_code: None,
                    error_message: None,
                    updated_at: "121".to_string(),
                    finished_at: Some("121".to_string()),
                },
            )
            .expect("terminal update should execute"));

        let job = repository
            .get_job("sync-1")
            .expect("job should read")
            .expect("job should exist");
        assert_eq!(job.status, NoteSyncJobStatus::Completed);
        assert!(job.execution_id.is_none());
        assert!(job.lease_expires_at.is_none());
    }

    #[test]
    fn find_active_job_returns_recovered_queued_job_for_reuse() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");

        let active = repository
            .find_active_job("account-1", "library", None)
            .expect("active job should query")
            .expect("queued job should be found");
        assert_eq!(active.id, "sync-1");
        assert_eq!(active.status, NoteSyncJobStatus::Queued);
    }

    #[test]
    fn expired_cancel_requested_job_can_be_finalized_without_worker() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");
        repository
            .request_cancel("sync-1", "120")
            .expect("cancel request should save");

        assert!(repository
            .mark_cancelled_without_execution("sync-1", "121")
            .expect("cancel should finalize"));
        let job = repository
            .get_job("sync-1")
            .expect("job should read")
            .expect("job should exist");
        assert_eq!(job.status, NoteSyncJobStatus::Cancelled);
        assert!(job.finished_at.is_some());
    }

    #[test]
    fn stale_cancel_requested_job_is_finalized_without_requeueing() {
        let connection = Connection::open_in_memory().expect("database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");
        assert!(repository
            .claim_execution("sync-1", "execution-1", "100", "150")
            .expect("execution should claim"));
        repository
            .request_cancel("sync-1", "120")
            .expect("cancel request should save");

        assert_eq!(
            repository
                .recover_stale_jobs("200", 50)
                .expect("stale cancel should recover"),
            1
        );
        let job = repository
            .get_job("sync-1")
            .expect("job should read")
            .expect("job should exist");
        assert_eq!(job.status, NoteSyncJobStatus::Cancelled);
        assert!(job.execution_id.is_none());
        assert!(job.lease_expires_at.is_none());
        assert!(job.finished_at.is_some());
    }

    #[test]
    fn queued_cancel_requested_job_is_finalized_during_recovery() {
        let connection = Connection::open_in_memory().expect("schema should initialize");
        initialize_schema(&connection).expect("schema should initialize");
        let repository = NoteSyncRepository::new(&connection);
        repository
            .create_job(&request())
            .expect("job should create");
        repository
            .request_cancel("sync-1", "120")
            .expect("cancel request should save");

        assert_eq!(
            repository
                .recover_stale_jobs("121", 300)
                .expect("queued cancel should recover"),
            1
        );
        assert_eq!(
            repository
                .get_job("sync-1")
                .expect("job should read")
                .expect("job should exist")
                .status,
            NoteSyncJobStatus::Cancelled
        );
    }
}
