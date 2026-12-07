pub mod ai;
pub mod book;
pub mod credentials;
pub mod discovery;
pub mod embedding;
pub mod embedding_index;
pub mod ima_credentials;
pub mod local_books;
pub mod note_sync;
pub mod note_synthesis;
pub mod notes;
pub mod notion_cover_backfill;
pub mod notion_credentials;
pub mod notion_provisioning;
pub mod reading_state;
pub mod retrieval;
pub mod settings;
pub mod shelf;
pub mod stats;
pub mod sync_timing;
pub(crate) mod vector_retrieval;
pub mod weread_deep_link;
pub mod weread_gateway;

#[cfg(test)]
mod tests {
    #[test]
    fn exposes_note_sync_service_contract() {
        let request = crate::services::note_sync::StartNoteSyncRequest {
            scope: "library".to_string(),
            book_id: None,
            reason: "searchRequestedFreshData".to_string(),
            confirmed_by_user: true,
            will_search_after_completion: true,
        };

        assert_eq!(request.scope, "library");
    }
}
