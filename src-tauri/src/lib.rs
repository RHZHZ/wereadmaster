mod atomic_file;
mod commands;
mod config;
mod db;
mod errors;
mod export;
mod mappers;
mod platform;
mod repositories;
mod services;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = crate::db::default_data_dir(app.handle())
                .expect("failed to resolve local app data directory");
            std::fs::create_dir_all(&data_dir).expect("failed to create local app data directory");
            crate::db::open_connection(app.handle())
                .expect("failed to initialize local reading database");
            let connection = crate::db::open_connection(app.handle())
                .expect("failed to open local reading database for Ima recovery");
            crate::repositories::ima_exports::ImaExportRepository::new(&connection)
                .mark_attempting_as_unknown(
                    &crate::repositories::ima_exports::current_unix_seconds(),
                )
                .expect("failed to recover unfinished Ima exports");

            #[cfg(not(mobile))]
            {
                let salt_path = data_dir.join("stronghold-salt.txt");
                app.handle()
                    .plugin(tauri_plugin_stronghold::Builder::with_argon2(&salt_path).build())?;
            }

            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;

            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_image_artifact_mobile::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::ai::get_ai_settings_state,
            commands::ai::validate_ai_credential,
            commands::ai::save_ai_credential,
            commands::ai::save_ai_settings,
            commands::ai::test_ai_connection,
            commands::ai::probe_ai_provider_capabilities,
            commands::ai::list_ai_provider_models,
            commands::ai::remove_ai_credential,
            commands::embedding::get_embedding_settings_state,
            commands::embedding::save_embedding_settings,
            commands::embedding::test_embedding_connection,
            commands::embedding::remove_embedding_credential,
            commands::embedding::get_embedding_index_state,
            commands::embedding::start_embedding_index,
            commands::embedding::resume_embedding_index,
            commands::embedding::cancel_embedding_index,
            commands::embedding::clear_embedding_index,
            commands::ai::get_ai_cached_output,
            commands::ai::ask_reading_assistant,
            commands::ai::search_reading_assistant_notes,
            commands::ai::ask_reading_assistant_stream,
            commands::ai::cancel_reading_assistant_stream,
            commands::ai::get_reading_assistant_preferences,
            commands::ai::save_reading_assistant_preferences,
            commands::ai::list_reading_assistant_threads,
            commands::ai::get_reading_assistant_thread,
            commands::ai::delete_reading_assistant_thread,
            commands::ai::clear_reading_assistant_history,
            commands::ai::summarize_book_notes,
            commands::ai::get_latest_book_notes_summary,
            commands::note_synthesis::preview_note_synthesis,
            commands::note_synthesis::start_note_synthesis,
            commands::note_synthesis::get_note_synthesis_job,
            commands::note_synthesis::get_active_note_synthesis_job,
            commands::note_synthesis::get_note_synthesis_job_summary,
            commands::note_synthesis::continue_note_synthesis,
            commands::note_synthesis::retry_failed_note_synthesis_batches,
            commands::note_synthesis::cancel_note_synthesis,
            commands::ai::export_book_notes_summary_markdown,
            commands::ai::export_book_notes_summary_targets,
            commands::ai::export_book_notes_summaries_markdown,
            commands::ai::export_book_notes_summaries_targets,
            commands::ai::list_book_notes_summaries,
            commands::ai::list_ai_asset_summaries,
            commands::ai::get_ai_asset_detail,
            commands::ai::get_ai_asset_version_detail,
            commands::ai::get_ai_asset_version_history,
            commands::ai::get_ai_review_feedback,
            commands::ai::save_ai_review_feedback,
            commands::ai::summarize_reading_stats,
            commands::ai::get_latest_reading_stats_review,
            commands::ai::export_reading_stats_review_markdown,
            commands::ai::export_reading_stats_review_targets,
            commands::ai::summarize_reading_route,
            commands::ai::get_latest_reading_route,
            commands::ai::export_reading_route_markdown,
            commands::ai::export_reading_route_targets,
            commands::ai::summarize_book_decision,
            commands::ai::get_latest_book_decision,
            commands::ai::export_book_decision_markdown,
            commands::ai::export_book_decision_targets,
            commands::ai::ask_local_reader_selection_question,
            commands::credentials::get_credential_status,
            commands::credentials::validate_credential,
            commands::credentials::save_credential,
            commands::credentials::remove_credential,
            commands::notion_credentials::get_notion_credential_status,
            commands::notion_credentials::save_notion_credential,
            commands::notion_credentials::remove_notion_credential,
            commands::notion_credentials::validate_notion_credential,
            commands::ima::get_ima_credential_status,
            commands::ima::save_ima_credential,
            commands::ima::remove_ima_credential,
            commands::ima::validate_ima_credential,
            commands::ima::refresh_ima_adapter_compatibility,
            commands::ima::list_ima_note_folders,
            commands::ima::list_ima_addable_knowledge_bases,
            commands::ima::list_ima_knowledge_items,
            commands::ima::retry_ima_export_attempt,
            commands::ima::retarget_ima_knowledge_association,
            commands::ima::check_ima_export_drift,
            commands::ima::resolve_ima_unknown_attempt,
            commands::shelf::sync_shelf,
            commands::shelf::get_bookshelf,
            commands::book::get_book_detail,
            commands::book::open_book_in_weread,
            commands::book::open_weread_note_source,
            commands::notes::get_notebook_overview,
            commands::notes::get_book_notes,
            commands::notes::get_note_sync_coverage,
            commands::notes::start_note_sync,
            commands::notes::get_note_sync_job,
            commands::notes::cancel_note_sync,
            commands::notes::export_book_notes_markdown,
            commands::notes::export_book_notes_targets,
            commands::notes::preflight_bulk_export,
            commands::notes::export_bulk_notes,
            commands::notes::cancel_bulk_export,
            commands::stats::sync_reading_stats,
            commands::stats::get_reading_stats,
            commands::discovery::search_books,
            commands::discovery::get_recommendations,
            commands::discovery::get_similar_books,
            commands::discovery::get_public_reviews,
            commands::discovery::get_best_bookmarks,
            commands::discovery::get_read_reviews,
            commands::local_books::import_local_book,
            commands::local_books::choose_local_book_file,
            commands::local_books::list_local_books,
            commands::local_books::get_local_book,
            commands::local_books::get_local_book_text,
            commands::local_books::get_local_reading_progress,
            commands::local_books::save_local_reading_progress,
            commands::reading_state::list_reading_item_states,
            commands::reading_state::get_reading_item_state,
            commands::reading_state::patch_reading_item_state,
            commands::reading_state::remove_reading_item_state,
            commands::settings::get_settings_state,
            commands::settings::get_remote_app_update_manifest,
            commands::settings::clear_local_cache,
            commands::settings::clear_ai_output_cache,
            commands::settings::export_diagnostics,
            commands::settings::export_report_image,
            commands::settings::export_local_data_backup,
            commands::settings::restore_local_data_backup,
            commands::settings::choose_custom_data_directory,
            commands::settings::migrate_local_data_directory,
            commands::settings::choose_custom_export_directory,
            commands::settings::save_custom_export_directory,
            commands::settings::reset_custom_export_directory,
            commands::settings::save_weread_proxy_url,
            commands::settings::reset_weread_proxy_url,
            commands::settings::choose_obsidian_vault_directory,
            commands::settings::save_obsidian_export_settings,
            commands::settings::save_notion_export_settings,
            commands::settings::save_ima_export_settings,
            commands::settings::analyze_notion_database,
            commands::settings::save_notion_database_connection,
            commands::settings::preflight_notion_cover_backfill,
            commands::settings::run_notion_cover_backfill,
            commands::settings::cancel_notion_cover_backfill,
            commands::settings::get_notion_standard_database_provisioning,
            commands::settings::continue_notion_standard_database_provisioning,
            commands::settings::resolve_notion_standard_database_provisioning,
            commands::settings::create_notion_standard_outcomes_database,
            commands::settings::create_notion_reading_library_template,
            commands::settings::create_notion_reading_workspace_template
        ])
        .run(tauri::generate_context!())
        .expect("failed to run personal reading app");
}
