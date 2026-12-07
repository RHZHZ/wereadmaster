use std::{
    cmp::Ordering,
    collections::{BTreeMap, HashMap, HashSet},
    fmt::{self, Write as _},
    fs,
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

use chrono::Datelike;
use reqwest::{Client as HttpClient, StatusCode};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    db,
    errors::AppError,
    export::{
        assets::{ExportAsset, ExportAssetKind},
        dispatcher::{
            export_document_targets_with_context, export_document_targets_with_notion_blocks,
        },
        document::{ExportDocument, ExportMetaField, ExportSourceKind},
        markdown::{
            serialize_book_ai_summary_markdown, serialize_book_ai_summary_markdown_with_options,
            serialize_book_decision_markdown, serialize_reading_route_markdown,
            serialize_reading_stats_review_markdown, BookAiSummaryMarkdownOptions,
        },
        notion_blocks::{
            build_book_decision_blocks, build_book_review_blocks, build_reading_route_blocks,
            build_reading_stats_review_blocks, BookReviewBlocksInput, ReviewQuoteBlocksInput,
        },
        targets::{
            ExportTargetError, ExportTargetResult, ExportTargetStatus, ExternalExportTarget,
            MultiTargetExportRequest, MultiTargetExportResponse, NotionExportOverrides,
            ObsidianExportOverrides,
        },
    },
    mappers::{
        discovery::DiscoveryBookRecord,
        notes::BookNotesRecord,
        stats::{ReadingCategoryRecord, ReadingStatsRecord},
    },
    platform::stronghold::{kdf::KeyDerivation, stronghold::Stronghold, Client},
    repositories::note_sync::{NoteSyncJobRecord, NoteSyncJobStatus, NoteSyncRepository},
    services::{
        credentials::CredentialService,
        discovery::DiscoveryService,
        embedding::EmbeddingService,
        note_synthesis::stable_provider_hash,
        notes::NotesService,
        retrieval::{
            is_valid_note_retrieval_cursor, matched_count_meaning, plan_note_retrieval,
            rebuild_book_retrieval_documents, search_book_notes,
            search_book_notes_with_ranked_vector, search_library_notes,
            search_library_notes_with_ranked_vector, NoteRetrievalMode, NoteRetrievalPlan,
            NoteRetrievalResult, RetrievalDiagnostic,
        },
        stats::StatsService,
        vector_retrieval::{
            choose_retrieval_strategy, search_ready_profile, search_ready_profile_library,
            RetrievalStrategy,
        },
    },
};

pub const BOOK_NOTES_SUMMARY_PROMPT_VERSION: &str = "book-notes-summary-v3";
pub const BOOK_NOTES_SUMMARY_FULL_PROMPT_VERSION: &str = "book-notes-summary-full-v1";
pub const BOOK_NOTES_SUMMARY_SAMPLING_VERSION: &str = "book-review-sampling-v1";
pub const READING_STATS_REVIEW_PROMPT_VERSION: &str = "reading-stats-review-v2";
pub const READING_ROUTE_PROMPT_VERSION: &str = "reading-route-v2.1";
pub const BOOK_DECISION_PROMPT_VERSION: &str = "book-decision-v2";
pub const LOCAL_READER_SELECTION_QA_PROMPT_VERSION: &str = "local-reader-selection-qa-v2";
pub const READING_ASSISTANT_PROMPT_VERSION: &str = "reading-assistant-chat-v1.3";

pub const BOOK_NOTES_SUMMARY_FEATURE: &str = "book-notes-summary";
const READING_STATS_REVIEW_FEATURE: &str = "reading-stats-review";
const READING_ROUTE_FEATURE: &str = "reading-route";
const BOOK_DECISION_FEATURE: &str = "book-decision";
const LOCAL_READER_SELECTION_QA_FEATURE: &str = "local-reader-selection-qa";
const READING_ASSISTANT_FEATURE: &str = "reading-assistant-chat";
const AI_JSON_MAX_TOKENS: u16 = 4096;
const CLIENT_PATH: &[u8] = b"ai-credentials";
const API_KEY_RECORD: &[u8] = b"ai-api-key";
const METADATA_RECORD: &[u8] = b"ai-credential-metadata";
const PROVIDER_SETTINGS_RECORD: &[u8] = b"ai-provider-settings";
const VAULT_PASSWORD: &str = "wxreadmaster-local-ai-credential-v1";
const DEFAULT_AI_BASE_URL: &str = "https://api.openai.com/v1";
const DEFAULT_AI_MODEL: &str = "gpt-4o-mini";
const DEFAULT_AI_PROVIDER_PRESET_ID: &str = "openai";
const CUSTOM_AI_PROVIDER_PRESET_ID: &str = "custom";
const MAX_SUMMARY_HIGHLIGHTS: usize = 80;
const MAX_SUMMARY_THOUGHTS: usize = 20;
const MAX_SUMMARY_CHAPTER_GROUPS: usize = 80;
const MAX_NOTE_TEXT_CHARS: usize = 700;
const MAX_STATS_BUCKETS: usize = 90;
const MAX_STATS_RANK_ITEMS: usize = 12;
const MAX_STATS_CATEGORIES: usize = 12;
const MAX_ROUTE_CANDIDATES: usize = 8;
const MAX_BOOK_DECISION_CANDIDATES: usize = 8;
const MAX_LOCAL_READER_SELECTED_TEXT_CHARS: usize = 2_000;
const MAX_LOCAL_READER_CONTEXT_TEXT_CHARS: usize = 1_200;
const MAX_LOCAL_READER_QUESTION_CHARS: usize = 600;
const MAX_LOCAL_READER_ANSWER_CHARS: usize = 8_000;
const MAX_LOCAL_READER_LIST_ITEM_CHARS: usize = 500;
const MAX_LOCAL_READER_FOLLOW_UP_QUESTIONS: usize = 3;
const MAX_READING_ASSISTANT_MESSAGE_CHARS: usize = 1_200;
const MAX_READING_ASSISTANT_ANSWER_CHARS: usize = 8_000;
const MAX_READING_ASSISTANT_LIST_ITEM_CHARS: usize = 500;
const MAX_READING_ASSISTANT_SUGGESTIONS: usize = 3;
const MAX_READING_ASSISTANT_HISTORY_MESSAGES: usize = 8;
const MAX_READING_ASSISTANT_CANDIDATES: usize = 8;
const MAX_READING_ASSISTANT_CATEGORY_BOOKS: usize = 50;
const MAX_READING_ASSISTANT_BOOK_CATALOG_BOOKS: usize = 20;
const MAX_READING_ASSISTANT_RECENT_BOOKS: usize = 5;
const MAX_READING_ASSISTANT_EXCLUSION_BOOKS: usize = 12;
const MAX_READING_ASSISTANT_RECOMMENDED_BOOKS: usize = 5;
const MAX_READING_ASSISTANT_RECOMMENDED_FIELD_CHARS: usize = 300;
const MAX_READING_ASSISTANT_RAW_NOTE_CONTEXT_ITEMS: usize = 20;
const MIN_READING_ASSISTANT_RAW_THOUGHT_ITEMS: usize = 4;
const MAX_READING_ASSISTANT_RAW_NOTE_CHARS: usize = 300;
const MAX_READING_ASSISTANT_MEMORY_ITEMS: usize = 6;
const MAX_READING_ASSISTANT_MEMORY_ASSETS: usize = 3;
const MAX_READING_ASSISTANT_MEMORY_CANDIDATES: usize = 3;
const DEFAULT_READING_ASSISTANT_NOTE_SEARCH_PAGE_SIZE: usize = 20;
const READING_ASSISTANT_PREFERENCES_KEY: &str = "default";
const READING_ASSISTANT_STREAM_EVENT: &str = "reading-assistant-stream";
const AI_REQUEST_TIMEOUT_SECONDS: u64 = 60;
static READING_ASSISTANT_STREAM_CANCEL_REQUESTS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static READING_PERSONA_CONFIG: OnceLock<ReadingPersonaConfig> = OnceLock::new();

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaConfig {
    basis_notice: String,
    fallback_label: String,
    definitions: HashMap<String, ReadingPersonaDefinitionConfig>,
    category_tokens: ReadingPersonaCategoryTokensConfig,
    thresholds: ReadingPersonaThresholdsConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaDefinitionConfig {
    label: String,
    palette_group: String,
    accent_tone: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaCategoryTokensConfig {
    practical: Vec<String>,
    conceptual: Vec<String>,
    analytical: Vec<String>,
    resonant: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaThresholdsConfig {
    stable_bucket_multiplier: f64,
    axis_bias_multiplier: f64,
    status: ReadingPersonaStatusThresholdsConfig,
    energy: ReadingPersonaEnergyThresholdsConfig,
    lifestyle: ReadingPersonaLifestyleThresholdsConfig,
    strength: ReadingPersonaStrengthThresholdsConfig,
    evidence: ReadingPersonaEvidenceThresholdsConfig,
    suggestion: ReadingPersonaSuggestionThresholdsConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaStatusThresholdsConfig {
    complete: ReadingPersonaCompleteStatusThresholdConfig,
    provisional: ReadingPersonaProvisionalStatusThresholdConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaCompleteStatusThresholdConfig {
    min_total_read_time_seconds: f64,
    min_read_days: i64,
    min_active_bucket_count: usize,
    min_category_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaProvisionalStatusThresholdConfig {
    min_total_read_time_seconds: f64,
    min_read_days: i64,
    min_stable_dimension_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaEnergyThresholdsConfig {
    introverted: ReadingPersonaIntrovertedThresholdConfig,
    breadth_strength: ReadingPersonaBreadthStrengthThresholdConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaIntrovertedThresholdConfig {
    min_top3_category_share: f64,
    min_author_concentration: f64,
    min_top_item_share: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaBreadthStrengthThresholdConfig {
    strong: ReadingPersonaBreadthStrongThresholdConfig,
    medium: ReadingPersonaBreadthMediumThresholdConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaBreadthStrongThresholdConfig {
    max_top3_category_share: f64,
    max_author_concentration: f64,
    max_top_item_share: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaBreadthMediumThresholdConfig {
    max_top3_category_share: f64,
    max_top_item_share: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaLifestyleThresholdsConfig {
    planned: ReadingPersonaPlannedThresholdConfig,
    exploratory: ReadingPersonaExploratoryThresholdConfig,
    judging_strength: ReadingPersonaJudgingStrengthThresholdConfig,
    perceiving_strength: ReadingPersonaPerceivingStrengthThresholdConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaPlannedThresholdConfig {
    min_read_days: i64,
    min_stable_bucket_share: f64,
    min_top_item_share: f64,
    min_compare: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaExploratoryThresholdConfig {
    max_read_days: i64,
    max_active_bucket_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaJudgingStrengthThresholdConfig {
    read_days_scale: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaPerceivingStrengthThresholdConfig {
    strong: ReadingPersonaPerceivingThresholdLevelConfig,
    medium: ReadingPersonaPerceivingThresholdLevelConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaPerceivingThresholdLevelConfig {
    max_read_days: i64,
    max_active_bucket_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaStrengthThresholdsConfig {
    ratio: ReadingPersonaStrengthRatioThresholdConfig,
    delta: ReadingPersonaStrengthDeltaThresholdConfig,
    confidence: ReadingPersonaStrengthConfidenceThresholdConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaStrengthRatioThresholdConfig {
    strong: f64,
    medium: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaStrengthDeltaThresholdConfig {
    strong: f64,
    medium: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaStrengthConfidenceThresholdConfig {
    strong: f64,
    medium: f64,
    light: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaEvidenceThresholdsConfig {
    provisional_max_items: usize,
    default_max_items: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaSuggestionThresholdsConfig {
    introverted_min_top_category_share: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCredentialStatus {
    pub has_credential: bool,
    pub last_validated_at: Option<String>,
    pub last_validation_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCredentialValidationResult {
    pub is_valid: bool,
    pub checked_at: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AiProviderCapabilityStatus {
    Passed,
    Failed,
    Skipped,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderCapabilityProbe {
    pub basic: AiProviderCapabilityStatus,
    pub json_object: AiProviderCapabilityStatus,
    pub json_schema: AiProviderCapabilityStatus,
    pub recommended_policy: AiResponseFormatPolicy,
    pub checked_at: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderModelListItem {
    pub id: String,
    pub owned_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderModelListResponse {
    pub models: Vec<AiProviderModelListItem>,
    pub fetched_at: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AiResponseFormatPolicy {
    Auto,
    JsonSchemaFirst,
    JsonObjectFirst,
    NoResponseFormatFirst,
}

impl Default for AiResponseFormatPolicy {
    fn default() -> Self {
        Self::Auto
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderSettings {
    pub base_url: String,
    pub model: String,
    #[serde(default = "default_stored_provider_preset_id")]
    pub preset_id: String,
    #[serde(default)]
    pub response_format_policy: AiResponseFormatPolicy,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsState {
    pub credential: AiCredentialStatus,
    pub provider: AiProviderSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiCachedOutputRecord {
    pub feature: String,
    pub scope_id: String,
    pub prompt_version: String,
    pub input_hash: String,
    pub output: Value,
    pub source_count: Option<i64>,
    pub provider_model: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookAiSummarySelection {
    pub strategy: String,
    pub sampling_version: String,
    pub highlight_budget: usize,
    pub thought_budget: usize,
    pub available_highlight_count: usize,
    pub available_thought_count: usize,
    pub included_highlight_count: usize,
    pub included_thought_count: usize,
    pub covered_chapter_count: usize,
    pub coverage: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookAiSummarySourceStats {
    pub highlight_count: usize,
    pub thought_count: usize,
    pub bookmark_count: i64,
    pub chapter_count: usize,
    pub included_highlight_count: usize,
    pub included_thought_count: usize,
    #[serde(default)]
    pub selection: Option<BookAiSummarySelection>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackOutcomeSummary {
    pub summary: String,
    #[serde(default)]
    pub applied_changes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookAiSummary {
    pub overview: String,
    pub key_ideas: Vec<String>,
    pub my_focus: Vec<String>,
    pub action_items: Vec<String>,
    pub theme_tags: Vec<String>,
    pub representative_quotes: Vec<BookAiRepresentativeQuote>,
    pub reflection_questions: Vec<String>,
    pub reading_stage: Option<ReadingStageSignal>,
    pub source_stats: BookAiSummarySourceStats,
    pub generated_at: String,
    pub prompt_version: String,
    pub response_format: Option<AiResponseFormatKind>,
    pub basis_notice: String,
    #[serde(default)]
    pub feedback_outcome_summary: Option<FeedbackOutcomeSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookAiRepresentativeQuote {
    pub quote: String,
    pub reason: String,
    pub chapter: Option<String>,
    pub note_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BookAiSummarySource {
    Cache,
    Generated,
    StaleCache,
    Empty,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiResponseFormatKind {
    JsonSchema,
    JsonObject,
}

impl AiResponseFormatKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::JsonSchema => "json_schema",
            Self::JsonObject => "json_object",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ProviderJsonResult {
    pub(crate) value: Value,
    pub(crate) response_format: Option<AiResponseFormatKind>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookAiSummaryResponse {
    pub book_id: String,
    pub prompt_version: String,
    pub input_hash: String,
    pub provider_model: Option<String>,
    pub source: BookAiSummarySource,
    pub summary: BookAiSummary,
    pub cached_updated_at: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookAiSummaryUpdateContext {
    pub feature: String,
    pub scope_id: String,
    pub input_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteUpdateContext {
    pub feature: String,
    pub scope_id: String,
    pub input_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingStatsAiReviewSourceStats {
    pub mode: String,
    pub base_time: i64,
    pub read_days: Option<i64>,
    pub total_read_time_seconds: Option<i64>,
    pub day_average_read_time_seconds: Option<i64>,
    pub bucket_count: usize,
    pub longest_item_count: usize,
    pub category_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingStatsAiReview {
    pub overview: String,
    pub rhythm_insights: Vec<String>,
    pub preference_insights: Vec<String>,
    pub focus_items: Vec<String>,
    pub next_actions: Vec<String>,
    pub reading_persona: Option<ReadingPersonaPatch>,
    pub source_stats: ReadingStatsAiReviewSourceStats,
    pub generated_at: String,
    pub prompt_version: String,
    pub response_format: Option<AiResponseFormatKind>,
    pub basis_notice: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingPersonaPatch {
    pub summary: Option<String>,
    pub suggestion: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingPersonaDimension {
    pub axis: String,
    pub key: String,
    pub label: String,
    pub strength: String,
    pub basis: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingPersona {
    pub status: String,
    pub code: Option<String>,
    pub label: Option<String>,
    pub display_title: Option<String>,
    pub palette_group: Option<String>,
    pub accent_tone: Option<String>,
    pub basis_notice: String,
    pub dimensions: Vec<ReadingPersonaDimension>,
    pub evidence: Vec<String>,
    pub confidence: Option<f64>,
    pub summary: Option<String>,
    pub suggestion: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingStatsAiReviewResponse {
    pub mode: String,
    pub base_time: i64,
    pub prompt_version: String,
    pub input_hash: String,
    pub provider_model: Option<String>,
    pub source: BookAiSummarySource,
    pub review: ReadingStatsAiReview,
    pub cached_updated_at: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteBookInput {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub category: Option<String>,
    pub local_status: Option<String>,
    pub progress_percent: Option<i64>,
    pub is_finished: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteRequest {
    pub book: ReadingRouteBookInput,
    pub candidates: Vec<ReadingRouteBookInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteSourceStats {
    pub current_book_count: usize,
    pub candidate_count: usize,
    pub summary_count: usize,
    pub stats_signal_count: usize,
    pub local_status_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteBookStep {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub order: usize,
    pub role: String,
    pub reading_purpose: String,
    pub estimated_effort: String,
    pub local_status: Option<String>,
    pub basis: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteDependency {
    pub from_book_id: String,
    pub to_book_id: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteCheckpoint {
    pub timing: String,
    pub question: String,
    pub suggested_output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRoute {
    pub route_overview: String,
    pub books: Vec<ReadingRouteBookStep>,
    pub dependencies: Vec<ReadingRouteDependency>,
    pub review_checkpoints: Vec<ReadingRouteCheckpoint>,
    pub next_actions: Vec<String>,
    pub reading_stage: Option<ReadingStageSignal>,
    pub source_stats: ReadingRouteSourceStats,
    pub generated_at: String,
    pub prompt_version: String,
    pub response_format: Option<AiResponseFormatKind>,
    pub basis_notice: String,
    #[serde(default)]
    pub feedback_outcome_summary: Option<FeedbackOutcomeSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingRouteResponse {
    pub book_id: String,
    pub scope_id: String,
    pub prompt_version: String,
    pub input_hash: String,
    pub provider_model: Option<String>,
    pub source: BookAiSummarySource,
    pub route: ReadingRoute,
    pub cached_updated_at: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecisionCandidateInput {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub category: Option<String>,
    pub life_status: String,
    pub organize_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecisionActiveCategoryInput {
    pub name: String,
    pub minutes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecisionRecentReadingContextInput {
    pub finished_titles: Vec<String>,
    pub active_categories: Vec<BookDecisionActiveCategoryInput>,
    pub average_daily_minutes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecisionSourceStats {
    pub candidate_count: usize,
    pub summary_count: usize,
    pub stats_signal_count: usize,
    pub local_status_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecisionTopCandidate {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub rank: usize,
    pub why_now: String,
    pub tradeoff: String,
    pub estimated_effort: String,
    pub prerequisite_action: String,
    pub review_trigger: String,
    pub basis: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecisionDeferredCandidate {
    pub book_id: String,
    pub title: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecision {
    pub decision_overview: String,
    pub top_candidates: Vec<BookDecisionTopCandidate>,
    pub deferred_candidates: Vec<BookDecisionDeferredCandidate>,
    pub next_actions: Vec<String>,
    pub source_stats: BookDecisionSourceStats,
    #[serde(default)]
    pub reference_factors: Option<Vec<String>>,
    #[serde(default)]
    pub recent_reading_window_days: Option<i64>,
    pub generated_at: String,
    pub prompt_version: String,
    pub response_format: Option<AiResponseFormatKind>,
    pub basis_notice: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookDecisionResponse {
    pub scope_id: String,
    pub prompt_version: String,
    pub input_hash: String,
    pub provider_model: Option<String>,
    pub source: BookAiSummarySource,
    pub decision: BookDecision,
    pub cached_updated_at: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceItemInput {
    pub source: String,
    pub source_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalReaderSelectionBookInput {
    pub title: String,
    pub author: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalReaderSelectionContextInput {
    pub before_text: Option<String>,
    pub after_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalReaderSelectionInput {
    pub text: String,
    pub start_offset: i64,
    pub end_offset: i64,
    pub context: Option<LocalReaderSelectionContextInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalReaderSelectionQuestionInput {
    pub source_item: SourceItemInput,
    pub book: LocalReaderSelectionBookInput,
    pub selection: LocalReaderSelectionInput,
    pub question: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalReaderSelectionAnswer {
    pub answer: String,
    pub key_points: Vec<String>,
    pub follow_up_questions: Vec<String>,
    pub generated_at: String,
    pub prompt_version: String,
    pub response_format: Option<AiResponseFormatKind>,
    pub basis_notice: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalReaderSelectionQuestionResponse {
    pub source_item: SourceItemInput,
    pub prompt_version: String,
    pub input_hash: String,
    pub provider_model: Option<String>,
    pub source: BookAiSummarySource,
    pub answer: LocalReaderSelectionAnswer,
    pub cached_updated_at: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AssistantContextScope {
    Global,
    BookDetail,
    BookNotes,
    ReadingStats,
    CandidateShelf,
    AiAsset,
    LocalReaderSelection,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum ReadingAssistantContextOption {
    CurrentBook,
    BookNotesSummary,
    RawBookNotes,
    BookCatalog,
    ReadingStats,
    ReadingPersona,
    CandidateBooks,
    BookExclusionList,
    AiAssetSummary,
    ConversationHistory,
    ReadingMemory,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReadingAssistantIntent {
    General,
    NewBookRecommendation,
    CandidateShelfDecision,
    WereadAvailabilitySearch,
    BookCatalogQuery,
    CategoryBooksQuery,
    CategoryBooksAnalysis,
    ReadingStatsAggregate,
    NoteSearchQuery,
    NoteCountQuery,
    FullNoteSynthesisRequest,
    LibraryNoteSearchQuery,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantUsedContext {
    pub context_type: ReadingAssistantContextOption,
    pub label: String,
    #[serde(default)]
    pub source_refs: Vec<String>,
    pub item_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub available_item_count: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_item_count: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coverage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diagnostic: Option<RetrievalDiagnostic>,
}

/// Action 诊断允许读取旧版本保存的纯字符串，同时新结果统一写入结构化对象。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum ReadingAssistantDiagnostic {
    Structured(RetrievalDiagnostic),
    Legacy(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantRecommendedBook {
    pub title: String,
    pub author: String,
    pub reason: String,
    pub fit: String,
    pub risk: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "payload", rename_all = "camelCase")]
pub enum ReadingAssistantActionOutput {
    WereadSearch(ReadingAssistantWereadSearchOutput),
    StatsAggregate(ReadingAssistantStatsAggregateOutput),
    BookReview(ReadingAssistantBookReviewActionOutput),
    BookCatalog(ReadingAssistantBookCatalogOutput),
    CategoryBooks(ReadingAssistantCategoryBooksOutput),
    NoteSearch(ReadingAssistantNoteSearchOutput),
    NoteCount(ReadingAssistantNoteCountOutput),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantWereadSearchOutput {
    pub keyword: String,
    pub status: String,
    pub message: String,
    #[serde(default)]
    pub results: Vec<ReadingAssistantWereadSearchResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantWereadSearchResult {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub cover: Option<String>,
    pub category: Option<String>,
    pub intro: Option<String>,
    pub search_idx: Option<i64>,
    pub local_status: String,
    pub local_label: String,
    pub can_add_to_candidate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantStatsAggregateOutput {
    pub range_label: String,
    pub data_status: String,
    pub message: String,
    pub total_reading_time_text: String,
    pub read_days: Option<i64>,
    pub shelf_book_count: i64,
    pub finished_book_count: i64,
    pub reading_book_count: i64,
    pub candidate_book_count: i64,
    pub updated_at: Option<String>,
    #[serde(default)]
    pub top_categories: Vec<ReadingAssistantStatsCategory>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantStatsCategory {
    pub title: String,
    pub reading_time_text: String,
    pub reading_count: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantBookReviewActionOutput {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub message: String,
    pub cta_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantCategoryBooksOutput {
    pub category_label: String,
    #[serde(default)]
    pub matched_category_titles: Vec<String>,
    pub query_status: String,
    pub total_stat_count: Option<i64>,
    pub total_stat_reading_time_text: Option<String>,
    pub listed_count: usize,
    pub message: String,
    #[serde(default)]
    pub books: Vec<ReadingAssistantCategoryBookItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantBookCatalogOutput {
    pub query_kind: String,
    pub query_text: String,
    pub query_status: String,
    pub matched_metadata_count: usize,
    pub matched_reading_count: usize,
    pub listed_count: usize,
    pub truncated: bool,
    pub message: String,
    #[serde(default)]
    pub books: Vec<ReadingAssistantBookCatalogItem>,
    /// 命中本地书目但未满足本次阅读状态过滤条件的书，供用户进入详情页补齐进度。
    #[serde(default)]
    pub unconfirmed_books: Vec<ReadingAssistantBookCatalogItem>,
    pub diagnostics: ReadingAssistantBookCatalogDiagnostics,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantBookCatalogItem {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub category: Option<String>,
    pub match_reason: String,
    pub read_status: String,
    pub progress_percent: Option<i64>,
    pub total_note_count: Option<i64>,
    pub highlight_count: Option<i64>,
    pub thought_count: Option<i64>,
    #[serde(default)]
    pub sources: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantBookCatalogDiagnostics {
    pub catalog_coverage: String,
    #[serde(default)]
    pub missing_reasons: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_updated_at: Option<ReadingAssistantBookCatalogSourceUpdatedAt>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantBookCatalogSourceUpdatedAt {
    pub catalog: Option<String>,
    pub progress: Option<String>,
    pub note_summary: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantCategoryBookItem {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub category: Option<String>,
    pub progress_percent: Option<i64>,
    pub is_finished: bool,
    #[serde(default)]
    pub has_reading_evidence: bool,
    pub reading_time_text: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantNoteCountOutput {
    pub book_id: String,
    pub title: Option<String>,
    pub total_count: usize,
    pub highlight_count: usize,
    pub thought_count: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantNoteSearchItem {
    pub document_id: String,
    pub source_id: String,
    pub book_id: String,
    pub book_title: Option<String>,
    pub note_type: String,
    pub chapter_uid: Option<i64>,
    pub chapter_title: Option<String>,
    pub text: Option<String>,
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantNoteSearchOutput {
    pub scope: String,
    pub book_id: Option<String>,
    pub title: Option<String>,
    pub searched_book_count: usize,
    #[serde(default)]
    pub diagnostic: Option<ReadingAssistantDiagnostic>,
    pub query_text: String,
    pub mode: String,
    pub coverage: String,
    #[serde(default)]
    pub available_item_count: usize,
    pub matched_item_count: usize,
    #[serde(default = "default_note_search_matched_count_meaning")]
    pub matched_count_meaning: String,
    pub included_item_count: usize,
    pub truncated: bool,
    pub has_more: bool,
    pub next_cursor: Option<String>,
    pub note_types: Vec<String>,
    pub items: Vec<ReadingAssistantNoteSearchItem>,
    #[serde(default)]
    pub sync_coverage: Option<String>,
    #[serde(default)]
    pub coverage_revision: Option<String>,
    #[serde(default)]
    pub search_corpus_revision: Option<String>,
    #[serde(default)]
    pub last_sync_at: Option<String>,
}

fn default_note_search_matched_count_meaning() -> String {
    "unknown".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantMessageOutput {
    #[serde(default)]
    pub suggestions: Vec<String>,
    #[serde(default)]
    pub recommended_books: Vec<ReadingAssistantRecommendedBook>,
    #[serde(default)]
    pub basis_notice: String,
    #[serde(default)]
    pub action: Option<ReadingAssistantActionOutput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    pub status: String,
    pub used_context: Vec<ReadingAssistantUsedContext>,
    #[serde(default)]
    pub output: Option<ReadingAssistantMessageOutput>,
    pub prompt_version: Option<String>,
    pub input_hash: Option<String>,
    pub provider_model: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantThreadSummary {
    pub id: String,
    pub scope: AssistantContextScope,
    pub entity_id: Option<String>,
    pub title: String,
    pub updated_at: String,
    pub created_at: String,
    pub message_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantThreadDetail {
    pub id: String,
    pub scope: AssistantContextScope,
    pub entity_id: Option<String>,
    pub title: String,
    pub context_summary: Value,
    pub created_at: String,
    pub updated_at: String,
    pub messages: Vec<ReadingAssistantMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantPreferences {
    #[serde(default = "default_true")]
    pub use_personalized_context: bool,
    #[serde(default = "default_true")]
    pub use_reading_memory: bool,
    #[serde(default)]
    pub allow_raw_book_notes: bool,
    #[serde(default = "default_true")]
    pub save_conversation_history: bool,
}

impl Default for ReadingAssistantPreferences {
    fn default() -> Self {
        Self {
            use_personalized_context: true,
            use_reading_memory: true,
            allow_raw_book_notes: false,
            save_conversation_history: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantRequest {
    pub thread_id: Option<String>,
    pub scope: AssistantContextScope,
    pub entity_id: Option<String>,
    pub message: String,
    #[serde(default)]
    pub enabled_context: Vec<ReadingAssistantContextOption>,
    #[serde(default)]
    pub replace_from_message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantStreamRequest {
    pub stream_id: String,
    pub request: ReadingAssistantRequest,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantNoteSearchRequest {
    #[serde(default)]
    pub scope: ReadingAssistantNoteSearchScope,
    pub book_id: Option<String>,
    pub query: String,
    pub cursor: Option<String>,
    pub page_limit: Option<usize>,
    #[serde(default)]
    pub sync_intent: Option<String>,
    #[serde(default)]
    pub sync_job_id: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ReadingAssistantNoteSearchScope {
    #[default]
    Book,
    Library,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ReadingAssistantStreamPayload {
    stream_id: String,
    delta: String,
    content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingAssistantAnswer {
    pub thread_id: String,
    pub user_message_id: String,
    pub message_id: String,
    pub answer: String,
    pub suggestions: Vec<String>,
    #[serde(default)]
    pub recommended_books: Vec<ReadingAssistantRecommendedBook>,
    #[serde(default)]
    pub action: Option<ReadingAssistantActionOutput>,
    pub used_context: Vec<ReadingAssistantUsedContext>,
    pub generated_at: String,
    pub prompt_version: String,
    pub provider_model: Option<String>,
    pub basis_notice: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookAiSummaryListItem {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub cover: Option<String>,
    pub overview: String,
    pub cached_updated_at: String,
    pub provider_model: Option<String>,
    pub feedback_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiAssetSummary {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub cover: Option<String>,
    pub progress: Option<i64>,
    pub reading_stage: Option<String>,
    pub reading_stage_label: Option<String>,
    pub local_status: Option<String>,
    pub has_single_guide: bool,
    pub cross_route_count: usize,
    pub has_book_review: bool,
    pub refresh_state: String,
    pub refresh_reason: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AssetVersionRef {
    pub feature: String,
    pub scope_id: String,
    pub input_hash: String,
    pub prompt_version: String,
    pub generated_at: String,
    pub updated_at: String,
    pub source: String,
    pub title: Option<String>,
    pub provider_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiAssetDetail {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub cover: Option<String>,
    pub progress: Option<i64>,
    pub reading_stage: Option<String>,
    pub reading_stage_label: Option<String>,
    pub local_status: Option<String>,
    pub refresh_state: String,
    pub refresh_reason: Option<String>,
    pub current_guide: Option<AssetVersionRef>,
    pub main_cross_routes: Vec<AssetVersionRef>,
    pub participant_cross_routes: Vec<AssetVersionRef>,
    pub current_book_review: Option<AssetVersionRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiAssetVersionDetail {
    pub feature: String,
    pub scope_id: String,
    pub input_hash: String,
    pub prompt_version: String,
    pub generated_at: String,
    pub updated_at: String,
    pub source: String,
    pub title: Option<String>,
    pub provider_model: Option<String>,
    pub reading_stage: Option<String>,
    pub reading_stage_label: Option<String>,
    pub progress: Option<i64>,
    pub refresh_reason: Option<String>,
    pub basis_notice: String,
    pub source_stats: Value,
    pub reading_route: Option<ReadingRoute>,
    pub book_summary: Option<BookAiSummary>,
    pub previous_version: Option<AssetVersionRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiAssetVersionSummary {
    pub feature: String,
    pub scope_id: String,
    pub input_hash: String,
    pub prompt_version: String,
    pub generated_at: String,
    pub updated_at: String,
    pub source: String,
    pub title: Option<String>,
    pub provider_model: Option<String>,
    pub reading_stage: Option<String>,
    pub reading_stage_label: Option<String>,
    pub progress: Option<i64>,
    pub refresh_reason: Option<String>,
    pub is_current: bool,
    pub previous_version: Option<AssetVersionRef>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAiMarkdownResponse {
    pub file_name: String,
    pub path: String,
    pub exported_at: String,
}

#[derive(Debug, Clone)]
struct PreparedExportDocument {
    document: ExportDocument,
    markdown: String,
    file_stem: String,
    exported_at: String,
    review_feedback: Option<AiReviewFeedbackExport>,
}

#[derive(Debug, Clone, Default)]
struct BookExportMeta {
    author: Option<String>,
    cover: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAiBulkMarkdownResponse {
    pub export_id: String,
    pub path: String,
    pub exported_at: String,
    pub files: Vec<String>,
    pub item_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookNotesSummaryTargetSelection {
    pub book_id: String,
    pub targets: Vec<ExternalExportTarget>,
    pub known_obsidian_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookNotesSummariesTargetExportRequest {
    pub items: Vec<BookNotesSummaryTargetSelection>,
    #[serde(default)]
    pub options: BookNotesSummariesExportOptions,
    pub obsidian: Option<ObsidianExportOverrides>,
    pub notion: Option<NotionExportOverrides>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookNotesSummariesTargetExportItemResult {
    pub book_id: String,
    pub title: String,
    pub author: Option<String>,
    pub results: Vec<ExportTargetResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookReviewMarkdownBatchResult {
    pub path: String,
    pub index_path: Option<String>,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookNotesSummariesTargetExportResponse {
    pub export_id: String,
    pub exported_at: String,
    pub markdown_batch: Option<BookReviewMarkdownBatchResult>,
    pub items: Vec<BookNotesSummariesTargetExportItemResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookNotesSummariesExportOptions {
    #[serde(default = "default_true")]
    pub include_action_feedback: bool,
    #[serde(default = "default_true")]
    pub include_reflection_feedback: bool,
    #[serde(default = "default_true")]
    pub include_representative_quotes: bool,
}

impl Default for BookNotesSummariesExportOptions {
    fn default() -> Self {
        Self {
            include_action_feedback: true,
            include_reflection_feedback: true,
            include_representative_quotes: true,
        }
    }
}

impl From<BookNotesSummariesExportOptions> for BookAiSummaryMarkdownOptions {
    fn from(options: BookNotesSummariesExportOptions) -> Self {
        Self {
            include_action_feedback: options.include_action_feedback,
            include_reflection_feedback: options.include_reflection_feedback,
            include_representative_quotes: options.include_representative_quotes,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiFeedbackExportRecord {
    pub status: String,
    pub note: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiReviewFeedbackExport {
    pub action_items: HashMap<String, AiFeedbackExportRecord>,
    pub reflection_questions: HashMap<String, AiFeedbackExportRecord>,
}

pub type AiReviewFeedbackState = AiReviewFeedbackExport;

#[derive(Debug, Clone)]
struct AiFeedbackRecordDraft {
    item_kind: String,
    item_id: String,
    status: String,
    note: Option<String>,
    updated_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct BookSummaryExportItem {
    book_id: String,
    title: String,
    author: Option<String>,
    prompt_version: String,
    input_hash: String,
    provider_model: Option<String>,
    cached_updated_at: String,
    summary: BookAiSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AiCredentialMetadata {
    last_validated_at: Option<String>,
    last_validation_error: Option<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct AiOutputUpsert {
    pub feature: String,
    pub scope_id: String,
    pub prompt_version: String,
    pub input_hash: String,
    pub output: Value,
    pub source_count: Option<i64>,
    pub provider_model: Option<String>,
}

#[derive(Debug, Clone)]
pub enum AiServiceError {
    InvalidCredential(String),
    InvalidProviderSettings(String),
    MissingCredential,
    RemovalNotConfirmed,
    InvalidCacheKey(String),
    SourceNotes(String),
    ProviderNetwork(String),
    ProviderResponse(String),
    InvalidProviderOutput(String),
    Storage(String),
}

impl AiServiceError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidCredential(_) => "invalid_ai_credential",
            Self::InvalidProviderSettings(_) => "invalid_ai_provider_settings",
            Self::MissingCredential => "ai_credential_missing",
            Self::RemovalNotConfirmed => "ai_removal_not_confirmed",
            Self::InvalidCacheKey(_) => "invalid_ai_cache_key",
            Self::SourceNotes(_) => "ai_source_notes_error",
            Self::ProviderNetwork(_) => "ai_provider_network_error",
            Self::ProviderResponse(_) => "ai_provider_response_error",
            Self::InvalidProviderOutput(_) => "ai_provider_output_error",
            Self::Storage(_) => "ai_storage_error",
        }
    }

    pub fn user_message(&self) -> String {
        match self {
            Self::InvalidCredential(message)
            | Self::InvalidProviderSettings(message)
            | Self::InvalidCacheKey(message)
            | Self::SourceNotes(message)
            | Self::InvalidProviderOutput(message) => message.clone(),
            Self::MissingCredential => "还没有保存 AI API Key。".to_string(),
            Self::RemovalNotConfirmed => "移除 AI 凭据需要显式确认。".to_string(),
            Self::ProviderNetwork(message) => provider_network_user_message(message),
            Self::ProviderResponse(message) => message.clone(),
            Self::Storage(_) => "本地 AI 设置或缓存暂时不可用，请稍后重试。".to_string(),
        }
    }

    fn storage(error: impl fmt::Display) -> Self {
        Self::Storage(error.to_string())
    }
}

pub struct AiService {
    app: AppHandle,
}

impl AiService {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    pub fn settings_state(&self) -> Result<AiSettingsState, AiServiceError> {
        let (stronghold, client) = self.open_client()?;
        let store = client.store();
        let has_credential = store
            .get(API_KEY_RECORD)
            .map_err(AiServiceError::storage)?
            .is_some();
        let metadata = read_metadata(
            store
                .get(METADATA_RECORD)
                .map_err(AiServiceError::storage)?,
        );
        let provider = read_provider_settings(
            store
                .get(PROVIDER_SETTINGS_RECORD)
                .map_err(AiServiceError::storage)?,
        );

        drop(stronghold);

        Ok(AiSettingsState {
            credential: AiCredentialStatus {
                has_credential,
                last_validated_at: metadata.last_validated_at,
                last_validation_error: metadata.last_validation_error,
            },
            provider,
        })
    }

    pub fn save_credential(
        &self,
        api_key: &str,
        base_url: Option<&str>,
        model: Option<&str>,
        preset_id: Option<&str>,
        response_format_policy: Option<AiResponseFormatPolicy>,
    ) -> Result<AiSettingsState, AiServiceError> {
        self.save_settings(
            Some(api_key),
            base_url,
            model,
            preset_id,
            response_format_policy,
        )
    }

    pub fn save_settings(
        &self,
        api_key: Option<&str>,
        base_url: Option<&str>,
        model: Option<&str>,
        preset_id: Option<&str>,
        response_format_policy: Option<AiResponseFormatPolicy>,
    ) -> Result<AiSettingsState, AiServiceError> {
        let provider =
            normalize_provider_settings(base_url, model, preset_id, response_format_policy)?;
        let trimmed_key = api_key.map(str::trim).filter(|value| !value.is_empty());
        if let Some(next_key) = trimmed_key {
            let validation = Self::validate_credential_input(
                next_key,
                Some(&provider.base_url),
                Some(&provider.model),
                Some(&provider.preset_id),
                Some(provider.response_format_policy),
            );
            if !validation.is_valid {
                return Err(AiServiceError::InvalidCredential(
                    validation
                        .message
                        .unwrap_or_else(|| "AI API Key 或 Provider 设置格式不正确。".to_string()),
                ));
            }
        }

        let (stronghold, client) = self.open_client()?;
        let store = client.store();
        let had_credential = store
            .get(API_KEY_RECORD)
            .map_err(AiServiceError::storage)?
            .is_some();
        let existing_metadata = read_metadata(
            store
                .get(METADATA_RECORD)
                .map_err(AiServiceError::storage)?,
        );

        if let Some(next_key) = trimmed_key {
            store
                .insert(API_KEY_RECORD.to_vec(), next_key.as_bytes().to_vec(), None)
                .map_err(AiServiceError::storage)?;
        }

        store
            .insert(
                PROVIDER_SETTINGS_RECORD.to_vec(),
                serde_json::to_vec(&provider).map_err(AiServiceError::storage)?,
                None,
            )
            .map_err(AiServiceError::storage)?;

        let metadata = if trimmed_key.is_some() {
            AiCredentialMetadata {
                last_validated_at: Some(current_unix_seconds()),
                last_validation_error: None,
            }
        } else {
            existing_metadata
        };
        store
            .insert(
                METADATA_RECORD.to_vec(),
                serde_json::to_vec(&metadata).map_err(AiServiceError::storage)?,
                None,
            )
            .map_err(AiServiceError::storage)?;
        stronghold.save().map_err(AiServiceError::storage)?;

        Ok(AiSettingsState {
            credential: AiCredentialStatus {
                has_credential: trimmed_key.is_some() || had_credential,
                last_validated_at: metadata.last_validated_at,
                last_validation_error: metadata.last_validation_error,
            },
            provider,
        })
    }

    pub fn remove_credential(&self, confirm: bool) -> Result<AiSettingsState, AiServiceError> {
        if !confirm {
            return Err(AiServiceError::RemovalNotConfirmed);
        }

        let (stronghold, client) = self.open_client()?;
        let store = client.store();
        let provider = read_provider_settings(
            store
                .get(PROVIDER_SETTINGS_RECORD)
                .map_err(AiServiceError::storage)?,
        );
        store
            .delete(API_KEY_RECORD)
            .map_err(AiServiceError::storage)?;
        store
            .delete(METADATA_RECORD)
            .map_err(AiServiceError::storage)?;
        stronghold.save().map_err(AiServiceError::storage)?;

        Ok(AiSettingsState {
            credential: AiCredentialStatus {
                has_credential: false,
                last_validated_at: None,
                last_validation_error: None,
            },
            provider,
        })
    }

    pub(crate) fn read_api_key(&self) -> Result<String, AiServiceError> {
        let (_stronghold, client) = self.open_client()?;
        let store = client.store();
        match store.get(API_KEY_RECORD).map_err(AiServiceError::storage)? {
            Some(bytes) => String::from_utf8(bytes).map_err(AiServiceError::storage),
            None => Err(AiServiceError::MissingCredential),
        }
    }

    pub fn get_cached_output(
        &self,
        feature: String,
        scope_id: String,
        prompt_version: String,
        input_hash: String,
    ) -> Result<Option<AiCachedOutputRecord>, AiServiceError> {
        let key = normalize_cache_key(feature, scope_id, prompt_version, input_hash)?;
        let connection = self.open_connection()?;

        read_ai_output(
            &connection,
            &key.feature,
            &key.scope_id,
            &key.prompt_version,
            &key.input_hash,
        )
    }

    pub fn get_reading_assistant_preferences(
        &self,
    ) -> Result<ReadingAssistantPreferences, AiServiceError> {
        let connection = self.open_connection()?;
        read_reading_assistant_preferences(&connection)
    }

    pub fn save_reading_assistant_preferences(
        &self,
        preferences: ReadingAssistantPreferences,
    ) -> Result<ReadingAssistantPreferences, AiServiceError> {
        let connection = self.open_connection()?;
        let updated_at = current_unix_seconds();
        let value_json = serde_json::to_string(&preferences).map_err(AiServiceError::storage)?;
        connection
            .execute(
                "
                INSERT INTO ai_assistant_preferences (key, value_json, updated_at)
                VALUES (?1, ?2, ?3)
                ON CONFLICT(key) DO UPDATE SET
                    value_json = excluded.value_json,
                    updated_at = excluded.updated_at
                ",
                params![READING_ASSISTANT_PREFERENCES_KEY, value_json, updated_at],
            )
            .map_err(AiServiceError::storage)?;

        Ok(preferences)
    }

    pub fn list_reading_assistant_threads(
        &self,
    ) -> Result<Vec<ReadingAssistantThreadSummary>, AiServiceError> {
        let connection = self.open_connection()?;
        read_reading_assistant_thread_summaries(&connection)
    }

    pub fn get_reading_assistant_thread(
        &self,
        thread_id: String,
    ) -> Result<Option<ReadingAssistantThreadDetail>, AiServiceError> {
        let normalized_thread_id = normalize_reading_assistant_id("对话 ID", &thread_id)?;
        let connection = self.open_connection()?;
        read_reading_assistant_thread_detail(&connection, &normalized_thread_id)
    }

    pub fn delete_reading_assistant_thread(&self, thread_id: String) -> Result<(), AiServiceError> {
        let normalized_thread_id = normalize_reading_assistant_id("对话 ID", &thread_id)?;
        let mut connection = self.open_connection()?;
        let transaction = connection.transaction().map_err(AiServiceError::storage)?;
        transaction
            .execute(
                "DELETE FROM ai_assistant_messages WHERE thread_id = ?1",
                [&normalized_thread_id],
            )
            .map_err(AiServiceError::storage)?;
        transaction
            .execute(
                "DELETE FROM ai_assistant_threads WHERE id = ?1",
                [&normalized_thread_id],
            )
            .map_err(AiServiceError::storage)?;
        transaction.commit().map_err(AiServiceError::storage)?;

        Ok(())
    }

    pub fn clear_reading_assistant_history(&self) -> Result<(), AiServiceError> {
        let mut connection = self.open_connection()?;
        let transaction = connection.transaction().map_err(AiServiceError::storage)?;
        transaction
            .execute("DELETE FROM ai_assistant_messages", [])
            .map_err(AiServiceError::storage)?;
        transaction
            .execute("DELETE FROM ai_assistant_threads", [])
            .map_err(AiServiceError::storage)?;
        transaction.commit().map_err(AiServiceError::storage)?;

        Ok(())
    }

    pub async fn search_reading_assistant_notes(
        &self,
        request: ReadingAssistantNoteSearchRequest,
    ) -> Result<ReadingAssistantNoteSearchOutput, AiServiceError> {
        let sync_job = self.validate_note_sync_intent(&request)?;
        let query = normalize_reading_assistant_message(&request.query)?;
        if request
            .cursor
            .as_deref()
            .is_some_and(|cursor| !is_valid_note_retrieval_cursor(cursor))
        {
            return Err(AiServiceError::SourceNotes(
                "笔记检索游标无效，请重新执行检索。".to_string(),
            ));
        }
        let preferences = self.get_reading_assistant_preferences()?;
        let plan = plan_note_retrieval(&query);
        let page_limit = request
            .page_limit
            .or(Some(DEFAULT_READING_ASSISTANT_NOTE_SEARCH_PAGE_SIZE));
        match request.scope {
            ReadingAssistantNoteSearchScope::Book => {
                let book_id = request.book_id.as_deref().ok_or_else(|| {
                    AiServiceError::InvalidProviderOutput("单书笔记检索需要书籍 ID。".to_string())
                })?;
                let book_id = normalize_reading_assistant_id("书籍 ID", book_id)?;
                let connection = self.open_connection()?;
                ensure_reading_assistant_retrieval_documents(&connection, &book_id)?;
                drop(connection);
                let result = self
                    .search_notes_with_semantic_fallback(
                        &book_id,
                        &plan,
                        request.cursor.as_deref(),
                        page_limit,
                    )
                    .await?;
                let connection = self.open_connection()?;
                let title = read_assistant_current_book(&connection, &book_id)?
                    .as_ref()
                    .and_then(reading_assistant_current_book_title);
                let mut output = reading_assistant_note_search_output(
                    "book",
                    Some(book_id),
                    title,
                    1,
                    &plan,
                    result,
                    preferences.allow_raw_book_notes,
                );
                apply_note_sync_metadata(&mut output, sync_job.as_ref());
                Ok(output)
            }
            ReadingAssistantNoteSearchScope::Library => {
                {
                    let connection = self.open_connection()?;
                    ensure_library_reading_assistant_retrieval_documents(&connection)?;
                }
                let result = self
                    .search_library_notes_with_semantic_fallback(
                        &plan,
                        request.cursor.as_deref(),
                        page_limit,
                    )
                    .await?;
                let connection = self.open_connection()?;
                let searched_book_count = read_library_note_book_count(&connection)?;
                let mut output = reading_assistant_note_search_output(
                    "library",
                    None,
                    None,
                    searched_book_count,
                    &plan,
                    result,
                    preferences.allow_raw_book_notes,
                );
                apply_note_sync_metadata(&mut output, sync_job.as_ref());
                Ok(output)
            }
        }
    }

    fn validate_note_sync_intent(
        &self,
        request: &ReadingAssistantNoteSearchRequest,
    ) -> Result<Option<NoteSyncJobRecord>, AiServiceError> {
        let intent = request.sync_intent.as_deref().unwrap_or("localOnly");
        if intent == "localOnly" {
            return Ok(None);
        }
        if intent != "syncBeforeSearch" {
            return Err(AiServiceError::SourceNotes(
                "笔记检索意图无效，只支持 localOnly 或 syncBeforeSearch。".to_string(),
            ));
        }
        let job_id = request
            .sync_job_id
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| {
                AiServiceError::SourceNotes("同步后搜索缺少同步任务 ID，请重新发起。".to_string())
            })?;
        let connection = self.open_connection()?;
        let job = NoteSyncRepository::new(&connection)
            .get_job(job_id)
            .map_err(AiServiceError::storage)?
            .ok_or_else(|| {
                AiServiceError::SourceNotes("同步任务不存在或已被清理，请重新发起。".to_string())
            })?;
        if !job.confirmed_by_user
            || !job.will_search_after_completion
            || !matches!(
                job.status,
                NoteSyncJobStatus::Completed | NoteSyncJobStatus::Partial
            )
        {
            return Err(AiServiceError::SourceNotes(
                "同步任务尚未完成，暂时不能开始本地检索。".to_string(),
            ));
        }
        let current_key = CredentialService::new(self.app.clone())
            .read_api_key()
            .map_err(|error| AiServiceError::SourceNotes(error.user_message()))?;
        let digest = Sha256::digest(current_key.as_bytes());
        if job.account_scope != format!("weread:{digest:x}") {
            return Err(AiServiceError::SourceNotes(
                "同步任务不属于当前账号，请重新同步。".to_string(),
            ));
        }
        match request.scope {
            ReadingAssistantNoteSearchScope::Book => {
                let book_id = request.book_id.as_deref().unwrap_or_default();
                if job.scope != "book" || job.requested_book_id.as_deref() != Some(book_id) {
                    return Err(AiServiceError::SourceNotes(
                        "同步任务范围与当前书籍不一致，请重新同步。".to_string(),
                    ));
                }
            }
            ReadingAssistantNoteSearchScope::Library => {
                if job.scope != "library" && job.scope != "knownBooks" {
                    return Err(AiServiceError::SourceNotes(
                        "同步任务范围与当前资料库不一致，请重新同步。".to_string(),
                    ));
                }
            }
        }
        Ok(Some(job))
    }

    fn lexical_note_search(
        &self,
        book_id: &str,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        let connection = self.open_connection()?;
        search_book_notes(&connection, book_id, plan, cursor, page_limit)
            .map_err(AiServiceError::storage)
    }

    fn lexical_note_search_with_diagnostic(
        &self,
        book_id: &str,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
        index_status: Option<&str>,
        reason: Option<&str>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        self.lexical_note_search(book_id, plan, cursor, page_limit)
            .map(|result| annotate_retrieval_result(result, index_status, reason))
    }

    fn hybrid_fallback_note_search(
        &self,
        book_id: &str,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
        index_status: Option<&str>,
        reason: Option<&str>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        self.lexical_note_search(book_id, plan, cursor, page_limit)
            .map(|mut result| {
                result.mode = NoteRetrievalMode::HybridFallback;
                result.diagnostic.strategy = result.mode.as_str().to_string();
                result.diagnostic.matched_count_meaning =
                    matched_count_meaning(result.mode, result.exhaustive_match).to_string();
                annotate_retrieval_result(result, index_status, reason)
            })
    }

    fn lexical_library_note_search_with_diagnostic(
        &self,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
        index_status: Option<&str>,
        reason: Option<&str>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        self.lexical_library_note_search(plan, cursor, page_limit)
            .map(|result| annotate_retrieval_result(result, index_status, reason))
    }

    async fn search_notes_with_semantic_fallback(
        &self,
        book_id: &str,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        if cursor.is_some() || plan.query_text.is_empty() {
            return self.lexical_note_search(book_id, plan, cursor, page_limit);
        }
        let connection = self.open_connection()?;
        let profile = read_latest_retrieval_index_profile(&connection)?;
        let Some(profile) = profile else {
            return self.lexical_note_search_with_diagnostic(
                book_id,
                plan,
                cursor,
                page_limit,
                Some("missing"),
                Some("indexUnavailable"),
            );
        };
        if profile.status != "ready" {
            return self.lexical_note_search_with_diagnostic(
                book_id,
                plan,
                cursor,
                page_limit,
                Some(profile.status.as_str()),
                Some("indexUnavailable"),
            );
        }
        let strategy = choose_retrieval_strategy(
            plan.exact_phrase.as_deref(),
            plan.require_exhaustive_lexical_match,
            true,
        );
        if strategy == RetrievalStrategy::Lexical {
            return self.lexical_note_search_with_diagnostic(
                book_id,
                plan,
                cursor,
                page_limit,
                Some("ready"),
                None,
            );
        }
        drop(connection);
        let embedding = EmbeddingService::new(self.app.clone());
        let settings = match embedding.settings_state() {
            Ok(state) => state.provider,
            Err(_) => {
                return self.hybrid_fallback_note_search(
                    book_id,
                    plan,
                    cursor,
                    page_limit,
                    Some("ready"),
                    Some("embeddingQueryFailed"),
                )
            }
        };
        if profile.provider_kind != "openai-compatible"
            || profile.model_id != settings.model
            || profile.provider_hash.as_deref()
                != Some(stable_provider_hash(&settings.base_url).as_str())
            || profile.dimensions <= 0
        {
            return self.hybrid_fallback_note_search(
                book_id,
                plan,
                cursor,
                page_limit,
                Some("ready"),
                Some("providerSettingsChanged"),
            );
        }
        let query_vector = match embedding.embed_query(&settings, &plan.query_text).await {
            Ok(vector) => vector,
            Err(_) => {
                return self.hybrid_fallback_note_search(
                    book_id,
                    plan,
                    cursor,
                    page_limit,
                    Some("ready"),
                    Some("embeddingQueryFailed"),
                )
            }
        };
        let connection = self.open_connection()?;
        let vector_rank = match search_ready_profile(
            &connection,
            book_id,
            &plan.note_types,
            &query_vector,
            plan.candidate_limit,
        ) {
            Ok(rank) if !rank.is_empty() => rank,
            _ => {
                return self.hybrid_fallback_note_search(
                    book_id,
                    plan,
                    cursor,
                    page_limit,
                    Some("ready"),
                    Some("indexUnavailable"),
                )
            }
        };
        search_book_notes_with_ranked_vector(
            &connection,
            book_id,
            plan,
            cursor,
            page_limit,
            Some(&vector_rank),
            NoteRetrievalMode::Hybrid,
        )
        .map(|result| annotate_retrieval_result(result, Some("ready"), None))
        .map_err(AiServiceError::storage)
    }

    fn lexical_library_note_search(
        &self,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        let connection = self.open_connection()?;
        search_library_notes(&connection, plan, cursor, page_limit).map_err(AiServiceError::storage)
    }

    fn hybrid_fallback_library_note_search(
        &self,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
        index_status: Option<&str>,
        reason: Option<&str>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        self.lexical_library_note_search(plan, cursor, page_limit)
            .map(|mut result| {
                result.mode = NoteRetrievalMode::HybridFallback;
                result.diagnostic.strategy = result.mode.as_str().to_string();
                result.diagnostic.matched_count_meaning =
                    matched_count_meaning(result.mode, result.exhaustive_match).to_string();
                annotate_retrieval_result(result, index_status, reason)
            })
    }

    async fn search_library_notes_with_semantic_fallback(
        &self,
        plan: &NoteRetrievalPlan,
        cursor: Option<&str>,
        page_limit: Option<usize>,
    ) -> Result<NoteRetrievalResult, AiServiceError> {
        if cursor.is_some() || plan.query_text.is_empty() {
            return self.lexical_library_note_search(plan, cursor, page_limit);
        }
        let connection = self.open_connection()?;
        let profile = read_latest_retrieval_index_profile(&connection)?;
        let Some(profile) = profile else {
            return self.lexical_library_note_search_with_diagnostic(
                plan,
                cursor,
                page_limit,
                Some("missing"),
                Some("indexUnavailable"),
            );
        };
        if profile.status != "ready" {
            return self.lexical_library_note_search_with_diagnostic(
                plan,
                cursor,
                page_limit,
                Some(profile.status.as_str()),
                Some("indexUnavailable"),
            );
        }
        if choose_retrieval_strategy(
            plan.exact_phrase.as_deref(),
            plan.require_exhaustive_lexical_match,
            true,
        ) == RetrievalStrategy::Lexical
        {
            return self.lexical_library_note_search_with_diagnostic(
                plan,
                cursor,
                page_limit,
                Some("ready"),
                None,
            );
        }
        drop(connection);
        let embedding = EmbeddingService::new(self.app.clone());
        let settings = match embedding.settings_state() {
            Ok(state) => state.provider,
            Err(_) => {
                return self.hybrid_fallback_library_note_search(
                    plan,
                    cursor,
                    page_limit,
                    Some("ready"),
                    Some("embeddingQueryFailed"),
                )
            }
        };
        if profile.provider_kind != "openai-compatible"
            || profile.model_id != settings.model
            || profile.provider_hash.as_deref()
                != Some(stable_provider_hash(&settings.base_url).as_str())
            || profile.dimensions <= 0
        {
            return self.hybrid_fallback_library_note_search(
                plan,
                cursor,
                page_limit,
                Some("ready"),
                Some("providerSettingsChanged"),
            );
        }
        let query_vector = match embedding.embed_query(&settings, &plan.query_text).await {
            Ok(vector) => vector,
            Err(_) => {
                return self.hybrid_fallback_library_note_search(
                    plan,
                    cursor,
                    page_limit,
                    Some("ready"),
                    Some("embeddingQueryFailed"),
                )
            }
        };
        let connection = self.open_connection()?;
        let vector_rank = match search_ready_profile_library(
            &connection,
            &plan.note_types,
            &query_vector,
            plan.candidate_limit,
        ) {
            Ok(rank) if !rank.is_empty() => rank,
            _ => {
                return self.hybrid_fallback_library_note_search(
                    plan,
                    cursor,
                    page_limit,
                    Some("ready"),
                    Some("indexUnavailable"),
                )
            }
        };
        search_library_notes_with_ranked_vector(
            &connection,
            plan,
            cursor,
            page_limit,
            Some(&vector_rank),
            NoteRetrievalMode::Hybrid,
        )
        .map(|result| annotate_retrieval_result(result, Some("ready"), None))
        .map_err(AiServiceError::storage)
    }

    async fn retrieve_note_context(
        &self,
        book_id: &str,
        user_message: &str,
    ) -> Result<Option<Value>, AiServiceError> {
        let plan = plan_note_retrieval(user_message);
        {
            let connection = self.open_connection()?;
            ensure_reading_assistant_retrieval_documents(&connection, book_id)?;
        }
        let result = self
            .search_notes_with_semantic_fallback(book_id, &plan, None, None)
            .await?;
        Ok(reading_assistant_retrieved_book_notes_context(result))
    }

    async fn enrich_reading_assistant_raw_book_notes_context(
        &self,
        request: &ReadingAssistantContextBuildRequest,
        context_bundle: &mut ReadingAssistantContextBundle,
    ) -> Result<(), AiServiceError> {
        if request.intent == ReadingAssistantIntent::CategoryBooksAnalysis
            || !request.preferences.use_personalized_context
            || !request.preferences.allow_raw_book_notes
            || !matches!(
                request.scope,
                AssistantContextScope::BookDetail | AssistantContextScope::BookNotes
            )
        {
            return Ok(());
        }
        let enabled_context = normalize_reading_assistant_context_options(
            &request.scope,
            &request.enabled_context,
            &request.preferences,
        );
        if !context_option_enabled(
            &enabled_context,
            &ReadingAssistantContextOption::RawBookNotes,
        ) {
            return Ok(());
        }
        let Some(book_id) = request.entity_id.as_deref() else {
            return Ok(());
        };

        let notes_context = match self
            .retrieve_note_context(book_id, &request.user_message)
            .await
        {
            Ok(notes) => notes,
            Err(_) => {
                let connection = self.open_connection()?;
                read_assistant_raw_book_notes_context(&connection, book_id)?.map(|mut notes| {
                    if let Some(object) = notes.as_object_mut() {
                        object.insert(
                            "retrievalFallback".to_string(),
                            json!("balancedSampleAfterRetrievalFailure"),
                        );
                        object.insert("retrievalMode".to_string(), json!("unavailable"));
                    }
                    notes
                })
            }
        };
        if let Some(notes) = notes_context {
            add_reading_assistant_raw_note_context(context_bundle, book_id, notes)?;
        }

        Ok(())
    }

    pub async fn ask_reading_assistant(
        &self,
        request: ReadingAssistantRequest,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        self.ask_reading_assistant_inner(request, None).await
    }

    pub async fn ask_reading_assistant_stream(
        &self,
        request: ReadingAssistantStreamRequest,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let stream_id = normalize_reading_assistant_id("流式请求 ID", &request.stream_id)?;
        self.ask_reading_assistant_inner(request.request, Some(stream_id))
            .await
    }

    pub fn cancel_reading_assistant_stream(&self, stream_id: String) -> Result<(), AiServiceError> {
        let stream_id = normalize_reading_assistant_id("流式请求 ID", &stream_id)?;
        reading_assistant_stream_cancel_requests()
            .lock()
            .map_err(AiServiceError::storage)?
            .insert(stream_id);
        Ok(())
    }

    async fn ask_reading_assistant_inner(
        &self,
        request: ReadingAssistantRequest,
        stream_id: Option<String>,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let message = normalize_reading_assistant_message(&request.message)?;
        let thread_id = request
            .thread_id
            .as_deref()
            .map(|value| normalize_reading_assistant_id("对话 ID", value))
            .transpose()?
            .unwrap_or_else(|| generate_reading_assistant_id("thread", &json!(&message)));
        let entity_id = request
            .entity_id
            .as_deref()
            .map(|value| normalize_reading_assistant_id("上下文实体 ID", value))
            .transpose()?;
        let preferences = self.get_reading_assistant_preferences()?;
        let intent = infer_reading_assistant_intent(&request.scope, &message);
        if intent == ReadingAssistantIntent::WereadAvailabilitySearch {
            return self
                .answer_reading_assistant_weread_search(
                    &request.scope,
                    entity_id.as_deref(),
                    &thread_id,
                    &message,
                    &preferences,
                )
                .await;
        }
        if intent == ReadingAssistantIntent::BookCatalogQuery {
            return self.answer_reading_assistant_book_catalog_query(
                &request.scope,
                entity_id.as_deref(),
                &thread_id,
                &message,
                &preferences,
            );
        }
        if intent == ReadingAssistantIntent::CategoryBooksQuery {
            return self.answer_reading_assistant_category_books_query(
                &request.scope,
                entity_id.as_deref(),
                &thread_id,
                &message,
                &preferences,
                None,
                false,
                false,
            );
        }
        if intent == ReadingAssistantIntent::ReadingStatsAggregate {
            return self.answer_reading_assistant_stats_aggregate(
                &request.scope,
                entity_id.as_deref(),
                &thread_id,
                &message,
                &preferences,
            );
        }
        if intent == ReadingAssistantIntent::LibraryNoteSearchQuery {
            return self
                .answer_reading_assistant_library_note_search(
                    &request.scope,
                    entity_id.as_deref(),
                    &thread_id,
                    &message,
                    &preferences,
                )
                .await;
        }
        if matches!(
            intent,
            ReadingAssistantIntent::NoteSearchQuery
                | ReadingAssistantIntent::NoteCountQuery
                | ReadingAssistantIntent::FullNoteSynthesisRequest
        ) {
            return self
                .answer_reading_assistant_note_request(
                    &request.scope,
                    entity_id.as_deref(),
                    &thread_id,
                    &message,
                    &preferences,
                    intent,
                )
                .await;
        }

        let category_books_analysis = if intent == ReadingAssistantIntent::CategoryBooksAnalysis {
            let action = {
                let connection = self.open_connection()?;
                build_reading_assistant_category_books_output(&connection, &message)?
            };
            if !preferences.use_personalized_context || action.books.is_empty() {
                return self.answer_reading_assistant_category_books_query(
                    &request.scope,
                    entity_id.as_deref(),
                    &thread_id,
                    &message,
                    &preferences,
                    Some(action),
                    true,
                    !preferences.use_personalized_context,
                );
            }
            Some(action)
        } else {
            None
        };

        let provider = self.settings_state()?.provider;
        let api_key = self.read_api_key()?;
        let replace_from_message_id = request
            .replace_from_message_id
            .as_deref()
            .map(|value| normalize_reading_assistant_id("要重新生成的消息 ID", value))
            .transpose()?;
        let now = current_unix_seconds();
        let user_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "user",
                "message": message,
                "createdAt": now
            }),
        );
        if preferences.save_conversation_history {
            if let Some(message_id) = replace_from_message_id.as_deref() {
                let mut connection = self.open_connection()?;
                replace_reading_assistant_thread_tail(
                    &mut connection,
                    &thread_id,
                    message_id,
                    &user_message_id,
                    &request.scope,
                    entity_id.as_deref(),
                    &message,
                    &now,
                )?;
            }
        }
        let build_request = ReadingAssistantContextBuildRequest {
            scope: request.scope.clone(),
            entity_id: entity_id.clone(),
            enabled_context: request.enabled_context,
            thread_id: Some(thread_id.clone()),
            preferences: preferences.clone(),
            intent,
            user_message: message.clone(),
            category_books_analysis: category_books_analysis.clone(),
        };
        let mut context_bundle = {
            let connection = self.open_connection()?;
            build_reading_assistant_context(&connection, &build_request)?
        };
        self.enrich_reading_assistant_raw_book_notes_context(&build_request, &mut context_bundle)
            .await?;
        let payload = build_reading_assistant_payload(
            &request.scope,
            entity_id.as_deref(),
            &message,
            &context_bundle,
            intent,
        )?;
        let input_hash = stable_hash_json(&payload)?;

        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            if replace_from_message_id.is_some() {
                update_reading_assistant_message_input_hash(
                    &connection,
                    &user_message_id,
                    &input_hash,
                )?;
                upsert_reading_assistant_thread(
                    &connection,
                    &thread_id,
                    &request.scope,
                    entity_id.as_deref(),
                    &reading_assistant_thread_title(&message),
                    &reading_assistant_context_summary(&context_bundle),
                    &now,
                )?;
            } else {
                upsert_reading_assistant_thread(
                    &connection,
                    &thread_id,
                    &request.scope,
                    entity_id.as_deref(),
                    &reading_assistant_thread_title(&message),
                    &reading_assistant_context_summary(&context_bundle),
                    &now,
                )?;
                insert_reading_assistant_message(
                    &connection,
                    &ReadingAssistantMessageDraft {
                        id: user_message_id.clone(),
                        thread_id: thread_id.clone(),
                        role: "user".to_string(),
                        content: message.clone(),
                        status: "answered".to_string(),
                        used_context: Vec::new(),
                        output: None,
                        prompt_version: None,
                        input_hash: Some(input_hash.clone()),
                        provider_model: None,
                        error_code: None,
                        error_message: None,
                        created_at: now.clone(),
                    },
                )?;
            }
        }

        let result = if let Some(stream_id) = stream_id
            .as_deref()
            .filter(|_| reading_assistant_intent_supports_streaming(&intent))
        {
            let app = self.app.clone();
            let event_stream_id = stream_id.to_string();
            let stream_result = request_ai_json_stream_with_schema(
                &api_key,
                &provider,
                reading_assistant_system_prompt(),
                &payload,
                "reading_assistant_response",
                reading_assistant_json_schema(),
                {
                    let cancel_stream_id = stream_id.to_string();
                    move || take_reading_assistant_stream_cancel_request(&cancel_stream_id)
                },
                move |delta, content| {
                    let _ = app.emit(
                        READING_ASSISTANT_STREAM_EVENT,
                        ReadingAssistantStreamPayload {
                            stream_id: event_stream_id.clone(),
                            delta,
                            content,
                        },
                    );
                },
            )
            .await;

            match stream_result {
                Ok(result) => Ok(result),
                Err(AiServiceError::ProviderResponse(message))
                    if is_unsupported_json_schema_response(&message)
                        || is_unsupported_response_format_response(&message) =>
                {
                    request_ai_json_with_schema_fallback(
                        &api_key,
                        &provider,
                        reading_assistant_system_prompt(),
                        &payload,
                        "reading_assistant_response",
                        reading_assistant_json_schema(),
                    )
                    .await
                }
                Err(error) => Err(error),
            }
        } else {
            request_ai_json_with_schema_fallback(
                &api_key,
                &provider,
                reading_assistant_system_prompt(),
                &payload,
                "reading_assistant_response",
                reading_assistant_json_schema(),
            )
            .await
        };
        let mut generated = match result {
            Ok(result) => normalize_reading_assistant_output(result.value)?,
            Err(error) => {
                if preferences.save_conversation_history {
                    let failed_at = current_unix_seconds();
                    let connection = self.open_connection()?;
                    insert_reading_assistant_message(
                        &connection,
                        &ReadingAssistantMessageDraft {
                            id: generate_reading_assistant_id(
                                "msg",
                                &json!({
                                    "threadId": thread_id,
                                    "role": "assistant",
                                    "status": "failed",
                                    "inputHash": input_hash,
                                    "createdAt": failed_at
                                }),
                            ),
                            thread_id: thread_id.clone(),
                            role: "assistant".to_string(),
                            content: error.user_message(),
                            status: "failed".to_string(),
                            used_context: context_bundle.used_context.clone(),
                            output: None,
                            prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                            input_hash: Some(input_hash.clone()),
                            provider_model: Some(provider.model.clone()),
                            error_code: Some(error.code().to_string()),
                            error_message: Some(error.user_message()),
                            created_at: failed_at.clone(),
                        },
                    )?;
                    touch_reading_assistant_thread(&connection, &thread_id, &failed_at)?;
                }

                return Err(error);
            }
        };
        if !generated.recommended_books.is_empty() {
            let connection = self.open_connection()?;
            generated.recommended_books = filter_existing_reading_assistant_recommended_books(
                &connection,
                generated.recommended_books,
            )?;
        }
        if let Some(action) = category_books_analysis {
            generated.action = Some(ReadingAssistantActionOutput::CategoryBooks(action));
            generated.basis_notice =
                "基于本机可确认的分类书目、阅读状态和统计覆盖边界生成，不包含原始笔记。"
                    .to_string();
        }
        if generated.action.is_none() {
            let action = {
                let connection = self.open_connection()?;
                build_reading_assistant_book_review_action(
                    &connection,
                    &request.scope,
                    entity_id.as_deref(),
                    &message,
                    intent,
                )?
            };
            if let Some(action) = action {
                enforce_reading_assistant_book_review_routing(&mut generated, &action);
                generated.action = Some(action);
            }
        }

        let generated_at = current_unix_seconds();
        let assistant_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "assistant",
                "inputHash": input_hash,
                "createdAt": generated_at
            }),
        );
        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: assistant_message_id.clone(),
                    thread_id: thread_id.clone(),
                    role: "assistant".to_string(),
                    content: generated.answer.clone(),
                    status: "answered".to_string(),
                    used_context: context_bundle.used_context.clone(),
                    output: Some(reading_assistant_message_output(&generated)),
                    prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                    input_hash: Some(input_hash.clone()),
                    provider_model: Some(provider.model.clone()),
                    error_code: None,
                    error_message: None,
                    created_at: generated_at.clone(),
                },
            )?;
            touch_reading_assistant_thread(&connection, &thread_id, &generated_at)?;
        }

        Ok(ReadingAssistantAnswer {
            thread_id,
            user_message_id,
            message_id: assistant_message_id,
            answer: generated.answer,
            suggestions: generated.suggestions,
            recommended_books: generated.recommended_books,
            action: generated.action,
            used_context: context_bundle.used_context,
            generated_at,
            prompt_version: READING_ASSISTANT_PROMPT_VERSION.to_string(),
            provider_model: Some(provider.model),
            basis_notice: generated.basis_notice,
        })
    }

    async fn answer_reading_assistant_weread_search(
        &self,
        scope: &AssistantContextScope,
        entity_id: Option<&str>,
        thread_id: &str,
        message: &str,
        preferences: &ReadingAssistantPreferences,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let keyword_resolution = {
            let connection = self.open_connection()?;
            resolve_reading_assistant_search_keyword(&connection, scope, entity_id, message)?
        };
        let input_hash = stable_hash_json(&json!({
            "intent": "wereadAvailabilitySearch",
            "message": message,
            "keyword": &keyword_resolution.keyword,
            "needsClarification": keyword_resolution.needs_clarification
        }))?;
        let now = current_unix_seconds();
        let user_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "user",
                "message": message,
                "inputHash": input_hash,
                "createdAt": now
            }),
        );

        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            upsert_reading_assistant_thread(
                &connection,
                thread_id,
                scope,
                entity_id,
                &reading_assistant_thread_title(message),
                &json!({
                    "sourceCount": 0,
                    "usedContext": [],
                    "actionIntent": "wereadAvailabilitySearch"
                }),
                &now,
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: user_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "user".to_string(),
                    content: message.to_string(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: None,
                    prompt_version: None,
                    input_hash: None,
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: now.clone(),
                },
            )?;
        }

        let generated = if keyword_resolution.needs_clarification {
            ReadingAssistantGeneratedOutput {
                answer: keyword_resolution.clarification_message,
                suggestions: Vec::new(),
                basis_notice: "未识别到明确书名，因此没有调用微信读书搜索。".to_string(),
                recommended_books: Vec::new(),
                action: None,
            }
        } else {
            let keyword = keyword_resolution.keyword;
            let search_response = DiscoveryService::new(self.app.clone())
                .search_books(keyword.clone(), Some(0), None, Some(5))
                .await
                .map_err(AiServiceError::from_source_discovery)?;
            let results = {
                let connection = self.open_connection()?;
                let local_index = read_assistant_local_book_index(&connection)?;
                search_response
                    .result
                    .results
                    .iter()
                    .take(5)
                    .map(|book| reading_assistant_weread_search_result(book, &local_index))
                    .collect::<Vec<_>>()
            };
            let result_count = results.len();
            let (status, answer, action_message, suggestions) = if result_count == 0 {
                (
                    "notFound".to_string(),
                    reading_assistant_weread_search_answer(&keyword, 0),
                    format!("未找到《{}》的明确匹配项。", keyword),
                    vec![format!("帮我换关键词继续搜索《{}》", keyword)],
                )
            } else {
                (
                    "found".to_string(),
                    reading_assistant_weread_search_answer(&keyword, result_count),
                    format!("搜索到 {} 个可能匹配项。", result_count),
                    vec![
                        format!("帮我推荐与《{}》同主题但未读过的书", keyword),
                        "帮我对比搜索结果里的作者和版本差异".to_string(),
                    ],
                )
            };

            ReadingAssistantGeneratedOutput {
                answer,
                suggestions,
                basis_notice: "基于微信读书搜索结果返回，不调用 AI Provider，不写回微信读书。"
                    .to_string(),
                recommended_books: Vec::new(),
                action: Some(ReadingAssistantActionOutput::WereadSearch(
                    ReadingAssistantWereadSearchOutput {
                        keyword,
                        status,
                        message: action_message,
                        results,
                    },
                )),
            }
        };

        let generated_at = current_unix_seconds();
        let assistant_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "assistant",
                "inputHash": input_hash,
                "createdAt": generated_at
            }),
        );
        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: assistant_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "assistant".to_string(),
                    content: generated.answer.clone(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: Some(reading_assistant_message_output(&generated)),
                    prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                    input_hash: Some(input_hash),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: generated_at.clone(),
                },
            )?;
            touch_reading_assistant_thread(&connection, thread_id, &generated_at)?;
        }

        Ok(ReadingAssistantAnswer {
            thread_id: thread_id.to_string(),
            user_message_id,
            message_id: assistant_message_id,
            answer: generated.answer,
            suggestions: generated.suggestions,
            recommended_books: generated.recommended_books,
            action: generated.action,
            used_context: Vec::new(),
            generated_at,
            prompt_version: READING_ASSISTANT_PROMPT_VERSION.to_string(),
            provider_model: None,
            basis_notice: generated.basis_notice,
        })
    }

    async fn answer_reading_assistant_note_request(
        &self,
        scope: &AssistantContextScope,
        entity_id: Option<&str>,
        thread_id: &str,
        message: &str,
        preferences: &ReadingAssistantPreferences,
        intent: ReadingAssistantIntent,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let resolved = {
            let connection = self.open_connection()?;
            resolve_reading_assistant_book_review_book(&connection, scope, entity_id, message)?
                .map(|(book_id, book)| {
                    let notes = read_local_book_notes(&connection, &book_id)?;
                    Ok::<_, AiServiceError>((book_id, book, notes))
                })
                .transpose()?
        };
        let input_hash = stable_hash_json(&json!({
            "intent": reading_assistant_intent_as_str(intent),
            "message": message,
            "entityId": entity_id
        }))?;
        let now = current_unix_seconds();
        let user_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "user",
                "message": message,
                "inputHash": input_hash,
                "createdAt": now
            }),
        );

        let generated = if let Some((book_id, book, notes)) = resolved {
            let highlight_count = notes.highlights.len();
            let thought_count = notes.thoughts.len();
            let total_count = highlight_count + thought_count;
            let title = reading_assistant_current_book_title(&book);
            if intent == ReadingAssistantIntent::NoteSearchQuery {
                let indexed_item_count = {
                    let connection = self.open_connection()?;
                    connection
                        .query_row(
                            "SELECT COUNT(*) FROM retrieval_documents WHERE book_id = ?1 AND deleted_at IS NULL",
                            [&book_id],
                            |row| row.get::<_, i64>(0),
                        )
                        .map_err(AiServiceError::storage)? as usize
                };
                if indexed_item_count == 0 {
                    let connection = self.open_connection()?;
                    rebuild_book_retrieval_documents(&connection, &book_id, &now)
                        .map_err(AiServiceError::storage)?;
                }
                let plan = plan_note_retrieval(message);
                let result = self
                    .search_notes_with_semantic_fallback(
                        &book_id,
                        &plan,
                        None,
                        Some(DEFAULT_READING_ASSISTANT_NOTE_SEARCH_PAGE_SIZE),
                    )
                    .await?;
                let search_output = reading_assistant_note_search_output(
                    "book",
                    Some(book_id),
                    title.clone(),
                    1,
                    &plan,
                    result,
                    preferences.allow_raw_book_notes,
                );
                let query_label = if search_output.query_text.is_empty() {
                    "近期笔记".to_string()
                } else {
                    format!("“{}”", search_output.query_text)
                };
                let privacy_notice = note_search_privacy_notice(
                    &search_output.mode,
                    preferences.allow_raw_book_notes,
                );
                ReadingAssistantGeneratedOutput {
                    answer: if search_output.matched_item_count == 0 {
                        format!(
                            "《{}》没有找到与 {query_label} 匹配的本地笔记。",
                            title.clone().unwrap_or_else(|| "当前书".to_string())
                        )
                    } else {
                        format!(
                            "《{}》本地找到 {} 条与 {query_label} 匹配的笔记，当前展示 {} 条。",
                            title.clone().unwrap_or_else(|| "当前书".to_string()),
                            search_output.matched_item_count,
                            search_output.included_item_count
                        )
                    },
                    suggestions: vec!["只看我的想法".to_string(), "只看划线".to_string()],
                    basis_notice: privacy_notice.to_string(),
                    recommended_books: Vec::new(),
                    action: Some(ReadingAssistantActionOutput::NoteSearch(search_output)),
                }
            } else if intent == ReadingAssistantIntent::NoteCountQuery {
                let title_label = title
                    .as_deref()
                    .map(|value| format!("《{value}》"))
                    .unwrap_or_else(|| "当前书".to_string());
                ReadingAssistantGeneratedOutput {
                    answer: format!(
                        "{title_label}本地共有 {total_count} 条笔记，其中划线 {highlight_count} 条、想法 {thought_count} 条。"
                    ),
                    suggestions: vec![
                        "基于这些笔记帮我找出反复出现的主题".to_string(),
                        "生成常规 AI 复盘".to_string(),
                    ],
                    basis_notice: "数量直接来自本机 SQLite 中当前书的划线和想法记录，不读取正文、不调用 AI Provider。".to_string(),
                    recommended_books: Vec::new(),
                    action: Some(ReadingAssistantActionOutput::NoteCount(
                        ReadingAssistantNoteCountOutput {
                            book_id,
                            title,
                            total_count,
                            highlight_count,
                            thought_count,
                            message: "本地可验证笔记数量".to_string(),
                        },
                    )),
                }
            } else {
                let title_value = title.unwrap_or_else(|| "当前书".to_string());
                ReadingAssistantGeneratedOutput {
                    answer: format!(
                        "当前本地可验证到《{title_value}》共 {total_count} 条笔记（划线 {highlight_count} 条、想法 {thought_count} 条）。普通问答和常规 AI 复盘仍受输入预算约束，不等同于完整归纳。请前往书籍复盘页创建全量归纳快照，确认原始笔记将发送给当前 Provider 后，再显式继续执行；任务会展示处理进度和覆盖结果。"
                    ),
                    suggestions: vec![
                        "前往书籍复盘页创建全量归纳任务".to_string(),
                        "基于抽样笔记先回答一个具体问题".to_string(),
                    ],
                    basis_notice: "本次仅核对本地笔记数量并说明全量归纳的授权入口，不调用 AI Provider，也不会创建全量归纳任务。".to_string(),
                    recommended_books: Vec::new(),
                    action: Some(ReadingAssistantActionOutput::BookReview(
                        ReadingAssistantBookReviewActionOutput {
                            book_id,
                            title: title_value,
                            author: reading_assistant_current_book_author(&book),
                            message: "全量归纳需要在书籍复盘页创建快照，并在笔记发送给 Provider 前完成显式授权。".to_string(),
                            cta_label: "前往书籍复盘".to_string(),
                        },
                    )),
                }
            }
        } else {
            ReadingAssistantGeneratedOutput {
                answer:
                    "请先进入具体书籍的详情或笔记页面，或在问题中使用《书名》明确要查询的书籍。"
                        .to_string(),
                suggestions: Vec::new(),
                basis_notice: "未能确定目标书籍，因此没有读取笔记，也没有调用 AI Provider。"
                    .to_string(),
                recommended_books: Vec::new(),
                action: None,
            }
        };

        let generated_at = current_unix_seconds();
        let assistant_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "assistant",
                "inputHash": input_hash,
                "createdAt": generated_at
            }),
        );
        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            upsert_reading_assistant_thread(
                &connection,
                thread_id,
                scope,
                entity_id,
                &reading_assistant_thread_title(message),
                &json!({
                    "sourceCount": 0,
                    "usedContext": [],
                    "actionIntent": reading_assistant_intent_as_str(intent)
                }),
                &now,
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: user_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "user".to_string(),
                    content: message.to_string(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: None,
                    prompt_version: None,
                    input_hash: Some(input_hash.clone()),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: now,
                },
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: assistant_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "assistant".to_string(),
                    content: generated.answer.clone(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: Some(reading_assistant_message_output(&generated)),
                    prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                    input_hash: Some(input_hash.clone()),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: generated_at.clone(),
                },
            )?;
            touch_reading_assistant_thread(&connection, thread_id, &generated_at)?;
        }

        Ok(ReadingAssistantAnswer {
            thread_id: thread_id.to_string(),
            user_message_id,
            message_id: assistant_message_id,
            answer: generated.answer,
            suggestions: generated.suggestions,
            recommended_books: generated.recommended_books,
            action: generated.action,
            used_context: Vec::new(),
            generated_at,
            prompt_version: READING_ASSISTANT_PROMPT_VERSION.to_string(),
            provider_model: None,
            basis_notice: generated.basis_notice,
        })
    }

    async fn answer_reading_assistant_library_note_search(
        &self,
        scope: &AssistantContextScope,
        entity_id: Option<&str>,
        thread_id: &str,
        message: &str,
        preferences: &ReadingAssistantPreferences,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let input_hash = stable_hash_json(&json!({
            "intent": reading_assistant_intent_as_str(ReadingAssistantIntent::LibraryNoteSearchQuery),
            "message": message,
            "entityId": entity_id
        }))?;
        let now = current_unix_seconds();
        let user_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "user",
                "message": message,
                "inputHash": input_hash,
                "createdAt": now
            }),
        );

        let plan = plan_note_retrieval(message);
        let result = {
            let connection = self.open_connection()?;
            ensure_library_reading_assistant_retrieval_documents(&connection)?;
            drop(connection);
            self.search_library_notes_with_semantic_fallback(
                &plan,
                None,
                Some(DEFAULT_READING_ASSISTANT_NOTE_SEARCH_PAGE_SIZE),
            )
            .await?
        };
        let searched_book_count = {
            let connection = self.open_connection()?;
            read_library_note_book_count(&connection)?
        };
        let search_output = reading_assistant_note_search_output(
            "library",
            None,
            None,
            searched_book_count,
            &plan,
            result,
            preferences.allow_raw_book_notes,
        );
        let query_label = if search_output.query_text.is_empty() {
            "近期笔记".to_string()
        } else {
            format!("“{}”", search_output.query_text)
        };
        let privacy_notice =
            note_search_privacy_notice(&search_output.mode, preferences.allow_raw_book_notes);
        let generated = ReadingAssistantGeneratedOutput {
            answer: if search_output.matched_item_count == 0 {
                format!(
                    "本机 {} 本有笔记的书中，没有找到与 {query_label} 匹配的本地笔记。",
                    search_output.searched_book_count
                )
            } else {
                format!(
                    "本机 {} 本有笔记的书中，找到 {} 条与 {query_label} 相关的笔记，当前展示 {} 条。",
                    search_output.searched_book_count,
                    search_output.matched_item_count,
                    search_output.included_item_count
                )
            },
            suggestions: vec![
                "只看我的想法".to_string(),
                "只看划线".to_string(),
                "换一个跨书主题继续找".to_string(),
            ],
            basis_notice: privacy_notice.to_string(),
            recommended_books: Vec::new(),
            action: Some(ReadingAssistantActionOutput::NoteSearch(search_output)),
        };

        let generated_at = current_unix_seconds();
        let assistant_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "assistant",
                "inputHash": input_hash,
                "createdAt": generated_at
            }),
        );
        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            upsert_reading_assistant_thread(
                &connection,
                thread_id,
                scope,
                entity_id,
                &reading_assistant_thread_title(message),
                &json!({
                    "sourceCount": 0,
                    "usedContext": [],
                    "actionIntent": reading_assistant_intent_as_str(
                        ReadingAssistantIntent::LibraryNoteSearchQuery
                    )
                }),
                &now,
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: user_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "user".to_string(),
                    content: message.to_string(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: None,
                    prompt_version: None,
                    input_hash: Some(input_hash.clone()),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: now,
                },
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: assistant_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "assistant".to_string(),
                    content: generated.answer.clone(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: Some(reading_assistant_message_output(&generated)),
                    prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                    input_hash: Some(input_hash),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: generated_at.clone(),
                },
            )?;
            touch_reading_assistant_thread(&connection, thread_id, &generated_at)?;
        }

        Ok(ReadingAssistantAnswer {
            thread_id: thread_id.to_string(),
            user_message_id,
            message_id: assistant_message_id,
            answer: generated.answer,
            suggestions: generated.suggestions,
            recommended_books: generated.recommended_books,
            action: generated.action,
            used_context: Vec::new(),
            generated_at,
            prompt_version: READING_ASSISTANT_PROMPT_VERSION.to_string(),
            provider_model: None,
            basis_notice: generated.basis_notice,
        })
    }

    fn answer_reading_assistant_book_catalog_query(
        &self,
        scope: &AssistantContextScope,
        entity_id: Option<&str>,
        thread_id: &str,
        message: &str,
        preferences: &ReadingAssistantPreferences,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let input_hash = stable_hash_json(&json!({
            "intent": "bookCatalogQuery",
            "message": message
        }))?;
        let now = current_unix_seconds();
        let user_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "user",
                "message": message,
                "inputHash": input_hash,
                "createdAt": now
            }),
        );

        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            upsert_reading_assistant_thread(
                &connection,
                thread_id,
                scope,
                entity_id,
                &reading_assistant_thread_title(message),
                &json!({
                    "sourceCount": 0,
                    "usedContext": [],
                    "actionIntent": "bookCatalogQuery"
                }),
                &now,
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: user_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "user".to_string(),
                    content: message.to_string(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: None,
                    prompt_version: None,
                    input_hash: None,
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: now.clone(),
                },
            )?;
        }

        let action = {
            let connection = self.open_connection()?;
            build_reading_assistant_book_catalog_output(&connection, message)?
        };
        let generated = ReadingAssistantGeneratedOutput {
            answer: reading_assistant_book_catalog_answer(&action),
            suggestions: if action.query_status == "found" {
                vec![
                    format!("帮我只看“{}”里已读完的书。", action.query_text),
                    format!("帮我查看“{}”相关书籍的本地笔记数量。", action.query_text),
                ]
            } else if action.query_status == "partial" {
                let refresh_hint = action
                    .diagnostics
                    .source_updated_at
                    .as_ref()
                    .and_then(|source| source.catalog.as_ref())
                    .is_some()
                    .then_some("请打开相关书籍详情页刷新阅读进度后再查。")
                    .unwrap_or("请先同步书架后再查。");
                vec![
                    refresh_hint.to_string(),
                    "请用《书名》或作者名重新查询。".to_string(),
                ]
            } else {
                vec![
                    "请先同步书架后再查。".to_string(),
                    "请用《书名》或作者名重新查询。".to_string(),
                ]
            },
            basis_notice:
                "基于本机书架、书籍详情和阅读进度查询；笔记数量仅来自本地笔记汇总，不调用 AI Provider。"
                    .to_string(),
            recommended_books: Vec::new(),
            action: Some(ReadingAssistantActionOutput::BookCatalog(action)),
        };
        let generated_at = current_unix_seconds();
        let assistant_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "assistant",
                "inputHash": input_hash,
                "createdAt": generated_at
            }),
        );
        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: assistant_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "assistant".to_string(),
                    content: generated.answer.clone(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: Some(reading_assistant_message_output(&generated)),
                    prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                    input_hash: Some(input_hash.clone()),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: generated_at.clone(),
                },
            )?;
            touch_reading_assistant_thread(&connection, thread_id, &generated_at)?;
        }

        Ok(ReadingAssistantAnswer {
            thread_id: thread_id.to_string(),
            user_message_id,
            message_id: assistant_message_id,
            answer: generated.answer,
            suggestions: generated.suggestions,
            recommended_books: generated.recommended_books,
            action: generated.action,
            used_context: Vec::new(),
            generated_at,
            prompt_version: READING_ASSISTANT_PROMPT_VERSION.to_string(),
            provider_model: None,
            basis_notice: generated.basis_notice,
        })
    }

    fn answer_reading_assistant_category_books_query(
        &self,
        scope: &AssistantContextScope,
        entity_id: Option<&str>,
        thread_id: &str,
        message: &str,
        preferences: &ReadingAssistantPreferences,
        prebuilt_action: Option<ReadingAssistantCategoryBooksOutput>,
        is_analysis_request: bool,
        personalized_context_disabled: bool,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let input_hash = stable_hash_json(&json!({
            "intent": if is_analysis_request {
                "categoryBooksAnalysis"
            } else {
                "categoryBooksQuery"
            },
            "message": message
        }))?;
        let now = current_unix_seconds();
        let user_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "user",
                "message": message,
                "inputHash": input_hash,
                "createdAt": now
            }),
        );

        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            upsert_reading_assistant_thread(
                &connection,
                thread_id,
                scope,
                entity_id,
                &reading_assistant_thread_title(message),
                &json!({
                    "sourceCount": 0,
                    "usedContext": [],
                    "actionIntent": if is_analysis_request {
                        "categoryBooksAnalysis"
                    } else {
                        "categoryBooksQuery"
                    }
                }),
                &now,
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: user_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "user".to_string(),
                    content: message.to_string(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: None,
                    prompt_version: None,
                    input_hash: None,
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: now.clone(),
                },
            )?;
        }

        let action = match prebuilt_action {
            Some(action) => action,
            None => {
                let connection = self.open_connection()?;
                build_reading_assistant_category_books_output(&connection, message)?
            }
        };
        let generated = ReadingAssistantGeneratedOutput {
            answer: if is_analysis_request {
                reading_assistant_category_books_analysis_unavailable_answer(
                    &action,
                    personalized_context_disabled,
                )
            } else {
                reading_assistant_category_books_answer(&action)
            },
            suggestions: if is_analysis_request {
                vec![
                    format!("列出我读过的{}类书籍。", action.category_label),
                    "同步书架和阅读统计后再分析。".to_string(),
                ]
            } else {
                vec![
                    format!("帮我只看{}里已读完的书。", action.category_label),
                    format!("帮我解释{}类阅读偏好。", action.category_label),
                ]
            },
            basis_notice:
                "基于本机缓存的阅读统计、书架、书籍详情和阅读进度聚合，不调用 AI Provider。"
                    .to_string(),
            recommended_books: Vec::new(),
            action: Some(ReadingAssistantActionOutput::CategoryBooks(action)),
        };

        let generated_at = current_unix_seconds();
        let assistant_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "assistant",
                "inputHash": input_hash,
                "createdAt": generated_at
            }),
        );
        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: assistant_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "assistant".to_string(),
                    content: generated.answer.clone(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: Some(reading_assistant_message_output(&generated)),
                    prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                    input_hash: Some(input_hash.clone()),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: generated_at.clone(),
                },
            )?;
            touch_reading_assistant_thread(&connection, thread_id, &generated_at)?;
        }

        Ok(ReadingAssistantAnswer {
            thread_id: thread_id.to_string(),
            user_message_id,
            message_id: assistant_message_id,
            answer: generated.answer,
            suggestions: generated.suggestions,
            recommended_books: generated.recommended_books,
            action: generated.action,
            used_context: Vec::new(),
            generated_at,
            prompt_version: READING_ASSISTANT_PROMPT_VERSION.to_string(),
            provider_model: None,
            basis_notice: generated.basis_notice,
        })
    }

    fn answer_reading_assistant_stats_aggregate(
        &self,
        scope: &AssistantContextScope,
        entity_id: Option<&str>,
        thread_id: &str,
        message: &str,
        preferences: &ReadingAssistantPreferences,
    ) -> Result<ReadingAssistantAnswer, AiServiceError> {
        let input_hash = stable_hash_json(&json!({
            "intent": "readingStatsAggregate",
            "message": message
        }))?;
        let now = current_unix_seconds();
        let user_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "user",
                "message": message,
                "inputHash": input_hash,
                "createdAt": now
            }),
        );

        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            upsert_reading_assistant_thread(
                &connection,
                thread_id,
                scope,
                entity_id,
                &reading_assistant_thread_title(message),
                &json!({
                    "sourceCount": 0,
                    "usedContext": [],
                    "actionIntent": "readingStatsAggregate"
                }),
                &now,
            )?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: user_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "user".to_string(),
                    content: message.to_string(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: None,
                    prompt_version: None,
                    input_hash: None,
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: now.clone(),
                },
            )?;
        }

        let action = {
            let connection = self.open_connection()?;
            build_reading_assistant_stats_aggregate_output(&connection)?
        };
        let generated = ReadingAssistantGeneratedOutput {
            answer: reading_assistant_stats_aggregate_answer(&action),
            suggestions: vec![
                "帮我按分类解释累计阅读偏好".to_string(),
                "帮我找出下一步最值得复盘的书".to_string(),
            ],
            basis_notice: "基于本机缓存的阅读统计、书架和本地候选状态聚合，不调用 AI Provider。"
                .to_string(),
            recommended_books: Vec::new(),
            action: Some(ReadingAssistantActionOutput::StatsAggregate(action)),
        };

        let generated_at = current_unix_seconds();
        let assistant_message_id = generate_reading_assistant_id(
            "msg",
            &json!({
                "threadId": thread_id,
                "role": "assistant",
                "inputHash": input_hash,
                "createdAt": generated_at
            }),
        );
        if preferences.save_conversation_history {
            let connection = self.open_connection()?;
            insert_reading_assistant_message(
                &connection,
                &ReadingAssistantMessageDraft {
                    id: assistant_message_id.clone(),
                    thread_id: thread_id.to_string(),
                    role: "assistant".to_string(),
                    content: generated.answer.clone(),
                    status: "answered".to_string(),
                    used_context: Vec::new(),
                    output: Some(reading_assistant_message_output(&generated)),
                    prompt_version: Some(READING_ASSISTANT_PROMPT_VERSION.to_string()),
                    input_hash: Some(input_hash),
                    provider_model: None,
                    error_code: None,
                    error_message: None,
                    created_at: generated_at.clone(),
                },
            )?;
            touch_reading_assistant_thread(&connection, thread_id, &generated_at)?;
        }

        Ok(ReadingAssistantAnswer {
            thread_id: thread_id.to_string(),
            user_message_id,
            message_id: assistant_message_id,
            answer: generated.answer,
            suggestions: generated.suggestions,
            recommended_books: generated.recommended_books,
            action: generated.action,
            used_context: Vec::new(),
            generated_at,
            prompt_version: READING_ASSISTANT_PROMPT_VERSION.to_string(),
            provider_model: None,
            basis_notice: generated.basis_notice,
        })
    }

    pub async fn summarize_book_notes(
        &self,
        book_id: String,
        regenerate: bool,
        update_from: Option<BookAiSummaryUpdateContext>,
    ) -> Result<BookAiSummaryResponse, AiServiceError> {
        let notes = NotesService::new(self.app.clone())
            .get_book_notes(book_id)
            .await
            .map_err(AiServiceError::from_source_notes)?;
        let update_context = if regenerate {
            self.book_summary_update_context(&notes.book_id, update_from)?
        } else {
            None
        };
        let summary_input = build_summary_input(&notes, update_context.as_ref())?;
        let input_hash = stable_hash_json(&summary_input.payload)?;
        let source_stats = summary_input.source_stats.clone();

        if notes.exportable_count == 0 {
            return Ok(empty_summary_response(
                &notes.book_id,
                &input_hash,
                source_stats,
            ));
        }

        if !regenerate {
            if let Some(cached) = self.get_cached_output(
                BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                notes.book_id.clone(),
                BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash.clone(),
            )? {
                return cached_summary_response(&notes.book_id, &input_hash, cached, None);
            }
        }

        let provider = self.settings_state()?.provider;
        let api_key = require_ai_credential_for_uncached_summary(self.read_api_key())?;
        let result = request_book_notes_summary(&api_key, &provider, &summary_input.payload).await;
        let generated_summary = match result {
            Ok(result) => normalize_summary_output(
                result.value,
                source_stats,
                current_unix_seconds(),
                BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                result.response_format,
            )?,
            Err(error) => {
                if let Some(cached) = self.latest_cached_output(
                    BOOK_NOTES_SUMMARY_FEATURE,
                    &notes.book_id,
                    BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                )? {
                    return cached_summary_response(
                        &notes.book_id,
                        &input_hash,
                        cached,
                        Some(error.user_message()),
                    );
                }

                return Err(error);
            }
        };

        let cached = self.upsert_cached_output(AiOutputUpsert {
            feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
            scope_id: notes.book_id.clone(),
            prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
            input_hash: input_hash.clone(),
            output: serde_json::to_value(&generated_summary).map_err(AiServiceError::storage)?,
            source_count: Some((notes.highlights.len() + notes.thoughts.len()) as i64),
            provider_model: Some(provider.model.clone()),
        })?;

        cached_summary_response(&notes.book_id, &input_hash, cached, None).map(|mut response| {
            response.source = BookAiSummarySource::Generated;
            response.provider_model = Some(provider.model);
            response
        })
    }

    fn book_summary_update_context(
        &self,
        book_id: &str,
        update_from: Option<BookAiSummaryUpdateContext>,
    ) -> Result<Option<BookSummaryUpdateContext>, AiServiceError> {
        let connection = self.open_connection()?;
        resolve_book_summary_update_context(&connection, book_id, update_from)
    }

    pub fn get_latest_book_notes_summary(
        &self,
        book_id: String,
    ) -> Result<Option<BookAiSummaryResponse>, AiServiceError> {
        let connection = self.open_connection()?;

        // M2 formal assets are immutable snapshots. Read them before touching the
        // current note source so a completed review remains available after the
        // source notes change or are removed.
        if let Some(cached) = read_preferred_book_notes_summary_output(&connection, &book_id)? {
            let input_hash = cached.input_hash.clone();
            return cached_summary_response(&book_id, &input_hash, cached, None).map(Some);
        }

        let notes = read_local_book_notes(&connection, &book_id)?;
        let summary_input = build_summary_input(&notes, None)?;
        let input_hash = stable_hash_json(&summary_input.payload)?;

        if notes.exportable_count == 0 {
            return Ok(None);
        }

        if let Some(cached) = self.get_cached_output(
            BOOK_NOTES_SUMMARY_FEATURE.to_string(),
            notes.book_id.clone(),
            BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
            input_hash.clone(),
        )? {
            return cached_summary_response(&notes.book_id, &input_hash, cached, None).map(Some);
        }

        if let Some(cached) = self.latest_cached_output(
            BOOK_NOTES_SUMMARY_FEATURE,
            &notes.book_id,
            BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        )? {
            return cached_summary_response(
                &notes.book_id,
                &input_hash,
                cached,
                Some("当前笔记较上次复盘已有变化，已先展示本书最近一次缓存；如需更新，请点击重新生成。".to_string()),
            )
            .map(Some);
        }

        Ok(None)
    }

    pub fn get_book_notes_summary_for_kind(
        &self,
        book_id: String,
        review_kind: &str,
    ) -> Result<Option<BookAiSummaryResponse>, AiServiceError> {
        let prompt_version = match review_kind {
            "quick" => BOOK_NOTES_SUMMARY_PROMPT_VERSION,
            "full" => BOOK_NOTES_SUMMARY_FULL_PROMPT_VERSION,
            _ => {
                return Err(AiServiceError::InvalidProviderOutput(
                    "未知的书籍复盘类型。".to_string(),
                ))
            }
        };
        let connection = self.open_connection()?;
        if review_kind == "full" {
            let Some(cached) = read_latest_ai_output(
                &connection,
                BOOK_NOTES_SUMMARY_FEATURE,
                &book_id,
                prompt_version,
            )?
            else {
                return Ok(None);
            };

            let input_hash = cached.input_hash.clone();
            return cached_summary_response(&book_id, &input_hash, cached, None).map(Some);
        }

        let notes = read_local_book_notes(&connection, &book_id)?;
        let summary_input = build_summary_input(&notes, None)?;
        let input_hash = stable_hash_json(&summary_input.payload)?;
        if notes.exportable_count == 0 {
            return Ok(None);
        }

        if let Some(cached) = self.get_cached_output(
            BOOK_NOTES_SUMMARY_FEATURE.to_string(),
            notes.book_id.clone(),
            prompt_version.to_string(),
            input_hash.clone(),
        )? {
            return cached_summary_response(&notes.book_id, &input_hash, cached, None).map(Some);
        }

        let Some(cached) =
            self.latest_cached_output(BOOK_NOTES_SUMMARY_FEATURE, &notes.book_id, prompt_version)?
        else {
            return Ok(None);
        };

        cached_summary_response(
            &notes.book_id,
            &input_hash,
            cached,
            Some(
                "当前笔记较上次快速复盘已有变化，已先展示最近一次缓存；如需更新，请点击重新生成。"
                    .to_string(),
            ),
        )
        .map(Some)
    }

    pub fn list_book_notes_summaries(&self) -> Result<Vec<BookAiSummaryListItem>, AiServiceError> {
        let connection = self.open_connection()?;
        read_book_summary_list(&connection)
    }

    pub fn list_ai_asset_summaries(&self) -> Result<Vec<AiAssetSummary>, AiServiceError> {
        let connection = self.open_connection()?;
        read_ai_asset_summaries(&connection)
    }

    pub fn get_ai_asset_detail(
        &self,
        book_id: String,
    ) -> Result<Option<AiAssetDetail>, AiServiceError> {
        let connection = self.open_connection()?;
        read_ai_asset_detail(&connection, &book_id)
    }

    pub fn get_ai_asset_version_detail(
        &self,
        feature: String,
        scope_id: String,
        input_hash: String,
    ) -> Result<Option<AiAssetVersionDetail>, AiServiceError> {
        let connection = self.open_connection()?;
        read_ai_asset_version_detail(&connection, &feature, &scope_id, &input_hash)
    }

    pub fn get_ai_asset_version_history(
        &self,
        feature: String,
        scope_id: String,
    ) -> Result<Vec<AiAssetVersionSummary>, AiServiceError> {
        let connection = self.open_connection()?;
        read_ai_asset_version_history(&connection, &feature, &scope_id)
    }

    pub fn get_ai_review_feedback(
        &self,
        feature: String,
        scope_id: String,
        input_hash: String,
    ) -> Result<AiReviewFeedbackState, AiServiceError> {
        let connection = self.open_connection()?;
        read_ai_review_feedback(&connection, &feature, &scope_id, &input_hash)
    }

    pub fn save_ai_review_feedback(
        &self,
        feature: String,
        scope_id: String,
        input_hash: String,
        feedback: AiReviewFeedbackState,
    ) -> Result<AiReviewFeedbackState, AiServiceError> {
        let mut connection = self.open_connection()?;
        save_ai_review_feedback(&mut connection, &feature, &scope_id, &input_hash, feedback)
    }

    pub fn export_book_notes_summary_markdown(
        &self,
        book_id: String,
        review_feedback: Option<AiReviewFeedbackExport>,
    ) -> Result<ExportAiMarkdownResponse, AiServiceError> {
        let (prepared, _response) =
            self.prepare_book_notes_summary_export(book_id, review_feedback, None, None)?;

        self.write_ai_markdown_export(
            &prepared.file_stem,
            &prepared.exported_at,
            prepared.markdown,
        )
    }

    pub async fn export_book_notes_summary_targets(
        &self,
        book_id: String,
        review_feedback: Option<AiReviewFeedbackExport>,
        request: MultiTargetExportRequest,
        review_kind: Option<String>,
        input_hash: Option<String>,
    ) -> Result<MultiTargetExportResponse, AiServiceError> {
        request
            .validate()
            .map_err(AiServiceError::InvalidProviderOutput)?;
        let (prepared, response) = self.prepare_book_notes_summary_export(
            book_id,
            review_feedback,
            review_kind.as_deref(),
            input_hash.as_deref(),
        )?;
        let summary = &response.summary;
        let quotes = summary
            .representative_quotes
            .iter()
            .map(|quote| ReviewQuoteBlocksInput {
                quote: &quote.quote,
                reason: &quote.reason,
                chapter: quote.chapter.as_deref(),
                note_type: &quote.note_type,
            })
            .collect::<Vec<_>>();
        let review_blocks = build_book_review_blocks(&BookReviewBlocksInput {
            author: prepared.document.author.as_deref(),
            overview: &summary.overview,
            theme_tags: &summary.theme_tags,
            key_ideas: &summary.key_ideas,
            my_focus: &summary.my_focus,
            action_items: &summary.action_items,
            action_feedback: prepared
                .review_feedback
                .as_ref()
                .map(|feedback| &feedback.action_items),
            reflection_questions: &summary.reflection_questions,
            reflection_feedback: prepared
                .review_feedback
                .as_ref()
                .map(|feedback| &feedback.reflection_questions),
            quotes,
            basis_notice: &summary.basis_notice,
            error_message: response.error_message.as_deref(),
            generated_at: &summary.generated_at,
            exported_at: &prepared.exported_at,
            provider_model: response.provider_model.as_deref(),
            prompt_version: &summary.prompt_version,
            highlight_count: summary.source_stats.highlight_count,
            included_highlight_count: summary.source_stats.included_highlight_count,
            thought_count: summary.source_stats.thought_count,
            included_thought_count: summary.source_stats.included_thought_count,
        });
        let results = export_document_targets_with_notion_blocks(
            &self.app,
            &prepared.document,
            &prepared.markdown,
            &prepared.file_stem,
            &request,
            Some(&review_blocks),
        )
        .await;

        Ok(MultiTargetExportResponse {
            export_id: format!(
                "book-review-{}-{}",
                prepared.document.source_id, prepared.exported_at
            ),
            source_kind: prepared.document.source_kind,
            source_id: prepared.document.source_id,
            exported_at: prepared.exported_at,
            results,
        })
    }

    fn prepare_book_notes_summary_export(
        &self,
        book_id: String,
        review_feedback: Option<AiReviewFeedbackExport>,
        review_kind: Option<&str>,
        input_hash: Option<&str>,
    ) -> Result<(PreparedExportDocument, BookAiSummaryResponse), AiServiceError> {
        let response = match (review_kind, input_hash) {
            (Some(kind), Some(input_hash)) => {
                let prompt_version = match kind {
                    "quick" => BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                    "full" => BOOK_NOTES_SUMMARY_FULL_PROMPT_VERSION,
                    _ => {
                        return Err(AiServiceError::InvalidProviderOutput(
                            "未知的书籍复盘类型。".to_string(),
                        ))
                    }
                };
                let cached = self.get_cached_output(
                    BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                    book_id.clone(),
                    prompt_version.to_string(),
                    input_hash.to_string(),
                )?;
                let exact_response = cached
                    .map(|cached| cached_summary_response(&book_id, input_hash, cached, None))
                    .transpose()?;
                if exact_response.is_some() {
                    exact_response
                } else if kind == "quick" {
                    self.get_book_notes_summary_for_kind(book_id.clone(), kind)?
                } else {
                    None
                }
            }
            (Some(kind), None) => self.get_book_notes_summary_for_kind(book_id.clone(), kind)?,
            (None, _) => self.get_latest_book_notes_summary(book_id.clone())?,
        }
        .ok_or_else(|| {
            AiServiceError::InvalidProviderOutput(
                "当前书还没有可导出的 AI 总结缓存，请先生成或读取缓存。".to_string(),
            )
        })?;
        let notes = read_local_book_notes(&self.open_connection()?, &book_id)?;
        let title = notes
            .book
            .as_ref()
            .map(|book| book.title.as_str())
            .unwrap_or(notes.book_id.as_str());
        let author = notes.book.as_ref().and_then(|book| book.author.as_deref());
        let exported_at = current_unix_seconds();
        let stored_feedback = read_ai_review_feedback(
            &self.open_connection()?,
            "book-review",
            &notes.book_id,
            &response.input_hash,
        )?;
        let merged_feedback = match review_feedback {
            Some(feedback) => merge_ai_review_feedback(stored_feedback, feedback),
            None => stored_feedback,
        };
        let markdown = serialize_book_ai_summary_markdown(
            &notes.book_id,
            title,
            author,
            &response,
            &exported_at,
            Some(&merged_feedback),
        );
        let file_stem = format!("{}-ai-summary", sanitize_file_stem(title, &notes.book_id));
        let cover = notes
            .book
            .as_ref()
            .and_then(|book| book.cover.as_ref())
            .map(|url| ExportAsset {
                kind: ExportAssetKind::Cover,
                remote_url: Some(url.clone()),
                local_path: None,
                file_name: None,
                mime_type: None,
            });
        let mut document = ExportDocument {
            source_kind: ExportSourceKind::BookReview,
            source_id: notes.book_id.clone(),
            title: format!("{title} AI 复盘"),
            author: notes.book.as_ref().and_then(|book| book.author.clone()),
            cover,
            front_matter: vec![
                ExportMetaField {
                    key: "bookId".to_string(),
                    value: notes.book_id.clone(),
                },
                ExportMetaField {
                    key: "promptVersion".to_string(),
                    value: response.prompt_version.clone(),
                },
                ExportMetaField {
                    key: "inputHash".to_string(),
                    value: response.input_hash.clone(),
                },
                ExportMetaField {
                    key: "tagList".to_string(),
                    value: response.summary.theme_tags.join(","),
                },
                ExportMetaField {
                    key: "actionCount".to_string(),
                    value: response.summary.action_items.len().to_string(),
                },
            ],
            sections: Vec::new(),
            exported_at: exported_at.clone(),
            basis_notice: Some(response.summary.basis_notice.clone()),
        };
        append_reading_stage_front_matter(
            &mut document.front_matter,
            response.summary.reading_stage.as_ref(),
        );

        Ok((
            PreparedExportDocument {
                document,
                markdown,
                file_stem,
                exported_at,
                review_feedback: Some(merged_feedback),
            },
            response,
        ))
    }

    pub async fn export_book_notes_summaries_targets(
        &self,
        request: BookNotesSummariesTargetExportRequest,
    ) -> Result<BookNotesSummariesTargetExportResponse, AiServiceError> {
        if request.items.is_empty() {
            return Err(AiServiceError::InvalidProviderOutput(
                "至少选择一本书籍复盘。".to_string(),
            ));
        }
        for selection in &request.items {
            MultiTargetExportRequest {
                targets: selection.targets.clone(),
                obsidian: request.obsidian.clone(),
                notion: request.notion.clone(),
                ima: None,
            }
            .validate()
            .map_err(AiServiceError::InvalidProviderOutput)?;
        }

        let connection = self.open_connection()?;
        let requested_book_ids = request
            .items
            .iter()
            .map(|item| item.book_id.trim().to_string())
            .filter(|book_id| !book_id.is_empty())
            .collect::<Vec<_>>();
        if requested_book_ids.len() != request.items.len() {
            return Err(AiServiceError::InvalidProviderOutput(
                "书籍 ID 不能为空。".to_string(),
            ));
        }
        if requested_book_ids.iter().collect::<HashSet<_>>().len() != requested_book_ids.len() {
            return Err(AiServiceError::InvalidProviderOutput(
                "同一本书不能在一次批量导出请求中重复出现。".to_string(),
            ));
        }
        let export_items = read_book_summary_export_items(&connection, Some(&requested_book_ids))?;
        let export_items_by_id = export_items
            .into_iter()
            .map(|item| (item.book_id.clone(), item))
            .collect::<HashMap<_, _>>();
        let exported_at = current_unix_seconds();
        let export_id = format!("wxreadmaster-book-reviews-{exported_at}");
        let has_markdown = request.items.iter().any(|item| {
            item.targets
                .iter()
                .any(|target| *target == ExternalExportTarget::Markdown)
        });
        let markdown_dir = if has_markdown {
            db::active_export_dir(&self.app)
                .map(|dir| dir.join(&export_id))
                .map_err(|error| error.to_string())
                .and_then(|dir| {
                    fs::create_dir_all(&dir)
                        .map(|_| dir)
                        .map_err(|error| error.to_string())
                })
        } else {
            Err("未选择 Markdown。".to_string())
        };
        let markdown_options = BookAiSummaryMarkdownOptions::from(request.options.clone());
        let mut indexed_items = Vec::new();
        let mut response_items = Vec::with_capacity(request.items.len());

        for selection in &request.items {
            let Some(item) = export_items_by_id.get(&selection.book_id) else {
                response_items.push(BookNotesSummariesTargetExportItemResult {
                    book_id: selection.book_id.clone(),
                    title: selection.book_id.clone(),
                    author: None,
                    results: selection
                        .targets
                        .iter()
                        .copied()
                        .map(|target| {
                            book_review_target_failure(
                                target,
                                "book_review_cache_missing",
                                "当前书没有可导出的复盘缓存。",
                                None,
                            )
                        })
                        .collect(),
                });
                continue;
            };

            let prepared = self.prepare_book_summary_export_item(
                &connection,
                item,
                markdown_options,
                &exported_at,
            );
            let (prepared, response) = match prepared {
                Ok(value) => value,
                Err(error) => {
                    response_items.push(BookNotesSummariesTargetExportItemResult {
                        book_id: item.book_id.clone(),
                        title: item.title.clone(),
                        author: item.author.clone(),
                        results: selection
                            .targets
                            .iter()
                            .copied()
                            .map(|target| {
                                book_review_target_failure(
                                    target,
                                    error.code(),
                                    &error.user_message(),
                                    None,
                                )
                            })
                            .collect(),
                    });
                    continue;
                }
            };

            let quotes = if request.options.include_representative_quotes {
                response
                    .summary
                    .representative_quotes
                    .iter()
                    .map(|quote| ReviewQuoteBlocksInput {
                        quote: &quote.quote,
                        reason: &quote.reason,
                        chapter: quote.chapter.as_deref(),
                        note_type: &quote.note_type,
                    })
                    .collect::<Vec<_>>()
            } else {
                Vec::new()
            };
            let review_blocks = build_book_review_blocks(&BookReviewBlocksInput {
                author: prepared.document.author.as_deref(),
                overview: &response.summary.overview,
                theme_tags: &response.summary.theme_tags,
                key_ideas: &response.summary.key_ideas,
                my_focus: &response.summary.my_focus,
                action_items: &response.summary.action_items,
                action_feedback: request
                    .options
                    .include_action_feedback
                    .then(|| prepared.review_feedback.as_ref())
                    .flatten()
                    .map(|feedback| &feedback.action_items),
                reflection_questions: &response.summary.reflection_questions,
                reflection_feedback: request
                    .options
                    .include_reflection_feedback
                    .then(|| prepared.review_feedback.as_ref())
                    .flatten()
                    .map(|feedback| &feedback.reflection_questions),
                quotes,
                basis_notice: &response.summary.basis_notice,
                error_message: response.error_message.as_deref(),
                generated_at: &response.summary.generated_at,
                exported_at: &prepared.exported_at,
                provider_model: response.provider_model.as_deref(),
                prompt_version: &response.summary.prompt_version,
                highlight_count: response.summary.source_stats.highlight_count,
                included_highlight_count: response.summary.source_stats.included_highlight_count,
                thought_count: response.summary.source_stats.thought_count,
                included_thought_count: response.summary.source_stats.included_thought_count,
            });

            let external_targets = selection
                .targets
                .iter()
                .copied()
                .filter(|target| *target != ExternalExportTarget::Markdown)
                .collect::<Vec<_>>();
            let external_results = if external_targets.is_empty() {
                Vec::new()
            } else {
                export_document_targets_with_context(
                    &self.app,
                    &prepared.document,
                    &prepared.markdown,
                    &prepared.file_stem,
                    &MultiTargetExportRequest {
                        targets: external_targets,
                        obsidian: request.obsidian.clone(),
                        notion: request.notion.clone(),
                        ima: None,
                    },
                    Some(&review_blocks),
                    selection.known_obsidian_path.as_deref(),
                )
                .await
            };

            let mut results = Vec::with_capacity(selection.targets.len());
            for target in &selection.targets {
                if *target == ExternalExportTarget::Markdown {
                    let result = match &markdown_dir {
                        Ok(export_dir) => {
                            let file_name = format!(
                                "{}-ai-summary-{exported_at}.md",
                                sanitize_file_stem(&item.title, &item.book_id)
                            );
                            match fs::write(export_dir.join(&file_name), &prepared.markdown) {
                                Ok(()) => {
                                    indexed_items.push((file_name.clone(), item.clone()));
                                    ExportTargetResult {
                                        target: ExternalExportTarget::Markdown,
                                        status: ExportTargetStatus::Succeeded,
                                        title: Some(prepared.document.title.clone()),
                                        path: Some(
                                            export_dir
                                                .join(&file_name)
                                                .to_string_lossy()
                                                .to_string(),
                                        ),
                                        url: None,
                                        page_id: None,
                                        operation_id: None,
                                        operation_stage: None,
                                        resource_id: None,
                                        file_count: Some(1),
                                        warning: None,
                                        error: None,
                                    }
                                }
                                Err(error) => book_review_target_failure(
                                    ExternalExportTarget::Markdown,
                                    "markdown_write_failed",
                                    "Markdown 文件写入失败。",
                                    Some(error.to_string()),
                                ),
                            }
                        }
                        Err(error) => book_review_target_failure(
                            ExternalExportTarget::Markdown,
                            "markdown_directory_unavailable",
                            "Markdown 导出目录不可用。",
                            Some(error.clone()),
                        ),
                    };
                    results.push(result);
                } else if let Some(result) = external_results
                    .iter()
                    .find(|result| result.target == *target)
                {
                    results.push(result.clone());
                }
            }
            response_items.push(BookNotesSummariesTargetExportItemResult {
                book_id: item.book_id.clone(),
                title: item.title.clone(),
                author: item.author.clone(),
                results,
            });
        }

        let markdown_batch = if has_markdown {
            match markdown_dir {
                Ok(export_dir) => {
                    let (index_path, warning) = if indexed_items.is_empty() {
                        (
                            None,
                            Some("没有成功的 Markdown 文件，未生成复盘索引。".to_string()),
                        )
                    } else {
                        let index_markdown = serialize_book_summary_export_index(
                            &export_id,
                            &exported_at,
                            &indexed_items,
                        );
                        let path = export_dir.join("index.md");
                        match fs::write(&path, index_markdown) {
                            Ok(()) => (Some(path.to_string_lossy().to_string()), None),
                            Err(error) => (
                                None,
                                Some(format!("Markdown 文件已导出，但索引写入失败：{error}")),
                            ),
                        }
                    };
                    Some(BookReviewMarkdownBatchResult {
                        path: export_dir.to_string_lossy().to_string(),
                        index_path,
                        warning,
                    })
                }
                Err(_) => None,
            }
        } else {
            None
        };

        Ok(BookNotesSummariesTargetExportResponse {
            export_id,
            exported_at,
            markdown_batch,
            items: response_items,
        })
    }

    fn prepare_book_summary_export_item(
        &self,
        connection: &rusqlite::Connection,
        item: &BookSummaryExportItem,
        markdown_options: BookAiSummaryMarkdownOptions,
        exported_at: &str,
    ) -> Result<(PreparedExportDocument, BookAiSummaryResponse), AiServiceError> {
        let response = BookAiSummaryResponse {
            book_id: item.book_id.clone(),
            prompt_version: item.prompt_version.clone(),
            input_hash: item.input_hash.clone(),
            provider_model: item.provider_model.clone(),
            source: BookAiSummarySource::Cache,
            summary: item.summary.clone(),
            cached_updated_at: Some(item.cached_updated_at.clone()),
            error_message: None,
        };
        let review_feedback =
            read_ai_review_feedback(connection, "book-review", &item.book_id, &item.input_hash)?;
        let markdown = serialize_book_ai_summary_markdown_with_options(
            &item.book_id,
            &item.title,
            item.author.as_deref(),
            &response,
            exported_at,
            Some(&review_feedback),
            markdown_options,
        );
        let mut document = ExportDocument {
            source_kind: ExportSourceKind::BookReview,
            source_id: item.book_id.clone(),
            title: format!("{} AI 复盘", item.title),
            author: item.author.clone(),
            cover: None,
            front_matter: vec![
                ExportMetaField {
                    key: "bookId".to_string(),
                    value: item.book_id.clone(),
                },
                ExportMetaField {
                    key: "promptVersion".to_string(),
                    value: item.prompt_version.clone(),
                },
                ExportMetaField {
                    key: "inputHash".to_string(),
                    value: item.input_hash.clone(),
                },
                ExportMetaField {
                    key: "tagList".to_string(),
                    value: item.summary.theme_tags.join(","),
                },
                ExportMetaField {
                    key: "actionCount".to_string(),
                    value: item.summary.action_items.len().to_string(),
                },
            ],
            sections: Vec::new(),
            exported_at: exported_at.to_string(),
            basis_notice: Some(item.summary.basis_notice.clone()),
        };
        append_reading_stage_front_matter(
            &mut document.front_matter,
            item.summary.reading_stage.as_ref(),
        );
        Ok((
            PreparedExportDocument {
                document,
                markdown,
                file_stem: format!(
                    "{}-ai-summary",
                    sanitize_file_stem(&item.title, &item.book_id)
                ),
                exported_at: exported_at.to_string(),
                review_feedback: Some(review_feedback),
            },
            response,
        ))
    }

    pub fn export_book_notes_summaries_markdown(
        &self,
        book_ids: Option<Vec<String>>,
        options: Option<BookNotesSummariesExportOptions>,
    ) -> Result<ExportAiBulkMarkdownResponse, AiServiceError> {
        let connection = self.open_connection()?;
        let normalized_book_ids = normalize_optional_book_ids(book_ids);
        let export_items =
            read_book_summary_export_items(&connection, normalized_book_ids.as_deref())?;
        let markdown_options = BookAiSummaryMarkdownOptions::from(options.unwrap_or_default());

        if export_items.is_empty() {
            return Err(AiServiceError::InvalidProviderOutput(
                "没有可导出的书籍复盘缓存。请先在书籍复盘页生成至少一本复盘。".to_string(),
            ));
        }

        let exported_at = current_unix_seconds();
        let export_id = format!("wxreadmaster-book-reviews-{exported_at}");
        let export_dir = db::active_export_dir(&self.app)
            .map_err(AiServiceError::storage)?
            .join(&export_id);
        fs::create_dir_all(&export_dir).map_err(AiServiceError::storage)?;

        let mut files = Vec::with_capacity(export_items.len() + 1);
        let mut indexed_items = Vec::with_capacity(export_items.len());

        for item in export_items {
            let response = BookAiSummaryResponse {
                book_id: item.book_id.clone(),
                prompt_version: item.prompt_version.clone(),
                input_hash: item.input_hash.clone(),
                provider_model: item.provider_model.clone(),
                source: BookAiSummarySource::Cache,
                summary: item.summary.clone(),
                cached_updated_at: Some(item.cached_updated_at.clone()),
                error_message: None,
            };
            let review_feedback = read_ai_review_feedback(
                &connection,
                "book-review",
                &item.book_id,
                &item.input_hash,
            )?;
            let file_name = format!(
                "{}-ai-summary-{exported_at}.md",
                sanitize_file_stem(&item.title, &item.book_id)
            );
            let markdown = serialize_book_ai_summary_markdown_with_options(
                &item.book_id,
                &item.title,
                item.author.as_deref(),
                &response,
                &exported_at,
                Some(&review_feedback),
                markdown_options,
            );
            fs::write(export_dir.join(&file_name), markdown).map_err(AiServiceError::storage)?;
            files.push(file_name.clone());
            indexed_items.push((file_name, item));
        }

        let index_markdown =
            serialize_book_summary_export_index(&export_id, &exported_at, &indexed_items);
        fs::write(export_dir.join("index.md"), index_markdown).map_err(AiServiceError::storage)?;
        files.push("index.md".to_string());

        Ok(ExportAiBulkMarkdownResponse {
            export_id,
            path: export_dir.to_string_lossy().to_string(),
            exported_at,
            files,
            item_count: indexed_items.len(),
        })
    }

    pub async fn summarize_reading_stats(
        &self,
        mode: Option<String>,
        base_time: Option<i64>,
        regenerate: bool,
    ) -> Result<ReadingStatsAiReviewResponse, AiServiceError> {
        let stats_response = StatsService::new(self.app.clone())
            .get_reading_stats(mode, base_time)
            .await
            .map_err(AiServiceError::from_source_stats)?;
        let review_input = build_reading_stats_review_input(&stats_response.stats)?;
        let input_hash = stable_hash_json(&review_input.payload)?;
        let scope_id = reading_stats_scope_id(&stats_response.stats);
        let source_stats = review_input.source_stats.clone();

        if is_empty_reading_stats(&stats_response.stats) {
            return Ok(empty_reading_stats_review_response(
                &stats_response.stats,
                &input_hash,
                source_stats,
            ));
        }

        if !regenerate {
            if let Some(cached) = self.get_cached_output(
                READING_STATS_REVIEW_FEATURE.to_string(),
                scope_id.clone(),
                READING_STATS_REVIEW_PROMPT_VERSION.to_string(),
                input_hash.clone(),
            )? {
                return cached_reading_stats_review_response(
                    &stats_response.stats,
                    &input_hash,
                    cached,
                    None,
                );
            }

            if let Some(cached) = self.latest_cached_output(
                READING_STATS_REVIEW_FEATURE,
                &scope_id,
                READING_STATS_REVIEW_PROMPT_VERSION,
            )? {
                return cached_reading_stats_review_response(
                    &stats_response.stats,
                    &input_hash,
                    cached,
                    Some("当前统计数据较上次复盘有变化，已先展示同周期最近一次缓存；如需更新，请点击重新生成。".to_string()),
                );
            }
        }

        let provider = self.settings_state()?.provider;
        let api_key = self.read_api_key()?;
        let result = request_ai_json_with_schema_fallback(
            &api_key,
            &provider,
            reading_stats_review_system_prompt(),
            &review_input.payload,
            "reading_stats_review_response",
            reading_stats_review_json_schema(),
        )
        .await;
        let generated_review = match result {
            Ok(result) => normalize_reading_stats_review_output(
                result.value,
                source_stats,
                current_unix_seconds(),
                READING_STATS_REVIEW_PROMPT_VERSION,
                result.response_format,
            )?,
            Err(error) => {
                if let Some(cached) = self.latest_cached_output(
                    READING_STATS_REVIEW_FEATURE,
                    &scope_id,
                    READING_STATS_REVIEW_PROMPT_VERSION,
                )? {
                    return cached_reading_stats_review_response(
                        &stats_response.stats,
                        &input_hash,
                        cached,
                        Some(error.user_message()),
                    );
                }

                return Err(error);
            }
        };

        let cached = self.upsert_cached_output(AiOutputUpsert {
            feature: READING_STATS_REVIEW_FEATURE.to_string(),
            scope_id,
            prompt_version: READING_STATS_REVIEW_PROMPT_VERSION.to_string(),
            input_hash: input_hash.clone(),
            output: serde_json::to_value(&generated_review).map_err(AiServiceError::storage)?,
            source_count: Some(reading_stats_source_count(&stats_response.stats)),
            provider_model: Some(provider.model.clone()),
        })?;

        cached_reading_stats_review_response(&stats_response.stats, &input_hash, cached, None).map(
            |mut response| {
                response.source = BookAiSummarySource::Generated;
                response.provider_model = Some(provider.model);
                response
            },
        )
    }

    pub async fn get_latest_reading_stats_review(
        &self,
        mode: Option<String>,
        base_time: Option<i64>,
    ) -> Result<Option<ReadingStatsAiReviewResponse>, AiServiceError> {
        let stats_response = StatsService::new(self.app.clone())
            .get_reading_stats(mode, base_time)
            .await
            .map_err(AiServiceError::from_source_stats)?;
        let review_input = build_reading_stats_review_input(&stats_response.stats)?;
        let input_hash = stable_hash_json(&review_input.payload)?;
        let scope_id = reading_stats_scope_id(&stats_response.stats);

        if is_empty_reading_stats(&stats_response.stats) {
            return Ok(None);
        }

        if let Some(cached) = self.get_cached_output(
            READING_STATS_REVIEW_FEATURE.to_string(),
            scope_id.clone(),
            READING_STATS_REVIEW_PROMPT_VERSION.to_string(),
            input_hash.clone(),
        )? {
            return cached_reading_stats_review_response(
                &stats_response.stats,
                &input_hash,
                cached,
                None,
            )
            .map(Some);
        }

        if let Some(cached) = self.latest_cached_output(
            READING_STATS_REVIEW_FEATURE,
            &scope_id,
            READING_STATS_REVIEW_PROMPT_VERSION,
        )? {
            return cached_reading_stats_review_response(
                &stats_response.stats,
                &input_hash,
                cached,
                Some("当前统计数据较上次复盘有变化，已先展示同周期最近一次缓存；如需更新，请点击重新生成。".to_string()),
            )
            .map(Some);
        }

        Ok(None)
    }

    pub async fn export_reading_stats_review_markdown(
        &self,
        mode: Option<String>,
        base_time: Option<i64>,
    ) -> Result<ExportAiMarkdownResponse, AiServiceError> {
        let (prepared, _response, _persona) = self
            .prepare_reading_stats_review_export(mode, base_time)
            .await?;

        self.write_ai_markdown_export(
            &prepared.file_stem,
            &prepared.exported_at,
            prepared.markdown,
        )
    }

    pub async fn export_reading_stats_review_targets(
        &self,
        mode: Option<String>,
        base_time: Option<i64>,
        request: MultiTargetExportRequest,
    ) -> Result<MultiTargetExportResponse, AiServiceError> {
        request
            .validate()
            .map_err(AiServiceError::InvalidProviderOutput)?;
        let (prepared, response, persona) = self
            .prepare_reading_stats_review_export(mode, base_time)
            .await?;
        let review_blocks =
            build_reading_stats_review_blocks(&response, Some(&persona), &prepared.exported_at);
        let results = export_document_targets_with_notion_blocks(
            &self.app,
            &prepared.document,
            &prepared.markdown,
            &prepared.file_stem,
            &request,
            Some(&review_blocks),
        )
        .await;

        Ok(MultiTargetExportResponse {
            export_id: format!(
                "reading-stats-review-{}-{}",
                prepared.document.source_id, prepared.exported_at
            ),
            source_kind: prepared.document.source_kind,
            source_id: prepared.document.source_id,
            exported_at: prepared.exported_at,
            results,
        })
    }

    async fn prepare_reading_stats_review_export(
        &self,
        mode: Option<String>,
        base_time: Option<i64>,
    ) -> Result<
        (
            PreparedExportDocument,
            ReadingStatsAiReviewResponse,
            ReadingPersona,
        ),
        AiServiceError,
    > {
        let response = self
            .get_latest_reading_stats_review(mode, base_time)
            .await?
            .ok_or_else(|| {
                AiServiceError::InvalidProviderOutput(
                    "当前周期还没有可导出的 AI 复盘缓存，请先生成或读取缓存。".to_string(),
                )
            })?;
        let stats_response = StatsService::new(self.app.clone())
            .get_reading_stats(Some(response.mode.clone()), Some(response.base_time))
            .await
            .map_err(AiServiceError::from_source_stats)?;
        let resolved_persona = resolve_reading_persona(
            &stats_response.stats,
            response.review.reading_persona.as_ref(),
        );
        let exported_at = current_unix_seconds();
        let markdown = serialize_reading_stats_review_markdown(
            &response,
            Some(&resolved_persona),
            &exported_at,
        );
        let period_label = match response.mode.as_str() {
            "weekly" => "weekly-reading-review",
            "annually" => "annual-reading-review",
            "overall" => "overall-reading-review",
            _ => "monthly-reading-review",
        };
        let title =
            crate::export::markdown::reading_review_title(&response.mode, response.base_time);
        let document = ExportDocument {
            source_kind: ExportSourceKind::ReadingStatsReview,
            source_id: format!("{}-{}", response.mode, response.base_time),
            title,
            author: None,
            cover: None,
            front_matter: vec![
                ExportMetaField {
                    key: "mode".to_string(),
                    value: response.mode.clone(),
                },
                ExportMetaField {
                    key: "baseTime".to_string(),
                    value: response.base_time.to_string(),
                },
                ExportMetaField {
                    key: "promptVersion".to_string(),
                    value: response.prompt_version.clone(),
                },
                ExportMetaField {
                    key: "inputHash".to_string(),
                    value: response.input_hash.clone(),
                },
                ExportMetaField {
                    key: "period".to_string(),
                    value: response.mode.clone(),
                },
                ExportMetaField {
                    key: "actionCount".to_string(),
                    value: response.review.next_actions.len().to_string(),
                },
            ],
            sections: Vec::new(),
            exported_at: exported_at.clone(),
            basis_notice: Some(response.review.basis_notice.clone()),
        };

        Ok((
            PreparedExportDocument {
                document,
                markdown,
                file_stem: period_label.to_string(),
                exported_at,
                review_feedback: None,
            },
            response,
            resolved_persona,
        ))
    }

    pub async fn summarize_reading_route(
        &self,
        request: ReadingRouteRequest,
        regenerate: bool,
        update_from: Option<ReadingRouteUpdateContext>,
    ) -> Result<ReadingRouteResponse, AiServiceError> {
        let connection = self.open_connection()?;
        let base_route_input = build_reading_route_input(&connection, request.clone(), None)?;
        let update_context = reading_route_update_context(
            &connection,
            &base_route_input.scope_id,
            update_from,
            regenerate,
        )?;
        let route_input = if update_context.is_some() {
            build_reading_route_input(&connection, request, update_context.as_ref())?
        } else {
            base_route_input
        };
        let input_hash = stable_hash_json(&route_input.payload)?;

        if !regenerate {
            if let Some(cached) = self.get_cached_output(
                READING_ROUTE_FEATURE.to_string(),
                route_input.scope_id.clone(),
                READING_ROUTE_PROMPT_VERSION.to_string(),
                input_hash.clone(),
            )? {
                return cached_reading_route_response(
                    &route_input.book_id,
                    &route_input.scope_id,
                    &input_hash,
                    cached,
                    Some(route_input.current_stage.clone()),
                    None,
                );
            }

            if let Some(cached) = self.latest_cached_output(
                READING_ROUTE_FEATURE,
                &route_input.scope_id,
                READING_ROUTE_PROMPT_VERSION,
            )? {
                return cached_reading_route_response(
                    &route_input.book_id,
                    &route_input.scope_id,
                    &input_hash,
                    cached,
                    Some(route_input.current_stage.clone()),
                    Some("当前指南输入较上次生成有变化，已先展示最近一次缓存；如需更新，请点击重新生成。".to_string()),
                );
            }
        }

        let provider = self.settings_state()?.provider;
        let api_key = self.read_api_key()?;
        let result = request_ai_json_with_schema_fallback(
            &api_key,
            &provider,
            reading_route_system_prompt(),
            &route_input.payload,
            "reading_route_response",
            reading_route_json_schema(),
        )
        .await;
        let generated_route = match result {
            Ok(result) => normalize_reading_route_output(
                result.value,
                route_input.allowed_book_ids,
                route_input.source_stats.clone(),
                Some(route_input.current_stage.clone()),
                current_unix_seconds(),
                READING_ROUTE_PROMPT_VERSION,
                result.response_format,
            )?,
            Err(error) => {
                if let Some(cached) = self.latest_cached_output(
                    READING_ROUTE_FEATURE,
                    &route_input.scope_id,
                    READING_ROUTE_PROMPT_VERSION,
                )? {
                    return cached_reading_route_response(
                        &route_input.book_id,
                        &route_input.scope_id,
                        &input_hash,
                        cached,
                        Some(route_input.current_stage.clone()),
                        Some(error.user_message()),
                    );
                }

                return Err(error);
            }
        };

        let cached = self.upsert_cached_output(AiOutputUpsert {
            feature: READING_ROUTE_FEATURE.to_string(),
            scope_id: route_input.scope_id.clone(),
            prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
            input_hash: input_hash.clone(),
            output: serde_json::to_value(&generated_route).map_err(AiServiceError::storage)?,
            source_count: Some(reading_route_source_count(&route_input.source_stats)),
            provider_model: Some(provider.model.clone()),
        })?;

        cached_reading_route_response(
            &route_input.book_id,
            &route_input.scope_id,
            &input_hash,
            cached,
            Some(route_input.current_stage.clone()),
            None,
        )
        .map(|mut response| {
            response.source = BookAiSummarySource::Generated;
            response.provider_model = Some(provider.model);
            response
        })
    }

    pub fn get_latest_reading_route(
        &self,
        request: ReadingRouteRequest,
    ) -> Result<Option<ReadingRouteResponse>, AiServiceError> {
        let route_input = build_reading_route_input(&self.open_connection()?, request, None)?;
        let input_hash = stable_hash_json(&route_input.payload)?;

        if let Some(cached) = self.get_cached_output(
            READING_ROUTE_FEATURE.to_string(),
            route_input.scope_id.clone(),
            READING_ROUTE_PROMPT_VERSION.to_string(),
            input_hash.clone(),
        )? {
            return cached_reading_route_response(
                &route_input.book_id,
                &route_input.scope_id,
                &input_hash,
                cached,
                Some(route_input.current_stage.clone()),
                None,
            )
            .map(Some);
        }

        if let Some(cached) = self.latest_cached_output(
            READING_ROUTE_FEATURE,
            &route_input.scope_id,
            READING_ROUTE_PROMPT_VERSION,
        )? {
            return cached_reading_route_response(
                &route_input.book_id,
                &route_input.scope_id,
                &input_hash,
                cached,
                Some(route_input.current_stage.clone()),
                Some("当前指南输入较上次生成有变化，已先展示最近一次缓存；如需更新，请点击重新生成。".to_string()),
            )
            .map(Some);
        }

        Ok(None)
    }

    pub fn export_reading_route_markdown(
        &self,
        request: ReadingRouteRequest,
    ) -> Result<ExportAiMarkdownResponse, AiServiceError> {
        let (prepared, _response) = self.prepare_reading_route_export(request)?;

        self.write_ai_markdown_export(
            &prepared.file_stem,
            &prepared.exported_at,
            prepared.markdown,
        )
    }

    pub async fn export_reading_route_targets(
        &self,
        request: ReadingRouteRequest,
        target_request: MultiTargetExportRequest,
    ) -> Result<MultiTargetExportResponse, AiServiceError> {
        target_request
            .validate()
            .map_err(AiServiceError::InvalidProviderOutput)?;
        let (prepared, response) = self.prepare_reading_route_export(request)?;
        let route_blocks = build_reading_route_blocks(&response, &prepared.exported_at);
        let results = export_document_targets_with_notion_blocks(
            &self.app,
            &prepared.document,
            &prepared.markdown,
            &prepared.file_stem,
            &target_request,
            Some(&route_blocks),
        )
        .await;

        Ok(MultiTargetExportResponse {
            export_id: format!(
                "reading-route-{}-{}",
                prepared.document.source_id, prepared.exported_at
            ),
            source_kind: prepared.document.source_kind,
            source_id: prepared.document.source_id,
            exported_at: prepared.exported_at,
            results,
        })
    }

    fn prepare_reading_route_export(
        &self,
        request: ReadingRouteRequest,
    ) -> Result<(PreparedExportDocument, ReadingRouteResponse), AiServiceError> {
        let response = self.get_latest_reading_route(request)?.ok_or_else(|| {
            AiServiceError::InvalidProviderOutput(
                "当前书还没有可导出的 AI 阅读指南缓存，请先生成或读取缓存。".to_string(),
            )
        })?;
        let exported_at = current_unix_seconds();
        let title = response
            .route
            .books
            .first()
            .map(|book| book.title.as_str())
            .unwrap_or(response.book_id.as_str());
        let markdown = serialize_reading_route_markdown(&response, &exported_at);
        let book_meta = read_export_book_meta(&self.open_connection()?, &response.book_id)?;
        let mut document = ExportDocument {
            source_kind: ExportSourceKind::ReadingRoute,
            source_id: response.scope_id.clone(),
            title: format!("{title} 阅读指南"),
            author: book_meta.author,
            cover: export_cover_asset(book_meta.cover),
            front_matter: vec![
                ExportMetaField {
                    key: "bookId".to_string(),
                    value: response.book_id.clone(),
                },
                ExportMetaField {
                    key: "scope".to_string(),
                    value: response.scope_id.clone(),
                },
                ExportMetaField {
                    key: "promptVersion".to_string(),
                    value: response.prompt_version.clone(),
                },
                ExportMetaField {
                    key: "inputHash".to_string(),
                    value: response.input_hash.clone(),
                },
                ExportMetaField {
                    key: "candidateCount".to_string(),
                    value: response.route.source_stats.candidate_count.to_string(),
                },
                ExportMetaField {
                    key: "actionCount".to_string(),
                    value: response.route.next_actions.len().to_string(),
                },
            ],
            sections: Vec::new(),
            exported_at: exported_at.clone(),
            basis_notice: Some(response.route.basis_notice.clone()),
        };
        append_reading_stage_front_matter(
            &mut document.front_matter,
            response.route.reading_stage.as_ref(),
        );

        let file_stem = format!(
            "{}-reading-route",
            sanitize_file_stem(title, &response.book_id)
        );
        Ok((
            PreparedExportDocument {
                document,
                markdown,
                file_stem,
                exported_at,
                review_feedback: None,
            },
            response,
        ))
    }

    pub async fn summarize_book_decision(
        &self,
        candidates: Vec<BookDecisionCandidateInput>,
        goal: Option<String>,
        reference_factors: Vec<String>,
        recent_reading_window_days: Option<i64>,
        recent_reading_context: BookDecisionRecentReadingContextInput,
        regenerate: bool,
    ) -> Result<BookDecisionResponse, AiServiceError> {
        let decision_input = build_book_decision_input(
            &self.open_connection()?,
            candidates,
            goal,
            reference_factors,
            recent_reading_window_days,
            recent_reading_context,
        )?;
        let input_hash = stable_hash_json(&decision_input.payload)?;

        if !regenerate {
            if let Some(cached) = self.get_cached_output(
                BOOK_DECISION_FEATURE.to_string(),
                decision_input.scope_id.clone(),
                BOOK_DECISION_PROMPT_VERSION.to_string(),
                input_hash.clone(),
            )? {
                return cached_book_decision_response(
                    &decision_input.scope_id,
                    &input_hash,
                    cached,
                    None,
                );
            }
        }

        let provider = self.settings_state()?.provider;
        let api_key = self.read_api_key()?;
        let result = request_ai_json_with_schema_fallback(
            &api_key,
            &provider,
            book_decision_system_prompt(),
            &decision_input.payload,
            "book_decision_response",
            book_decision_json_schema(),
        )
        .await;
        let generated_decision = match result {
            Ok(result) => normalize_book_decision_output(
                result.value,
                decision_input.allowed_book_ids,
                decision_input.source_stats.clone(),
                decision_input.reference_factors.clone(),
                decision_input.recent_reading_window_days,
                current_unix_seconds(),
                BOOK_DECISION_PROMPT_VERSION,
                result.response_format,
            )?,
            Err(error) => {
                if let Some(cached) = self.latest_cached_output(
                    BOOK_DECISION_FEATURE,
                    &decision_input.scope_id,
                    BOOK_DECISION_PROMPT_VERSION,
                )? {
                    return cached_book_decision_response(
                        &decision_input.scope_id,
                        &input_hash,
                        cached,
                        Some(error.user_message()),
                    );
                }

                return Err(error);
            }
        };

        let cached = self.upsert_cached_output(AiOutputUpsert {
            feature: BOOK_DECISION_FEATURE.to_string(),
            scope_id: decision_input.scope_id.clone(),
            prompt_version: BOOK_DECISION_PROMPT_VERSION.to_string(),
            input_hash: input_hash.clone(),
            output: serde_json::to_value(&generated_decision).map_err(AiServiceError::storage)?,
            source_count: Some(book_decision_source_count(&decision_input.source_stats)),
            provider_model: Some(provider.model.clone()),
        })?;

        cached_book_decision_response(&decision_input.scope_id, &input_hash, cached, None).map(
            |mut response| {
                response.source = BookAiSummarySource::Generated;
                response.provider_model = Some(provider.model);
                response
            },
        )
    }

    pub fn get_latest_book_decision(
        &self,
        candidates: Vec<BookDecisionCandidateInput>,
        goal: Option<String>,
        reference_factors: Vec<String>,
        recent_reading_window_days: Option<i64>,
        recent_reading_context: BookDecisionRecentReadingContextInput,
    ) -> Result<Option<BookDecisionResponse>, AiServiceError> {
        let decision_input = build_book_decision_input(
            &self.open_connection()?,
            candidates,
            goal,
            reference_factors,
            recent_reading_window_days,
            recent_reading_context,
        )?;
        let input_hash = stable_hash_json(&decision_input.payload)?;

        if let Some(cached) = self.get_cached_output(
            BOOK_DECISION_FEATURE.to_string(),
            decision_input.scope_id.clone(),
            BOOK_DECISION_PROMPT_VERSION.to_string(),
            input_hash.clone(),
        )? {
            return cached_book_decision_response(
                &decision_input.scope_id,
                &input_hash,
                cached,
                None,
            )
            .map(Some);
        }

        Ok(None)
    }

    pub fn export_book_decision_markdown(
        &self,
        candidates: Vec<BookDecisionCandidateInput>,
        goal: Option<String>,
        reference_factors: Vec<String>,
        recent_reading_window_days: Option<i64>,
        recent_reading_context: BookDecisionRecentReadingContextInput,
    ) -> Result<ExportAiMarkdownResponse, AiServiceError> {
        let (prepared, _response) = self.prepare_book_decision_export(
            candidates,
            goal,
            reference_factors,
            recent_reading_window_days,
            recent_reading_context,
        )?;

        self.write_ai_markdown_export(
            &prepared.file_stem,
            &prepared.exported_at,
            prepared.markdown,
        )
    }

    pub async fn export_book_decision_targets(
        &self,
        candidates: Vec<BookDecisionCandidateInput>,
        goal: Option<String>,
        reference_factors: Vec<String>,
        recent_reading_window_days: Option<i64>,
        recent_reading_context: BookDecisionRecentReadingContextInput,
        request: MultiTargetExportRequest,
    ) -> Result<MultiTargetExportResponse, AiServiceError> {
        request
            .validate()
            .map_err(AiServiceError::InvalidProviderOutput)?;
        let (prepared, response) = self.prepare_book_decision_export(
            candidates,
            goal,
            reference_factors,
            recent_reading_window_days,
            recent_reading_context,
        )?;
        let decision_blocks = build_book_decision_blocks(&response, &prepared.exported_at);
        let results = export_document_targets_with_notion_blocks(
            &self.app,
            &prepared.document,
            &prepared.markdown,
            &prepared.file_stem,
            &request,
            Some(&decision_blocks),
        )
        .await;

        Ok(MultiTargetExportResponse {
            export_id: format!(
                "book-decision-{}-{}",
                prepared.document.source_id, prepared.exported_at
            ),
            source_kind: prepared.document.source_kind,
            source_id: prepared.document.source_id,
            exported_at: prepared.exported_at,
            results,
        })
    }

    fn prepare_book_decision_export(
        &self,
        candidates: Vec<BookDecisionCandidateInput>,
        goal: Option<String>,
        reference_factors: Vec<String>,
        recent_reading_window_days: Option<i64>,
        recent_reading_context: BookDecisionRecentReadingContextInput,
    ) -> Result<(PreparedExportDocument, BookDecisionResponse), AiServiceError> {
        let response = self
            .get_latest_book_decision(
                candidates,
                goal,
                reference_factors,
                recent_reading_window_days,
                recent_reading_context,
            )?
            .ok_or_else(|| {
                AiServiceError::InvalidProviderOutput(
                    "当前候选书还没有可导出的选书决策缓存，请先生成。".to_string(),
                )
            })?;
        let exported_at = current_unix_seconds();
        let title = response
            .decision
            .top_candidates
            .first()
            .map(|book| book.title.as_str())
            .unwrap_or("下一本书取舍");
        let markdown = serialize_book_decision_markdown(&response, &exported_at);
        let top_book = response.decision.top_candidates.first();
        let fallback_id = response.scope_id.clone();
        let source_id = top_book
            .map(|book| book.book_id.clone())
            .unwrap_or_else(|| fallback_id.clone());
        let book_meta = read_export_book_meta(&self.open_connection()?, &source_id)?;
        let document = ExportDocument {
            source_kind: ExportSourceKind::BookDecision,
            source_id: response.scope_id.clone(),
            title: format!("{title} 选书决策"),
            author: top_book
                .and_then(|book| book.author.clone())
                .or(book_meta.author),
            cover: export_cover_asset(book_meta.cover),
            front_matter: vec![
                ExportMetaField {
                    key: "bookId".to_string(),
                    value: source_id,
                },
                ExportMetaField {
                    key: "scope".to_string(),
                    value: response.scope_id.clone(),
                },
                ExportMetaField {
                    key: "promptVersion".to_string(),
                    value: response.prompt_version.clone(),
                },
                ExportMetaField {
                    key: "inputHash".to_string(),
                    value: response.input_hash.clone(),
                },
                ExportMetaField {
                    key: "candidateCount".to_string(),
                    value: response.decision.source_stats.candidate_count.to_string(),
                },
                ExportMetaField {
                    key: "actionCount".to_string(),
                    value: response.decision.next_actions.len().to_string(),
                },
            ],
            sections: Vec::new(),
            exported_at: exported_at.clone(),
            basis_notice: Some(response.decision.basis_notice.clone()),
        };

        let file_stem = format!(
            "{}-book-decision",
            sanitize_file_stem(title, &response.scope_id)
        );
        Ok((
            PreparedExportDocument {
                document,
                markdown,
                file_stem,
                exported_at,
                review_feedback: None,
            },
            response,
        ))
    }

    pub async fn ask_local_reader_selection_question(
        &self,
        request: LocalReaderSelectionQuestionInput,
    ) -> Result<LocalReaderSelectionQuestionResponse, AiServiceError> {
        let question_input = build_local_reader_selection_question_input(request)?;
        let input_hash = stable_hash_json(&question_input.payload)?;

        if let Some(cached) = self.get_cached_output(
            LOCAL_READER_SELECTION_QA_FEATURE.to_string(),
            question_input.scope_id.clone(),
            LOCAL_READER_SELECTION_QA_PROMPT_VERSION.to_string(),
            input_hash.clone(),
        )? {
            return cached_local_reader_selection_question_response(
                question_input.source_item,
                &input_hash,
                cached,
                None,
            );
        }

        let provider = self.settings_state()?.provider;
        let api_key = self.read_api_key()?;
        let result = request_ai_json_with_schema_fallback(
            &api_key,
            &provider,
            local_reader_selection_question_system_prompt(),
            &question_input.payload,
            "local_reader_selection_question_response",
            local_reader_selection_question_json_schema(),
        )
        .await?;
        let generated_answer = normalize_local_reader_selection_answer_output(
            result.value,
            current_unix_seconds(),
            LOCAL_READER_SELECTION_QA_PROMPT_VERSION,
            result.response_format,
        )?;

        let cached = self.upsert_cached_output(AiOutputUpsert {
            feature: LOCAL_READER_SELECTION_QA_FEATURE.to_string(),
            scope_id: question_input.scope_id.clone(),
            prompt_version: LOCAL_READER_SELECTION_QA_PROMPT_VERSION.to_string(),
            input_hash: input_hash.clone(),
            output: serde_json::to_value(&generated_answer).map_err(AiServiceError::storage)?,
            source_count: Some(1),
            provider_model: Some(provider.model.clone()),
        })?;

        cached_local_reader_selection_question_response(
            question_input.source_item,
            &input_hash,
            cached,
            None,
        )
        .map(|mut response| {
            response.source = BookAiSummarySource::Generated;
            response.provider_model = Some(provider.model);
            response
        })
    }

    pub(crate) fn upsert_cached_output(
        &self,
        draft: AiOutputUpsert,
    ) -> Result<AiCachedOutputRecord, AiServiceError> {
        let key = normalize_cache_key(
            draft.feature,
            draft.scope_id,
            draft.prompt_version,
            draft.input_hash,
        )?;
        let updated_at = current_unix_seconds();
        let connection = self.open_connection()?;
        let normalized = AiOutputUpsert {
            feature: key.feature,
            scope_id: key.scope_id,
            prompt_version: key.prompt_version,
            input_hash: key.input_hash,
            output: draft.output,
            source_count: draft.source_count,
            provider_model: draft.provider_model,
        };

        upsert_ai_output(&connection, &normalized, &updated_at)?;
        read_ai_output(
            &connection,
            &normalized.feature,
            &normalized.scope_id,
            &normalized.prompt_version,
            &normalized.input_hash,
        )?
        .ok_or_else(|| AiServiceError::Storage("AI output was not persisted".to_string()))
    }

    pub fn validate_credential_input(
        api_key: &str,
        base_url: Option<&str>,
        model: Option<&str>,
        preset_id: Option<&str>,
        response_format_policy: Option<AiResponseFormatPolicy>,
    ) -> AiCredentialValidationResult {
        let checked_at = current_unix_seconds();
        if let Some(message) = Self::validate_api_key_input(api_key) {
            return AiCredentialValidationResult {
                is_valid: false,
                checked_at,
                message: Some(message),
            };
        }

        if let Err(error) =
            normalize_provider_settings(base_url, model, preset_id, response_format_policy)
        {
            return AiCredentialValidationResult {
                is_valid: false,
                checked_at,
                message: Some(error.user_message()),
            };
        }

        AiCredentialValidationResult {
            is_valid: true,
            checked_at,
            message: None,
        }
    }

    fn validate_api_key_input(api_key: &str) -> Option<String> {
        let trimmed_key = api_key.trim();

        if trimmed_key.is_empty() {
            return Some("AI API Key 不能为空。".to_string());
        }

        if trimmed_key.len() < 16 {
            return Some("AI API Key 长度过短。".to_string());
        }

        if trimmed_key.chars().any(char::is_whitespace) {
            return Some("AI API Key 不能包含空白字符。".to_string());
        }

        None
    }

    pub async fn test_connection(
        &self,
        api_key: Option<&str>,
        base_url: Option<&str>,
        model: Option<&str>,
        preset_id: Option<&str>,
        response_format_policy: Option<AiResponseFormatPolicy>,
    ) -> Result<AiCredentialValidationResult, AiServiceError> {
        let checked_at = current_unix_seconds();
        let provider =
            match normalize_provider_settings(base_url, model, preset_id, response_format_policy) {
                Ok(settings) => settings,
                Err(error) => {
                    return Ok(AiCredentialValidationResult {
                        is_valid: false,
                        checked_at,
                        message: Some(error.user_message()),
                    });
                }
            };
        let trimmed_input_key = api_key.map(str::trim).filter(|value| !value.is_empty());
        let key = match trimmed_input_key {
            Some(value) => value.to_string(),
            None => match self.read_api_key() {
                Ok(value) => value,
                Err(AiServiceError::MissingCredential) => {
                    return Ok(AiCredentialValidationResult {
                        is_valid: false,
                        checked_at,
                        message: Some(
                            "还没有保存 AI API Key，也没有输入新的 AI API Key。".to_string(),
                        ),
                    });
                }
                Err(error) => return Err(error),
            },
        };

        let validation = Self::validate_credential_input(
            &key,
            Some(&provider.base_url),
            Some(&provider.model),
            Some(&provider.preset_id),
            Some(provider.response_format_policy),
        );
        if !validation.is_valid {
            return Ok(AiCredentialValidationResult {
                is_valid: false,
                checked_at,
                message: validation.message,
            });
        }

        match request_ai_connection_test(&key, &provider).await {
            Ok(()) => Ok(AiCredentialValidationResult {
                is_valid: true,
                checked_at,
                message: Some("AI Provider 连通性测试通过。".to_string()),
            }),
            Err(error) => Ok(AiCredentialValidationResult {
                is_valid: false,
                checked_at,
                message: Some(error.user_message()),
            }),
        }
    }

    pub async fn probe_provider_capabilities(
        &self,
        api_key: Option<&str>,
        base_url: Option<&str>,
        model: Option<&str>,
        preset_id: Option<&str>,
        response_format_policy: Option<AiResponseFormatPolicy>,
    ) -> Result<AiProviderCapabilityProbe, AiServiceError> {
        let checked_at = current_unix_seconds();
        let provider =
            match normalize_provider_settings(base_url, model, preset_id, response_format_policy) {
                Ok(settings) => settings,
                Err(error) => {
                    return Ok(AiProviderCapabilityProbe {
                        basic: AiProviderCapabilityStatus::Failed,
                        json_object: AiProviderCapabilityStatus::Skipped,
                        json_schema: AiProviderCapabilityStatus::Skipped,
                        recommended_policy: AiResponseFormatPolicy::Auto,
                        checked_at,
                        message: Some(error.user_message()),
                    });
                }
            };
        let trimmed_input_key = api_key.map(str::trim).filter(|value| !value.is_empty());
        let key = match trimmed_input_key {
            Some(value) => value.to_string(),
            None => match self.read_api_key() {
                Ok(value) => value,
                Err(AiServiceError::MissingCredential) => {
                    return Ok(AiProviderCapabilityProbe {
                        basic: AiProviderCapabilityStatus::Failed,
                        json_object: AiProviderCapabilityStatus::Skipped,
                        json_schema: AiProviderCapabilityStatus::Skipped,
                        recommended_policy: provider.response_format_policy,
                        checked_at,
                        message: Some(
                            "还没有保存 AI API Key，也没有输入新的 AI API Key。".to_string(),
                        ),
                    });
                }
                Err(error) => return Err(error),
            },
        };

        let validation = Self::validate_credential_input(
            &key,
            Some(&provider.base_url),
            Some(&provider.model),
            Some(&provider.preset_id),
            Some(provider.response_format_policy),
        );
        if !validation.is_valid {
            return Ok(AiProviderCapabilityProbe {
                basic: AiProviderCapabilityStatus::Failed,
                json_object: AiProviderCapabilityStatus::Skipped,
                json_schema: AiProviderCapabilityStatus::Skipped,
                recommended_policy: provider.response_format_policy,
                checked_at,
                message: validation.message,
            });
        }

        Ok(probe_ai_provider_capabilities(&key, &provider, checked_at).await)
    }

    pub async fn list_provider_models(
        &self,
        api_key: Option<&str>,
        base_url: Option<&str>,
    ) -> Result<AiProviderModelListResponse, AiServiceError> {
        let fetched_at = current_unix_seconds();
        let base_url = normalize_provider_base_url(base_url)?;
        let trimmed_input_key = api_key.map(str::trim).filter(|value| !value.is_empty());
        let key = match trimmed_input_key {
            Some(value) => value.to_string(),
            None => self.read_api_key()?,
        };

        let validation = Self::validate_api_key_input(&key);
        if let Some(message) = validation {
            return Err(AiServiceError::InvalidCredential(message));
        }

        request_ai_provider_models(&key, &base_url, fetched_at).await
    }

    fn open_client(&self) -> Result<(Stronghold, Client), AiServiceError> {
        let data_dir = self
            .app
            .path()
            .app_local_data_dir()
            .map_err(AiServiceError::storage)?;
        fs::create_dir_all(&data_dir).map_err(AiServiceError::storage)?;

        let vault_path = data_dir.join("ai-credentials.hold");
        let salt_path = data_dir.join("stronghold-ai-salt.txt");
        let vault_key = KeyDerivation::argon2(VAULT_PASSWORD, &salt_path);
        let stronghold =
            Stronghold::new(&vault_path, vault_key).map_err(AiServiceError::storage)?;
        let client = stronghold
            .load_client(CLIENT_PATH)
            .or_else(|_| stronghold.create_client(CLIENT_PATH))
            .map_err(AiServiceError::storage)?;

        Ok((stronghold, client))
    }

    fn open_connection(&self) -> Result<rusqlite::Connection, AiServiceError> {
        db::open_connection(&self.app).map_err(AiServiceError::Storage)
    }

    fn latest_cached_output(
        &self,
        feature: &str,
        scope_id: &str,
        prompt_version: &str,
    ) -> Result<Option<AiCachedOutputRecord>, AiServiceError> {
        let connection = self.open_connection()?;
        read_latest_ai_output(&connection, feature, scope_id, prompt_version)
    }

    fn write_ai_markdown_export(
        &self,
        file_stem: &str,
        exported_at: &str,
        markdown: String,
    ) -> Result<ExportAiMarkdownResponse, AiServiceError> {
        let export_dir = db::active_export_dir(&self.app).map_err(AiServiceError::storage)?;
        fs::create_dir_all(&export_dir).map_err(AiServiceError::storage)?;

        let file_name = format!("{file_stem}-{exported_at}.md");
        let path = export_dir.join(&file_name);
        fs::write(&path, markdown).map_err(AiServiceError::storage)?;

        Ok(ExportAiMarkdownResponse {
            file_name,
            path: path.to_string_lossy().to_string(),
            exported_at: exported_at.to_string(),
        })
    }
}

impl AiServiceError {
    fn from_source_notes(error: AppError) -> Self {
        Self::SourceNotes(error.user_message())
    }

    fn from_source_stats(error: AppError) -> Self {
        Self::SourceNotes(error.user_message())
    }

    fn from_source_discovery(error: AppError) -> Self {
        Self::SourceNotes(error.user_message())
    }
}

#[derive(Debug, Clone)]
struct SummaryInput {
    payload: Value,
    source_stats: BookAiSummarySourceStats,
}

#[derive(Debug, Clone)]
struct BookSummaryUpdateContext {
    source_input_hash: String,
    feedback: AiReviewFeedbackState,
}

#[derive(Debug, Clone)]
struct ReadingRouteUpdateContextData {
    source_input_hash: String,
    feedback: AiReviewFeedbackState,
}

#[derive(Debug, Clone)]
struct ReadingStatsReviewInput {
    payload: Value,
    source_stats: ReadingStatsAiReviewSourceStats,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaInput {
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    display_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    palette_group: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    accent_tone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    confidence: Option<f64>,
    basis_notice: String,
    dimensions: Vec<ReadingPersonaDimensionInput>,
    evidence: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPersonaDimensionInput {
    axis: String,
    key: String,
    label: String,
    strength: String,
    basis: String,
}

#[derive(Debug, Clone)]
struct ReadingPersonaSignals {
    total_read_time_seconds: f64,
    read_days: i64,
    category_count: usize,
    active_bucket_count: usize,
    stable_bucket_share: f64,
    top_category_title: Option<String>,
    top_category_share: f64,
    top3_category_share: f64,
    top_item_title: Option<String>,
    top_item_share: f64,
    author_concentration: f64,
    compare: f64,
    practical_score: f64,
    conceptual_score: f64,
    analytical_score: f64,
    resonant_score: f64,
    top_signals_text: String,
}

#[derive(Debug, Clone)]
struct ReadingRouteInput {
    book_id: String,
    scope_id: String,
    payload: Value,
    source_stats: ReadingRouteSourceStats,
    allowed_book_ids: HashSet<String>,
    current_stage: ReadingStageSignal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingStageSignal {
    stage: String,
    label: String,
    progress_percent: i64,
    refresh_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ChapterSignals {
    has_cached_chapters: bool,
    chapter_count: usize,
    current_chapter_uid: Option<i64>,
    current_chapter_title: Option<String>,
    fallback: String,
}

#[derive(Debug, Clone)]
struct BookDecisionInput {
    scope_id: String,
    payload: Value,
    source_stats: BookDecisionSourceStats,
    allowed_book_ids: HashSet<String>,
    reference_factors: Vec<String>,
    recent_reading_window_days: Option<i64>,
}

#[derive(Debug, Clone)]
struct LocalReaderSelectionQuestionBuildInput {
    source_item: SourceItemInput,
    scope_id: String,
    payload: Value,
}

#[derive(Debug, Clone)]
struct ReadingAssistantContextBuildRequest {
    scope: AssistantContextScope,
    entity_id: Option<String>,
    enabled_context: Vec<ReadingAssistantContextOption>,
    thread_id: Option<String>,
    preferences: ReadingAssistantPreferences,
    intent: ReadingAssistantIntent,
    user_message: String,
    category_books_analysis: Option<ReadingAssistantCategoryBooksOutput>,
}

#[derive(Debug, Clone)]
struct ReadingAssistantContextBundle {
    payload: Value,
    used_context: Vec<ReadingAssistantUsedContext>,
    source_count: usize,
}

#[derive(Debug, Clone)]
struct ReadingAssistantGeneratedOutput {
    answer: String,
    suggestions: Vec<String>,
    basis_notice: String,
    recommended_books: Vec<ReadingAssistantRecommendedBook>,
    action: Option<ReadingAssistantActionOutput>,
}

#[derive(Debug, Clone)]
struct ReadingAssistantSearchKeywordResolution {
    keyword: String,
    needs_clarification: bool,
    clarification_message: String,
}

#[derive(Debug, Clone)]
struct ReadingAssistantCategoryBooksQuery {
    label: String,
    aliases: Vec<String>,
    read_filter: ReadingAssistantCategoryReadFilter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReadingAssistantBookCatalogReadFilter {
    HasEvidence,
    Started,
    Finished,
    AllLocalBooks,
}

#[derive(Debug, Clone)]
struct ReadingAssistantBookCatalogQuery {
    target_text: String,
    read_filter: ReadingAssistantBookCatalogReadFilter,
}

#[derive(Debug, Clone)]
struct ReadingAssistantBookCatalogCandidate {
    book_id: String,
    title: String,
    author: Option<String>,
    category: Option<String>,
    progress_percent: Option<i64>,
    is_finished: bool,
    reading_time_seconds: Option<i64>,
    last_read_at: Option<i64>,
    has_note_evidence: bool,
    sources: Vec<String>,
    total_note_count: Option<i64>,
    highlight_count: Option<i64>,
    thought_count: Option<i64>,
}

impl ReadingAssistantBookCatalogCandidate {
    fn has_reading_evidence(&self) -> bool {
        self.is_finished
            || self.progress_percent.unwrap_or_default() > 0
            || self.reading_time_seconds.unwrap_or_default() > 0
            || self.last_read_at.unwrap_or_default() > 0
            || self.has_note_evidence
    }

    fn read_status(&self) -> &'static str {
        if self.is_finished {
            "finished"
        } else if self.has_reading_evidence() {
            "started"
        } else {
            "unknown"
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReadingAssistantBookCatalogMatchReason {
    ExactTitle,
    TitlePrefix,
    TitleToken,
    Author,
}

impl ReadingAssistantBookCatalogMatchReason {
    fn as_str(self) -> &'static str {
        match self {
            Self::ExactTitle => "exactTitle",
            Self::TitlePrefix => "titlePrefix",
            Self::TitleToken => "titleToken",
            Self::Author => "author",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReadingAssistantCategoryReadFilter {
    Finished,
    StartedOrFinished,
}

#[derive(Debug, Clone)]
struct ReadingAssistantCategoryBookCandidate {
    book_id: String,
    title: String,
    author: Option<String>,
    category: Option<String>,
    progress_percent: Option<i64>,
    is_finished: bool,
    reading_time_seconds: Option<i64>,
    last_read_at: Option<i64>,
    source: String,
}

impl ReadingAssistantCategoryBookCandidate {
    fn has_reading_evidence(&self) -> bool {
        self.is_finished
            || self.progress_percent.unwrap_or_default() > 0
            || self.reading_time_seconds.unwrap_or_default() > 0
            || self.last_read_at.unwrap_or_default() > 0
    }
}

#[derive(Debug, Clone)]
struct ReadingAssistantCategoryStatsMatch {
    matched_titles: Vec<String>,
    reading_count: Option<i64>,
    reading_time_seconds: Option<i64>,
}

#[derive(Debug, Default)]
struct ReadingAssistantLocalBookIndex {
    shelf_ids: HashMap<String, bool>,
    shelf_titles: HashMap<String, bool>,
    candidate_ids: HashSet<String>,
    candidate_titles: HashSet<String>,
    local_state_ids: HashSet<String>,
    local_state_titles: HashSet<String>,
}

#[derive(Debug, Clone)]
struct ReadingAssistantMessageDraft {
    id: String,
    thread_id: String,
    role: String,
    content: String,
    status: String,
    used_context: Vec<ReadingAssistantUsedContext>,
    output: Option<ReadingAssistantMessageOutput>,
    prompt_version: Option<String>,
    input_hash: Option<String>,
    provider_model: Option<String>,
    error_code: Option<String>,
    error_message: Option<String>,
    created_at: String,
}

async fn request_book_notes_summary(
    api_key: &str,
    provider: &AiProviderSettings,
    input: &Value,
) -> Result<ProviderJsonResult, AiServiceError> {
    request_ai_json_with_schema_fallback(
        api_key,
        provider,
        book_notes_summary_system_prompt(),
        input,
        "book_notes_summary_response",
        book_notes_summary_json_schema(),
    )
    .await
}

pub(crate) async fn request_ai_json_with_schema_fallback(
    api_key: &str,
    provider: &AiProviderSettings,
    system_prompt: &str,
    input: &Value,
    schema_name: &str,
    schema: Value,
) -> Result<ProviderJsonResult, AiServiceError> {
    let response_format_attempts =
        response_format_attempts_for_policy(provider.response_format_policy, schema_name, &schema);
    let attempt_count = response_format_attempts.len();
    let mut first_invalid_json_error = None;

    for (index, response_format) in response_format_attempts.into_iter().enumerate() {
        let attempted_with_response_format = response_format.is_some();
        let result = if let Some((response_format, response_format_kind)) = response_format {
            request_ai_json_with_response_format(
                api_key,
                provider,
                system_prompt,
                input,
                response_format,
                response_format_kind,
            )
            .await
        } else {
            request_ai_json_without_response_format(api_key, provider, system_prompt, input).await
        };

        match result {
            Ok(value) => return Ok(value),
            Err(error)
                if index + 1 < attempt_count
                    && should_retry_json_format_attempt(&error, attempted_with_response_format) =>
            {
                if first_invalid_json_error.is_none() && is_invalid_json_output_error(&error) {
                    first_invalid_json_error = Some(error.clone());
                }
                continue;
            }
            Err(error) => {
                if is_unsupported_response_format_error(&error) {
                    if let Some(json_error) = first_invalid_json_error {
                        return Err(json_error);
                    }
                }
                return Err(error);
            }
        }
    }

    Err(AiServiceError::ProviderResponse(
        "AI Provider 暂不支持当前结构化输出格式。".to_string(),
    ))
}

async fn request_ai_json_stream_with_schema(
    api_key: &str,
    provider: &AiProviderSettings,
    system_prompt: &str,
    input: &Value,
    schema_name: &str,
    schema: Value,
    mut is_cancelled: impl FnMut() -> bool,
    mut on_answer_delta: impl FnMut(String, String),
) -> Result<ProviderJsonResult, AiServiceError> {
    let response_format_attempts =
        response_format_attempts_for_policy(provider.response_format_policy, schema_name, &schema);
    let attempt_count = response_format_attempts.len();
    let mut first_invalid_json_error = None;

    for (index, stream_response_format) in response_format_attempts.into_iter().enumerate() {
        let attempted_with_response_format = stream_response_format.is_some();
        match request_ai_json_stream_once(
            api_key,
            provider,
            system_prompt,
            input,
            stream_response_format,
            &mut is_cancelled,
            &mut on_answer_delta,
        )
        .await
        {
            Ok(result) => return Ok(result),
            Err(error)
                if index + 1 < attempt_count
                    && should_retry_json_format_attempt(&error, attempted_with_response_format) =>
            {
                if first_invalid_json_error.is_none() && is_invalid_json_output_error(&error) {
                    first_invalid_json_error = Some(error.clone());
                }
                continue;
            }
            Err(error) => {
                if is_unsupported_response_format_error(&error) {
                    if let Some(json_error) = first_invalid_json_error {
                        return Err(json_error);
                    }
                }
                return Err(error);
            }
        }
    }

    Err(AiServiceError::ProviderResponse(
        "AI Provider 暂不支持当前流式输出格式。".to_string(),
    ))
}

fn response_format_attempts_for_policy(
    policy: AiResponseFormatPolicy,
    schema_name: &str,
    schema: &Value,
) -> Vec<Option<(Value, AiResponseFormatKind)>> {
    let json_object = Some((
        default_json_object_response_format(),
        AiResponseFormatKind::JsonObject,
    ));
    let json_schema = Some((
        json_schema_response_format(schema_name, schema),
        AiResponseFormatKind::JsonSchema,
    ));

    match policy {
        AiResponseFormatPolicy::JsonObjectFirst => vec![json_object, None],
        AiResponseFormatPolicy::NoResponseFormatFirst => vec![None, json_object],
        AiResponseFormatPolicy::Auto | AiResponseFormatPolicy::JsonSchemaFirst => {
            vec![json_schema, json_object, None]
        }
    }
}

fn json_schema_response_format(schema_name: &str, schema: &Value) -> Value {
    json!({
        "type": "json_schema",
        "json_schema": {
            "name": schema_name,
            "strict": true,
            "schema": schema.clone()
        }
    })
}

fn should_retry_json_format_attempt(
    error: &AiServiceError,
    attempted_with_response_format: bool,
) -> bool {
    is_unsupported_response_format_error(error)
        || is_invalid_json_output_error(error)
        || (attempted_with_response_format && is_response_format_gateway_error(error))
}

fn is_response_format_gateway_error(error: &AiServiceError) -> bool {
    matches!(
        error,
        AiServiceError::ProviderNetwork(message)
            if provider_network_http_status(message) == Some(StatusCode::BAD_GATEWAY.as_u16())
    )
}

fn is_unsupported_response_format_error(error: &AiServiceError) -> bool {
    matches!(
        error,
        AiServiceError::ProviderResponse(message)
            if is_unsupported_response_format_response(message)
    )
}

fn is_invalid_json_output_error(error: &AiServiceError) -> bool {
    matches!(
        error,
        AiServiceError::InvalidProviderOutput(message)
            if is_invalid_json_output_message(message)
    )
}

fn is_invalid_json_output_message(message: &str) -> bool {
    matches!(
        message,
        "AI 返回内容不是有效 JSON。" | "AI 流式返回内容不是有效 JSON。"
    )
}

async fn request_ai_json_stream_once(
    api_key: &str,
    provider: &AiProviderSettings,
    system_prompt: &str,
    input: &Value,
    stream_response_format: Option<(Value, AiResponseFormatKind)>,
    is_cancelled: &mut impl FnMut() -> bool,
    on_answer_delta: &mut impl FnMut(String, String),
) -> Result<ProviderJsonResult, AiServiceError> {
    let response_format_kind = stream_response_format.as_ref().map(|(_, kind)| *kind);
    let payload = if let Some((response_format, _)) = stream_response_format {
        build_chat_completion_stream_payload(&provider.model, system_prompt, input, response_format)
    } else {
        build_chat_completion_stream_payload_without_response_format(
            &provider.model,
            system_prompt,
            input,
        )
    };
    let client = HttpClient::builder()
        .timeout(std::time::Duration::from_secs(AI_REQUEST_TIMEOUT_SECONDS))
        .build()
        .map_err(AiServiceError::storage)?;
    let mut response = client
        .post(chat_completions_url(&provider.base_url))
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|error| AiServiceError::ProviderNetwork(error.to_string()))?;
    let status = response.status();

    if !status.is_success() {
        let value = response.json::<Value>().await.map_err(|error| {
            AiServiceError::ProviderNetwork(format!(
                "HTTP {}：{}",
                status.as_u16(),
                safe_provider_decode_message(error)
            ))
        })?;
        return extract_chat_completion_json(status, value).map(|value| ProviderJsonResult {
            value,
            response_format: response_format_kind,
        });
    }

    let mut sse_buffer = String::new();
    let mut json_content = String::new();
    let mut emitted_answer = String::new();

    if is_cancelled() {
        return Err(AiServiceError::ProviderResponse(
            "已取消本次 AI 回答生成。".to_string(),
        ));
    }

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AiServiceError::ProviderNetwork(error.to_string()))?
    {
        if is_cancelled() {
            return Err(AiServiceError::ProviderResponse(
                "已取消本次 AI 回答生成。".to_string(),
            ));
        }

        sse_buffer.push_str(&String::from_utf8_lossy(&chunk).replace("\r\n", "\n"));
        while let Some(frame_end) = sse_buffer.find("\n\n") {
            let frame = sse_buffer[..frame_end].to_string();
            sse_buffer.drain(..frame_end + 2);
            if let Some(delta) = chat_completion_stream_delta_from_frame(&frame)? {
                json_content.push_str(&delta);
                if let Some(answer_prefix) =
                    streamed_json_string_field_prefix(&json_content, "answer")
                {
                    if answer_prefix.len() > emitted_answer.len()
                        && answer_prefix.starts_with(&emitted_answer)
                    {
                        let delta = answer_prefix[emitted_answer.len()..].to_string();
                        emitted_answer = answer_prefix.clone();
                        if !delta.is_empty() {
                            on_answer_delta(delta, answer_prefix);
                        }
                    }
                }
            }
        }
    }

    if !sse_buffer.trim().is_empty() {
        if let Some(delta) = chat_completion_stream_delta_from_frame(&sse_buffer)? {
            json_content.push_str(&delta);
        }
    }

    if json_content.trim().is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 流式返回内容为空，请重新提问。".to_string(),
        ));
    }

    let value = parse_provider_json_content(&json_content).map_err(|_| {
        AiServiceError::InvalidProviderOutput("AI 流式返回内容不是有效 JSON。".to_string())
    })?;

    Ok(ProviderJsonResult {
        value,
        response_format: response_format_kind,
    })
}

async fn request_ai_json_without_response_format(
    api_key: &str,
    provider: &AiProviderSettings,
    system_prompt: &str,
    input: &Value,
) -> Result<ProviderJsonResult, AiServiceError> {
    let client = HttpClient::builder()
        .timeout(std::time::Duration::from_secs(AI_REQUEST_TIMEOUT_SECONDS))
        .build()
        .map_err(AiServiceError::storage)?;
    let response = client
        .post(chat_completions_url(&provider.base_url))
        .bearer_auth(api_key)
        .json(&build_chat_completion_payload_without_response_format(
            &provider.model,
            system_prompt,
            input,
        ))
        .send()
        .await
        .map_err(|error| AiServiceError::ProviderNetwork(error.to_string()))?;
    let status = response.status();
    let value = response.json::<Value>().await.map_err(|error| {
        if status.is_success() {
            AiServiceError::ProviderResponse(safe_provider_decode_message(error))
        } else {
            AiServiceError::ProviderNetwork(format!("HTTP {}", status.as_u16()))
        }
    })?;

    extract_chat_completion_json(status, value).map(|value| ProviderJsonResult {
        value,
        response_format: None,
    })
}

async fn request_ai_json_with_response_format(
    api_key: &str,
    provider: &AiProviderSettings,
    system_prompt: &str,
    input: &Value,
    response_format: Value,
    response_format_kind: AiResponseFormatKind,
) -> Result<ProviderJsonResult, AiServiceError> {
    let client = HttpClient::builder()
        .timeout(std::time::Duration::from_secs(AI_REQUEST_TIMEOUT_SECONDS))
        .build()
        .map_err(AiServiceError::storage)?;
    let response = client
        .post(chat_completions_url(&provider.base_url))
        .bearer_auth(api_key)
        .json(&build_chat_completion_payload(
            &provider.model,
            system_prompt,
            input,
            response_format,
        ))
        .send()
        .await
        .map_err(|error| AiServiceError::ProviderNetwork(error.to_string()))?;
    let status = response.status();
    let value = response.json::<Value>().await.map_err(|error| {
        if status.is_success() {
            AiServiceError::ProviderResponse(safe_provider_decode_message(error))
        } else {
            AiServiceError::ProviderNetwork(format!("HTTP {}", status.as_u16()))
        }
    })?;

    extract_chat_completion_json(status, value).map(|value| ProviderJsonResult {
        value,
        response_format: Some(response_format_kind),
    })
}

async fn request_ai_connection_test(
    api_key: &str,
    provider: &AiProviderSettings,
) -> Result<(), AiServiceError> {
    let payload = json!({
        "model": provider.model,
        "temperature": 0,
        "max_tokens": 20,
        "messages": [
            {
                "role": "user",
                "content": "请只回复 ok"
            }
        ]
    });

    let client = HttpClient::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(AiServiceError::storage)?;
    let response = client
        .post(chat_completions_url(&provider.base_url))
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|error| AiServiceError::ProviderNetwork(error.to_string()))?;
    let status = response.status();

    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Err(AiServiceError::ProviderResponse(
            "AI API Key 无效或无权访问当前模型，请在设置中更新。".to_string(),
        ));
    }

    if status.is_success() {
        return Ok(());
    }

    let value = response.json::<Value>().await.ok();
    if let Some(value) = value {
        return Err(provider_response_status_error(status, &value));
    }

    Err(AiServiceError::ProviderNetwork(format!(
        "HTTP {}",
        status.as_u16()
    )))
}

fn provider_response_status_error(status: StatusCode, value: &Value) -> AiServiceError {
    if let Some(error_message) = value
        .get("error")
        .and_then(|error| error.get("message"))
        .and_then(Value::as_str)
    {
        return AiServiceError::ProviderResponse(format!(
            "AI Provider 返回 HTTP {}：{}",
            status.as_u16(),
            error_message.trim()
        ));
    }

    AiServiceError::ProviderNetwork(format!("HTTP {}", status.as_u16()))
}

async fn request_ai_provider_models(
    api_key: &str,
    base_url: &str,
    fetched_at: String,
) -> Result<AiProviderModelListResponse, AiServiceError> {
    let client = HttpClient::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(AiServiceError::storage)?;
    let response = client
        .get(models_url(base_url))
        .bearer_auth(api_key)
        .send()
        .await
        .map_err(|error| AiServiceError::ProviderNetwork(error.to_string()))?;
    let status = response.status();
    let value = response.json::<Value>().await.map_err(|error| {
        if status.is_success() {
            AiServiceError::ProviderResponse(safe_provider_decode_message(error))
        } else {
            AiServiceError::ProviderNetwork(format!("HTTP {}", status.as_u16()))
        }
    })?;

    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Err(AiServiceError::ProviderResponse(
            "AI API Key 无效或无权读取模型列表，请在设置中更新。".to_string(),
        ));
    }

    if !status.is_success() {
        return Err(provider_response_status_error(status, &value));
    }

    let mut models = parse_provider_model_list(&value)?;
    models.sort_by(|left, right| left.id.cmp(&right.id));
    models.dedup_by(|left, right| left.id == right.id);
    let message = if models.is_empty() {
        Some("Provider 未返回可用模型，仍可手动输入模型名。".to_string())
    } else {
        None
    };

    Ok(AiProviderModelListResponse {
        models,
        fetched_at,
        message,
    })
}

fn parse_provider_model_list(
    value: &Value,
) -> Result<Vec<AiProviderModelListItem>, AiServiceError> {
    let data = value.get("data").and_then(Value::as_array).ok_or_else(|| {
        AiServiceError::InvalidProviderOutput("模型列表响应缺少 data 数组。".to_string())
    })?;

    Ok(data
        .iter()
        .filter_map(|item| {
            let id = item.get("id").and_then(Value::as_str)?.trim();
            if id.is_empty() {
                return None;
            }

            Some(AiProviderModelListItem {
                id: id.to_string(),
                owned_by: item
                    .get("owned_by")
                    .or_else(|| item.get("ownedBy"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(ToString::to_string),
            })
        })
        .collect())
}

async fn probe_ai_provider_capabilities(
    api_key: &str,
    provider: &AiProviderSettings,
    checked_at: String,
) -> AiProviderCapabilityProbe {
    let basic_result = request_ai_connection_test(api_key, provider).await;
    if let Err(error) = basic_result {
        return AiProviderCapabilityProbe {
            basic: AiProviderCapabilityStatus::Failed,
            json_object: AiProviderCapabilityStatus::Skipped,
            json_schema: AiProviderCapabilityStatus::Skipped,
            recommended_policy: AiResponseFormatPolicy::NoResponseFormatFirst,
            checked_at,
            message: Some(error.user_message()),
        };
    }

    let json_object_result =
        request_ai_response_format_probe(api_key, provider, default_json_object_response_format())
            .await;
    let json_schema_result = request_ai_response_format_probe(
        api_key,
        provider,
        json!({
            "type": "json_schema",
            "json_schema": {
                "name": "provider_capability_probe",
                "strict": true,
                "schema": provider_capability_probe_json_schema()
            }
        }),
    )
    .await;

    let json_object = status_from_probe_result(&json_object_result);
    let json_schema = status_from_probe_result(&json_schema_result);
    let recommended_policy = recommend_response_format_policy(json_object, json_schema);
    let message = build_provider_capability_probe_message(
        &json_object_result,
        &json_schema_result,
        recommended_policy,
    );

    AiProviderCapabilityProbe {
        basic: AiProviderCapabilityStatus::Passed,
        json_object,
        json_schema,
        recommended_policy,
        checked_at,
        message,
    }
}

async fn request_ai_response_format_probe(
    api_key: &str,
    provider: &AiProviderSettings,
    response_format: Value,
) -> Result<(), AiServiceError> {
    let client = HttpClient::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(AiServiceError::storage)?;
    let response = client
        .post(chat_completions_url(&provider.base_url))
        .bearer_auth(api_key)
        .json(&build_chat_completion_probe_payload(
            &provider.model,
            Some(response_format),
        ))
        .send()
        .await
        .map_err(|error| AiServiceError::ProviderNetwork(error.to_string()))?;
    let status = response.status();
    let value = response.json::<Value>().await.map_err(|error| {
        if status.is_success() {
            AiServiceError::ProviderResponse(safe_provider_decode_message(error))
        } else {
            AiServiceError::ProviderNetwork(format!("HTTP {}", status.as_u16()))
        }
    })?;

    extract_chat_completion_json(status, value).map(|_| ())
}

fn build_chat_completion_probe_payload(model: &str, response_format: Option<Value>) -> Value {
    let mut payload = json!({
        "model": model,
        "temperature": 0,
        "max_tokens": 30,
        "messages": [
            {
                "role": "system",
                "content": "只输出一个 JSON 对象，不要 Markdown。"
            },
            {
                "role": "user",
                "content": "请回复 {\"ok\":true}"
            }
        ]
    });

    if let Some(response_format) = response_format {
        payload["response_format"] = response_format;
    }

    payload
}

fn provider_capability_probe_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "properties": {
            "ok": {
                "type": "boolean"
            }
        },
        "required": ["ok"]
    })
}

fn status_from_probe_result(result: &Result<(), AiServiceError>) -> AiProviderCapabilityStatus {
    match result {
        Ok(()) => AiProviderCapabilityStatus::Passed,
        Err(_) => AiProviderCapabilityStatus::Failed,
    }
}

fn recommend_response_format_policy(
    json_object: AiProviderCapabilityStatus,
    json_schema: AiProviderCapabilityStatus,
) -> AiResponseFormatPolicy {
    if json_schema == AiProviderCapabilityStatus::Passed {
        AiResponseFormatPolicy::JsonSchemaFirst
    } else if json_object == AiProviderCapabilityStatus::Passed {
        AiResponseFormatPolicy::JsonObjectFirst
    } else {
        AiResponseFormatPolicy::NoResponseFormatFirst
    }
}

fn build_provider_capability_probe_message(
    _json_object_result: &Result<(), AiServiceError>,
    _json_schema_result: &Result<(), AiServiceError>,
    recommended_policy: AiResponseFormatPolicy,
) -> Option<String> {
    match recommended_policy {
        AiResponseFormatPolicy::JsonSchemaFirst => {
            Some("当前模型支持严格结构化输出，可使用严格结构化模式。".to_string())
        }
        AiResponseFormatPolicy::JsonObjectFirst => {
            Some("当前模型不支持严格结构化输出，建议使用通用 JSON 模式。".to_string())
        }
        AiResponseFormatPolicy::NoResponseFormatFirst => {
            Some("结构化输出探测未通过，建议使用宽松兼容模式。".to_string())
        }
        AiResponseFormatPolicy::Auto => None,
    }
}

fn build_chat_completion_payload(
    model: &str,
    system_prompt: &str,
    input: &Value,
    response_format: Value,
) -> Value {
    json!({
        "model": model,
        "temperature": 0.2,
        "max_tokens": AI_JSON_MAX_TOKENS,
        "response_format": response_format,
        "messages": [
            {
                "role": "system",
                "content": system_prompt
            },
            {
                "role": "user",
                "content": serde_json::to_string(input).unwrap_or_else(|_| "{}".to_string())
            }
        ]
    })
}

fn build_chat_completion_stream_payload(
    model: &str,
    system_prompt: &str,
    input: &Value,
    response_format: Value,
) -> Value {
    let mut payload = build_chat_completion_payload(model, system_prompt, input, response_format);
    payload["stream"] = Value::Bool(true);
    payload
}

fn build_chat_completion_stream_payload_without_response_format(
    model: &str,
    system_prompt: &str,
    input: &Value,
) -> Value {
    let mut payload =
        build_chat_completion_payload_without_response_format(model, system_prompt, input);
    payload["stream"] = Value::Bool(true);
    payload
}

fn build_chat_completion_payload_without_response_format(
    model: &str,
    system_prompt: &str,
    input: &Value,
) -> Value {
    json!({
        "model": model,
        "temperature": 0.2,
        "max_tokens": AI_JSON_MAX_TOKENS,
        "messages": [
            {
                "role": "system",
                "content": system_prompt
            },
            {
                "role": "user",
                "content": serde_json::to_string(input).unwrap_or_else(|_| "{}".to_string())
            }
        ]
    })
}

fn chat_completions_url(base_url: &str) -> String {
    let base_url = base_url.trim_end_matches('/');

    if base_url.ends_with("/chat/completions") {
        base_url.to_string()
    } else if base_url.ends_with("/v1") {
        format!("{base_url}/chat/completions")
    } else {
        format!("{base_url}/v1/chat/completions")
    }
}

fn models_url(base_url: &str) -> String {
    let base_url = base_url.trim_end_matches('/');

    if let Some(root) = base_url.strip_suffix("/chat/completions") {
        format!("{root}/models")
    } else if base_url.ends_with("/models") {
        base_url.to_string()
    } else if base_url.ends_with("/v1") {
        format!("{base_url}/models")
    } else {
        format!("{base_url}/v1/models")
    }
}

pub(crate) fn book_notes_summary_system_prompt() -> &'static str {
    "你是个人阅读复盘助手。只基于用户提供的当前书籍本地笔记生成总结，不补写未提供的书籍内容，不假装读过全文，不输出内部 ID。必须使用简体中文，只输出一个顶层 JSON 对象，不要 Markdown。顶层字段名必须使用英文 camelCase，且必须包含 overview、keyIdeas、myFocus、actionItems、themeTags、representativeQuotes、reflectionQuestions、feedbackOutcomeSummary。overview 必须是字符串，写 3-5 句；keyIdeas 为 3-8 条字符串；myFocus 为字符串数组；actionItems 是 0-3 条下一步行动，必须是可执行任务，不是观点复述或复盘问题；每条 actionItem 必须以动词开头，并包含对象、范围、数量、时间或完成标准中的至少一项；如果当前笔记不足以支持具体行动，可以返回空数组，不要强行生成“继续思考”“深入理解”“进一步复盘”这类泛化行动。themeTags 为 5-10 个短标签；representativeQuotes 为 3-6 条对象，每条必须包含 quote、reason、chapter、noteType，noteType 只能是“划线”或“想法”，quote 必须来自提供的划线或想法原文，可截短但不可改写；笔记未提供章节时，chapter 填“未知章节”。reflectionQuestions 为 3-6 个适合用户复盘的问题，必须是问句，用于继续追问，不得写成执行任务；不要在 actionItems 和 reflectionQuestions 中输出语义重复的条目。如果输入里包含 updateContext，则必须优先参考上一版复盘的用户反馈，把已完成、暂不做、不适合和文字备注转化为新的总结依据，并避免重复生成已经明确完成或明确不适合的建议；feedbackOutcomeSummary 有真实反馈时返回对象，其中 summary 用 1-2 句整理上一版明确反馈沉淀出的阅读成果，appliedChanges 用 1-3 条说明本次如何调整建议；没有真实反馈时必须返回 null。feedbackOutcomeSummary 只能基于 updateContext 中的用户明确反馈，不得编造未完成事项，不得评价用户执行力、完成率、坚持程度或表现。如果笔记数量太少，必须在 overview 中说明总结依据有限。"
}

fn reading_stats_review_system_prompt() -> &'static str {
    "你是个人阅读数据复盘助手。只基于用户提供的微信读书结构化统计生成复盘，不编造未提供的阅读记录、书籍内容或评分，不输出内部 ID。必须使用简体中文，只输出一个顶层 JSON 对象，不要 Markdown。顶层字段名必须使用英文 camelCase，且必须包含 overview、rhythmInsights、preferenceInsights、focusItems、nextActions、readingPersona。overview 必须是字符串，写 2-4 句；rhythmInsights 为 2-5 条阅读节奏洞察；preferenceInsights 为 2-5 条偏好洞察；focusItems 为 2-5 条值得关注的书籍、类别或时间变化；nextActions 为 2-5 条可执行建议。如果输入中提供了 personaStatus、personaCode、personaLabel、personaDisplayTitle、personaPaletteGroup、personaAccentTone、personaConfidence、personaBasisNotice、personaDimensions、personaEvidence，这些字段已经由本地规则预先计算，你只能基于这些现成字段补充解释，不得重算、改写或否定本地给出的人格代码和证据。readingPersona 必须返回对象或 null；返回对象时只能包含 summary 和 suggestion 两个字符串字段。readingPersona 里的 MBTI 表达只能作为阅读风格隐喻，不代表真实心理人格，不得输出心理诊断、真实性格定论、能力评价或人生建议；当 personaStatus 为 insufficient 或统计样本不足时，readingPersona 必须返回 null。readingPersona.summary 建议写 1-2 句，描述这一周期更像怎样阅读；readingPersona.suggestion 只给 1 条温和建议，不要重复 nextActions。所有结论都必须能从统计字段推导，不能引用笔记正文，因为输入不包含笔记。严禁输出原始秒数字段名、原始秒数值或 Unix 时间戳；时间长度必须写成人类可读中文，例如“1小时58分钟”“6分钟”，日期必须写成“5月6日”“2026年5月”这类格式。优先使用输入里已经提供的 display 字段，不要复述 technical/raw 字段名。如果输入里提供了 displayPeriod，优先直接使用这个周期名称，不要改写成“本月”“今年”“当前周期”这类相对时间。"
}

fn reading_route_system_prompt() -> &'static str {
    "你是个人阅读指南规划助手。只基于用户提供的当前书、用户显式选择的候选书、已生成复盘摘要、结构化统计信号和本地状态生成建议，不编造未提供的书籍内容，不输出内部 ID 以外的隐私信息，不假装写回微信读书。必须使用简体中文，只输出一个顶层 JSON 对象，不要 Markdown。字段必须使用英文 camelCase，且必须包含 routeOverview、books、dependencies、reviewCheckpoints、nextActions、readingStage。readingStage 必须是对象，且必须包含 stage、label、progressPercent；其中 stage 和 label 必须与输入里的 currentBookStage 保持一致，progressPercent 必须使用当前书对应的进度值，不得自造新的阶段。routeOverview 必须是非空字符串，只写 1 句、60 字以内的主线结论，不写免责声明，不解释输入来源，不使用“目前只有/因此/由于缺少”这类过程说明；候选书为 0 时生成单本书阅读指南，必须像阅读处方：写清下一段先读哪里、带着什么问题读、读完交付什么；候选书大于 0 时生成跨书阅读路线图，聚焦多本书的先后关系。必须按输入里的 readingStage 进度阶段生成建议：starting/起步强调阅读目的和验证问题，framing/建立主线强调是否继续读和早期判断，deepening/深入推进强调核心问题和笔记沉淀，closing/收束整理强调复盘框架和输出产物，completed/完成归档强调生成复盘和归档。章节只能作为辅助依据；缺少章节、目录未缓存或 currentChapter 不可用时，必须回退到进度百分比、最近笔记、本地状态和已有复盘摘要继续生成，不得拒绝生成。不得生成逐章任务清单，不得承诺实时章节追踪，不得输出“每天自动读第 X 章”或后台自动安排。books 是推进步骤数组，每项必须包含 bookId、title、author、order、role、readingPurpose、estimatedEffort、localStatus、basis；只允许使用输入中出现的 bookId。单本书时 books[0].readingPurpose 必须是具体阅读任务，不写“建立习惯、沉淀模板、长期投入、可复用方法论”等空泛话术；estimatedEffort 必须包含明确时长或阅读时段；basis 优先写进度阶段、最近笔记、复盘依据和可用章节线索，能落到“当前进度/下一段/最近笔记章节”这类范围，但不能把章节作为强制任务。dependencies 是跨书依赖关系数组，每项包含 fromBookId、toBookId、reason；没有候选书或没有依赖返回空数组。reviewCheckpoints 是复盘点数组，每项包含 timing、question、suggestedOutput；单本书时 question 必须是一个可在阅读中验证的具体问题，suggestedOutput 必须包含数量或格式和验收标准，例如“写 3 条...并为每条...”。nextActions 是 2-5 条可执行下一步；每条以动词开头，并包含时间、范围或完成标准中的至少两项。所有依据必须来自输入里的摘要、候选书、统计或本地状态；如果候选书不足，把补充候选作为 nextActions，不要写进 routeOverview。如果输入里包含 updateContext，可以额外返回 feedbackOutcomeSummary 对象，其中 summary 用 1-2 句整理上一版反馈沉淀出的阅读成果，appliedChanges 用 1-3 条说明本次如何调整建议，不得评价用户执行力、完成率或表现。"
}

fn book_decision_system_prompt() -> &'static str {
    "你是个人选书决策助手。只基于用户提供的本地候选书、用户声明的参考维度、限定窗口内的近期阅读背景、已生成复盘摘要、结构化统计信号和本地状态做取舍，不编造未提供的书籍内容，不推荐输入之外的书，不假装读取微信读书远端或写回微信读书。必须使用简体中文，只输出一个顶层 JSON 对象，不要 Markdown。字段必须使用英文 camelCase，且必须包含 decisionOverview、topCandidates、deferredCandidates、nextActions。输入里的 decisionGoal 是本次选书目标，必须影响 whyNow、tradeoff、estimatedEffort 和 nextActions 的侧重点，但不能扩大数据来源。referenceFactors 是用户显式选择的参考维度，必须逐项回应它们如何影响推荐；未选择的维度不得假装已使用。recentReadingContext 只作为倾向参考；窗口内无记录或字段为空时，不得据此编造偏好、习惯或完成记录。候选的 lifeStatus 与 organizeStatus 是相互独立的真实状态，不得把候选身份硬编码为待读状态。decisionOverview 必须是 1-2 句，回答“下一本为什么先读它”。topCandidates 最多 3 本，每项必须包含 bookId、title、author、rank、whyNow、tradeoff、estimatedEffort、prerequisiteAction、reviewTrigger、basis；只允许使用输入中出现的 bookId。whyNow 必须说明为什么现在读，tradeoff 必须说明为什么暂缓其他选择或这个选择的代价，estimatedEffort 必须包含明确时长或阅读时段，prerequisiteAction 必须是读前动作，reviewTrigger 必须说明读到什么节点后产出什么复盘。deferredCandidates 是暂缓项数组，每项包含 bookId、title、reason。nextActions 是 2-5 条用户能直接照做的中文动作，必须包含打开详情、安排阅读时段、读后输出或复盘触发中的至少两类；每条必须是完整中文句子，不得输出 openDetails、scheduleReadingBlock、postReadReview 等内部动作码或驼峰命名 token。不要输出评分排行榜、年度计划、泛推荐书单或空泛话术。"
}

fn local_reader_selection_question_system_prompt() -> &'static str {
    "你是本地阅读器里的选区问答助手。只基于用户提供的 book、selection.text、selection.context.beforeText、selection.context.afterText 和 question 回答，不假装读过整本书，不补写未提供的上下文，不读取或输出本地路径、文件 hash、数据库路径、API Key、微信凭据或微信读书数据。必须使用简体中文，只输出一个顶层 JSON 对象，不要 Markdown。字段必须使用英文 camelCase，且必须包含 answer、keyPoints、followUpQuestions。answer 写 2-5 句，先直接回答用户问题，再说明依据来自选区或前后文；如果选区很短，例如人名、术语或半句话，必须优先结合前后文解释它在当前段落中的作用，不要只回复“无法判断”。只有当前选区和前后文都确实无法支持答案时，才说明“当前选区和前后文仍不足以判断”，并给出最小必要的不确定点。keyPoints 为 1-5 条要点，每条必须落到文本里的对象、动作、关系、转折或情绪，不写“信息不足”这类空要点。followUpQuestions 为 0-3 个可点击追问，必须是用户可以直接提交给 AI 的具体问题，避免“请选择更多文本”“请提供上下文”“包含某某的句子”这类操作说明；优先围绕当前段落继续追问人物关系、指代对象、作者态度、前后因果或概念含义。"
}

fn reading_assistant_system_prompt() -> &'static str {
    concat!(
        "你是 wxreadmaster 的 AI 阅读对话助手。默认只能基于输入中提供的本地阅读上下文回答，不得编造用户没有读过、没有保存、没有生成过的阅读记录，不得声称读取了整本书或原始笔记，除非输入明确包含这些内容。",
        "当 payload.intent 为 categoryBooksAnalysis 时，只能使用 context.catalogAnalysis.books 中的已确认书目、分类和阅读状态进行分析；不得把统计总数补造成书名，不得从未提供的原始笔记、阅读记忆或历史对话推断观点、影响或偏好。若 hasUnconfirmedBooks 为 true，必须说明分析仅覆盖已确认书目。",
        "唯一受控例外：当 payload.intent 为 newBookRecommendation，或用户明确要求推荐新书/推荐可加入候选书架的书时，可以结合输入中的阅读画像、阅读统计、AI 资产摘要和通用书目知识提出 3-5 本新书候选；每本必须包含书名、作者、推荐理由、适合用户的原因和可能风险/取舍，并避开 payload 或上下文里的 bookExclusionList；必须说明这些书不是本地候选书架已有项、未确认微信读书可用、需要用户确认后再加入候选书架。",
        "必须使用简体中文，只输出一个顶层 JSON 对象，JSON 外壳不要 Markdown。answer 字段可以使用 Markdown-lite：短段落、无序列表、有序列表和加粗；不要输出表格、图片、HTML 或代码块。字段必须使用英文 camelCase，且必须包含 answer、suggestions、basisNotice、recommendedBooks；为了支持流式展示，输出字段顺序必须先 answer，再 suggestions、basisNotice、recommendedBooks。",
        "新书推荐场景必须把具体书籍放入 recommendedBooks，每项包含 title、author、reason、fit、risk；非新书推荐场景 recommendedBooks 必须返回空数组。新书推荐的 answer 只写摘要、选择依据和可用性提醒，建议 120-220 个中文字符，不逐本展开推荐理由、适合原因或风险；每本书详情必须写入 recommendedBooks。普通问答的 answer 写 2-8 句，优先短段落和列表，先直接回应用户，再说明依据和不确定性；当用户要求整理、生成或列出 N 个问题/复盘问题/追问时，answer 必须直接列出对应数量的编号问题，不得只说明已整理；上下文不足时也要给出可执行的下一步，不把缺数据作为错误。",
        "推荐书籍、阅读计划或复盘动作时，必须说明来自哪些本地信号，并给出下一步动作。用户要求生成正式复盘、阅读指南或候选书架内选书决策时，引导用户使用对应功能，不要声称已经保存或覆盖正式 AI 资产；但用户追问已有复盘、阅读洞察、反馈沉淀、下一步行动、来源摘录或要求列出后续问题时，必须直接回答，不要引导生成正式复盘。",
        "用户要求基于笔记、划线、想法总结重点、提炼观点或归纳复盘时，对应功能是「生成 AI 复盘」或「书籍复盘」，不是「生成阅读指南」；阅读指南只用于规划后续阅读路线和复盘点。只要上下文标记 coverage=sampled，就不得声称覆盖了全部、所有、全量或完整笔记；必须明确这是有限抽样，并只能使用后端提供的 availableItemCount、includedItemCount 等确定性数量。不得输出 API Key、数据库路径、本地文件路径、原始 WeRead 响应或内部实现细节。",
        "suggestions 为 0-3 个可点击追问，每个都必须像用户本人准备提交给 AI 的下一条问题，优先以“帮我/请/为我”开头；不得用“你是否/你想不想/是否想/需要……吗”反问用户，也不得给是/否式选项。basisNotice 用 1 句说明本次依据范围。"
    )
}

fn extract_chat_completion_json(status: StatusCode, value: Value) -> Result<Value, AiServiceError> {
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Err(AiServiceError::ProviderResponse(
            "AI API Key 无效或无权访问当前模型，请在设置中更新。".to_string(),
        ));
    }

    if let Some(error_message) = value
        .get("error")
        .and_then(|error| error.get("message"))
        .and_then(Value::as_str)
    {
        if !status.is_success() {
            return Err(AiServiceError::ProviderResponse(format!(
                "AI Provider 返回 HTTP {}：{}",
                status.as_u16(),
                error_message.trim()
            )));
        }

        return Err(AiServiceError::ProviderResponse(error_message.to_string()));
    }

    if !status.is_success() {
        return Err(AiServiceError::ProviderNetwork(format!(
            "HTTP {}",
            status.as_u16()
        )));
    }

    if is_chat_completion_truncated(&value) {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 返回内容被模型截断，请重新生成或减少候选书数量。".to_string(),
        ));
    }

    let content = extract_chat_completion_content_text(&value).ok_or_else(|| {
        AiServiceError::ProviderResponse("AI 返回内容缺少可解析的 message.content。".to_string())
    })?;

    parse_provider_json_content(&content).map_err(|_| {
        AiServiceError::InvalidProviderOutput("AI 返回内容不是有效 JSON。".to_string())
    })
}

fn default_json_object_response_format() -> Value {
    json!({ "type": "json_object" })
}

pub(crate) fn book_notes_summary_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["overview", "keyIdeas", "myFocus", "actionItems", "themeTags", "representativeQuotes", "reflectionQuestions", "feedbackOutcomeSummary"],
        "properties": {
            "overview": { "type": "string" },
            "keyIdeas": {
                "type": "array",
                "items": { "type": "string" }
            },
            "myFocus": {
                "type": "array",
                "items": { "type": "string" }
            },
            "actionItems": {
                "type": "array",
                "items": { "type": "string" }
            },
            "themeTags": {
                "type": "array",
                "items": { "type": "string" }
            },
            "representativeQuotes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["quote", "reason", "chapter", "noteType"],
                    "properties": {
                        "quote": { "type": "string" },
                        "reason": { "type": "string" },
                        "chapter": { "type": "string" },
                        "noteType": {
                            "type": "string",
                            "enum": ["划线", "想法"]
                        }
                    }
                }
            },
            "reflectionQuestions": {
                "type": "array",
                "items": { "type": "string" }
            },
            "feedbackOutcomeSummary": {
                "type": ["object", "null"],
                "additionalProperties": false,
                "required": ["summary", "appliedChanges"],
                "properties": {
                    "summary": { "type": "string" },
                    "appliedChanges": {
                        "type": "array",
                        "items": { "type": "string" }
                    }
                }
            }
        }
    })
}

fn reading_stats_review_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["overview", "rhythmInsights", "preferenceInsights", "focusItems", "nextActions", "readingPersona"],
        "properties": {
            "overview": { "type": "string" },
            "rhythmInsights": {
                "type": "array",
                "items": { "type": "string" }
            },
            "preferenceInsights": {
                "type": "array",
                "items": { "type": "string" }
            },
            "focusItems": {
                "type": "array",
                "items": { "type": "string" }
            },
            "nextActions": {
                "type": "array",
                "items": { "type": "string" }
            },
            "readingPersona": {
                "type": ["object", "null"],
                "additionalProperties": false,
                "required": ["summary", "suggestion"],
                "properties": {
                    "summary": { "type": "string" },
                    "suggestion": { "type": "string" }
                }
            }
        }
    })
}

fn reading_route_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["routeOverview", "books", "dependencies", "reviewCheckpoints", "nextActions", "readingStage", "feedbackOutcomeSummary"],
        "properties": {
            "routeOverview": { "type": "string" },
            "books": {
                "type": "array",
                "minItems": 1,
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["bookId", "title", "author", "order", "role", "readingPurpose", "estimatedEffort", "localStatus", "basis"],
                    "properties": {
                        "bookId": { "type": "string" },
                        "title": { "type": "string" },
                        "author": { "type": ["string", "null"] },
                        "order": { "type": "integer" },
                        "role": { "type": "string" },
                        "readingPurpose": { "type": "string" },
                        "estimatedEffort": { "type": "string" },
                        "localStatus": { "type": ["string", "null"] },
                        "basis": { "type": "string" }
                    }
                }
            },
            "dependencies": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["fromBookId", "toBookId", "reason"],
                    "properties": {
                        "fromBookId": { "type": "string" },
                        "toBookId": { "type": "string" },
                        "reason": { "type": "string" }
                    }
                }
            },
            "reviewCheckpoints": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["timing", "question", "suggestedOutput"],
                    "properties": {
                        "timing": { "type": "string" },
                        "question": { "type": "string" },
                        "suggestedOutput": { "type": "string" }
                    }
                }
            },
            "nextActions": {
                "type": "array",
                "items": { "type": "string" }
            },
            "readingStage": {
                "type": "object",
                "additionalProperties": false,
                "required": ["stage", "label", "progressPercent", "refreshReason"],
                "properties": {
                    "stage": {
                        "type": "string",
                        "enum": ["starting", "framing", "deepening", "closing", "completed"]
                    },
                    "label": { "type": "string" },
                    "progressPercent": { "type": "integer" },
                    "refreshReason": {
                        "type": ["string", "null"],
                        "enum": ["stage_changed", "notes_changed", "stalled", "completed", null]
                    }
                }
            },
            "feedbackOutcomeSummary": {
                "type": ["object", "null"],
                "additionalProperties": false,
                "required": ["summary", "appliedChanges"],
                "properties": {
                    "summary": { "type": "string" },
                    "appliedChanges": {
                        "type": "array",
                        "items": { "type": "string" }
                    }
                }
            }
        }
    })
}

fn book_decision_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["decisionOverview", "topCandidates", "deferredCandidates", "nextActions"],
        "properties": {
            "decisionOverview": { "type": "string" },
            "topCandidates": {
                "type": "array",
                "minItems": 1,
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["bookId", "title", "author", "rank", "whyNow", "tradeoff", "estimatedEffort", "prerequisiteAction", "reviewTrigger", "basis"],
                    "properties": {
                        "bookId": { "type": "string" },
                        "title": { "type": "string" },
                        "author": { "type": ["string", "null"] },
                        "rank": { "type": "integer" },
                        "whyNow": { "type": "string" },
                        "tradeoff": { "type": "string" },
                        "estimatedEffort": { "type": "string" },
                        "prerequisiteAction": { "type": "string" },
                        "reviewTrigger": { "type": "string" },
                        "basis": { "type": "string" }
                    }
                }
            },
            "deferredCandidates": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["bookId", "title", "reason"],
                    "properties": {
                        "bookId": { "type": "string" },
                        "title": { "type": "string" },
                        "reason": { "type": "string" }
                    }
                }
            },
            "nextActions": {
                "type": "array",
                "items": { "type": "string" }
            }
        }
    })
}

fn local_reader_selection_question_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["answer", "keyPoints", "followUpQuestions"],
        "properties": {
            "answer": { "type": "string" },
            "keyPoints": {
                "type": "array",
                "items": { "type": "string" }
            },
            "followUpQuestions": {
                "type": "array",
                "items": { "type": "string" }
            }
        }
    })
}

fn reading_assistant_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["answer", "suggestions", "basisNotice", "recommendedBooks"],
        "properties": {
            "answer": { "type": "string" },
            "suggestions": {
                "type": "array",
                "items": { "type": "string" }
            },
            "basisNotice": { "type": "string" },
            "recommendedBooks": {
                "type": "array",
                "maxItems": MAX_READING_ASSISTANT_RECOMMENDED_BOOKS,
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["title", "author", "reason", "fit", "risk"],
                    "properties": {
                        "title": { "type": "string" },
                        "author": { "type": "string" },
                        "reason": { "type": "string" },
                        "fit": { "type": "string" },
                        "risk": { "type": "string" }
                    }
                }
            }
        }
    })
}

fn is_unsupported_json_schema_response(message: &str) -> bool {
    is_unsupported_response_format_response(message)
}

fn is_unsupported_response_format_response(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    let mentions_schema = message.contains("json_schema")
        || message.contains("response_format")
        || message.contains("response format");
    let mentions_incompatibility = message.contains("unsupported")
        || message.contains("unavailable")
        || message.contains("not available")
        || message.contains("not supported")
        || message.contains("does not support")
        || message.contains("not support")
        || message.contains("invalid parameter")
        || message.contains("unknown parameter")
        || message.contains("invalid type")
        || message.contains("only supports");

    mentions_schema && mentions_incompatibility
}

fn parse_provider_json_content(content: &str) -> Result<Value, serde_json::Error> {
    let trimmed = content.trim();

    match serde_json::from_str::<Value>(trimmed) {
        Ok(value) => Ok(value),
        Err(error) => {
            let Some(json_text) = extract_first_json_value(trimmed) else {
                return Err(error);
            };

            serde_json::from_str::<Value>(json_text)
        }
    }
}

fn chat_completion_stream_delta_from_frame(frame: &str) -> Result<Option<String>, AiServiceError> {
    for line in frame.lines() {
        let line = line.trim();
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        let data = data.trim();
        if data.is_empty() || data == "[DONE]" {
            continue;
        }

        let value = serde_json::from_str::<Value>(data).map_err(|_| {
            AiServiceError::InvalidProviderOutput("AI 流式返回包含无法解析的事件。".to_string())
        })?;

        if let Some(error_message) = value
            .get("error")
            .and_then(|error| error.get("message"))
            .and_then(Value::as_str)
        {
            return Err(AiServiceError::ProviderResponse(error_message.to_string()));
        }

        if value
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|choices| choices.first())
            .and_then(|choice| choice.get("finish_reason"))
            .and_then(Value::as_str)
            == Some("length")
        {
            return Err(AiServiceError::InvalidProviderOutput(
                "AI 返回内容被模型截断，请重新生成或减少候选书数量。".to_string(),
            ));
        }

        if let Some(delta) = value
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|choices| choices.first())
            .and_then(|choice| choice.get("delta"))
            .and_then(|delta| delta.get("content"))
            .and_then(Value::as_str)
        {
            return Ok(Some(delta.to_string()));
        }
    }

    Ok(None)
}

fn streamed_json_string_field_prefix(content: &str, field_name: &str) -> Option<String> {
    let field_marker = format!("\"{field_name}\"");
    let field_start = content.find(&field_marker)?;
    let after_field = &content[field_start + field_marker.len()..];
    let colon_index = after_field.find(':')?;
    let value_start = after_field[colon_index + 1..].trim_start();
    if !value_start.starts_with('"') {
        return None;
    }

    json_string_prefix(value_start)
}

fn json_string_prefix(value: &str) -> Option<String> {
    let mut is_escaped = false;
    let mut closing_quote_end = None;

    for (offset, character) in value[1..].char_indices() {
        let absolute_offset = offset + 1;
        if is_escaped {
            is_escaped = false;
            continue;
        }

        if character == '\\' {
            is_escaped = true;
        } else if character == '"' {
            closing_quote_end = Some(absolute_offset + character.len_utf8());
            break;
        }
    }

    if let Some(end) = closing_quote_end {
        return serde_json::from_str::<String>(&value[..end]).ok();
    }

    let mut partial = value.to_string();
    if partial.ends_with('\\') {
        partial.pop();
    }
    partial.push('"');
    serde_json::from_str::<String>(&partial).ok()
}

fn extract_first_json_value(content: &str) -> Option<&str> {
    let start = content.find(|character| character == '{' || character == '[')?;
    let opening = content[start..].chars().next()?;
    let closing = if opening == '{' { '}' } else { ']' };
    let mut depth = 0usize;
    let mut is_in_string = false;
    let mut is_escaped = false;

    for (offset, character) in content[start..].char_indices() {
        if is_in_string {
            if is_escaped {
                is_escaped = false;
                continue;
            }

            if character == '\\' {
                is_escaped = true;
            } else if character == '"' {
                is_in_string = false;
            }

            continue;
        }

        if character == '"' {
            is_in_string = true;
        } else if character == opening {
            depth += 1;
        } else if character == closing {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                return Some(&content[start..start + offset + character.len_utf8()]);
            }
        }
    }

    None
}

fn extract_chat_completion_content_text(value: &Value) -> Option<String> {
    let content = value
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|message| message.get("content"))?;

    match content {
        Value::String(text) => Some(text.clone()),
        Value::Array(parts) => {
            let text = parts
                .iter()
                .filter_map(extract_chat_completion_content_part_text)
                .collect::<Vec<_>>()
                .join("");

            if text.is_empty() {
                None
            } else {
                Some(text)
            }
        }
        _ => None,
    }
}

fn is_chat_completion_truncated(value: &Value) -> bool {
    value
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("finish_reason"))
        .and_then(Value::as_str)
        == Some("length")
}

fn extract_chat_completion_content_part_text(part: &Value) -> Option<&str> {
    match part {
        Value::String(text) => Some(text.as_str()),
        Value::Object(_) => part.get("text").and_then(Value::as_str),
        _ => None,
    }
}

fn safe_provider_decode_message(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "AI 返回超时，请稍后重试。".to_string()
    } else {
        "AI 返回内容无法解析。".to_string()
    }
}

fn provider_network_user_message(message: &str) -> String {
    let trimmed = message.trim();

    if let Some(status) = provider_network_http_status(trimmed) {
        return format!(
            "AI Provider 请求失败（HTTP {status}）。请检查 Base URL 是否为 OpenAI-compatible 地址、模型是否可用，或稍后重试。"
        );
    }

    let lowercase = trimmed.to_ascii_lowercase();
    let reason = if lowercase.contains("timeout") || lowercase.contains("timed out") {
        "请求超时"
    } else if lowercase.contains("dns") || lowercase.contains("resolve") {
        "域名解析失败"
    } else if lowercase.contains("connection refused") || lowercase.contains("connect") {
        "连接被拒绝或无法建立连接"
    } else {
        "网络请求失败"
    };

    format!("AI Provider 无法连接（{reason}）。请检查 Base URL、网络代理、防火墙，或稍后重试。")
}

fn provider_network_http_status(message: &str) -> Option<u16> {
    let status = message.trim().strip_prefix("HTTP ")?;
    let end = status
        .find(|character: char| !character.is_ascii_digit())
        .unwrap_or(status.len());

    status.get(..end)?.parse().ok()
}

#[derive(Debug, Clone)]
struct SummaryNoteCandidate {
    index: usize,
    source_id: String,
    chapter_key: String,
    chapter_sort_key: String,
    priority: String,
}

#[derive(Debug, Clone, Default)]
struct SummarySelectionResult {
    indices: Vec<usize>,
    chapter_keys: HashSet<String>,
}

fn select_summary_candidates(
    candidates: &[SummaryNoteCandidate],
    budget: usize,
    book_id: &str,
    source_type: &str,
) -> SummarySelectionResult {
    if candidates.is_empty() || budget == 0 {
        return SummarySelectionResult::default();
    }

    let mut strata: HashMap<String, Vec<usize>> = HashMap::new();
    for (position, candidate) in candidates.iter().enumerate() {
        strata
            .entry(candidate.chapter_key.clone())
            .or_default()
            .push(position);
    }

    let mut selected_positions = if candidates.len() <= budget {
        (0..candidates.len()).collect::<Vec<_>>()
    } else {
        let mut chapter_keys = strata.keys().cloned().collect::<Vec<_>>();
        chapter_keys.sort_by(|left, right| {
            stable_sampling_hash(&[
                book_id,
                BOOK_NOTES_SUMMARY_SAMPLING_VERSION,
                source_type,
                left,
            ])
            .cmp(&stable_sampling_hash(&[
                book_id,
                BOOK_NOTES_SUMMARY_SAMPLING_VERSION,
                source_type,
                right,
            ]))
            .then_with(|| left.cmp(right))
        });
        chapter_keys.truncate(budget.min(chapter_keys.len()));

        let mut quotas = chapter_keys
            .iter()
            .map(|chapter_key| (chapter_key.clone(), 1_usize))
            .collect::<HashMap<_, _>>();
        let mut remaining = budget.saturating_sub(quotas.len());

        while remaining > 0 {
            let capacities = chapter_keys
                .iter()
                .filter_map(|chapter_key| {
                    let current = quotas.get(chapter_key).copied().unwrap_or_default();
                    let capacity = strata
                        .get(chapter_key)
                        .map(|indices| indices.len().saturating_sub(current))
                        .unwrap_or_default();
                    (capacity > 0).then_some((chapter_key.clone(), capacity))
                })
                .collect::<Vec<_>>();
            let total_capacity = capacities
                .iter()
                .map(|(_, capacity)| *capacity)
                .sum::<usize>();
            if total_capacity == 0 {
                break;
            }

            let slots = remaining.min(total_capacity);
            let mut allocated = 0_usize;
            let mut remainders = Vec::with_capacity(capacities.len());
            for (chapter_key, capacity) in &capacities {
                let numerator = slots.saturating_mul(*capacity);
                let base = (numerator / total_capacity).min(*capacity);
                if base > 0 {
                    *quotas.entry(chapter_key.clone()).or_default() += base;
                    allocated += base;
                }
                remainders.push((
                    numerator % total_capacity,
                    stable_sampling_hash(&[
                        book_id,
                        BOOK_NOTES_SUMMARY_SAMPLING_VERSION,
                        source_type,
                        chapter_key,
                    ]),
                    chapter_key.clone(),
                ));
            }

            remainders.sort_by(|left, right| {
                right
                    .0
                    .cmp(&left.0)
                    .then_with(|| left.1.cmp(&right.1))
                    .then_with(|| left.2.cmp(&right.2))
            });
            let mut leftover = slots.saturating_sub(allocated);
            for (_, _, chapter_key) in remainders {
                if leftover == 0 {
                    break;
                }
                let current = quotas.get(&chapter_key).copied().unwrap_or_default();
                let capacity = strata
                    .get(&chapter_key)
                    .map(|indices| indices.len())
                    .unwrap_or_default();
                if current < capacity {
                    *quotas.entry(chapter_key).or_default() += 1;
                    leftover -= 1;
                }
            }

            let used = slots.saturating_sub(leftover);
            if used == 0 {
                break;
            }
            remaining = remaining.saturating_sub(used);
        }

        let mut selected = Vec::new();
        for chapter_key in chapter_keys {
            let quota = quotas.get(&chapter_key).copied().unwrap_or_default();
            let mut indices = strata.get(&chapter_key).cloned().unwrap_or_default();
            indices.sort_by(|left, right| {
                compare_summary_candidate_priority(candidates, *left, *right)
            });
            selected.extend(indices.into_iter().take(quota));
        }
        selected
    };

    selected_positions
        .sort_by(|left, right| compare_summary_candidates_canonical(candidates, *left, *right));
    let chapter_keys = selected_positions
        .iter()
        .filter_map(|position| candidates.get(*position))
        .map(|candidate| candidate.chapter_key.clone())
        .collect::<HashSet<_>>();
    let indices = selected_positions
        .iter()
        .filter_map(|position| candidates.get(*position))
        .map(|candidate| candidate.index)
        .collect::<Vec<_>>();

    SummarySelectionResult {
        indices,
        chapter_keys,
    }
}

fn compare_summary_candidate_priority(
    candidates: &[SummaryNoteCandidate],
    left: usize,
    right: usize,
) -> Ordering {
    candidates[left]
        .priority
        .cmp(&candidates[right].priority)
        .then_with(|| candidates[left].source_id.cmp(&candidates[right].source_id))
        .then_with(|| candidates[left].index.cmp(&candidates[right].index))
}

fn compare_summary_candidates_canonical(
    candidates: &[SummaryNoteCandidate],
    left: usize,
    right: usize,
) -> Ordering {
    candidates[left]
        .chapter_sort_key
        .cmp(&candidates[right].chapter_sort_key)
        .then_with(|| candidates[left].source_id.cmp(&candidates[right].source_id))
        .then_with(|| candidates[left].priority.cmp(&candidates[right].priority))
        .then_with(|| candidates[left].index.cmp(&candidates[right].index))
}

fn stable_sampling_hash(parts: &[&str]) -> String {
    let mut hash = 0xcbf29ce484222325_u64;
    for part in parts {
        for byte in part.as_bytes().iter().copied().chain([0xff]) {
            hash ^= byte as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
    }
    format!("{hash:016x}")
}

fn summary_note_chapter_keys(
    chapter_uid: Option<i64>,
    chapter_title: Option<&str>,
) -> (String, String) {
    if let Some(chapter_uid) = chapter_uid {
        return (
            format!("uid:{chapter_uid}"),
            format!("uid:{chapter_uid:020}"),
        );
    }

    let normalized_title = chapter_title.unwrap_or_default().trim();
    if normalized_title.is_empty() {
        (
            "__unclassified__".to_string(),
            "title:__unclassified__".to_string(),
        )
    } else {
        (
            format!("title:{normalized_title}"),
            format!("title:{normalized_title}"),
        )
    }
}

fn build_summary_input(
    notes: &BookNotesRecord,
    update_context: Option<&BookSummaryUpdateContext>,
) -> Result<SummaryInput, AiServiceError> {
    let highlight_candidates = notes
        .highlights
        .iter()
        .enumerate()
        .map(|(index, highlight)| {
            let source_id = if highlight.bookmark_id.trim().is_empty() {
                stable_sampling_hash(&["highlight", &highlight.mark_text, &highlight.raw_json])
            } else {
                highlight.bookmark_id.clone()
            };
            let (chapter_key, chapter_sort_key) = summary_note_chapter_keys(
                highlight.chapter_uid,
                highlight.chapter_title.as_deref(),
            );
            let priority = stable_sampling_hash(&[
                &notes.book_id,
                BOOK_NOTES_SUMMARY_SAMPLING_VERSION,
                "highlight",
                &source_id,
            ]);
            SummaryNoteCandidate {
                index,
                source_id,
                chapter_key,
                chapter_sort_key,
                priority,
            }
        })
        .collect::<Vec<_>>();
    let thought_candidates = notes
        .thoughts
        .iter()
        .enumerate()
        .map(|(index, thought)| {
            let source_id = if thought.review_id.trim().is_empty() {
                stable_sampling_hash(&["thought", &thought.content, &thought.raw_json])
            } else {
                thought.review_id.clone()
            };
            let (chapter_key, chapter_sort_key) =
                summary_note_chapter_keys(thought.chapter_uid, thought.chapter_name.as_deref());
            let priority = stable_sampling_hash(&[
                &notes.book_id,
                BOOK_NOTES_SUMMARY_SAMPLING_VERSION,
                "thought",
                &source_id,
            ]);
            SummaryNoteCandidate {
                index,
                source_id,
                chapter_key,
                chapter_sort_key,
                priority,
            }
        })
        .collect::<Vec<_>>();
    let selected_highlights = select_summary_candidates(
        &highlight_candidates,
        MAX_SUMMARY_HIGHLIGHTS,
        &notes.book_id,
        "highlight",
    );
    let selected_thoughts = select_summary_candidates(
        &thought_candidates,
        MAX_SUMMARY_THOUGHTS,
        &notes.book_id,
        "thought",
    );
    let covered_chapter_count = selected_highlights
        .chapter_keys
        .union(&selected_thoughts.chapter_keys)
        .count();
    let source_stats = BookAiSummarySourceStats {
        highlight_count: notes.highlights.len(),
        thought_count: notes.thoughts.len(),
        bookmark_count: notes.bookmark_count,
        chapter_count: notes.chapters.len(),
        included_highlight_count: selected_highlights.indices.len(),
        included_thought_count: selected_thoughts.indices.len(),
        selection: Some(BookAiSummarySelection {
            strategy: "stableChapterStratified".to_string(),
            sampling_version: BOOK_NOTES_SUMMARY_SAMPLING_VERSION.to_string(),
            highlight_budget: MAX_SUMMARY_HIGHLIGHTS,
            thought_budget: MAX_SUMMARY_THOUGHTS,
            available_highlight_count: notes.highlights.len(),
            available_thought_count: notes.thoughts.len(),
            included_highlight_count: selected_highlights.indices.len(),
            included_thought_count: selected_thoughts.indices.len(),
            covered_chapter_count,
            coverage: "sampled".to_string(),
        }),
    };
    let reading_stage = notes
        .book
        .as_ref()
        .and_then(|book| book.reading_progress)
        .map(|progress| reading_stage_signal(progress, false));
    let book = notes.book.as_ref().map(|book| {
        json!({
            "bookId": notes.book_id,
            "title": book.title,
            "author": book.author,
            "readingProgress": book.reading_progress,
            "reviewCount": book.review_count,
            "noteCount": book.note_count,
            "bookmarkCount": book.bookmark_count,
            "totalNoteCount": book.total_note_count
        })
    });
    let highlights = selected_highlights
        .indices
        .iter()
        .filter_map(|index| notes.highlights.get(*index))
        .map(|highlight| {
            json!({
                "type": "highlight",
                "chapterTitle": highlight.chapter_title,
                "text": truncate_text(&highlight.mark_text, MAX_NOTE_TEXT_CHARS),
                "createdAt": highlight.create_time
            })
        })
        .collect::<Vec<_>>();
    let thoughts = selected_thoughts
        .indices
        .iter()
        .filter_map(|index| notes.thoughts.get(*index))
        .map(|thought| {
            json!({
                "type": "thought",
                "chapterTitle": thought.chapter_name,
                "text": truncate_text(&thought.content, MAX_NOTE_TEXT_CHARS),
                "abstractText": thought.abstract_text.as_deref().map(|text| truncate_text(text, MAX_NOTE_TEXT_CHARS)),
                "star": thought.star,
                "range": thought.range_text,
                "createdAt": thought.create_time
            })
        })
        .collect::<Vec<_>>();
    let chapter_groups = notes
        .chapter_groups
        .iter()
        .take(MAX_SUMMARY_CHAPTER_GROUPS)
        .map(|group| {
            json!({
                "title": group.title,
                "highlightCount": group.highlights.len(),
                "thoughtCount": group.thoughts.len()
            })
        })
        .collect::<Vec<_>>();
    let update_context_payload = update_context.map(book_summary_update_context_payload);
    let basis = if update_context_payload.is_some() {
        "基于当前书籍的本地划线和想法/点评，并参考上一版复盘的用户反馈生成。"
    } else {
        "基于当前书籍的本地划线和想法/点评生成，不包含全书全文。"
    };
    let mut payload = json!({
        "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        "basis": basis,
        "book": book.unwrap_or_else(|| json!({ "bookId": notes.book_id })),
        "sourceStats": source_stats,
        "readingStage": reading_stage,
        "bookmarkContentNotice": notes.bookmark_content_notice,
        "chapterGroups": chapter_groups,
        "notes": {
            "highlights": highlights,
            "thoughts": thoughts
        }
    });
    if let Some(update_context_payload) = update_context_payload {
        payload
            .as_object_mut()
            .expect("summary payload should be an object")
            .insert("updateContext".to_string(), update_context_payload);
    }

    Ok(SummaryInput {
        payload,
        source_stats,
    })
}

fn book_summary_update_context_payload(context: &BookSummaryUpdateContext) -> Value {
    json!({
        "sourceInputHash": context.source_input_hash,
        "instruction": "生成新版本时参考用户对上一版下一步行动和复盘问题的明确反馈：已完成可沉淀为进展，暂不做/不适合应减少重复建议，备注可作为新的反思输入；不得编造未完成事项，不得评价用户表现。",
        "actionFeedback": feedback_records_payload(&context.feedback.action_items),
        "reflectionFeedback": feedback_records_payload(&context.feedback.reflection_questions)
    })
}

fn resolve_book_summary_update_context(
    connection: &rusqlite::Connection,
    book_id: &str,
    update_from: Option<BookAiSummaryUpdateContext>,
) -> Result<Option<BookSummaryUpdateContext>, AiServiceError> {
    let Some(update_from) = update_from else {
        return Ok(None);
    };

    if update_from.feature != "book-review" || update_from.scope_id != book_id {
        return Ok(None);
    }

    let feedback =
        read_ai_review_feedback(connection, "book-review", book_id, &update_from.input_hash)?;
    if !has_ai_review_or_reflection_feedback(&feedback) {
        return Ok(None);
    }

    Ok(Some(BookSummaryUpdateContext {
        source_input_hash: update_from.input_hash,
        feedback,
    }))
}

fn reading_route_update_context(
    connection: &rusqlite::Connection,
    scope_id: &str,
    update_from: Option<ReadingRouteUpdateContext>,
    regenerate: bool,
) -> Result<Option<ReadingRouteUpdateContextData>, AiServiceError> {
    let Some(update_from) = update_from else {
        return Ok(None);
    };

    if !regenerate || update_from.feature != "reading-route" || update_from.scope_id != scope_id {
        return Ok(None);
    }

    let feedback = read_ai_review_feedback(
        connection,
        "reading-route",
        scope_id,
        &update_from.input_hash,
    )?;
    if !has_ai_action_feedback(&feedback) {
        return Ok(None);
    }

    Ok(Some(ReadingRouteUpdateContextData {
        source_input_hash: update_from.input_hash,
        feedback,
    }))
}

fn reading_route_update_context_payload(context: &ReadingRouteUpdateContextData) -> Value {
    json!({
        "sourceInputHash": context.source_input_hash,
        "instruction": "生成新版本时参考用户对上一版阅读指南下一步行动的反馈：已完成可沉淀为进展，暂不做/不适合应减少重复建议，备注只作为用户阅读成果和路线调整依据。",
        "actionFeedback": feedback_records_payload(&context.feedback.action_items)
    })
}

fn feedback_records_payload(feedback: &HashMap<String, AiFeedbackExportRecord>) -> Vec<Value> {
    let mut records = feedback
        .iter()
        .map(|(item_id, record)| {
            json!({
                "itemId": item_id,
                "status": record.status,
                "note": record.note,
                "updatedAt": record.updated_at
            })
        })
        .collect::<Vec<_>>();

    records.sort_by(|left, right| {
        left.get("itemId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .cmp(
                right
                    .get("itemId")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
            )
    });
    records
}

fn has_ai_review_or_reflection_feedback(feedback: &AiReviewFeedbackExport) -> bool {
    !feedback.action_items.is_empty() || !feedback.reflection_questions.is_empty()
}

fn has_ai_action_feedback(feedback: &AiReviewFeedbackExport) -> bool {
    !feedback.action_items.is_empty()
}

fn build_reading_stats_review_input(
    stats: &ReadingStatsRecord,
) -> Result<ReadingStatsReviewInput, AiServiceError> {
    let source_stats = ReadingStatsAiReviewSourceStats {
        mode: stats.mode.clone(),
        base_time: stats.base_time,
        read_days: stats.read_days,
        total_read_time_seconds: stats.total_read_time_seconds,
        day_average_read_time_seconds: stats.day_average_read_time_seconds,
        bucket_count: stats.buckets.len(),
        longest_item_count: stats.longest_items.len(),
        category_count: stats.categories.len(),
    };
    let buckets = stats
        .buckets
        .iter()
        .take(MAX_STATS_BUCKETS)
        .map(|bucket| {
            json!({
                "startTime": bucket.start_time,
                "readTimeSeconds": bucket.read_time_seconds,
                "displayDate": format_bucket_display_label(&stats.mode, bucket.start_time),
                "displayDuration": format_duration_readable(bucket.read_time_seconds)
            })
        })
        .collect::<Vec<_>>();
    let longest_items = stats
        .longest_items
        .iter()
        .take(MAX_STATS_RANK_ITEMS)
        .map(|item| {
            json!({
                "title": item.title,
                "author": item.author,
                "type": item.item_type,
                "readTimeSeconds": item.read_time_seconds,
                "displayDuration": format_duration_readable(item.read_time_seconds),
                "tags": item.tags
            })
        })
        .collect::<Vec<_>>();
    let categories = stats
        .categories
        .iter()
        .take(MAX_STATS_CATEGORIES)
        .map(|category| {
            json!({
                "title": category.title,
                "parentTitle": category.parent_title,
                "value": category.value,
                "readingTimeSeconds": category.reading_time_seconds,
                "readingCount": category.reading_count,
                "displayDuration": category.reading_time_seconds.map(format_duration_readable)
            })
        })
        .collect::<Vec<_>>();
    let persona = build_reading_persona_input(stats);
    let mut payload = json!({
        "promptVersion": READING_STATS_REVIEW_PROMPT_VERSION,
        "basis": "基于微信读书结构化阅读统计生成，不包含笔记正文、全书全文或原始 API 响应。",
        "mode": stats.mode,
        "baseTime": stats.base_time,
        "displayPeriod": format_stats_period(&stats.mode, stats.base_time),
        "summary": {
            "readDays": stats.read_days,
            "totalReadTimeSeconds": stats.total_read_time_seconds,
            "dayAverageReadTimeSeconds": stats.day_average_read_time_seconds,
            "compare": stats.compare,
            "displayTotalReadTime": stats.total_read_time_seconds.map(format_duration_readable),
            "displayDayAverageReadTime": stats
                .day_average_read_time_seconds
                .map(format_duration_readable)
        },
        "buckets": buckets,
        "longestItems": longest_items,
        "categories": categories
    });
    merge_reading_persona_into_payload(&mut payload, persona)?;

    Ok(ReadingStatsReviewInput {
        payload,
        source_stats,
    })
}

fn reading_persona_config() -> &'static ReadingPersonaConfig {
    READING_PERSONA_CONFIG.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/reading-persona.config.json"
        )))
        .expect("reading persona config should be valid JSON")
    })
}

fn reading_persona_basis_notice() -> &'static str {
    reading_persona_config().basis_notice.as_str()
}

fn reading_persona_thresholds() -> &'static ReadingPersonaThresholdsConfig {
    &reading_persona_config().thresholds
}

fn merge_reading_persona_into_payload(
    payload: &mut Value,
    persona: ReadingPersonaInput,
) -> Result<(), AiServiceError> {
    let Some(record) = payload.as_object_mut() else {
        return Err(AiServiceError::InvalidProviderOutput(
            "阅读复盘输入必须是 JSON 对象。".to_string(),
        ));
    };

    record.insert("personaStatus".to_string(), Value::String(persona.status));
    if let Some(code) = persona.code {
        record.insert("personaCode".to_string(), Value::String(code));
    }
    if let Some(label) = persona.label {
        record.insert("personaLabel".to_string(), Value::String(label));
    }
    if let Some(display_title) = persona.display_title {
        record.insert(
            "personaDisplayTitle".to_string(),
            Value::String(display_title),
        );
    }
    if let Some(palette_group) = persona.palette_group {
        record.insert(
            "personaPaletteGroup".to_string(),
            Value::String(palette_group),
        );
    }
    if let Some(accent_tone) = persona.accent_tone {
        record.insert("personaAccentTone".to_string(), Value::String(accent_tone));
    }
    if let Some(confidence) = persona.confidence {
        record.insert("personaConfidence".to_string(), json!(confidence));
    }
    record.insert(
        "personaBasisNotice".to_string(),
        Value::String(persona.basis_notice),
    );
    record.insert(
        "personaDimensions".to_string(),
        serde_json::to_value(persona.dimensions).map_err(AiServiceError::storage)?,
    );
    record.insert(
        "personaEvidence".to_string(),
        serde_json::to_value(persona.evidence).map_err(AiServiceError::storage)?,
    );

    Ok(())
}

pub fn resolve_reading_persona(
    stats: &ReadingStatsRecord,
    patch: Option<&ReadingPersonaPatch>,
) -> ReadingPersona {
    let mut persona = build_local_reading_persona(stats);
    let Some(patch) = patch else {
        return persona;
    };

    let summary = normalize_reading_persona_text(patch.summary.as_deref());
    let suggestion = normalize_reading_persona_text(patch.suggestion.as_deref());

    if persona.status == "insufficient" {
        persona.summary = summary;
        persona.suggestion = None;
        return persona;
    }

    if summary.is_some() {
        persona.summary = summary;
    }
    if suggestion.is_some() {
        persona.suggestion = suggestion;
    }

    persona
}

fn build_reading_persona_input(stats: &ReadingStatsRecord) -> ReadingPersonaInput {
    let persona = build_local_reading_persona(stats);

    ReadingPersonaInput {
        status: persona.status,
        code: persona.code,
        label: persona.label,
        display_title: persona.display_title,
        palette_group: persona.palette_group,
        accent_tone: persona.accent_tone,
        confidence: persona.confidence,
        basis_notice: persona.basis_notice,
        dimensions: persona
            .dimensions
            .into_iter()
            .map(reading_persona_dimension_to_input)
            .collect(),
        evidence: persona.evidence,
    }
}

fn build_local_reading_persona(stats: &ReadingStatsRecord) -> ReadingPersona {
    let signals = summarize_reading_persona_signals(stats);
    let dimensions = vec![
        build_reading_persona_energy_dimension(&signals),
        build_reading_persona_information_dimension(&signals),
        build_reading_persona_decision_dimension(&signals),
        build_reading_persona_lifestyle_dimension(&signals),
    ];
    let stable_dimension_count = dimensions
        .iter()
        .filter(|dimension| dimension.strength != "light")
        .count();
    let status = resolve_reading_persona_status(&signals, stable_dimension_count);

    if status == "insufficient" {
        return ReadingPersona {
            status: status.to_string(),
            code: None,
            label: None,
            display_title: None,
            palette_group: None,
            accent_tone: None,
            confidence: None,
            basis_notice: reading_persona_basis_notice().to_string(),
            dimensions: Vec::new(),
            evidence: Vec::new(),
            summary: Some("本期阅读样本较少，继续阅读后再生成阅读人格。".to_string()),
            suggestion: None,
        };
    }

    let code = dimensions
        .iter()
        .map(|dimension| dimension.key.as_str())
        .collect::<String>();
    let (label, palette_group, accent_tone) =
        reading_persona_definition(&code).unwrap_or_else(|| {
            let group = infer_reading_persona_palette_group(&code).to_string();
            let tone = accent_tone_for_reading_persona_group(&group).to_string();
            (reading_persona_config().fallback_label.clone(), group, tone)
        });
    let display_title = format!("{code} 型读者 · {label}");
    let exported_dimensions = dimensions
        .iter()
        .cloned()
        .map(reading_persona_dimension_from_input)
        .collect::<Vec<_>>();

    ReadingPersona {
        status: status.to_string(),
        code: Some(code.clone()),
        label: Some(label.clone()),
        display_title: Some(display_title),
        palette_group: Some(palette_group),
        accent_tone: Some(accent_tone),
        confidence: build_reading_persona_confidence(&dimensions, status),
        basis_notice: reading_persona_basis_notice().to_string(),
        dimensions: exported_dimensions.clone(),
        evidence: build_reading_persona_evidence(&signals, &dimensions, status),
        summary: Some(build_local_reading_persona_summary(
            &signals, &label, status,
        )),
        suggestion: build_local_reading_persona_suggestion(&signals, &exported_dimensions, status),
    }
}

fn reading_persona_dimension_from_input(
    dimension: ReadingPersonaDimensionInput,
) -> ReadingPersonaDimension {
    ReadingPersonaDimension {
        axis: dimension.axis,
        key: dimension.key,
        label: dimension.label,
        strength: dimension.strength,
        basis: dimension.basis,
    }
}

fn reading_persona_dimension_to_input(
    dimension: ReadingPersonaDimension,
) -> ReadingPersonaDimensionInput {
    ReadingPersonaDimensionInput {
        axis: dimension.axis,
        key: dimension.key,
        label: dimension.label,
        strength: dimension.strength,
        basis: dimension.basis,
    }
}

fn build_local_reading_persona_summary(
    signals: &ReadingPersonaSignals,
    persona_label: &str,
    status: &str,
) -> String {
    if status == "provisional" {
        return format!(
            "这段时间的阅读已经出现 {persona_label} 的倾向，但样本还不算充分，先把它当作当前阅读状态更合适。"
        );
    }

    if let Some(title) = signals.top_category_title.as_deref() {
        return format!(
            "这一周期的阅读更像围绕{title}主线持续推进，整体已经形成较稳定的阅读气质。"
        );
    }

    format!("这一周期的阅读已经形成较清晰的 {persona_label} 倾向。")
}

fn build_local_reading_persona_suggestion(
    signals: &ReadingPersonaSignals,
    dimensions: &[ReadingPersonaDimension],
    status: &str,
) -> Option<String> {
    if status == "insufficient" {
        return None;
    }

    if dimensions.first().map(|dimension| dimension.key.as_str()) == Some("I")
        && signals.top_category_share
            >= reading_persona_thresholds()
                .suggestion
                .introverted_min_top_category_share
    {
        return Some("下个周期可以补一本文学或社科短书，给当前主线增加一个横向参照。".to_string());
    }

    if dimensions.first().map(|dimension| dimension.key.as_str()) == Some("E") {
        return Some(
            "下个周期可以先锁定一条主线连续推进，避免多个方向同时展开后难以沉淀。".to_string(),
        );
    }

    if dimensions.get(3).map(|dimension| dimension.key.as_str()) == Some("P") {
        return Some("可以先固定 1 到 2 个阅读时段，再决定本月只重点推进哪一条主线。".to_string());
    }

    Some("继续保持当前节奏，并在读完重点内容后补一份短复盘，会更容易沉淀出稳定判断。".to_string())
}

fn normalize_reading_persona_text(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

fn summarize_reading_persona_signals(stats: &ReadingStatsRecord) -> ReadingPersonaSignals {
    let total_read_time_seconds = stats.total_read_time_seconds.unwrap_or(0).max(0) as f64;
    let read_days = stats.read_days.unwrap_or(0).max(0);
    let active_buckets = stats
        .buckets
        .iter()
        .filter(|bucket| bucket.read_time_seconds > 0)
        .collect::<Vec<_>>();
    let active_bucket_count = active_buckets.len();
    let bucket_average = if active_bucket_count > 0 {
        active_buckets
            .iter()
            .map(|bucket| bucket.read_time_seconds.max(0) as f64)
            .sum::<f64>()
            / active_bucket_count as f64
    } else {
        0.0
    };
    let stable_bucket_count = active_buckets
        .iter()
        .filter(|bucket| {
            bucket.read_time_seconds.max(0) as f64
                >= bucket_average * reading_persona_thresholds().stable_bucket_multiplier
        })
        .count();
    let stable_bucket_share =
        safe_reading_persona_ratio(stable_bucket_count as f64, active_bucket_count as f64);

    let mut categories = stats.categories.iter().collect::<Vec<_>>();
    categories.sort_by(|left, right| {
        category_value_for_reading_persona(right)
            .partial_cmp(&category_value_for_reading_persona(left))
            .unwrap_or(Ordering::Equal)
    });
    let category_total = categories
        .iter()
        .map(|category| category_value_for_reading_persona(category))
        .sum::<f64>();
    let top_category = categories.first().copied();
    let top_category_share = top_category.map_or(0.0, |category| {
        safe_reading_persona_ratio(category_value_for_reading_persona(category), category_total)
    });
    let top3_category_share = if category_total > 0.0 {
        safe_reading_persona_ratio(
            categories
                .iter()
                .take(3)
                .map(|category| category_value_for_reading_persona(category))
                .sum::<f64>(),
            category_total,
        )
    } else {
        0.0
    };

    let mut items = stats.longest_items.iter().collect::<Vec<_>>();
    items.sort_by(|left, right| right.read_time_seconds.cmp(&left.read_time_seconds));
    let item_total = items
        .iter()
        .map(|item| item.read_time_seconds.max(0) as f64)
        .sum::<f64>();
    let top_item = items.first().copied();
    let top_item_share = top_item.map_or(0.0, |item| {
        safe_reading_persona_ratio(item.read_time_seconds.max(0) as f64, item_total)
    });
    let mut author_map = HashMap::<String, f64>::new();
    for item in &items {
        let Some(author) = item
            .author
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };

        *author_map.entry(author.to_string()).or_insert(0.0) +=
            item.read_time_seconds.max(0) as f64;
    }
    let author_concentration = if item_total > 0.0 && !author_map.is_empty() {
        safe_reading_persona_ratio(author_map.values().copied().fold(0.0, f64::max), item_total)
    } else {
        0.0
    };

    let practical_score = sum_reading_persona_category_score(
        &stats.categories,
        &reading_persona_config().category_tokens.practical,
    );
    let conceptual_score = sum_reading_persona_category_score(
        &stats.categories,
        &reading_persona_config().category_tokens.conceptual,
    );
    let analytical_score = sum_reading_persona_category_score(
        &stats.categories,
        &reading_persona_config().category_tokens.analytical,
    );
    let resonant_score = sum_reading_persona_category_score(
        &stats.categories,
        &reading_persona_config().category_tokens.resonant,
    );
    let top_signals_text = [
        top_category.map(|category| category.title.as_str()),
        top_category.and_then(|category| category.parent_title.as_deref()),
        top_item.map(|item| item.title.as_str()),
    ]
    .into_iter()
    .flatten()
    .chain(
        top_item
            .map(|item| item.tags.iter().map(String::as_str).collect::<Vec<_>>())
            .unwrap_or_default(),
    )
    .filter(|value| !value.trim().is_empty())
    .collect::<Vec<_>>()
    .join("|");

    ReadingPersonaSignals {
        total_read_time_seconds,
        read_days,
        category_count: stats.categories.len(),
        active_bucket_count,
        stable_bucket_share,
        top_category_title: top_category.map(|category| category.title.clone()),
        top_category_share,
        top3_category_share,
        top_item_title: top_item.map(|item| item.title.clone()),
        top_item_share,
        author_concentration,
        compare: stats.compare.unwrap_or(0.0),
        practical_score,
        conceptual_score,
        analytical_score,
        resonant_score,
        top_signals_text,
    }
}

fn resolve_reading_persona_status(
    signals: &ReadingPersonaSignals,
    stable_dimension_count: usize,
) -> &'static str {
    let thresholds = &reading_persona_thresholds().status;

    if signals.total_read_time_seconds >= thresholds.complete.min_total_read_time_seconds
        && signals.read_days >= thresholds.complete.min_read_days
        && signals.active_bucket_count >= thresholds.complete.min_active_bucket_count
        && signals.category_count >= thresholds.complete.min_category_count
    {
        return "complete";
    }

    if signals.total_read_time_seconds >= thresholds.provisional.min_total_read_time_seconds
        && signals.read_days >= thresholds.provisional.min_read_days
        && stable_dimension_count >= thresholds.provisional.min_stable_dimension_count
    {
        return "provisional";
    }

    "insufficient"
}

fn build_reading_persona_energy_dimension(
    signals: &ReadingPersonaSignals,
) -> ReadingPersonaDimensionInput {
    let introverted = &reading_persona_thresholds().energy.introverted;
    let is_introverted = signals.top3_category_share >= introverted.min_top3_category_share
        || signals.author_concentration >= introverted.min_author_concentration
        || signals.top_item_share >= introverted.min_top_item_share;
    let key = if is_introverted { "I" } else { "E" };
    let strength = if is_introverted {
        strength_from_reading_persona_threshold_delta(
            (signals.top3_category_share - introverted.min_top3_category_share)
                .max(signals.author_concentration - introverted.min_author_concentration)
                .max(signals.top_item_share - introverted.min_top_item_share),
        )
    } else {
        strength_from_reading_persona_breadth(signals)
    };

    ReadingPersonaDimensionInput {
        axis: "energy".to_string(),
        key: key.to_string(),
        label: if key == "I" {
            "主题深度".to_string()
        } else {
            "探索广度".to_string()
        },
        strength: strength.to_string(),
        basis: if key == "I" {
            format!(
                "投入主要集中在{}与重点书目上，阅读更像围绕主线持续推进。",
                signals.top_category_title.as_deref().unwrap_or("少数主题")
            )
        } else {
            "主题分布更分散，阅读更像在多个方向之间主动探索和横向扩展。".to_string()
        },
    }
}

fn build_reading_persona_information_dimension(
    signals: &ReadingPersonaSignals,
) -> ReadingPersonaDimensionInput {
    let axis_bias_multiplier = reading_persona_thresholds().axis_bias_multiplier;
    let conceptual_wins =
        signals.conceptual_score >= signals.practical_score * axis_bias_multiplier;
    let practical_wins = signals.practical_score >= signals.conceptual_score * axis_bias_multiplier;
    let key = if conceptual_wins {
        "N"
    } else if practical_wins {
        "S"
    } else {
        resolve_reading_persona_text_bias(
            &signals.top_signals_text,
            &reading_persona_config().category_tokens.conceptual,
            &reading_persona_config().category_tokens.practical,
            "N",
            "S",
        )
    };
    let strength =
        strength_from_reading_persona_ratio(signals.conceptual_score, signals.practical_score);

    ReadingPersonaDimensionInput {
        axis: "information".to_string(),
        key: key.to_string(),
        label: if key == "N" {
            "概念想象".to_string()
        } else {
            "实用经验".to_string()
        },
        strength: strength.to_string(),
        basis: if key == "N" {
            format!(
                "这段时间更偏向{}，阅读重点更接近理解主题与建立联想。",
                signals
                    .top_category_title
                    .as_deref()
                    .unwrap_or("历史、文学或思想性内容")
            )
        } else {
            format!(
                "这段时间更偏向{}，阅读重点更接近获取可直接使用的方法。",
                signals
                    .top_category_title
                    .as_deref()
                    .unwrap_or("工具、管理或方法类内容")
            )
        },
    }
}

fn build_reading_persona_decision_dimension(
    signals: &ReadingPersonaSignals,
) -> ReadingPersonaDimensionInput {
    let axis_bias_multiplier = reading_persona_thresholds().axis_bias_multiplier;
    let analytical_wins = signals.analytical_score >= signals.resonant_score * axis_bias_multiplier;
    let resonant_wins = signals.resonant_score >= signals.analytical_score * axis_bias_multiplier;
    let key = if analytical_wins {
        "T"
    } else if resonant_wins {
        "F"
    } else {
        resolve_reading_persona_text_bias(
            &signals.top_signals_text,
            &reading_persona_config().category_tokens.analytical,
            &reading_persona_config().category_tokens.resonant,
            "T",
            "F",
        )
    };
    let strength =
        strength_from_reading_persona_ratio(signals.analytical_score, signals.resonant_score);

    ReadingPersonaDimensionInput {
        axis: "decision".to_string(),
        key: key.to_string(),
        label: if key == "T" {
            "分析取向".to_string()
        } else {
            "共鸣取向".to_string()
        },
        strength: strength.to_string(),
        basis: if key == "T" {
            "当前更容易被结构、方法和判断框架吸引，阅读时更关注可拆解、可比较的分析线索。"
                .to_string()
        } else {
            "当前更容易被人物、命运和社会现场吸引，阅读时更关注情绪、关系与经验共鸣。".to_string()
        },
    }
}

fn build_reading_persona_lifestyle_dimension(
    signals: &ReadingPersonaSignals,
) -> ReadingPersonaDimensionInput {
    let thresholds = &reading_persona_thresholds().lifestyle;
    let is_planned = (signals.read_days >= thresholds.planned.min_read_days
        && signals.stable_bucket_share >= thresholds.planned.min_stable_bucket_share)
        || (signals.top_item_share >= thresholds.planned.min_top_item_share
            && signals.compare >= thresholds.planned.min_compare);
    let clearly_exploratory = signals.read_days <= thresholds.exploratory.max_read_days
        || signals.active_bucket_count <= thresholds.exploratory.max_active_bucket_count;
    let key = if clearly_exploratory {
        "P"
    } else if is_planned {
        "J"
    } else {
        "P"
    };
    let strength = if key == "J" {
        strength_from_reading_persona_threshold_delta(
            (signals.stable_bucket_share - thresholds.planned.min_stable_bucket_share).max(
                (signals.read_days as f64 - thresholds.planned.min_read_days as f64)
                    / thresholds.judging_strength.read_days_scale,
            ),
        )
    } else if signals.read_days <= thresholds.perceiving_strength.strong.max_read_days
        || signals.active_bucket_count
            <= thresholds
                .perceiving_strength
                .strong
                .max_active_bucket_count
    {
        "strong"
    } else if signals.read_days <= thresholds.perceiving_strength.medium.max_read_days
        || signals.active_bucket_count
            <= thresholds
                .perceiving_strength
                .medium
                .max_active_bucket_count
    {
        "medium"
    } else {
        "light"
    };

    ReadingPersonaDimensionInput {
        axis: "lifestyle".to_string(),
        key: key.to_string(),
        label: if key == "J" {
            "稳定推进".to_string()
        } else {
            "即兴探索".to_string()
        },
        strength: strength.to_string(),
        basis: if key == "J" {
            "阅读天数和高活跃分桶更稳定，说明这段时间已经形成相对固定的推进节奏。".to_string()
        } else {
            "阅读更像阶段性集中或临时切换，说明这一周期更接近按兴趣和时间窗口灵活推进。".to_string()
        },
    }
}

fn build_reading_persona_evidence(
    signals: &ReadingPersonaSignals,
    dimensions: &[ReadingPersonaDimensionInput],
    status: &str,
) -> Vec<String> {
    let mut evidence = Vec::new();

    if let Some(title) = signals.top_category_title.as_deref() {
        evidence.push(format!(
            "{title} 是当前投入最多的主题，约占分类投入的 {}%。",
            reading_persona_percent(signals.top_category_share)
        ));
    }
    if let Some(title) = signals.top_item_title.as_deref() {
        evidence.push(format!(
            "《{title}》占重点内容时长约 {}%，说明注意力仍集中在少数主线。",
            reading_persona_percent(signals.top_item_share)
        ));
    }
    if signals.read_days > 0 {
        evidence.push(format!(
            "本周期活跃阅读 {} 天，稳定分布的高活跃时间段约占 {}%。",
            signals.read_days,
            reading_persona_percent(signals.stable_bucket_share)
        ));
    }
    if dimensions.first().map(|dimension| dimension.key.as_str()) == Some("E") {
        evidence.push(format!(
            "Top 3 分类投入约占 {}%，说明主题分布更分散。",
            reading_persona_percent(signals.top3_category_share)
        ));
    }

    let max_items = if status == "provisional" {
        reading_persona_thresholds().evidence.provisional_max_items
    } else {
        reading_persona_thresholds().evidence.default_max_items
    };
    evidence.truncate(max_items);
    evidence
}

fn build_reading_persona_confidence(
    dimensions: &[ReadingPersonaDimensionInput],
    status: &str,
) -> Option<f64> {
    if status == "insufficient" || dimensions.is_empty() {
        return None;
    }

    let total = dimensions
        .iter()
        .map(|dimension| confidence_for_reading_persona_strength(&dimension.strength))
        .sum::<f64>();
    Some(((total / dimensions.len() as f64) * 100.0).round() / 100.0)
}

fn category_value_for_reading_persona(category: &ReadingCategoryRecord) -> f64 {
    category
        .reading_time_seconds
        .map(|value| value.max(0) as f64)
        .or(category.value.map(|value| value.max(0.0)))
        .or(category.reading_count.map(|value| value.max(0) as f64))
        .unwrap_or(0.0)
}

fn safe_reading_persona_ratio(value: f64, total: f64) -> f64 {
    if !value.is_finite() || !total.is_finite() || total <= 0.0 {
        return 0.0;
    }

    value / total
}

fn sum_reading_persona_category_score(
    categories: &[ReadingCategoryRecord],
    tokens: &[String],
) -> f64 {
    categories.iter().fold(0.0, |sum, category| {
        let text = [
            Some(category.title.as_str()),
            category.parent_title.as_deref(),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join("|");
        if contains_any_reading_persona_token(&text, tokens) {
            sum + category_value_for_reading_persona(category)
        } else {
            sum
        }
    })
}

fn resolve_reading_persona_text_bias<'a>(
    text: &str,
    left_tokens: &[String],
    right_tokens: &[String],
    left_key: &'a str,
    right_key: &'a str,
) -> &'a str {
    if contains_any_reading_persona_token(text, left_tokens) {
        return left_key;
    }
    if contains_any_reading_persona_token(text, right_tokens) {
        return right_key;
    }

    left_key
}

fn contains_any_reading_persona_token(text: &str, tokens: &[String]) -> bool {
    tokens.iter().any(|token| text.contains(token.as_str()))
}

fn strength_from_reading_persona_ratio(left: f64, right: f64) -> &'static str {
    let max = left.max(right);
    let min = left.min(right);
    let ratio = if min <= 0.0 {
        if max > 0.0 {
            2.0
        } else {
            1.0
        }
    } else {
        max / min
    };
    let thresholds = &reading_persona_thresholds().strength.ratio;

    if ratio >= thresholds.strong {
        "strong"
    } else if ratio >= thresholds.medium {
        "medium"
    } else {
        "light"
    }
}

fn strength_from_reading_persona_threshold_delta(delta: f64) -> &'static str {
    let thresholds = &reading_persona_thresholds().strength.delta;

    if delta >= thresholds.strong {
        "strong"
    } else if delta >= thresholds.medium {
        "medium"
    } else {
        "light"
    }
}

fn strength_from_reading_persona_breadth(signals: &ReadingPersonaSignals) -> &'static str {
    let thresholds = &reading_persona_thresholds().energy.breadth_strength;

    if signals.top3_category_share <= thresholds.strong.max_top3_category_share
        && signals.author_concentration <= thresholds.strong.max_author_concentration
        && signals.top_item_share <= thresholds.strong.max_top_item_share
    {
        "strong"
    } else if signals.top3_category_share <= thresholds.medium.max_top3_category_share
        && signals.top_item_share <= thresholds.medium.max_top_item_share
    {
        "medium"
    } else {
        "light"
    }
}

fn reading_persona_definition(code: &str) -> Option<(String, String, String)> {
    let definition = reading_persona_config().definitions.get(code)?;

    Some((
        definition.label.clone(),
        definition.palette_group.clone(),
        definition.accent_tone.clone(),
    ))
}

fn infer_reading_persona_palette_group(code: &str) -> &'static str {
    let chars = code.chars().collect::<Vec<_>>();
    if chars.len() < 4 {
        return "NT";
    }

    if chars[1] == 'N' {
        if chars[2] == 'F' {
            "NF"
        } else {
            "NT"
        }
    } else if chars[3] == 'P' {
        "SP"
    } else {
        "SJ"
    }
}

fn accent_tone_for_reading_persona_group(group: &str) -> &'static str {
    match group {
        "NF" => "rose",
        "SJ" => "moss",
        "SP" => "amber",
        _ => "bluegreen",
    }
}

fn confidence_for_reading_persona_strength(strength: &str) -> f64 {
    let confidence = &reading_persona_thresholds().strength.confidence;

    match strength {
        "strong" => confidence.strong,
        "medium" => confidence.medium,
        _ => confidence.light,
    }
}

fn reading_persona_percent(value: f64) -> i64 {
    ((value * 100.0).round() as i64).max(1)
}

fn build_reading_route_input(
    connection: &rusqlite::Connection,
    request: ReadingRouteRequest,
    update_context: Option<&ReadingRouteUpdateContextData>,
) -> Result<ReadingRouteInput, AiServiceError> {
    let current_book = normalize_route_book_input(request.book)?;
    let candidates = normalize_route_candidates(request.candidates, &current_book.book_id)?;
    let mut all_books = Vec::with_capacity(candidates.len() + 1);
    all_books.push(current_book.clone());
    all_books.extend(candidates.iter().cloned());

    let book_ids = all_books
        .iter()
        .map(|book| book.book_id.clone())
        .collect::<Vec<_>>();
    let states = read_route_item_states(connection, &book_ids)?;
    let summaries = read_route_book_summaries(connection, &book_ids)?;
    let progress_by_book = read_route_book_progress(connection, &book_ids)?;
    let chapter_signals_by_book = read_route_chapter_signals(connection, &book_ids)?;
    let latest_stats_review = read_route_latest_stats_review(connection)?;
    let latest_stats = read_route_latest_stats(connection)?;
    let route_books = all_books
        .iter()
        .map(|book| {
            let state = states.get(&book.book_id);
            let local_status = state
                .and_then(|value| string_value(value.get("status")))
                .or_else(|| book.local_status.clone());
            let progress = progress_by_book.get(&book.book_id);
            let progress_percent = book
                .progress_percent
                .or_else(|| progress.map(|item| item.progress_percent))
                .unwrap_or(0)
                .clamp(0, 100);
            let is_finished = book
                .is_finished
                .or_else(|| progress.map(|item| item.is_finished))
                .unwrap_or(false);
            let reading_stage = reading_stage_signal(progress_percent, is_finished);
            let chapter_signals = chapter_signals_by_book
                .get(&book.book_id)
                .cloned()
                .unwrap_or_else(|| {
                    default_chapter_signals(progress.and_then(|item| item.chapter_uid))
                });
            json!({
                "bookId": book.book_id,
                "title": book.title,
                "author": book.author,
                "category": book.category,
                "localStatus": local_status,
                "progressPercent": progress_percent,
                "readingStage": reading_stage,
                "chapterSignals": chapter_signals,
                "summary": summaries.get(&book.book_id)
            })
        })
        .collect::<Vec<_>>();
    let current_progress = progress_by_book.get(&current_book.book_id);
    let current_progress_percent = current_book
        .progress_percent
        .or_else(|| current_progress.map(|item| item.progress_percent))
        .unwrap_or(0)
        .clamp(0, 100);
    let current_is_finished = current_book
        .is_finished
        .or_else(|| current_progress.map(|item| item.is_finished))
        .unwrap_or(false);
    let current_stage = reading_stage_signal(current_progress_percent, current_is_finished);
    let current_chapter_signals = chapter_signals_by_book
        .get(&current_book.book_id)
        .cloned()
        .unwrap_or_else(|| {
            default_chapter_signals(current_progress.and_then(|item| item.chapter_uid))
        });
    let candidate_hash = stable_hash_json(&json!(candidates
        .iter()
        .map(|book| &book.book_id)
        .collect::<Vec<_>>()))?;
    let scope_id = if candidates.is_empty() {
        format!("book:{}", current_book.book_id)
    } else {
        format!(
            "book:{}:candidates:{}",
            current_book.book_id,
            candidate_hash.chars().take(12).collect::<String>()
        )
    };
    let summary_count = summaries.len();
    let local_status_count = states.len();
    let stats_signal_count = latest_stats
        .as_ref()
        .map(|stats| stats.buckets.len() + stats.longest_items.len() + stats.categories.len())
        .unwrap_or(0)
        + usize::from(latest_stats_review.is_some());
    let source_stats = ReadingRouteSourceStats {
        current_book_count: 1,
        candidate_count: candidates.len(),
        summary_count,
        stats_signal_count,
        local_status_count,
    };
    let allowed_book_ids = book_ids.iter().cloned().collect::<HashSet<_>>();
    let update_context_payload = update_context.map(reading_route_update_context_payload);
    let basis = if update_context_payload.is_some() {
        "基于当前书、用户显式选择的候选书、已生成复盘摘要、结构化统计信号、本地状态，并参考上一版阅读指南行动反馈生成，不包含其他书原始笔记或全量书架。"
    } else {
        "基于当前书、用户显式选择的候选书、已生成复盘摘要、结构化统计信号和本地状态生成，不包含其他书原始笔记或全量书架。"
    };
    let mut payload = json!({
        "promptVersion": READING_ROUTE_PROMPT_VERSION,
        "basis": basis,
        "chapterPolicy": {
            "usage": "章节只作为辅助依据，可用于章节分组、回跳、引用来源和最近笔记章节线索，不作为强制任务。",
            "fallback": "章节缺失或目录未缓存时，必须回退到阅读进度、最近笔记、本地状态和已有复盘摘要。",
            "forbidden": "不得生成逐章任务清单，不得承诺实时章节追踪，不得输出后台自动阅读安排。"
        },
        "currentBookId": current_book.book_id,
        "currentBookStage": current_stage,
        "currentBookChapterSignals": current_chapter_signals,
        "books": route_books,
        "latestStatsReview": latest_stats_review,
        "latestStatsSignals": latest_stats.map(route_stats_signal_payload),
        "sourceStats": source_stats
    });
    if let Some(update_context_payload) = update_context_payload {
        payload
            .as_object_mut()
            .expect("reading route payload should be an object")
            .insert("updateContext".to_string(), update_context_payload);
    }

    Ok(ReadingRouteInput {
        book_id: current_book.book_id,
        scope_id,
        payload,
        source_stats,
        allowed_book_ids,
        current_stage,
    })
}

fn build_book_decision_input(
    connection: &rusqlite::Connection,
    candidates: Vec<BookDecisionCandidateInput>,
    goal: Option<String>,
    reference_factors: Vec<String>,
    recent_reading_window_days: Option<i64>,
    recent_reading_context: BookDecisionRecentReadingContextInput,
) -> Result<BookDecisionInput, AiServiceError> {
    let candidates = normalize_book_decision_candidates(candidates)?;
    if candidates.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(
            "至少需要 1 本本地候选书才能生成选书决策。".to_string(),
        ));
    }

    let book_ids = candidates
        .iter()
        .map(|book| book.book_id.clone())
        .collect::<Vec<_>>();
    let states = read_route_item_states(connection, &book_ids)?;
    let summaries = read_route_book_summaries(connection, &book_ids)?;
    let latest_stats_review = read_route_latest_stats_review(connection)?;
    let latest_stats = read_route_latest_stats(connection)?;
    let decision_candidates = candidates
        .iter()
        .map(|book| {
            let state = states.get(&book.book_id);
            let life_status = state
                .and_then(|value| string_value(value.get("lifeStatus")))
                .unwrap_or_else(|| book.life_status.clone());
            let organize_status = state
                .and_then(|value| string_value(value.get("organizeStatus")))
                .unwrap_or_else(|| book.organize_status.clone());
            json!({
                "bookId": book.book_id,
                "title": book.title,
                "author": book.author,
                "category": book.category,
                "lifeStatus": life_status,
                "organizeStatus": organize_status,
                "localNote": state.and_then(|value| string_value(value.get("userNote"))),
                "summary": summaries.get(&book.book_id)
            })
        })
        .collect::<Vec<_>>();
    let decision_goal = normalize_book_decision_goal(goal);
    let reference_factors = normalize_book_decision_reference_factors(reference_factors)?;
    let recent_reading_window_days = normalize_book_decision_window(recent_reading_window_days)?;
    let recent_reading_context = normalize_book_decision_recent_context(recent_reading_context)?;
    let candidate_hash = stable_hash_json(&json!({
        "goal": decision_goal,
        "candidates": candidates
        .iter()
        .map(|book| &book.book_id)
        .collect::<Vec<_>>()
    }))?;
    let scope_id = format!(
        "candidates:{}",
        candidate_hash.chars().take(12).collect::<String>()
    );
    let stats_signal_count = latest_stats
        .as_ref()
        .map(|stats| stats.longest_items.len() + stats.categories.len())
        .unwrap_or(0)
        + usize::from(latest_stats_review.is_some());
    let source_stats = BookDecisionSourceStats {
        candidate_count: candidates.len(),
        summary_count: summaries.len(),
        stats_signal_count,
        local_status_count: states.len(),
    };
    let allowed_book_ids = book_ids.iter().cloned().collect::<HashSet<_>>();
    let payload = json!({
        "promptVersion": BOOK_DECISION_PROMPT_VERSION,
        "basis": "基于用户保存到本机的候选书、用户声明的参考维度、限定窗口内的近期阅读背景、已生成复盘摘要、结构化统计信号和本地状态生成，不包含全量书架、原始笔记、远端同步结果或 API Key。",
        "decisionGoal": decision_goal,
        "referenceFactors": reference_factors.clone(),
        "recentReadingWindowDays": recent_reading_window_days,
        "recentReadingContext": recent_reading_context,
        "candidates": decision_candidates,
        "latestStatsReview": latest_stats_review,
        "latestStatsSignals": latest_stats.map(book_decision_stats_signal_payload),
        "sourceStats": source_stats
    });

    Ok(BookDecisionInput {
        scope_id,
        payload,
        source_stats,
        allowed_book_ids,
        reference_factors,
        recent_reading_window_days,
    })
}

fn build_local_reader_selection_question_input(
    request: LocalReaderSelectionQuestionInput,
) -> Result<LocalReaderSelectionQuestionBuildInput, AiServiceError> {
    let source_item = normalize_local_reader_source_item(request.source_item)?;
    let title = normalize_local_reader_text("书名", &request.book.title, 160)?;
    let author = request
        .book
        .author
        .map(|value| value.trim().chars().take(120).collect::<String>())
        .filter(|value| !value.is_empty());
    let selected_text = normalize_local_reader_text(
        "选中文本",
        &request.selection.text,
        MAX_LOCAL_READER_SELECTED_TEXT_CHARS,
    )?;
    let question =
        normalize_local_reader_text("问题", &request.question, MAX_LOCAL_READER_QUESTION_CHARS)?;
    let start_offset = request.selection.start_offset;
    let end_offset = request.selection.end_offset;
    let context_before = request.selection.context.as_ref().and_then(|context| {
        normalize_local_reader_context_text(
            context.before_text.as_deref(),
            MAX_LOCAL_READER_CONTEXT_TEXT_CHARS,
            true,
        )
    });
    let context_after = request.selection.context.as_ref().and_then(|context| {
        normalize_local_reader_context_text(
            context.after_text.as_deref(),
            MAX_LOCAL_READER_CONTEXT_TEXT_CHARS,
            false,
        )
    });

    if start_offset < 0 || end_offset <= start_offset {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 提问选区位置无效，请重新选择文本。".to_string(),
        ));
    }

    let scope_id = format!(
        "{}:{}:{}-{}",
        source_item.source, source_item.source_id, start_offset, end_offset
    );
    let mut selection_payload = json!({
        "text": selected_text,
        "startOffset": start_offset,
        "endOffset": end_offset
    });
    if context_before.is_some() || context_after.is_some() {
        selection_payload["context"] = json!({
            "beforeText": context_before,
            "afterText": context_after
        });
    }
    let payload = json!({
        "promptVersion": LOCAL_READER_SELECTION_QA_PROMPT_VERSION,
        "basis": "仅基于用户在本地阅读器中手动选择的文本及其前后文回答，不包含整本书、本地文件路径、文件 hash、数据库路径、微信凭据或微信读书笔记。",
        "source": "local",
        "book": {
            "title": title,
            "author": author
        },
        "selection": selection_payload,
        "question": question
    });

    Ok(LocalReaderSelectionQuestionBuildInput {
        source_item,
        scope_id,
        payload,
    })
}

fn build_reading_assistant_context(
    connection: &rusqlite::Connection,
    request: &ReadingAssistantContextBuildRequest,
) -> Result<ReadingAssistantContextBundle, AiServiceError> {
    if request.intent == ReadingAssistantIntent::CategoryBooksAnalysis {
        return build_reading_assistant_category_books_analysis_context(request);
    }

    if !request.preferences.use_personalized_context {
        return Ok(ReadingAssistantContextBundle {
            payload: json!({
                "basis": "用户已关闭个性化阅读上下文，本次不读取本地阅读记录。",
                "scope": assistant_scope_as_str(&request.scope)
            }),
            used_context: Vec::new(),
            source_count: 0,
        });
    }

    let enabled_context = normalize_reading_assistant_context_options(
        &request.scope,
        &request.enabled_context,
        &request.preferences,
    );
    let mut context = Map::new();
    let mut used_context = Vec::new();
    let mut source_count = 0;

    match request.scope {
        AssistantContextScope::BookDetail | AssistantContextScope::BookNotes => {
            if let Some(book_id) = request.entity_id.as_deref() {
                add_book_detail_context(
                    connection,
                    book_id,
                    &enabled_context,
                    &mut context,
                    &mut used_context,
                    &mut source_count,
                )?;
            }
        }
        AssistantContextScope::ReadingStats => {
            add_reading_stats_context(
                connection,
                &enabled_context,
                &mut context,
                &mut used_context,
                &mut source_count,
            )?;
        }
        AssistantContextScope::CandidateShelf => {
            add_candidate_shelf_context(
                connection,
                &enabled_context,
                &mut context,
                &mut used_context,
                &mut source_count,
            )?;
        }
        AssistantContextScope::AiAsset => {
            if let Some(entity_id) = request.entity_id.as_deref() {
                add_ai_asset_context(
                    connection,
                    entity_id,
                    &enabled_context,
                    &mut context,
                    &mut used_context,
                    &mut source_count,
                )?;
            }
        }
        AssistantContextScope::Global => {
            add_global_reading_assistant_context(
                connection,
                &enabled_context,
                &mut context,
                &mut used_context,
                &mut source_count,
            )?;
        }
        AssistantContextScope::LocalReaderSelection => {}
    }

    if request.intent == ReadingAssistantIntent::NewBookRecommendation {
        add_book_exclusion_context(
            connection,
            &mut context,
            &mut used_context,
            &mut source_count,
        )?;
    }

    add_reading_memory_context(
        connection,
        &enabled_context,
        &mut context,
        &mut used_context,
        &mut source_count,
    )?;

    if context_option_enabled(
        &enabled_context,
        &ReadingAssistantContextOption::ConversationHistory,
    ) && request.preferences.save_conversation_history
    {
        if let Some(thread_id) = request.thread_id.as_deref() {
            if let Some(history) = read_reading_assistant_history_context(connection, thread_id)? {
                let item_count = history
                    .get("messages")
                    .and_then(Value::as_array)
                    .map(Vec::len)
                    .unwrap_or(0);
                if item_count > 0 {
                    context.insert("conversationHistory".to_string(), history);
                    used_context.push(ReadingAssistantUsedContext {
                        context_type: ReadingAssistantContextOption::ConversationHistory,
                        label: "最近对话".to_string(),
                        source_refs: vec![format!("thread:{thread_id}")],
                        item_count,
                        available_item_count: None,
                        matched_item_count: None,
                        coverage: None,
                        truncated: None,
                        diagnostic: None,
                    });
                    source_count += item_count;
                }
            }
        }
    }

    Ok(ReadingAssistantContextBundle {
        payload: json!({
            "basis": "基于本机已缓存的结构化阅读上下文生成，不包含全书全文、原始 WeRead 响应、API Key、数据库路径或本地文件路径。",
            "scope": assistant_scope_as_str(&request.scope),
            "context": Value::Object(context)
        }),
        used_context,
        source_count,
    })
}

fn build_reading_assistant_category_books_analysis_context(
    request: &ReadingAssistantContextBuildRequest,
) -> Result<ReadingAssistantContextBundle, AiServiceError> {
    let action = request.category_books_analysis.as_ref().ok_or_else(|| {
        AiServiceError::InvalidProviderOutput("分类书目分析缺少本地书目结果。".to_string())
    })?;
    let books = action
        .books
        .iter()
        .map(|book| {
            json!({
                "bookId": book.book_id,
                "title": book.title,
                "author": book.author,
                "category": book.category,
                "readStatus": if book.is_finished { "finished" } else { "started" }
            })
        })
        .collect::<Vec<_>>();
    let total_stat_count = action
        .total_stat_count
        .and_then(|count| usize::try_from(count).ok());
    let has_unconfirmed_books = total_stat_count.is_some_and(|count| count > action.listed_count);
    let used_context = vec![ReadingAssistantUsedContext {
        context_type: ReadingAssistantContextOption::BookCatalog,
        label: "分类书目".to_string(),
        source_refs: vec![format!("catalog:{}", action.category_label)],
        item_count: action.listed_count,
        available_item_count: total_stat_count,
        matched_item_count: Some(action.listed_count),
        coverage: None,
        truncated: has_unconfirmed_books.then_some(true),
        diagnostic: None,
    }];

    Ok(ReadingAssistantContextBundle {
        payload: json!({
            "basis": "本次仅提供本机可确认的分类书目、分类与阅读状态；不包含原始笔记、书籍全文、阅读记忆或历史对话。",
            "scope": assistant_scope_as_str(&request.scope),
            "context": {
                "catalogAnalysis": {
                    "categoryLabel": action.category_label,
                    "queryStatus": action.query_status,
                    "totalStatCount": action.total_stat_count,
                    "confirmedBookCount": action.listed_count,
                    "hasUnconfirmedBooks": has_unconfirmed_books,
                    "books": books
                }
            }
        }),
        used_context,
        source_count: action.listed_count,
    })
}

fn normalize_reading_assistant_context_options(
    scope: &AssistantContextScope,
    enabled_context: &[ReadingAssistantContextOption],
    preferences: &ReadingAssistantPreferences,
) -> HashSet<ReadingAssistantContextOption> {
    let mut options = if enabled_context.is_empty() {
        default_reading_assistant_context_options(scope)
    } else {
        enabled_context.iter().cloned().collect::<HashSet<_>>()
    };

    if !preferences.allow_raw_book_notes {
        options.remove(&ReadingAssistantContextOption::RawBookNotes);
    }
    if !preferences.use_reading_memory {
        options.remove(&ReadingAssistantContextOption::ReadingMemory);
    }

    options
}

fn default_reading_assistant_context_options(
    scope: &AssistantContextScope,
) -> HashSet<ReadingAssistantContextOption> {
    match scope {
        AssistantContextScope::BookDetail => HashSet::from([
            ReadingAssistantContextOption::CurrentBook,
            ReadingAssistantContextOption::BookNotesSummary,
            ReadingAssistantContextOption::RawBookNotes,
            ReadingAssistantContextOption::AiAssetSummary,
            ReadingAssistantContextOption::ReadingMemory,
            ReadingAssistantContextOption::ConversationHistory,
        ]),
        AssistantContextScope::BookNotes => HashSet::from([
            ReadingAssistantContextOption::CurrentBook,
            ReadingAssistantContextOption::BookNotesSummary,
            ReadingAssistantContextOption::RawBookNotes,
            ReadingAssistantContextOption::ReadingMemory,
            ReadingAssistantContextOption::ConversationHistory,
        ]),
        AssistantContextScope::ReadingStats => HashSet::from([
            ReadingAssistantContextOption::ReadingStats,
            ReadingAssistantContextOption::ReadingPersona,
            ReadingAssistantContextOption::ReadingMemory,
            ReadingAssistantContextOption::ConversationHistory,
        ]),
        AssistantContextScope::CandidateShelf => HashSet::from([
            ReadingAssistantContextOption::CandidateBooks,
            ReadingAssistantContextOption::ReadingStats,
            ReadingAssistantContextOption::ReadingPersona,
            ReadingAssistantContextOption::ReadingMemory,
            ReadingAssistantContextOption::ConversationHistory,
        ]),
        AssistantContextScope::AiAsset => HashSet::from([
            ReadingAssistantContextOption::AiAssetSummary,
            ReadingAssistantContextOption::CurrentBook,
            ReadingAssistantContextOption::ReadingMemory,
            ReadingAssistantContextOption::ConversationHistory,
        ]),
        AssistantContextScope::Global => HashSet::from([
            ReadingAssistantContextOption::ReadingStats,
            ReadingAssistantContextOption::ReadingPersona,
            ReadingAssistantContextOption::ReadingMemory,
            ReadingAssistantContextOption::ConversationHistory,
        ]),
        AssistantContextScope::LocalReaderSelection => {
            HashSet::from([ReadingAssistantContextOption::ConversationHistory])
        }
    }
}

fn context_option_enabled(
    options: &HashSet<ReadingAssistantContextOption>,
    option: &ReadingAssistantContextOption,
) -> bool {
    options.contains(option)
}

fn add_used_context(
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    context_type: ReadingAssistantContextOption,
    label: &str,
    source_refs: Vec<String>,
    item_count: usize,
    source_count: &mut usize,
) {
    if item_count == 0 {
        return;
    }

    used_context.push(ReadingAssistantUsedContext {
        context_type,
        label: label.to_string(),
        source_refs,
        item_count,
        available_item_count: None,
        matched_item_count: None,
        coverage: None,
        truncated: None,
        diagnostic: None,
    });
    *source_count += item_count;
}

fn add_book_detail_context(
    connection: &rusqlite::Connection,
    book_id: &str,
    enabled_context: &HashSet<ReadingAssistantContextOption>,
    context: &mut Map<String, Value>,
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    source_count: &mut usize,
) -> Result<(), AiServiceError> {
    let normalized_book_id = normalize_route_text("bookId", book_id, 128)?;

    if context_option_enabled(enabled_context, &ReadingAssistantContextOption::CurrentBook) {
        if let Some(book) = read_assistant_current_book(connection, &normalized_book_id)? {
            context.insert("currentBook".to_string(), book);
            add_used_context(
                used_context,
                ReadingAssistantContextOption::CurrentBook,
                "当前书籍",
                vec![format!("book:{normalized_book_id}")],
                1,
                source_count,
            );
        }
    }

    if context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::BookNotesSummary,
    ) {
        let summaries = read_route_book_summaries(connection, &[normalized_book_id.clone()])?;
        if let Some(summary) = summaries.get(&normalized_book_id) {
            context.insert("latestBookSummary".to_string(), summary.clone());
            add_used_context(
                used_context,
                ReadingAssistantContextOption::BookNotesSummary,
                "单本复盘摘要",
                vec![format!("book-review:{normalized_book_id}")],
                1,
                source_count,
            );
        }
    }

    if context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::AiAssetSummary,
    ) {
        if let Some(asset) = read_assistant_book_ai_asset_context(connection, &normalized_book_id)?
        {
            context.insert("bookAiAssets".to_string(), asset);
            add_used_context(
                used_context,
                ReadingAssistantContextOption::AiAssetSummary,
                "当前书 AI 资产",
                vec![format!("asset:{normalized_book_id}")],
                1,
                source_count,
            );
        }
    }

    Ok(())
}

fn add_reading_stats_context(
    connection: &rusqlite::Connection,
    enabled_context: &HashSet<ReadingAssistantContextOption>,
    context: &mut Map<String, Value>,
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    source_count: &mut usize,
) -> Result<(), AiServiceError> {
    let latest_stats = read_route_latest_stats(connection)?;

    if context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::ReadingStats,
    ) {
        if let Some(stats) = latest_stats.clone() {
            context.insert(
                "latestStatsSignals".to_string(),
                route_stats_signal_payload(stats),
            );
            add_used_context(
                used_context,
                ReadingAssistantContextOption::ReadingStats,
                "阅读统计",
                vec!["reading-stats:latest".to_string()],
                1,
                source_count,
            );
        }

        if let Some(review) = read_route_latest_stats_review(connection)? {
            context.insert("latestStatsReview".to_string(), review);
            add_used_context(
                used_context,
                ReadingAssistantContextOption::ReadingStats,
                "统计复盘摘要",
                vec!["reading-stats-review:latest".to_string()],
                1,
                source_count,
            );
        }
    }

    if context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::ReadingPersona,
    ) {
        if let Some(stats) = latest_stats {
            let persona = build_reading_persona_input(&stats);
            context.insert(
                "readingPersona".to_string(),
                serde_json::to_value(persona).map_err(AiServiceError::storage)?,
            );
            add_used_context(
                used_context,
                ReadingAssistantContextOption::ReadingPersona,
                "阅读画像",
                vec!["reading-persona:local".to_string()],
                1,
                source_count,
            );
        }
    }

    Ok(())
}

fn add_candidate_shelf_context(
    connection: &rusqlite::Connection,
    enabled_context: &HashSet<ReadingAssistantContextOption>,
    context: &mut Map<String, Value>,
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    source_count: &mut usize,
) -> Result<(), AiServiceError> {
    if context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::CandidateBooks,
    ) {
        let candidates = read_assistant_candidate_books(connection)?;
        let item_count = candidates.len();
        if item_count > 0 {
            context.insert("candidateBooks".to_string(), Value::Array(candidates));
            add_used_context(
                used_context,
                ReadingAssistantContextOption::CandidateBooks,
                "候选书",
                vec!["candidate-shelf:local".to_string()],
                item_count,
                source_count,
            );
        }

        if let Some(decision) = read_assistant_latest_book_decision(connection)? {
            context.insert("latestBookDecision".to_string(), decision);
            add_used_context(
                used_context,
                ReadingAssistantContextOption::CandidateBooks,
                "选书决策摘要",
                vec!["book-decision:latest".to_string()],
                1,
                source_count,
            );
        }
    }

    add_reading_stats_context(
        connection,
        enabled_context,
        context,
        used_context,
        source_count,
    )
}

fn add_ai_asset_context(
    connection: &rusqlite::Connection,
    entity_id: &str,
    enabled_context: &HashSet<ReadingAssistantContextOption>,
    context: &mut Map<String, Value>,
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    source_count: &mut usize,
) -> Result<(), AiServiceError> {
    if !context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::AiAssetSummary,
    ) {
        return Ok(());
    }

    if let Some((feature, scope_id, input_hash)) =
        parse_reading_assistant_asset_entity_id(entity_id)
    {
        if let Some(asset) =
            read_ai_asset_version_detail(connection, &feature, &scope_id, &input_hash)?
        {
            context.insert(
                "aiAsset".to_string(),
                reading_assistant_asset_version_payload(asset),
            );
            add_used_context(
                used_context,
                ReadingAssistantContextOption::AiAssetSummary,
                "AI 资产详情",
                vec![format!("{feature}:{scope_id}:{input_hash}")],
                1,
                source_count,
            );
        }
        return Ok(());
    }

    let normalized_book_id = normalize_route_text("bookId", entity_id, 128)?;
    if let Some(asset) = read_assistant_book_ai_asset_context(connection, &normalized_book_id)? {
        context.insert("aiAsset".to_string(), asset);
        add_used_context(
            used_context,
            ReadingAssistantContextOption::AiAssetSummary,
            "当前书 AI 资产",
            vec![format!("asset:{normalized_book_id}")],
            1,
            source_count,
        );
    }

    Ok(())
}

fn add_global_reading_assistant_context(
    connection: &rusqlite::Connection,
    enabled_context: &HashSet<ReadingAssistantContextOption>,
    context: &mut Map<String, Value>,
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    source_count: &mut usize,
) -> Result<(), AiServiceError> {
    if context_option_enabled(enabled_context, &ReadingAssistantContextOption::CurrentBook) {
        let recent_books = read_assistant_recent_books(connection)?;
        let item_count = recent_books.len();
        if item_count > 0 {
            context.insert("recentBooks".to_string(), Value::Array(recent_books));
            add_used_context(
                used_context,
                ReadingAssistantContextOption::CurrentBook,
                "最近阅读",
                vec!["books:recent".to_string()],
                item_count,
                source_count,
            );
        }
    }

    add_candidate_shelf_context(
        connection,
        enabled_context,
        context,
        used_context,
        source_count,
    )?;

    if context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::AiAssetSummary,
    ) {
        let assets = read_assistant_recent_ai_assets(connection)?;
        let item_count = assets.len();
        if item_count > 0 {
            context.insert("recentAiAssets".to_string(), Value::Array(assets));
            add_used_context(
                used_context,
                ReadingAssistantContextOption::AiAssetSummary,
                "最近 AI 资产",
                vec!["ai-assets:recent".to_string()],
                item_count,
                source_count,
            );
        }
    }

    Ok(())
}

fn add_reading_memory_context(
    connection: &rusqlite::Connection,
    enabled_context: &HashSet<ReadingAssistantContextOption>,
    context: &mut Map<String, Value>,
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    source_count: &mut usize,
) -> Result<(), AiServiceError> {
    if !context_option_enabled(
        enabled_context,
        &ReadingAssistantContextOption::ReadingMemory,
    ) {
        return Ok(());
    }

    let Some((memory, source_refs, item_count)) = read_assistant_reading_memory(connection)? else {
        return Ok(());
    };

    context.insert("readingMemory".to_string(), memory);
    add_used_context(
        used_context,
        ReadingAssistantContextOption::ReadingMemory,
        "阅读记忆",
        source_refs,
        item_count,
        source_count,
    );

    Ok(())
}

fn read_assistant_reading_memory(
    connection: &rusqlite::Connection,
) -> Result<Option<(Value, Vec<String>, usize)>, AiServiceError> {
    let mut items = Vec::new();
    let mut source_refs = Vec::new();

    for asset in read_assistant_recent_ai_assets(connection)?
        .into_iter()
        .take(MAX_READING_ASSISTANT_MEMORY_ASSETS)
    {
        if items.len() >= MAX_READING_ASSISTANT_MEMORY_ITEMS {
            break;
        }

        let book_id = string_value(asset.get("bookId")).unwrap_or_else(|| "unknown".to_string());
        let source_ref = format!("ai-asset:{book_id}");
        source_refs.push(source_ref.clone());
        items.push(json!({
            "type": "aiAssetSummary",
            "sourceRef": source_ref,
            "title": asset.get("title").cloned().unwrap_or(Value::Null),
            "summary": asset
        }));
    }

    if items.len() < MAX_READING_ASSISTANT_MEMORY_ITEMS {
        if let Some(review) = read_route_latest_stats_review(connection)? {
            let source_ref = "reading-stats-review:latest".to_string();
            source_refs.push(source_ref.clone());
            items.push(json!({
                "type": "readingStatsReview",
                "sourceRef": source_ref,
                "summary": review
            }));
        }
    }

    if items.len() < MAX_READING_ASSISTANT_MEMORY_ITEMS {
        if let Some(decision) = read_assistant_latest_book_decision(connection)? {
            let source_ref = "book-decision:latest".to_string();
            source_refs.push(source_ref.clone());
            items.push(json!({
                "type": "bookDecision",
                "sourceRef": source_ref,
                "summary": decision
            }));
        }
    }

    if items.len() < MAX_READING_ASSISTANT_MEMORY_ITEMS {
        let candidates = read_assistant_candidate_memory(connection)?;
        if !candidates.is_empty() {
            let source_ref = "candidate-memory:recent".to_string();
            source_refs.push(source_ref.clone());
            items.push(json!({
                "type": "candidateState",
                "sourceRef": source_ref,
                "items": candidates
            }));
        }
    }

    if items.is_empty() {
        return Ok(None);
    }

    let item_count = items.len();
    Ok(Some((
        json!({
            "basis": "只来自本机可追溯的结构化阅读资产和状态，不包含全文、原始笔记、原始 WeRead 响应或本地文件路径。",
            "items": items
        }),
        source_refs,
        item_count,
    )))
}

fn read_assistant_candidate_memory(
    connection: &rusqlite::Connection,
) -> Result<Vec<Value>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT item_id, status, title, author, category, note, updated_at
            FROM reading_item_states
            WHERE item_type = 'candidate'
            ORDER BY CAST(updated_at AS INTEGER) DESC, item_id ASC
            LIMIT ?1
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([MAX_READING_ASSISTANT_MEMORY_CANDIDATES as i64], |row| {
            Ok(json!({
                "itemId": row.get::<_, String>(0)?,
                "status": row.get::<_, String>(1)?,
                "title": row.get::<_, Option<String>>(2)?,
                "author": row.get::<_, Option<String>>(3)?,
                "category": row.get::<_, Option<String>>(4)?,
                "note": row.get::<_, Option<String>>(5)?.map(|value| truncate_text(&value, 180)),
                "updatedAt": row.get::<_, String>(6)?
            }))
        })
        .map_err(AiServiceError::storage)?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)
}

fn read_assistant_current_book(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<Value>, AiServiceError> {
    let detail = connection
        .query_row(
            "
            SELECT book_id, title, author, category, intro, updated_at
            FROM book_details
            WHERE book_id = ?1
            ",
            [book_id],
            |row| {
                Ok(json!({
                    "bookId": row.get::<_, String>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "author": row.get::<_, Option<String>>(2)?,
                    "category": row.get::<_, Option<String>>(3)?,
                    "intro": row.get::<_, Option<String>>(4)?.map(|value| truncate_text(&value, 600)),
                    "updatedAt": row.get::<_, String>(5)?
                }))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    let notebook = connection
        .query_row(
            "
            SELECT book_id, title, author, review_count, note_count, bookmark_count, total_note_count, updated_at
            FROM notebook_books
            WHERE book_id = ?1
            ",
            [book_id],
            |row| {
                Ok(json!({
                    "bookId": row.get::<_, String>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "author": row.get::<_, Option<String>>(2)?,
                    "reviewCount": row.get::<_, i64>(3)?,
                    "noteCount": row.get::<_, i64>(4)?,
                    "bookmarkCount": row.get::<_, i64>(5)?,
                    "totalNoteCount": row.get::<_, i64>(6)?,
                    "updatedAt": row.get::<_, String>(7)?
                }))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    let shelf = connection
        .query_row(
            "
            SELECT id, title, author, category, is_finished, last_read_at, updated_at
            FROM shelf_entries
            WHERE id = ?1
            ",
            [book_id],
            |row| {
                Ok(json!({
                    "bookId": row.get::<_, String>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "author": row.get::<_, Option<String>>(2)?,
                    "category": row.get::<_, Option<String>>(3)?,
                    "isFinished": row.get::<_, Option<i64>>(4)?.map(|value| value != 0),
                    "lastReadAt": row.get::<_, Option<i64>>(5)?,
                    "updatedAt": row.get::<_, String>(6)?
                }))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    let progress = connection
        .query_row(
            "
            SELECT progress_percent, chapter_uid, record_reading_time_seconds, finish_time, updated_at
            FROM book_progress
            WHERE book_id = ?1
            ",
            [book_id],
            |row| {
                let progress_percent = row.get::<_, i64>(0)?.clamp(0, 100);
                let finish_time = row.get::<_, Option<i64>>(3)?;
                Ok(json!({
                    "progressPercent": progress_percent,
                    "chapterUid": row.get::<_, Option<i64>>(1)?,
                    "recordReadingTime": row.get::<_, Option<i64>>(2)?.map(format_duration_readable),
                    "finishTime": finish_time,
                    "readingStage": reading_stage_signal(progress_percent, finish_time.unwrap_or(0) > 0),
                    "updatedAt": row.get::<_, String>(4)?
                }))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    let state = connection
        .query_row(
            "
            SELECT status, title, author, category, note, updated_at
            FROM reading_item_states
            WHERE item_id = ?1
            ",
            [book_id],
            |row| {
                Ok(json!({
                    "status": row.get::<_, String>(0)?,
                    "title": row.get::<_, Option<String>>(1)?,
                    "author": row.get::<_, Option<String>>(2)?,
                    "category": row.get::<_, Option<String>>(3)?,
                    "note": row.get::<_, Option<String>>(4)?.map(|value| truncate_text(&value, 240)),
                    "updatedAt": row.get::<_, String>(5)?
                }))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;

    if detail.is_none()
        && notebook.is_none()
        && shelf.is_none()
        && progress.is_none()
        && state.is_none()
    {
        return Ok(None);
    }

    Ok(Some(json!({
        "bookId": book_id,
        "detail": detail,
        "notebook": notebook,
        "shelf": shelf,
        "progress": progress,
        "localState": state
    })))
}

fn read_assistant_book_ai_asset_context(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<Value>, AiServiceError> {
    let asset = read_ai_asset_detail(connection, book_id)?;
    Ok(asset.map(|asset| {
        json!({
            "bookId": asset.book_id,
            "title": asset.title,
            "author": asset.author,
            "progress": asset.progress,
            "readingStage": asset.reading_stage,
            "readingStageLabel": asset.reading_stage_label,
            "localStatus": asset.local_status,
            "refreshState": asset.refresh_state,
            "refreshReason": asset.refresh_reason,
            "currentGuide": asset.current_guide,
            "mainCrossRoutes": asset.main_cross_routes,
            "participantCrossRoutes": asset.participant_cross_routes,
            "currentBookReview": asset.current_book_review
        })
    }))
}

fn select_balanced_raw_note_items(
    highlights: Vec<Value>,
    thoughts: Vec<Value>,
    limit: usize,
) -> Vec<Value> {
    if limit == 0 {
        return Vec::new();
    }

    let reserved_thoughts = if highlights.is_empty() {
        thoughts.len().min(limit)
    } else {
        thoughts
            .len()
            .min(MIN_READING_ASSISTANT_RAW_THOUGHT_ITEMS.min(limit))
    };
    let highlight_limit = highlights
        .len()
        .min(limit.saturating_sub(reserved_thoughts));
    let mut selected = Vec::with_capacity(limit);
    selected.extend(highlights.iter().take(highlight_limit).cloned());
    selected.extend(thoughts.iter().take(reserved_thoughts).cloned());

    let remaining = limit.saturating_sub(selected.len());
    if remaining > 0 {
        selected.extend(
            highlights
                .iter()
                .skip(highlight_limit)
                .chain(thoughts.iter().skip(reserved_thoughts))
                .take(remaining)
                .cloned(),
        );
    }

    selected
}

fn reading_assistant_note_search_output(
    scope: &str,
    book_id: Option<String>,
    title: Option<String>,
    searched_book_count: usize,
    plan: &crate::services::retrieval::NoteRetrievalPlan,
    result: crate::services::retrieval::NoteRetrievalResult,
    allow_raw_book_notes: bool,
) -> ReadingAssistantNoteSearchOutput {
    let coverage = result.diagnostic.coverage.clone();
    let diagnostic = result.diagnostic.clone();
    let items = result
        .hits
        .into_iter()
        .map(|hit| ReadingAssistantNoteSearchItem {
            document_id: hit.document_id,
            source_id: hit.source_id,
            book_id: hit.book_id,
            book_title: hit.book_title,
            note_type: hit.source_type,
            chapter_uid: hit.chapter_uid,
            chapter_title: hit.chapter_title,
            text: allow_raw_book_notes.then_some(hit.text),
            created_at: hit.created_at,
        })
        .collect::<Vec<_>>();
    ReadingAssistantNoteSearchOutput {
        scope: scope.to_string(),
        book_id,
        title,
        searched_book_count,
        diagnostic: Some(ReadingAssistantDiagnostic::Structured(diagnostic)),
        query_text: result.query_text,
        mode: result.mode.as_str().to_string(),
        coverage: coverage.to_string(),
        available_item_count: result.available_item_count,
        matched_item_count: result.matched_item_count,
        matched_count_meaning: result.diagnostic.matched_count_meaning.clone(),
        included_item_count: items.len(),
        truncated: result.truncated,
        has_more: result.has_more,
        next_cursor: result.next_cursor,
        note_types: plan
            .note_types
            .iter()
            .map(|note_type| note_type.as_str().to_string())
            .collect(),
        items,
        sync_coverage: None,
        coverage_revision: None,
        search_corpus_revision: None,
        last_sync_at: None,
    }
}

fn apply_note_sync_metadata(
    output: &mut ReadingAssistantNoteSearchOutput,
    job: Option<&NoteSyncJobRecord>,
) {
    let Some(job) = job else {
        return;
    };
    output.sync_coverage = Some(
        if job.status == NoteSyncJobStatus::Partial || job.scope != "book" {
            "partial".to_string()
        } else {
            "complete".to_string()
        },
    );
    output.coverage_revision = job.coverage_revision.clone();
    output.search_corpus_revision = job.coverage_revision.clone();
    output.last_sync_at = job.finished_at.clone();
}

fn note_search_privacy_notice(mode: &str, allow_raw_book_notes: bool) -> &'static str {
    match (mode, allow_raw_book_notes) {
        ("hybrid", true) => {
            "正文已按你的原始笔记授权在本机展示；本次仅将检索词发送给 Embedding Provider，笔记正文未发送。"
        }
        ("hybrid", false) => {
            "原始笔记授权未开启；本次仅将检索词发送给 Embedding Provider，不返回正文。"
        }
        ("hybridFallback", true) => {
            "正文已按你的原始笔记授权在本机展示；Embedding 暂不可用，已回退为本地词法检索，笔记正文未发送。"
        }
        ("hybridFallback", false) => {
            "原始笔记授权未开启；Embedding 暂不可用，已回退为本地词法检索，不返回正文。"
        }
        (_, true) => "正文已按你的原始笔记授权在本机展示；本次使用本地词法检索，未调用 AI Provider。",
        (_, false) => {
            "原始笔记授权未开启；本次使用本地词法检索，只展示数量和元数据，不返回正文。"
        }
    }
}

#[derive(Debug, Clone)]
struct RetrievalIndexProfileState {
    status: String,
    provider_kind: String,
    model_id: String,
    dimensions: i64,
    provider_hash: Option<String>,
}

fn read_latest_retrieval_index_profile(
    connection: &rusqlite::Connection,
) -> Result<Option<RetrievalIndexProfileState>, AiServiceError> {
    connection
        .query_row(
            "SELECT status, provider_kind, model_id, dimensions, provider_base_url_hash
             FROM retrieval_index_profiles
             ORDER BY updated_at DESC, id DESC LIMIT 1",
            [],
            |row| {
                Ok(RetrievalIndexProfileState {
                    status: row.get(0)?,
                    provider_kind: row.get(1)?,
                    model_id: row.get(2)?,
                    dimensions: row.get(3)?,
                    provider_hash: row.get(4)?,
                })
            },
        )
        .optional()
        .map_err(AiServiceError::storage)
}

fn annotate_retrieval_result(
    mut result: NoteRetrievalResult,
    index_status: Option<&str>,
    reason: Option<&str>,
) -> NoteRetrievalResult {
    result.diagnostic.strategy = result.mode.as_str().to_string();
    result.diagnostic.available_item_count = result.available_item_count;
    result.diagnostic.matched_item_count = result.matched_item_count;
    result.diagnostic.included_item_count = result.hits.len();
    result.diagnostic.coverage = if result.exhaustive_match {
        "exhaustiveMatch".to_string()
    } else {
        "sampled".to_string()
    };
    result.diagnostic.index_status = index_status.map(str::to_string);
    result.diagnostic.reason = reason.map(str::to_string);
    result
}

fn ensure_reading_assistant_retrieval_documents(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<(), AiServiceError> {
    let indexed_item_count = connection
        .query_row(
            "SELECT COUNT(*) FROM retrieval_documents WHERE book_id = ?1 AND deleted_at IS NULL",
            [book_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(AiServiceError::storage)? as usize;
    if indexed_item_count == 0 {
        let indexed_at = current_unix_seconds();
        rebuild_book_retrieval_documents(connection, book_id, &indexed_at)
            .map_err(AiServiceError::storage)?;
    }

    Ok(())
}

fn ensure_library_reading_assistant_retrieval_documents(
    connection: &rusqlite::Connection,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "SELECT book_id FROM highlights
             UNION
             SELECT book_id FROM thoughts
             ORDER BY book_id ASC",
        )
        .map_err(AiServiceError::storage)?;
    let book_ids = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(AiServiceError::storage)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)?;
    for book_id in book_ids {
        ensure_reading_assistant_retrieval_documents(connection, &book_id)?;
    }

    Ok(())
}

fn read_library_note_book_count(
    connection: &rusqlite::Connection,
) -> Result<usize, AiServiceError> {
    connection
        .query_row(
            "SELECT COUNT(DISTINCT book_id)
             FROM retrieval_documents
             WHERE deleted_at IS NULL",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count as usize)
        .map_err(AiServiceError::storage)
}

fn reading_assistant_retrieved_book_notes_context(result: NoteRetrievalResult) -> Option<Value> {
    if result.hits.is_empty() {
        return None;
    }

    let mode = result.mode.as_str();
    let diagnostic = result.diagnostic.clone();
    let basis = match result.mode {
        NoteRetrievalMode::Recent => {
            "用户已允许将当前书有限数量的原始笔记用于本次助手回答；当前问题未提取出有效检索词，因此按近期和类型多样性选择上下文。"
        }
        NoteRetrievalMode::Lexical => {
            "用户已允许将当前书原始笔记用于本次助手回答；本次使用本地 FTS5 词法召回、字符预算和多样性重排，不代表语义检索或全量归纳。"
        }
        NoteRetrievalMode::LikeFallback => {
            "用户已允许将当前书原始笔记用于本次助手回答；本机 FTS5 不可用，本次降级为本地词面匹配和内存排序，不代表语义检索或全量归纳。"
        }
        NoteRetrievalMode::Hybrid => {
            "用户已允许将当前书原始笔记用于本次助手回答；本次仅将当前问题文本发送给 Embedding Provider，并与本地词法召回融合排序，笔记正文仍在本机读取。"
        }
        NoteRetrievalMode::HybridFallback => {
            "用户已允许将当前书原始笔记用于本次助手回答；Embedding 查询暂不可用，本次已自动降级为本地词法检索，笔记正文未发送到远程 Provider。"
        }
    };
    let coverage = if result.exhaustive_match {
        "exhaustiveMatch"
    } else {
        "sampled"
    };
    let items = result
        .hits
        .into_iter()
        .map(|hit| {
            json!({
                "documentId": hit.document_id,
                "sourceId": hit.source_id,
                "type": hit.source_type,
                "chapterUid": hit.chapter_uid,
                "chapterTitle": hit.chapter_title,
                "text": truncate_text(&hit.text, MAX_READING_ASSISTANT_RAW_NOTE_CHARS),
                "createdAt": hit.created_at,
                "score": hit.score
            })
        })
        .collect::<Vec<_>>();
    let included_item_count = items.len();

    Some(json!({
        "basis": basis,
        "selectionStrategy": "dynamicTopK",
        "retrievalMode": mode,
        "queryText": result.query_text,
        "coverage": coverage,
        "availableItemCount": result.available_item_count,
        "matchedItemCount": result.matched_item_count,
        "includedItemCount": included_item_count,
        "diagnostic": diagnostic,
        "truncated": result.truncated,
        "hasMore": result.has_more,
        "nextCursor": result.next_cursor,
        "items": items
    }))
}

fn add_reading_assistant_raw_note_context(
    context_bundle: &mut ReadingAssistantContextBundle,
    book_id: &str,
    notes: Value,
) -> Result<(), AiServiceError> {
    let item_count = notes
        .get("includedItemCount")
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .unwrap_or(0);
    if item_count == 0 {
        return Ok(());
    }
    let available_item_count = notes
        .get("availableItemCount")
        .and_then(Value::as_u64)
        .map(|value| value as usize);
    let matched_item_count = notes
        .get("matchedItemCount")
        .and_then(Value::as_u64)
        .map(|value| value as usize);
    let coverage = notes
        .get("coverage")
        .and_then(Value::as_str)
        .map(str::to_string);
    let truncated = notes.get("truncated").and_then(Value::as_bool);
    let diagnostic = notes
        .get("diagnostic")
        .and_then(|value| serde_json::from_value(value.clone()).ok());
    let source_refs = notes
        .get("items")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("documentId").and_then(Value::as_str))
                .map(|document_id| format!("retrieval:{document_id}"))
                .collect::<Vec<_>>()
        })
        .filter(|items| !items.is_empty())
        .unwrap_or_else(|| vec![format!("notes:{book_id}")]);
    let context = context_bundle
        .payload
        .get_mut("context")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| {
            AiServiceError::InvalidProviderOutput("阅读助手上下文缺少结构化容器。".to_string())
        })?;
    context.insert("rawBookNotes".to_string(), notes);
    context_bundle
        .used_context
        .push(ReadingAssistantUsedContext {
            context_type: ReadingAssistantContextOption::RawBookNotes,
            label: "相关原始笔记".to_string(),
            source_refs,
            item_count,
            available_item_count,
            matched_item_count,
            coverage,
            truncated,
            diagnostic,
        });
    context_bundle.source_count += item_count;

    Ok(())
}

fn read_assistant_raw_book_notes_context(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<Value>, AiServiceError> {
    let notes = read_local_book_notes(connection, book_id)?;
    let highlight_count = notes.highlights.len();
    let thought_count = notes.thoughts.len();
    let available_item_count = highlight_count + thought_count;
    let highlights = notes
        .highlights
        .into_iter()
        .map(|highlight| {
            json!({
                "type": "highlight",
                "chapterTitle": highlight.chapter_title,
                "text": truncate_text(&highlight.mark_text, MAX_READING_ASSISTANT_RAW_NOTE_CHARS),
                "createdAt": highlight.create_time
            })
        })
        .collect::<Vec<_>>();
    let thoughts = notes
        .thoughts
        .into_iter()
        .map(|thought| {
            json!({
                "type": "thought",
                "chapterTitle": thought.chapter_name,
                "text": truncate_text(&thought.content, MAX_READING_ASSISTANT_RAW_NOTE_CHARS),
                "createdAt": thought.create_time
            })
        })
        .collect::<Vec<_>>();
    let items = select_balanced_raw_note_items(
        highlights,
        thoughts,
        MAX_READING_ASSISTANT_RAW_NOTE_CONTEXT_ITEMS,
    );

    if items.is_empty() {
        return Ok(None);
    }

    let included_item_count = items.len();
    Ok(Some(json!({
        "basis": "用户已允许将当前书有限数量的原始笔记用于本次助手回答；当前使用确定性的类型均衡抽样，不代表相关性检索或全量归纳。",
        "selectionStrategy": "balancedSample",
        "coverage": "sampled",
        "availableItemCount": available_item_count,
        "highlightCount": highlight_count,
        "thoughtCount": thought_count,
        "includedItemCount": included_item_count,
        "truncated": included_item_count < available_item_count,
        "items": items
    })))
}

fn read_assistant_candidate_books(
    connection: &rusqlite::Connection,
) -> Result<Vec<Value>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT item_id, status, title, author, category, note, updated_at
            FROM reading_item_states
            WHERE item_type = 'candidate'
            ORDER BY CAST(updated_at AS INTEGER) DESC, item_id ASC
            LIMIT ?1
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([MAX_READING_ASSISTANT_CANDIDATES as i64], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, String>(6)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    let rows = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)?;
    let book_ids = rows.iter().map(|row| row.0.clone()).collect::<Vec<_>>();
    let summaries = read_route_book_summaries(connection, &book_ids)?;

    Ok(rows
        .into_iter()
        .map(
            |(book_id, status, title, author, category, note, updated_at)| {
                json!({
                    "bookId": book_id,
                    "status": status,
                    "title": title,
                    "author": author,
                    "category": category,
                    "note": note.map(|value| truncate_text(&value, 240)),
                    "summary": summaries.get(&book_id),
                    "updatedAt": updated_at
                })
            },
        )
        .collect())
}

fn add_book_exclusion_context(
    connection: &rusqlite::Connection,
    context: &mut Map<String, Value>,
    used_context: &mut Vec<ReadingAssistantUsedContext>,
    source_count: &mut usize,
) -> Result<(), AiServiceError> {
    let exclusions = read_assistant_book_exclusion_list(connection)?;
    let item_count = exclusions.len();
    if item_count == 0 {
        return Ok(());
    }

    context.insert("bookExclusionList".to_string(), Value::Array(exclusions));
    add_used_context(
        used_context,
        ReadingAssistantContextOption::BookExclusionList,
        "排除书目",
        vec!["book-exclusion-list:local".to_string()],
        item_count,
        source_count,
    );

    Ok(())
}

fn read_assistant_book_exclusion_list(
    connection: &rusqlite::Connection,
) -> Result<Vec<Value>, AiServiceError> {
    let mut items = Vec::new();
    let mut seen = HashSet::new();

    let mut state_statement = connection
        .prepare(
            "
            SELECT item_type, status, title, author, updated_at
            FROM reading_item_states
            WHERE title IS NOT NULL AND TRIM(title) != ''
            ORDER BY CAST(updated_at AS INTEGER) DESC, item_id ASC
            LIMIT ?1
            ",
        )
        .map_err(AiServiceError::storage)?;
    let state_rows = state_statement
        .query_map(
            [(MAX_READING_ASSISTANT_EXCLUSION_BOOKS * 2) as i64],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, String>(4)?,
                ))
            },
        )
        .map_err(AiServiceError::storage)?;
    for row in state_rows {
        let (item_type, status, title, author, updated_at) =
            row.map_err(AiServiceError::storage)?;
        if push_assistant_book_exclusion(
            &mut items,
            &mut seen,
            title,
            author,
            "readingItemState",
            Some(item_type),
            Some(status),
            Some(updated_at),
        ) {
            if items.len() >= MAX_READING_ASSISTANT_EXCLUSION_BOOKS {
                return Ok(items);
            }
        }
    }

    let mut shelf_statement = connection
        .prepare(
            "
            SELECT title, author, is_finished, last_read_at, updated_at
            FROM shelf_entries
            WHERE type = 'book'
            ORDER BY COALESCE(last_read_at, 0) DESC, CAST(updated_at AS INTEGER) DESC
            LIMIT ?1
            ",
        )
        .map_err(AiServiceError::storage)?;
    let shelf_rows = shelf_statement
        .query_map(
            [(MAX_READING_ASSISTANT_EXCLUSION_BOOKS * 2) as i64],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<i64>>(2)?.map(|value| value != 0),
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, String>(4)?,
                ))
            },
        )
        .map_err(AiServiceError::storage)?;
    for row in shelf_rows {
        let (title, author, is_finished, last_read_at, updated_at) =
            row.map_err(AiServiceError::storage)?;
        let status = is_finished.map(|value| {
            if value {
                "finished".to_string()
            } else {
                "shelf".to_string()
            }
        });
        let timestamp = last_read_at
            .map(|value| value.to_string())
            .or(Some(updated_at));
        if push_assistant_book_exclusion(
            &mut items, &mut seen, title, author, "shelf", None, status, timestamp,
        ) {
            if items.len() >= MAX_READING_ASSISTANT_EXCLUSION_BOOKS {
                break;
            }
        }
    }

    Ok(items)
}

fn push_assistant_book_exclusion(
    items: &mut Vec<Value>,
    seen: &mut HashSet<String>,
    title: String,
    author: Option<String>,
    source: &str,
    item_type: Option<String>,
    status: Option<String>,
    updated_at: Option<String>,
) -> bool {
    let title = title.trim();
    if title.is_empty() {
        return false;
    }
    let author = author.and_then(|value| {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    });
    let key = assistant_book_exclusion_key(title, author.as_deref());
    if !seen.insert(key) {
        return false;
    }

    items.push(json!({
        "title": title,
        "author": author,
        "source": source,
        "itemType": item_type,
        "status": status,
        "updatedAt": updated_at
    }));
    true
}

fn assistant_book_exclusion_key(title: &str, author: Option<&str>) -> String {
    format!(
        "{}::{}",
        title.trim().to_lowercase(),
        author.unwrap_or("").trim().to_lowercase()
    )
}

fn read_assistant_latest_book_decision(
    connection: &rusqlite::Connection,
) -> Result<Option<Value>, AiServiceError> {
    let Some(cached) = read_latest_feature_output(
        connection,
        BOOK_DECISION_FEATURE,
        BOOK_DECISION_PROMPT_VERSION,
    )?
    else {
        return Ok(None);
    };
    let decision = serde_json::from_value::<BookDecision>(cached.output).map_err(|_| {
        AiServiceError::InvalidProviderOutput("本地 AI 选书决策缓存无法解析。".to_string())
    })?;

    Ok(Some(json!({
        "decisionOverview": decision.decision_overview,
        "topCandidates": decision.top_candidates,
        "deferredCandidates": decision.deferred_candidates,
        "nextActions": decision.next_actions,
        "sourceStats": decision.source_stats,
        "promptVersion": decision.prompt_version,
        "cachedUpdatedAt": cached.updated_at
    })))
}

fn read_assistant_recent_books(
    connection: &rusqlite::Connection,
) -> Result<Vec<Value>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT id, title, author, category, is_finished, last_read_at, updated_at
            FROM shelf_entries
            WHERE type = 'book'
            ORDER BY COALESCE(last_read_at, 0) DESC, CAST(updated_at AS INTEGER) DESC
            LIMIT ?1
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([MAX_READING_ASSISTANT_RECENT_BOOKS as i64], |row| {
            Ok(json!({
                "bookId": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "author": row.get::<_, Option<String>>(2)?,
                "category": row.get::<_, Option<String>>(3)?,
                "isFinished": row.get::<_, Option<i64>>(4)?.map(|value| value != 0),
                "lastReadAt": row.get::<_, Option<i64>>(5)?,
                "updatedAt": row.get::<_, String>(6)?
            }))
        })
        .map_err(AiServiceError::storage)?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)
}

fn read_assistant_recent_ai_assets(
    connection: &rusqlite::Connection,
) -> Result<Vec<Value>, AiServiceError> {
    Ok(read_ai_asset_summaries(connection)?
        .into_iter()
        .take(MAX_READING_ASSISTANT_RECENT_BOOKS)
        .map(|asset| {
            json!({
                "bookId": asset.book_id,
                "title": asset.title,
                "author": asset.author,
                "progress": asset.progress,
                "readingStage": asset.reading_stage,
                "readingStageLabel": asset.reading_stage_label,
                "localStatus": asset.local_status,
                "hasSingleGuide": asset.has_single_guide,
                "crossRouteCount": asset.cross_route_count,
                "hasBookReview": asset.has_book_review,
                "refreshState": asset.refresh_state,
                "refreshReason": asset.refresh_reason,
                "updatedAt": asset.updated_at
            })
        })
        .collect())
}

fn reading_assistant_asset_version_payload(asset: AiAssetVersionDetail) -> Value {
    let route = asset.reading_route.map(|route| {
        json!({
            "routeOverview": route.route_overview,
            "books": route.books,
            "dependencies": route.dependencies,
            "reviewCheckpoints": route.review_checkpoints,
            "nextActions": route.next_actions,
            "readingStage": route.reading_stage,
            "sourceStats": route.source_stats,
            "basisNotice": route.basis_notice
        })
    });
    let summary = asset.book_summary.map(|summary| {
        json!({
            "overview": summary.overview,
            "keyIdeas": summary.key_ideas,
            "myFocus": summary.my_focus,
            "actionItems": summary.action_items,
            "themeTags": summary.theme_tags,
            "reflectionQuestions": summary.reflection_questions,
            "readingStage": summary.reading_stage,
            "sourceStats": summary.source_stats,
            "basisNotice": summary.basis_notice
        })
    });

    json!({
        "feature": asset.feature,
        "scopeId": asset.scope_id,
        "inputHash": asset.input_hash,
        "title": asset.title,
        "generatedAt": asset.generated_at,
        "updatedAt": asset.updated_at,
        "providerModel": asset.provider_model,
        "readingStage": asset.reading_stage,
        "readingStageLabel": asset.reading_stage_label,
        "progress": asset.progress,
        "refreshReason": asset.refresh_reason,
        "basisNotice": asset.basis_notice,
        "sourceStats": asset.source_stats,
        "readingRoute": route,
        "bookSummary": summary,
        "previousVersion": asset.previous_version
    })
}

fn parse_reading_assistant_asset_entity_id(value: &str) -> Option<(String, String, String)> {
    let (feature, rest) = value.split_once(':')?;
    if feature != "reading-route" && feature != "book-review" {
        return None;
    }
    let (scope_id, input_hash) = rest.rsplit_once(':')?;
    if scope_id.trim().is_empty() || input_hash.trim().is_empty() {
        return None;
    }

    Some((
        feature.to_string(),
        scope_id.to_string(),
        input_hash.to_string(),
    ))
}

fn read_reading_assistant_history_context(
    connection: &rusqlite::Connection,
    thread_id: &str,
) -> Result<Option<Value>, AiServiceError> {
    let mut messages = read_reading_assistant_messages(connection, thread_id)?
        .into_iter()
        .filter(|message| message.status == "answered")
        .rev()
        .take(MAX_READING_ASSISTANT_HISTORY_MESSAGES)
        .map(|message| {
            json!({
                "role": message.role,
                "content": truncate_text(&message.content, 600),
                "createdAt": message.created_at
            })
        })
        .collect::<Vec<_>>();
    messages.reverse();

    if messages.is_empty() {
        return Ok(None);
    }

    Ok(Some(json!({ "messages": messages })))
}

fn build_reading_assistant_payload(
    scope: &AssistantContextScope,
    entity_id: Option<&str>,
    message: &str,
    context_bundle: &ReadingAssistantContextBundle,
    intent: ReadingAssistantIntent,
) -> Result<Value, AiServiceError> {
    let question_list_count = infer_reading_assistant_question_list_count(message);
    let mut payload = json!({
        "promptVersion": READING_ASSISTANT_PROMPT_VERSION,
        "feature": READING_ASSISTANT_FEATURE,
        "scope": assistant_scope_as_str(scope),
        "intent": reading_assistant_intent_as_str(intent),
        "entityId": entity_id,
        "userMessage": message,
        "context": context_bundle.payload,
        "usedContext": context_bundle.used_context,
        "sourceCount": context_bundle.source_count,
        "taskRoutingPolicy": {
            "noteSummaryRequests": "用户要求基于笔记、划线或想法总结重点时，可以先基于当前上下文给临时总结；如果需要正式完整结果，必须引导到生成 AI 复盘或书籍复盘，不引导到生成阅读指南；但用户追问已有复盘、阅读洞察、反馈沉淀、下一步行动或来源摘录时，必须直接回答，不转成正式复盘动作。",
            "readingGuideRequests": "阅读指南用于规划后续怎么读、读完交付什么和复盘点，不用于替代既有笔记重点总结。",
            "sampledContextIntegrity": "只要 rawBookNotes 或 usedContext 标记 coverage=sampled，就不得声称覆盖全部、所有、全量或完整笔记；必须明确说明有限抽样，并只使用后端提供的确定性数量。"
        },
        "outputContract": {
            "answer": "2-6 句中文回答，直接回应用户问题；可以使用 Markdown-lite 的短段落和列表。",
            "suggestions": "0-3 个可直接点击追问的问题。",
            "basisNotice": "1 句说明本次依据范围。",
            "recommendedBooks": "新书推荐场景返回 3-5 本结构化书籍；非新书推荐场景返回空数组。",
            "fieldOrder": ["answer", "suggestions", "basisNotice", "recommendedBooks"]
        }
    });

    if intent == ReadingAssistantIntent::NewBookRecommendation {
        payload["outputContract"]["answer"] = json!(
            "只写摘要、选择依据和可用性提醒，建议 120-220 个中文字符；可用 Markdown-lite 短段落和列表；不得逐本展开推荐理由、适合原因或风险；具体书籍详情必须放入 recommendedBooks；最后说明需要用户确认后再加入候选书架。"
        );
        payload["outputContract"]["recommendedBooks"] = json!(
            "返回 3-5 本具体新书；每本包含 title、author、reason、fit、risk；避开 bookExclusionList。"
        );
        payload["recommendationPolicy"] = json!({
            "allowGeneralBookKnowledge": true,
            "candidateBooksAsExclusionOnly": true,
            "mustNotPersistCandidates": true,
            "recommendedItemCount": "3-5",
            "requiredFieldsPerBook": ["title", "author", "reason", "fit", "risk"],
            "mustState": [
                "推荐书不是本地候选书架已有项",
                "未确认微信读书可用",
                "需要用户确认后再加入候选书架"
            ]
        });
    } else if let Some(question_count) = question_list_count {
        payload["outputContract"]["answer"] = json!(format!(
            "直接列出 {question_count} 个编号问题；每个问题必须完整可读，并贴合本次本地阅读上下文；不得只说明已经整理。"
        ));
        payload["questionListPolicy"] = json!({
            "mustListQuestions": true,
            "requestedQuestionCount": question_count,
            "numberingRequired": true,
            "mustUseLocalReadingSignals": true,
            "mustNotOnlyAcknowledge": true
        });
    }

    Ok(payload)
}

fn normalize_reading_assistant_output(
    value: Value,
) -> Result<ReadingAssistantGeneratedOutput, AiServiceError> {
    if !value.is_object() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 阅读助手返回必须是 JSON 对象。".to_string(),
        ));
    }

    let output = summary_output_root(&value);
    let answer = string_value_any(output, &["answer", "response", "summary", "回答"])
        .or_else(|| string_value_any(&value, &["answer", "response", "summary", "回答"]))
        .ok_or_else(|| {
            AiServiceError::InvalidProviderOutput(
                "AI 阅读助手返回缺少 answer 字段，请重新提问。".to_string(),
            )
        })?;
    let suggestions = string_list_any(
        output,
        &[
            "suggestions",
            "followUpQuestions",
            "follow_up_questions",
            "questions",
            "追问",
        ],
    )
    .into_iter()
    .filter_map(|item| normalize_reading_assistant_suggestion(&item))
    .take(MAX_READING_ASSISTANT_SUGGESTIONS)
    .collect::<Vec<_>>();
    let basis_notice = string_value_any(
        output,
        &[
            "basisNotice",
            "basis_notice",
            "sourceNotice",
            "依据说明",
            "basis",
        ],
    )
    .unwrap_or_else(|| {
        "基于本机可用的结构化阅读上下文回答，未读取整本书全文或原始 WeRead 响应。".to_string()
    });
    let recommended_books = reading_assistant_recommended_books(output);

    Ok(ReadingAssistantGeneratedOutput {
        answer: truncate_text(
            &humanize_route_text(&answer),
            MAX_READING_ASSISTANT_ANSWER_CHARS,
        ),
        suggestions,
        basis_notice: truncate_text(&humanize_route_text(&basis_notice), 500),
        recommended_books,
        action: None,
    })
}

fn normalize_reading_assistant_suggestion(value: &str) -> Option<String> {
    let suggestion = truncate_text(
        &humanize_route_text(value),
        MAX_READING_ASSISTANT_LIST_ITEM_CHARS,
    );
    let suggestion = rewrite_reading_assistant_suggestion_perspective(&suggestion);
    let suggestion = truncate_text(&suggestion, MAX_READING_ASSISTANT_LIST_ITEM_CHARS);
    if suggestion.trim().is_empty() {
        None
    } else {
        Some(suggestion)
    }
}

fn rewrite_reading_assistant_suggestion_perspective(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    let question_stem = trim_suggestion_question_suffix(trimmed);
    if let Some(topic) = question_stem
        .strip_prefix("你对")
        .and_then(|value| value.strip_suffix("感兴趣吗"))
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return format!("帮我判断{}是否值得继续了解。", topic);
    }

    for suffix in ["，需要先看对比吗", ",需要先看对比吗", "需要先看对比吗"] {
        if let Some(subject) = question_stem
            .strip_suffix(suffix)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            return format!("帮我对比{}。", normalize_comparison_subject(subject));
        }
    }

    for prefix in ["你是否想", "是否想", "你想不想", "你想", "要不要"] {
        if let Some(action) = question_stem
            .strip_prefix(prefix)
            .map(trim_suggestion_modal_suffix)
            .filter(|value| !value.is_empty())
        {
            return format!("帮我判断是否应该{}。", action);
        }
    }

    for prefix in ["你是否需要", "是否需要", "需要"] {
        if let Some(action) = question_stem
            .strip_prefix(prefix)
            .map(trim_suggestion_modal_suffix)
            .filter(|value| !value.is_empty())
        {
            return format!("帮我判断是否需要{}。", action);
        }
    }

    trimmed.to_string()
}

fn normalize_comparison_subject(value: &str) -> String {
    let subject = value.trim();
    if let Some(pair) = subject.strip_suffix("主题类似").map(str::trim) {
        if !pair.is_empty() {
            return format!("{}的主题差异", pair);
        }
    }

    subject.to_string()
}

fn trim_suggestion_question_suffix(value: &str) -> &str {
    value.trim().trim_end_matches(['?', '？']).trim()
}

fn trim_suggestion_modal_suffix(value: &str) -> &str {
    value
        .trim()
        .trim_end_matches('吗')
        .trim_end_matches('呢')
        .trim_end_matches(['?', '？', '.', '。'])
        .trim()
}

fn reading_assistant_message_output(
    generated: &ReadingAssistantGeneratedOutput,
) -> ReadingAssistantMessageOutput {
    ReadingAssistantMessageOutput {
        suggestions: generated.suggestions.clone(),
        recommended_books: generated.recommended_books.clone(),
        basis_notice: generated.basis_notice.clone(),
        action: generated.action.clone(),
    }
}

fn reading_assistant_recommended_books(output: &Value) -> Vec<ReadingAssistantRecommendedBook> {
    [
        "recommendedBooks",
        "recommended_books",
        "books",
        "recommendations",
        "推荐书籍",
    ]
    .iter()
    .find_map(|key| output.get(*key).and_then(Value::as_array))
    .map(|items| {
        items
            .iter()
            .filter_map(reading_assistant_recommended_book)
            .take(MAX_READING_ASSISTANT_RECOMMENDED_BOOKS)
            .collect()
    })
    .unwrap_or_default()
}

fn filter_existing_reading_assistant_recommended_books(
    connection: &rusqlite::Connection,
    books: Vec<ReadingAssistantRecommendedBook>,
) -> Result<Vec<ReadingAssistantRecommendedBook>, AiServiceError> {
    if books.is_empty() {
        return Ok(books);
    }

    let existing_title_keys = read_existing_local_book_title_keys(connection)?;
    if existing_title_keys.is_empty() {
        return Ok(books);
    }

    Ok(books
        .into_iter()
        .filter(|book| {
            let key = normalize_local_book_title_key(&book.title);
            key.is_empty() || !existing_title_keys.contains(&key)
        })
        .take(MAX_READING_ASSISTANT_RECOMMENDED_BOOKS)
        .collect())
}

fn read_existing_local_book_title_keys(
    connection: &rusqlite::Connection,
) -> Result<HashSet<String>, AiServiceError> {
    let mut title_keys = HashSet::new();

    let mut state_statement = connection
        .prepare(
            "
            SELECT title
            FROM reading_item_states
            WHERE title IS NOT NULL AND TRIM(title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let state_rows = state_statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(AiServiceError::storage)?;
    for row in state_rows {
        push_existing_local_book_title_key(&mut title_keys, &row.map_err(AiServiceError::storage)?);
    }

    let mut shelf_statement = connection
        .prepare(
            "
            SELECT title
            FROM shelf_entries
            WHERE title IS NOT NULL AND TRIM(title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let shelf_rows = shelf_statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(AiServiceError::storage)?;
    for row in shelf_rows {
        push_existing_local_book_title_key(&mut title_keys, &row.map_err(AiServiceError::storage)?);
    }

    Ok(title_keys)
}

fn push_existing_local_book_title_key(title_keys: &mut HashSet<String>, title: &str) {
    let key = normalize_local_book_title_key(title);
    if !key.is_empty() {
        title_keys.insert(key);
    }
}

fn normalize_local_book_title_key(value: &str) -> String {
    value
        .trim()
        .chars()
        .flat_map(char::to_lowercase)
        .filter(|character| !is_local_book_title_separator(*character))
        .collect()
}

fn is_local_book_title_separator(character: char) -> bool {
    character.is_whitespace()
        || matches!(
            character,
            '-' | '_'
                | '/'
                | '\\'
                | ':'
                | '：'
                | ','
                | '，'
                | '.'
                | '。'
                | '、'
                | '·'
                | '•'
                | '('
                | ')'
                | '（'
                | '）'
                | '['
                | ']'
                | '【'
                | '】'
                | '《'
                | '》'
                | '"'
                | '\''
                | '“'
                | '”'
                | '‘'
                | '’'
        )
}

fn read_assistant_local_book_index(
    connection: &rusqlite::Connection,
) -> Result<ReadingAssistantLocalBookIndex, AiServiceError> {
    let mut index = ReadingAssistantLocalBookIndex::default();

    let mut shelf_statement = connection
        .prepare(
            "
            SELECT id, title, is_finished
            FROM shelf_entries
            WHERE title IS NOT NULL AND TRIM(title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let shelf_rows = shelf_statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<i64>>(2)?
                    .map(|value| value != 0)
                    .unwrap_or(false),
            ))
        })
        .map_err(AiServiceError::storage)?;
    for row in shelf_rows {
        let (id, title, is_finished) = row.map_err(AiServiceError::storage)?;
        index.shelf_ids.insert(id, is_finished);
        let title_key = normalize_local_book_title_key(&title);
        if !title_key.is_empty() {
            index.shelf_titles.insert(title_key, is_finished);
        }
    }

    let mut state_statement = connection
        .prepare(
            "
            SELECT item_id, item_type, status, title
            FROM reading_item_states
            WHERE title IS NOT NULL AND TRIM(title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let state_rows = state_statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    for row in state_rows {
        let (id, item_type, status, title) = row.map_err(AiServiceError::storage)?;
        let title_key = normalize_local_book_title_key(&title);
        if item_type == "candidate" && status == "toRead" {
            index.candidate_ids.insert(id);
            if !title_key.is_empty() {
                index.candidate_titles.insert(title_key);
            }
        } else {
            index.local_state_ids.insert(id);
            if !title_key.is_empty() {
                index.local_state_titles.insert(title_key);
            }
        }
    }

    Ok(index)
}

fn reading_assistant_weread_search_result(
    book: &DiscoveryBookRecord,
    local_index: &ReadingAssistantLocalBookIndex,
) -> ReadingAssistantWereadSearchResult {
    let title_key = normalize_local_book_title_key(&book.title);
    let shelf_match = local_index
        .shelf_ids
        .get(&book.book_id)
        .copied()
        .or_else(|| local_index.shelf_titles.get(&title_key).copied());
    let is_candidate = local_index.candidate_ids.contains(&book.book_id)
        || (!title_key.is_empty() && local_index.candidate_titles.contains(&title_key));
    let has_local_state = local_index.local_state_ids.contains(&book.book_id)
        || (!title_key.is_empty() && local_index.local_state_titles.contains(&title_key));

    let (local_status, local_label, can_add_to_candidate) = if let Some(is_finished) = shelf_match {
        (
            "inLibrary".to_string(),
            if is_finished {
                "已读完"
            } else {
                "已在书架"
            }
            .to_string(),
            false,
        )
    } else if has_local_state {
        ("inLibrary".to_string(), "已有本地状态".to_string(), false)
    } else if is_candidate {
        ("inCandidate".to_string(), "已在候选".to_string(), false)
    } else {
        ("available".to_string(), "可加入候选".to_string(), true)
    };

    ReadingAssistantWereadSearchResult {
        book_id: book.book_id.clone(),
        title: book.title.clone(),
        author: book.author.clone(),
        cover: book.cover.clone(),
        category: book.category.clone(),
        intro: book.intro.clone(),
        search_idx: book.search_idx,
        local_status,
        local_label,
        can_add_to_candidate,
    }
}

fn reading_assistant_weread_search_answer(keyword: &str, result_count: usize) -> String {
    if result_count == 0 {
        return format!(
            "没有在微信读书搜索到《{}》的明确匹配项。\n\n下一步：\n- 换一个关键词继续搜索。\n- 或先保留为未确认候选，后续再确认版本。",
            keyword
        );
    }

    format!(
        "微信读书搜索到 {} 个《{}》相关结果。\n\n下一步：\n- 先在下方结果中确认作者和版本。\n- 确认后再加入本地候选书架。",
        result_count, keyword
    )
}

fn build_reading_assistant_book_catalog_output(
    connection: &rusqlite::Connection,
    message: &str,
) -> Result<ReadingAssistantBookCatalogOutput, AiServiceError> {
    let query = parse_reading_assistant_book_catalog_query(message).ok_or_else(|| {
        AiServiceError::InvalidProviderOutput("未识别到明确的本地书名查询。".to_string())
    })?;
    let candidates = read_reading_assistant_book_catalog_candidates(connection)?;
    let source_updated_at = read_reading_assistant_book_catalog_source_updated_at(connection)?;
    let mut matched = candidates
        .into_iter()
        .filter_map(|candidate| {
            match_reading_assistant_book_catalog_candidate(&candidate, &query.target_text)
                .map(|reason| (candidate, reason))
        })
        .collect::<Vec<_>>();
    let matched_metadata_count = matched.len();
    let matched_reading_count = matched
        .iter()
        .filter(|(candidate, _)| candidate.has_reading_evidence())
        .count();
    let has_title_match = matched
        .iter()
        .any(|(_, reason)| !matches!(reason, ReadingAssistantBookCatalogMatchReason::Author));
    let has_author_match = matched
        .iter()
        .any(|(_, reason)| matches!(reason, ReadingAssistantBookCatalogMatchReason::Author));

    let mut unconfirmed = matched
        .iter()
        .filter(|(candidate, _)| match query.read_filter {
            ReadingAssistantBookCatalogReadFilter::HasEvidence => !candidate.has_reading_evidence(),
            ReadingAssistantBookCatalogReadFilter::Started => {
                !candidate.has_reading_evidence() || candidate.is_finished
            }
            ReadingAssistantBookCatalogReadFilter::Finished => !candidate.is_finished,
            ReadingAssistantBookCatalogReadFilter::AllLocalBooks => false,
        })
        .collect::<Vec<_>>();
    unconfirmed.sort_by(|(left, left_reason), (right, right_reason)| {
        reading_assistant_book_catalog_match_rank(*left_reason)
            .cmp(&reading_assistant_book_catalog_match_rank(*right_reason))
            .then_with(|| right.is_finished.cmp(&left.is_finished))
            .then_with(|| {
                right
                    .progress_percent
                    .unwrap_or_default()
                    .cmp(&left.progress_percent.unwrap_or_default())
            })
            .then_with(|| {
                right
                    .last_read_at
                    .unwrap_or_default()
                    .cmp(&left.last_read_at.unwrap_or_default())
            })
            .then_with(|| left.title.cmp(&right.title))
            .then_with(|| left.book_id.cmp(&right.book_id))
    });
    let unconfirmed_books = unconfirmed
        .iter()
        .take(MAX_READING_ASSISTANT_BOOK_CATALOG_BOOKS)
        .map(|(candidate, reason)| reading_assistant_book_catalog_item(candidate, *reason))
        .collect::<Vec<_>>();

    matched.retain(|(candidate, _)| match query.read_filter {
        ReadingAssistantBookCatalogReadFilter::HasEvidence => candidate.has_reading_evidence(),
        ReadingAssistantBookCatalogReadFilter::Started => {
            candidate.has_reading_evidence() && !candidate.is_finished
        }
        ReadingAssistantBookCatalogReadFilter::Finished => candidate.is_finished,
        ReadingAssistantBookCatalogReadFilter::AllLocalBooks => true,
    });
    matched.sort_by(|(left, left_reason), (right, right_reason)| {
        reading_assistant_book_catalog_match_rank(*left_reason)
            .cmp(&reading_assistant_book_catalog_match_rank(*right_reason))
            .then_with(|| right.is_finished.cmp(&left.is_finished))
            .then_with(|| {
                right
                    .progress_percent
                    .unwrap_or_default()
                    .cmp(&left.progress_percent.unwrap_or_default())
            })
            .then_with(|| {
                right
                    .last_read_at
                    .unwrap_or_default()
                    .cmp(&left.last_read_at.unwrap_or_default())
            })
            .then_with(|| left.title.cmp(&right.title))
            .then_with(|| left.book_id.cmp(&right.book_id))
    });

    let truncated = matched.len() > MAX_READING_ASSISTANT_BOOK_CATALOG_BOOKS;
    let books = matched
        .iter()
        .take(MAX_READING_ASSISTANT_BOOK_CATALOG_BOOKS)
        .map(|(candidate, reason)| reading_assistant_book_catalog_item(candidate, *reason))
        .collect::<Vec<_>>();
    let listed_count = books.len();
    let query_status = if listed_count > 0 {
        "found"
    } else if matched_metadata_count > 0 {
        "partial"
    } else {
        "empty"
    }
    .to_string();
    let mut missing_reasons = Vec::new();
    if matched_metadata_count > 0 && matched_reading_count == 0 {
        missing_reasons.push("readingStateMissing".to_string());
    }
    let catalog_coverage = if source_updated_at.catalog.is_none() {
        missing_reasons.push("bookMetadataNotSynced".to_string());
        if source_updated_at.note_summary.is_some() {
            "partial"
        } else {
            "unavailable"
        }
    } else if missing_reasons.is_empty() {
        "complete"
    } else {
        "partial"
    }
    .to_string();
    let query_kind = if !has_title_match && has_author_match {
        "author"
    } else {
        "title"
    }
    .to_string();
    let message = reading_assistant_book_catalog_message(
        &query,
        &query_kind,
        matched_metadata_count,
        matched_reading_count,
        listed_count,
        truncated,
    );

    Ok(ReadingAssistantBookCatalogOutput {
        query_kind,
        query_text: query.target_text,
        query_status,
        matched_metadata_count,
        matched_reading_count,
        listed_count,
        truncated,
        message,
        books,
        unconfirmed_books,
        diagnostics: ReadingAssistantBookCatalogDiagnostics {
            catalog_coverage,
            missing_reasons,
            source_updated_at: Some(source_updated_at),
        },
    })
}

fn reading_assistant_book_catalog_item(
    candidate: &ReadingAssistantBookCatalogCandidate,
    reason: ReadingAssistantBookCatalogMatchReason,
) -> ReadingAssistantBookCatalogItem {
    ReadingAssistantBookCatalogItem {
        book_id: candidate.book_id.clone(),
        title: candidate.title.clone(),
        author: candidate.author.clone(),
        category: candidate.category.clone(),
        match_reason: reason.as_str().to_string(),
        read_status: candidate.read_status().to_string(),
        progress_percent: candidate.progress_percent,
        total_note_count: candidate.total_note_count,
        highlight_count: candidate.highlight_count,
        thought_count: candidate.thought_count,
        sources: candidate.sources.clone(),
    }
}

fn reading_assistant_book_catalog_message(
    query: &ReadingAssistantBookCatalogQuery,
    query_kind: &str,
    matched_metadata_count: usize,
    matched_reading_count: usize,
    listed_count: usize,
    truncated: bool,
) -> String {
    if listed_count > 0 {
        let relation = if query_kind == "author" {
            "作者"
        } else {
            "书名"
        };
        let read_label = match query.read_filter {
            ReadingAssistantBookCatalogReadFilter::Finished => "已读完",
            ReadingAssistantBookCatalogReadFilter::Started => "有阅读记录但未完成",
            ReadingAssistantBookCatalogReadFilter::HasEvidence => "有阅读证据",
            ReadingAssistantBookCatalogReadFilter::AllLocalBooks => "本地记录",
        };
        let truncated_notice =
            truncated.then_some("结果较多，已展示前 20 本；可补充完整书名或作者继续缩小范围。");
        return [
            format!(
                "本机书目中找到 {} 本与“{}”{}匹配且{}的书。",
                listed_count, query.target_text, relation, read_label
            ),
            truncated_notice.unwrap_or_default().to_string(),
        ]
        .into_iter()
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    }

    if matched_metadata_count > 0 {
        return format!(
            "本机书目中找到 {} 本与“{}”匹配的书，但其中没有符合“{}”条件的可确认阅读记录。",
            matched_metadata_count,
            query.target_text,
            match query.read_filter {
                ReadingAssistantBookCatalogReadFilter::Finished => "已读完",
                ReadingAssistantBookCatalogReadFilter::Started => "在读",
                ReadingAssistantBookCatalogReadFilter::HasEvidence => "读过",
                ReadingAssistantBookCatalogReadFilter::AllLocalBooks => "本地书目",
            }
        );
    }

    let _ = matched_reading_count;
    format!(
        "本机书目中没有找到与“{}”匹配的书籍记录。",
        query.target_text
    )
}

fn reading_assistant_book_catalog_answer(action: &ReadingAssistantBookCatalogOutput) -> String {
    match action.query_status.as_str() {
        "found" => {
            let read_label = action
                .books
                .iter()
                .filter(|book| book.read_status == "finished")
                .count();
            format!(
                "{}\n\n范围说明：\n- 本机书目匹配 {} 本，其中 {} 本有阅读证据。\n- 下方列表只展示符合本次阅读状态条件的本地记录。",
                action.message,
                action.matched_metadata_count,
                read_label.max(action.matched_reading_count)
            )
        }
        "partial" => {
            let has_catalog = action
                .diagnostics
                .source_updated_at
                .as_ref()
                .and_then(|source| source.catalog.as_ref())
                .is_some();
            let next_step = if has_catalog {
                "请打开相关书籍详情页刷新阅读进度后再查询。"
            } else {
                "请先同步本地书架后再查询。"
            };
            format!(
                "{}\n\n范围说明：\n- 本机存在匹配书目，但没有足够的阅读证据确认本次阅读状态。\n- {}",
                action.message, next_step
            )
        }
        _ => format!(
            "{}\n\n建议：\n- 先同步本地书架后重试。\n- 也可以使用《书名》或作者名缩小查询范围。",
            action.message
        ),
    }
}

fn read_reading_assistant_book_catalog_candidates(
    connection: &rusqlite::Connection,
) -> Result<Vec<ReadingAssistantBookCatalogCandidate>, AiServiceError> {
    let mut candidates = Vec::new();
    collect_reading_assistant_shelf_book_catalog_candidates(connection, &mut candidates)?;
    collect_reading_assistant_detail_book_catalog_candidates(connection, &mut candidates)?;
    collect_reading_assistant_progress_book_catalog_candidates(connection, &mut candidates)?;
    collect_reading_assistant_state_book_catalog_candidates(connection, &mut candidates)?;
    collect_reading_assistant_notebook_book_catalog_candidates(connection, &mut candidates)?;
    let mut candidates = merge_reading_assistant_book_catalog_candidates(candidates);
    let note_counts = read_reading_assistant_book_catalog_note_counts(connection)?;
    for candidate in &mut candidates {
        if let Some((total, highlights, thoughts)) = note_counts.get(&candidate.book_id) {
            candidate.total_note_count = Some(*total);
            candidate.highlight_count = Some(*highlights);
            candidate.thought_count = Some(*thoughts);
            append_reading_assistant_book_catalog_source(&mut candidate.sources, "notebookBooks");
        }
    }
    Ok(candidates)
}

fn collect_reading_assistant_shelf_book_catalog_candidates(
    connection: &rusqlite::Connection,
    candidates: &mut Vec<ReadingAssistantBookCatalogCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT id, title, author, category, is_finished, last_read_at
            FROM shelf_entries
            WHERE type = 'book'
              AND title IS NOT NULL
              AND TRIM(title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, Option<i64>>(5)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    for row in rows {
        let (book_id, title, author, category, is_finished, last_read_at) =
            row.map_err(AiServiceError::storage)?;
        candidates.push(reading_assistant_book_catalog_candidate(
            book_id,
            title,
            author,
            category,
            None,
            is_finished.unwrap_or_default() != 0,
            None,
            last_read_at,
            "shelf",
        ));
    }
    Ok(())
}

fn collect_reading_assistant_detail_book_catalog_candidates(
    connection: &rusqlite::Connection,
    candidates: &mut Vec<ReadingAssistantBookCatalogCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                detail.book_id,
                detail.title,
                detail.author,
                detail.category,
                progress.progress_percent,
                progress.finish_time,
                progress.record_reading_time_seconds
            FROM book_details detail
            LEFT JOIN book_progress progress ON progress.book_id = detail.book_id
            WHERE detail.title IS NOT NULL
              AND TRIM(detail.title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, Option<i64>>(6)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    for row in rows {
        let (book_id, title, author, category, progress_percent, finish_time, reading_time_seconds) =
            row.map_err(AiServiceError::storage)?;
        let has_progress =
            progress_percent.is_some() || finish_time.is_some() || reading_time_seconds.is_some();
        let mut candidate = reading_assistant_book_catalog_candidate(
            book_id,
            title,
            author,
            category,
            progress_percent.map(|value| value.clamp(0, 100)),
            progress_percent.unwrap_or_default() >= 99 || finish_time.unwrap_or_default() > 0,
            reading_time_seconds.filter(|value| *value > 0),
            None,
            "detail",
        );
        if has_progress {
            append_reading_assistant_book_catalog_source(&mut candidate.sources, "progress");
        }
        candidates.push(candidate);
    }
    Ok(())
}

fn collect_reading_assistant_progress_book_catalog_candidates(
    connection: &rusqlite::Connection,
    candidates: &mut Vec<ReadingAssistantBookCatalogCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                progress.book_id,
                COALESCE(shelf.title, detail.title, notes.title),
                COALESCE(shelf.author, detail.author, notes.author),
                COALESCE(shelf.category, detail.category),
                progress.progress_percent,
                progress.finish_time,
                progress.record_reading_time_seconds
            FROM book_progress progress
            LEFT JOIN shelf_entries shelf
                ON shelf.id = progress.book_id AND shelf.type = 'book'
            LEFT JOIN book_details detail ON detail.book_id = progress.book_id
            LEFT JOIN notebook_books notes ON notes.book_id = progress.book_id
            WHERE COALESCE(shelf.title, detail.title, notes.title) IS NOT NULL
              AND TRIM(COALESCE(shelf.title, detail.title, notes.title)) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, Option<i64>>(6)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    for row in rows {
        let (book_id, title, author, category, progress_percent, finish_time, reading_time_seconds) =
            row.map_err(AiServiceError::storage)?;
        candidates.push(reading_assistant_book_catalog_candidate(
            book_id,
            title,
            author,
            category,
            progress_percent.map(|value| value.clamp(0, 100)),
            progress_percent.unwrap_or_default() >= 99 || finish_time.unwrap_or_default() > 0,
            reading_time_seconds.filter(|value| *value > 0),
            None,
            "progress",
        ));
    }
    Ok(())
}

fn collect_reading_assistant_state_book_catalog_candidates(
    connection: &rusqlite::Connection,
    candidates: &mut Vec<ReadingAssistantBookCatalogCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT item_id, status, title, author, category, updated_at, life_status
            FROM reading_item_states
            WHERE item_type = 'book'
              AND status != 'toRead'
              AND title IS NOT NULL
              AND TRIM(title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    for row in rows {
        let (book_id, status, title, author, category, updated_at, life_status) =
            row.map_err(AiServiceError::storage)?;
        let is_finished = life_status.as_deref() == Some("finished")
            || (life_status.as_deref() != Some("dropped") && status == "organized");
        candidates.push(reading_assistant_book_catalog_candidate(
            book_id,
            title,
            author,
            category,
            None,
            is_finished,
            None,
            updated_at.parse::<i64>().ok(),
            "localState",
        ));
    }
    Ok(())
}

fn collect_reading_assistant_notebook_book_catalog_candidates(
    connection: &rusqlite::Connection,
    candidates: &mut Vec<ReadingAssistantBookCatalogCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT book_id, title, author, total_note_count, note_count, review_count, updated_at
            FROM notebook_books
            WHERE total_note_count > 0
               OR note_count > 0
               OR review_count > 0
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, String>(6)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    for row in rows {
        let (book_id, title, author, total, highlights, thoughts, updated_at) =
            row.map_err(AiServiceError::storage)?;
        let mut candidate = reading_assistant_book_catalog_candidate(
            book_id,
            title,
            author,
            None,
            None,
            false,
            None,
            updated_at.parse::<i64>().ok(),
            "notebookBooks",
        );
        candidate.has_note_evidence = true;
        candidate.total_note_count = Some(total.max(0));
        candidate.highlight_count = Some(highlights.max(0));
        candidate.thought_count = Some(thoughts.max(0));
        candidates.push(candidate);
    }
    Ok(())
}

fn reading_assistant_book_catalog_candidate(
    book_id: String,
    title: String,
    author: Option<String>,
    category: Option<String>,
    progress_percent: Option<i64>,
    is_finished: bool,
    reading_time_seconds: Option<i64>,
    last_read_at: Option<i64>,
    source: &str,
) -> ReadingAssistantBookCatalogCandidate {
    ReadingAssistantBookCatalogCandidate {
        book_id,
        title,
        author: normalize_route_optional(author, 120),
        category: normalize_route_optional(category, 120),
        progress_percent,
        is_finished,
        reading_time_seconds,
        last_read_at,
        has_note_evidence: false,
        sources: vec![source.to_string()],
        total_note_count: None,
        highlight_count: None,
        thought_count: None,
    }
}

fn merge_reading_assistant_book_catalog_candidates(
    candidates: Vec<ReadingAssistantBookCatalogCandidate>,
) -> Vec<ReadingAssistantBookCatalogCandidate> {
    let mut merged = BTreeMap::<String, ReadingAssistantBookCatalogCandidate>::new();
    for candidate in candidates {
        if let Some(existing) = merged.get_mut(&candidate.book_id) {
            existing.is_finished |= candidate.is_finished;
            existing.progress_percent =
                max_optional_i64(existing.progress_percent, candidate.progress_percent);
            existing.reading_time_seconds = max_optional_i64(
                existing.reading_time_seconds,
                candidate.reading_time_seconds,
            );
            existing.last_read_at = max_optional_i64(existing.last_read_at, candidate.last_read_at);
            existing.has_note_evidence |= candidate.has_note_evidence;
            if existing.author.is_none() {
                existing.author = candidate.author;
            }
            if existing.category.is_none() {
                existing.category = candidate.category;
            }
            for source in candidate.sources {
                append_reading_assistant_book_catalog_source(&mut existing.sources, &source);
            }
        } else {
            merged.insert(candidate.book_id.clone(), candidate);
        }
    }
    merged.into_values().collect()
}

fn append_reading_assistant_book_catalog_source(target: &mut Vec<String>, source: &str) {
    if !target.iter().any(|item| item == source) {
        target.push(source.to_string());
    }
}

fn read_reading_assistant_book_catalog_note_counts(
    connection: &rusqlite::Connection,
) -> Result<HashMap<String, (i64, i64, i64)>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT book_id, total_note_count, note_count, review_count
            FROM notebook_books
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })
        .map_err(AiServiceError::storage)?;
    let mut counts = HashMap::new();
    for row in rows {
        let (book_id, total, highlights, thoughts) = row.map_err(AiServiceError::storage)?;
        counts.insert(book_id, (total.max(0), highlights.max(0), thoughts.max(0)));
    }
    Ok(counts)
}

fn read_reading_assistant_book_catalog_source_updated_at(
    connection: &rusqlite::Connection,
) -> Result<ReadingAssistantBookCatalogSourceUpdatedAt, AiServiceError> {
    let catalog = connection
        .query_row(
            "
            SELECT MAX(updated_at)
            FROM (
                SELECT updated_at FROM shelf_entries
                UNION ALL
                SELECT updated_at FROM book_details
            )
            ",
            [],
            |row| row.get::<_, Option<String>>(0),
        )
        .map_err(AiServiceError::storage)?;
    let progress = connection
        .query_row("SELECT MAX(updated_at) FROM book_progress", [], |row| {
            row.get::<_, Option<String>>(0)
        })
        .map_err(AiServiceError::storage)?;
    let note_summary = connection
        .query_row("SELECT MAX(updated_at) FROM notebook_books", [], |row| {
            row.get::<_, Option<String>>(0)
        })
        .map_err(AiServiceError::storage)?;
    Ok(ReadingAssistantBookCatalogSourceUpdatedAt {
        catalog,
        progress,
        note_summary,
    })
}

fn match_reading_assistant_book_catalog_candidate(
    candidate: &ReadingAssistantBookCatalogCandidate,
    target_text: &str,
) -> Option<ReadingAssistantBookCatalogMatchReason> {
    let target_key = normalize_local_book_title_key(target_text);
    if target_key.is_empty() {
        return None;
    }
    let title_key = normalize_local_book_title_key(&candidate.title);
    if title_key == target_key {
        return Some(ReadingAssistantBookCatalogMatchReason::ExactTitle);
    }
    if title_key.starts_with(&target_key) {
        return Some(ReadingAssistantBookCatalogMatchReason::TitlePrefix);
    }
    if target_key.chars().count() >= 2 && title_key.contains(&target_key) {
        return Some(ReadingAssistantBookCatalogMatchReason::TitleToken);
    }
    let author_key = candidate
        .author
        .as_deref()
        .map(normalize_local_book_title_key)
        .unwrap_or_default();
    (!author_key.is_empty()
        && target_key.chars().count() >= 2
        && (author_key == target_key || author_key.contains(&target_key)))
    .then_some(ReadingAssistantBookCatalogMatchReason::Author)
}

fn reading_assistant_book_catalog_match_rank(reason: ReadingAssistantBookCatalogMatchReason) -> u8 {
    match reason {
        ReadingAssistantBookCatalogMatchReason::ExactTitle => 0,
        ReadingAssistantBookCatalogMatchReason::TitlePrefix => 1,
        ReadingAssistantBookCatalogMatchReason::TitleToken => 2,
        ReadingAssistantBookCatalogMatchReason::Author => 3,
    }
}

fn build_reading_assistant_category_books_output(
    connection: &rusqlite::Connection,
    message: &str,
) -> Result<ReadingAssistantCategoryBooksOutput, AiServiceError> {
    let query = parse_reading_assistant_category_books_query(message).ok_or_else(|| {
        AiServiceError::InvalidProviderOutput("未识别到明确的分类书目查询。".to_string())
    })?;
    let stats_match = read_reading_assistant_category_stats_match(connection, &query)?;
    let books = read_reading_assistant_category_books(connection, &query)?;
    let listed_count = books.len();
    let query_status = if listed_count > 0 {
        if stats_match
            .reading_count
            .is_some_and(|count| count > listed_count as i64)
        {
            "partial"
        } else {
            "found"
        }
    } else if stats_match.reading_count.unwrap_or(0) > 0 {
        "partial"
    } else {
        "empty"
    }
    .to_string();
    let message = reading_assistant_category_books_message(
        &query,
        &stats_match,
        listed_count,
        &books,
        &query_status,
    );

    Ok(ReadingAssistantCategoryBooksOutput {
        category_label: query.label,
        matched_category_titles: stats_match.matched_titles,
        query_status,
        total_stat_count: stats_match.reading_count,
        total_stat_reading_time_text: stats_match
            .reading_time_seconds
            .map(format_duration_readable),
        listed_count,
        message,
        books,
    })
}

fn parse_reading_assistant_category_books_query(
    message: &str,
) -> Option<ReadingAssistantCategoryBooksQuery> {
    let asks_recommendation = ["推荐", "新书", "加入候选", "没读过", "未读"]
        .iter()
        .any(|token| message.contains(token));
    if asks_recommendation {
        return None;
    }

    let asks_book_list = [
        "哪些",
        "哪几本",
        "列出",
        "列一下",
        "书单",
        "书目",
        "有哪些",
        "梳理",
        "归类",
        "盘点",
        "汇总",
    ]
    .iter()
    .any(|token| message.contains(token));
    let mentions_book = message.contains("书") || message.contains("书籍");
    let mentions_read = ["读过", "看过", "读完", "已读", "读了", "阅读过", "读哪些"]
        .iter()
        .any(|token| message.contains(token));
    if !asks_book_list || !mentions_book || !mentions_read {
        return None;
    }

    let definitions: [(&str, &[&str]); 9] = [
        (
            "经济理财",
            &[
                "经济理财",
                "理财类",
                "理财",
                "财经类",
                "财经",
                "财务",
                "财富",
                "投资",
                "经济类",
                "经济",
            ],
        ),
        ("心理", &["心理学", "心理类", "心理"]),
        ("历史", &["历史类", "历史"]),
        ("文学", &["文学类", "文学", "小说类", "小说"]),
        ("管理", &["管理类", "管理", "商业类", "商业", "经营"]),
        ("科技", &["科技类", "科技", "技术类", "技术", "互联网"]),
        ("计算机", &["计算机类", "计算机", "编程", "软件", "程序员"]),
        ("社科", &["社科类", "社科", "社会科学"]),
        ("哲学", &["哲学类", "哲学"]),
    ];

    definitions.iter().find_map(|(label, aliases)| {
        aliases
            .iter()
            .any(|alias| message.contains(alias))
            .then(|| ReadingAssistantCategoryBooksQuery {
                label: (*label).to_string(),
                aliases: aliases.iter().map(|alias| (*alias).to_string()).collect(),
                read_filter: if ["读完", "已读完", "完成"]
                    .iter()
                    .any(|token| message.contains(token))
                {
                    ReadingAssistantCategoryReadFilter::Finished
                } else {
                    ReadingAssistantCategoryReadFilter::StartedOrFinished
                },
            })
    })
}

fn read_reading_assistant_category_stats_match(
    connection: &rusqlite::Connection,
    query: &ReadingAssistantCategoryBooksQuery,
) -> Result<ReadingAssistantCategoryStatsMatch, AiServiceError> {
    let Some((stats, _updated_at)) = read_preferred_reading_stats_aggregate_source(connection)?
    else {
        return Ok(ReadingAssistantCategoryStatsMatch {
            matched_titles: Vec::new(),
            reading_count: None,
            reading_time_seconds: None,
        });
    };

    let mut matched_titles = Vec::new();
    let mut reading_count = 0_i64;
    let mut has_reading_count = false;
    let mut reading_time_seconds = 0_i64;
    let mut has_reading_time = false;
    for category in stats.categories {
        let matches_title = category_matches_query(&category.title, query);
        let matches_parent = category
            .parent_title
            .as_deref()
            .is_some_and(|parent| category_matches_query(parent, query));
        if !matches_title && !matches_parent {
            continue;
        }

        if !matched_titles.contains(&category.title) {
            matched_titles.push(category.title.clone());
        }
        if let Some(count) = category.reading_count {
            reading_count += count.max(0);
            has_reading_count = true;
        }
        if let Some(seconds) = category.reading_time_seconds {
            reading_time_seconds += seconds.max(0);
            has_reading_time = true;
        }
    }

    Ok(ReadingAssistantCategoryStatsMatch {
        matched_titles,
        reading_count: has_reading_count.then_some(reading_count),
        reading_time_seconds: has_reading_time.then_some(reading_time_seconds),
    })
}

fn read_reading_assistant_category_books(
    connection: &rusqlite::Connection,
    query: &ReadingAssistantCategoryBooksQuery,
) -> Result<Vec<ReadingAssistantCategoryBookItem>, AiServiceError> {
    let mut candidates = Vec::new();
    collect_shelf_category_books(connection, query, &mut candidates)?;
    collect_progress_category_books(connection, query, &mut candidates)?;
    collect_state_category_books(connection, query, &mut candidates)?;
    let mut candidates = merge_category_book_candidates(candidates);

    candidates.retain(|book| match query.read_filter {
        ReadingAssistantCategoryReadFilter::Finished => book.is_finished,
        ReadingAssistantCategoryReadFilter::StartedOrFinished => book.has_reading_evidence(),
    });

    candidates.sort_by(|left, right| {
        right
            .is_finished
            .cmp(&left.is_finished)
            .then_with(|| {
                right
                    .reading_time_seconds
                    .unwrap_or(0)
                    .cmp(&left.reading_time_seconds.unwrap_or(0))
            })
            .then_with(|| {
                right
                    .last_read_at
                    .unwrap_or(0)
                    .cmp(&left.last_read_at.unwrap_or(0))
            })
            .then_with(|| left.title.cmp(&right.title))
    });

    Ok(candidates
        .into_iter()
        .take(MAX_READING_ASSISTANT_CATEGORY_BOOKS)
        .map(reading_assistant_category_book_item)
        .collect())
}

fn collect_shelf_category_books(
    connection: &rusqlite::Connection,
    query: &ReadingAssistantCategoryBooksQuery,
    candidates: &mut Vec<ReadingAssistantCategoryBookCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                shelf.id,
                shelf.title,
                shelf.author,
                shelf.category,
                shelf.is_finished,
                shelf.last_read_at,
                detail.author,
                detail.category,
                progress.progress_percent,
                progress.finish_time,
                progress.record_reading_time_seconds
            FROM shelf_entries shelf
            LEFT JOIN book_details detail ON detail.book_id = shelf.id
            LEFT JOIN book_progress progress ON progress.book_id = shelf.id
            WHERE shelf.type = 'book'
              AND shelf.title IS NOT NULL
              AND TRIM(shelf.title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, Option<i64>>(8)?,
                row.get::<_, Option<i64>>(9)?,
                row.get::<_, Option<i64>>(10)?,
            ))
        })
        .map_err(AiServiceError::storage)?;

    for row in rows {
        let (
            book_id,
            title,
            shelf_author,
            shelf_category,
            shelf_is_finished,
            last_read_at,
            detail_author,
            detail_category,
            progress_percent,
            finish_time,
            reading_time_seconds,
        ) = row.map_err(AiServiceError::storage)?;
        let category = select_matching_category(
            query,
            [
                normalize_route_optional(shelf_category, 120),
                normalize_route_optional(detail_category, 120),
            ],
        );
        if category.is_none() {
            continue;
        }

        candidates.push(ReadingAssistantCategoryBookCandidate {
            book_id,
            title,
            author: normalize_route_optional(shelf_author, 120)
                .or_else(|| normalize_route_optional(detail_author, 120)),
            category,
            progress_percent: progress_percent.map(|value| value.clamp(0, 100)),
            is_finished: shelf_is_finished.unwrap_or(0) != 0
                || progress_percent.unwrap_or(0) >= 100
                || finish_time.unwrap_or(0) > 0,
            reading_time_seconds: reading_time_seconds.filter(|seconds| *seconds > 0),
            last_read_at,
            source: "书架".to_string(),
        });
    }

    Ok(())
}

fn collect_progress_category_books(
    connection: &rusqlite::Connection,
    query: &ReadingAssistantCategoryBooksQuery,
    candidates: &mut Vec<ReadingAssistantCategoryBookCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                detail.book_id,
                detail.title,
                detail.author,
                detail.category,
                progress.progress_percent,
                progress.finish_time,
                progress.record_reading_time_seconds
            FROM book_details detail
            INNER JOIN book_progress progress ON progress.book_id = detail.book_id
            WHERE detail.title IS NOT NULL
              AND TRIM(detail.title) != ''
              AND (
                COALESCE(progress.progress_percent, 0) > 0
                OR COALESCE(progress.finish_time, 0) > 0
                OR COALESCE(progress.record_reading_time_seconds, 0) > 0
              )
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, Option<i64>>(6)?,
            ))
        })
        .map_err(AiServiceError::storage)?;

    for row in rows {
        let (book_id, title, author, category, progress_percent, finish_time, reading_time_seconds) =
            row.map_err(AiServiceError::storage)?;
        let category = normalize_route_optional(category, 120);
        if !category
            .as_deref()
            .is_some_and(|value| category_matches_query(value, query))
        {
            continue;
        }

        candidates.push(ReadingAssistantCategoryBookCandidate {
            book_id,
            title,
            author: normalize_route_optional(author, 120),
            category,
            progress_percent: progress_percent.map(|value| value.clamp(0, 100)),
            is_finished: progress_percent.unwrap_or(0) >= 100 || finish_time.unwrap_or(0) > 0,
            reading_time_seconds: reading_time_seconds.filter(|seconds| *seconds > 0),
            last_read_at: None,
            source: "阅读进度".to_string(),
        });
    }

    Ok(())
}

fn collect_state_category_books(
    connection: &rusqlite::Connection,
    query: &ReadingAssistantCategoryBooksQuery,
    candidates: &mut Vec<ReadingAssistantCategoryBookCandidate>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT item_id, status, title, author, category, updated_at
            FROM reading_item_states
            WHERE item_type != 'candidate'
              AND status != 'toRead'
              AND title IS NOT NULL
              AND TRIM(title) != ''
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, String>(5)?,
            ))
        })
        .map_err(AiServiceError::storage)?;

    for row in rows {
        let (book_id, status, title, author, category, updated_at) =
            row.map_err(AiServiceError::storage)?;
        let category = normalize_route_optional(category, 120);
        if !category
            .as_deref()
            .is_some_and(|value| category_matches_query(value, query))
        {
            continue;
        }

        candidates.push(ReadingAssistantCategoryBookCandidate {
            book_id,
            title,
            author: normalize_route_optional(author, 120),
            category,
            progress_percent: None,
            is_finished: status == "organized",
            reading_time_seconds: None,
            last_read_at: updated_at.parse::<i64>().ok(),
            source: "本地状态".to_string(),
        });
    }

    Ok(())
}

fn reading_assistant_category_book_item(
    candidate: ReadingAssistantCategoryBookCandidate,
) -> ReadingAssistantCategoryBookItem {
    let has_reading_evidence = candidate.has_reading_evidence();
    ReadingAssistantCategoryBookItem {
        book_id: candidate.book_id,
        title: candidate.title,
        author: candidate.author,
        category: candidate.category,
        progress_percent: candidate.progress_percent,
        is_finished: candidate.is_finished,
        has_reading_evidence,
        reading_time_text: candidate.reading_time_seconds.map(format_duration_readable),
        source: candidate.source,
    }
}

fn merge_category_book_candidates(
    candidates: Vec<ReadingAssistantCategoryBookCandidate>,
) -> Vec<ReadingAssistantCategoryBookCandidate> {
    let mut merged = BTreeMap::<String, ReadingAssistantCategoryBookCandidate>::new();
    for candidate in candidates {
        let key = candidate.book_id.clone();
        if let Some(existing) = merged.get_mut(&key) {
            existing.is_finished |= candidate.is_finished;
            existing.progress_percent =
                max_optional_i64(existing.progress_percent, candidate.progress_percent);
            existing.reading_time_seconds = max_optional_i64(
                existing.reading_time_seconds,
                candidate.reading_time_seconds,
            );
            existing.last_read_at = max_optional_i64(existing.last_read_at, candidate.last_read_at);
            if existing.author.is_none() {
                existing.author = candidate.author;
            }
            if existing.category.is_none() {
                existing.category = candidate.category;
            }
            append_category_book_source(&mut existing.source, &candidate.source);
        } else {
            merged.insert(key, candidate);
        }
    }
    merged.into_values().collect()
}

fn max_optional_i64(left: Option<i64>, right: Option<i64>) -> Option<i64> {
    match (left, right) {
        (Some(left), Some(right)) => Some(left.max(right)),
        (Some(value), None) | (None, Some(value)) => Some(value),
        (None, None) => None,
    }
}

fn append_category_book_source(target: &mut String, source: &str) {
    if !target.split('、').any(|item| item == source) {
        target.push('、');
        target.push_str(source);
    }
}

fn reading_assistant_category_books_message(
    query: &ReadingAssistantCategoryBooksQuery,
    stats_match: &ReadingAssistantCategoryStatsMatch,
    listed_count: usize,
    books: &[ReadingAssistantCategoryBookItem],
    query_status: &str,
) -> String {
    let stat_text = match (
        stats_match.reading_count,
        stats_match
            .reading_time_seconds
            .map(format_duration_readable),
    ) {
        (Some(count), Some(duration)) => {
            format!(
                "统计缓存显示“{}”相关分类累计 {} 本、{}。",
                query.label, count, duration
            )
        }
        (Some(count), None) => {
            format!("统计缓存显示“{}”相关分类累计 {} 本。", query.label, count)
        }
        (None, Some(duration)) => {
            format!(
                "统计缓存显示“{}”相关分类累计阅读 {}。",
                query.label, duration
            )
        }
        (None, None) => String::new(),
    };

    if query_status == "empty" {
        return format!(
            "当前本地缓存没有找到“{}”相关的{}书目。可以先同步书架和阅读统计，或换一个更具体的分类关键词。",
            query.label,
            match query.read_filter {
                ReadingAssistantCategoryReadFilter::Finished => "已读完",
                ReadingAssistantCategoryReadFilter::StartedOrFinished => "有阅读记录",
            }
        );
    }

    if listed_count == 0 {
        return format!(
            "{}但当前本地书架、书籍详情和阅读进度中还没有可列出的具体书名；我不会补写缺失书名。",
            stat_text
        );
    }

    let preview = books
        .iter()
        .take(8)
        .enumerate()
        .map(|(index, book)| {
            let author = book
                .author
                .as_deref()
                .map(|value| format!(" - {value}"))
                .unwrap_or_default();
            format!("{}. 《{}》{}", index + 1, book.title, author)
        })
        .collect::<Vec<_>>()
        .join("\n");
    let more_notice = if listed_count > 8 {
        format!("\n其余 {} 本已在下方结构化列表中展示。", listed_count - 8)
    } else {
        String::new()
    };

    if stats_match
        .reading_count
        .is_some_and(|count| count > listed_count as i64)
    {
        format!(
            "{}当前本地明细可验证到 {} 本，先列出可验证书目，不补写缺失书名：\n{}{}",
            stat_text, listed_count, preview, more_notice
        )
    } else {
        format!(
            "{}我在本地可验证书目中找到 {} 本“{}”相关书籍：\n{}{}",
            if stat_text.is_empty() {
                String::new()
            } else {
                format!("{stat_text}\n")
            },
            listed_count,
            query.label,
            preview,
            more_notice
        )
    }
}

fn reading_assistant_category_books_answer(action: &ReadingAssistantCategoryBooksOutput) -> String {
    if action.query_status == "empty" {
        return format!(
            "当前本地缓存没有找到“{}”相关的可验证书目。\n\n建议：\n- 先同步书架和阅读统计。\n- 或换一个更具体的分类关键词再查。",
            action.category_label
        );
    }

    let stat_summary = match (
        action.total_stat_count,
        action.total_stat_reading_time_text.as_deref(),
    ) {
        (Some(count), Some(duration)) => {
            format!("统计聚合显示共 {count} 本，累计阅读 {duration}。")
        }
        (Some(count), None) => format!("统计聚合显示共 {count} 本。"),
        (None, Some(duration)) => format!("统计聚合显示累计阅读 {duration}。"),
        (None, None) => "统计聚合没有提供总数。".to_string(),
    };
    let listing_summary = if action.listed_count == 0 {
        format!(
            "当前本地明细暂时无法列出具体《{}》书名。",
            action.category_label
        )
    } else {
        format!(
            "当前本地明细可验证到 {} 本{}类书籍。",
            action.listed_count, action.category_label
        )
    };
    let boundary = if action
        .total_stat_count
        .is_some_and(|count| count > action.listed_count as i64)
    {
        "这里只列本地书架、书籍详情或阅读进度可确认的书，不会把统计总数展开成伪书名。"
    } else {
        "下方列表只展示本地可确认的书目和阅读状态。"
    };

    format!("{listing_summary}\n\n范围说明：\n- {stat_summary}\n- {boundary}")
}

fn reading_assistant_category_books_analysis_unavailable_answer(
    action: &ReadingAssistantCategoryBooksOutput,
    personalized_context_disabled: bool,
) -> String {
    if personalized_context_disabled {
        return format!(
            "个性化阅读上下文已关闭，因此我不会将本地“{}”书目发送给 AI Provider，也不会据此推测它们对你的影响。\n\n可以先开启个性化阅读上下文，再基于下方可确认书目继续分析。",
            action.category_label
        );
    }

    format!(
        "当前本地没有可确认的“{}”书目，因此无法可靠分析这些阅读对你的影响。我不会根据分类统计总数推测书名、阅读经历或偏好。\n\n建议先同步书架和书籍详情；有可确认书目后，再基于实际书名和阅读状态分析。",
        action.category_label
    )
}

fn category_matches_query(value: &str, query: &ReadingAssistantCategoryBooksQuery) -> bool {
    let key = normalize_local_book_title_key(value);
    if key.is_empty() {
        return false;
    }

    query.aliases.iter().any(|alias| {
        let alias_key = normalize_local_book_title_key(alias);
        !alias_key.is_empty() && (key == alias_key || key.contains(&alias_key))
    })
}

fn select_matching_category(
    query: &ReadingAssistantCategoryBooksQuery,
    candidates: impl IntoIterator<Item = Option<String>>,
) -> Option<String> {
    candidates
        .into_iter()
        .find_map(|category| category.filter(|value| category_matches_query(value, query)))
}

fn build_reading_assistant_stats_aggregate_output(
    connection: &rusqlite::Connection,
) -> Result<ReadingAssistantStatsAggregateOutput, AiServiceError> {
    let stats = read_preferred_reading_stats_aggregate_source(connection)?;
    let (shelf_book_count, finished_book_count, reading_book_count) =
        read_assistant_shelf_book_counts(connection)?;
    let candidate_book_count = read_assistant_candidate_book_count(connection)?;

    let Some((stats, updated_at)) = stats else {
        return Ok(ReadingAssistantStatsAggregateOutput {
            range_label: "本地缓存".to_string(),
            data_status: "empty".to_string(),
            message: "当前本机还没有可验证的阅读统计缓存；可以先同步阅读统计后再查看总计历史。"
                .to_string(),
            total_reading_time_text: "0分钟".to_string(),
            read_days: None,
            shelf_book_count,
            finished_book_count,
            reading_book_count,
            candidate_book_count,
            updated_at: None,
            top_categories: Vec::new(),
        });
    };

    let range_label = format_stats_period(&stats.mode, stats.base_time).unwrap_or_else(|| {
        if stats.mode == "overall" {
            "全部本地缓存".to_string()
        } else {
            "本地统计缓存".to_string()
        }
    });
    let total_reading_time_text = stats
        .total_read_time_seconds
        .map(format_duration_readable)
        .unwrap_or_else(|| "0分钟".to_string());
    let top_categories = reading_assistant_stats_top_categories(&stats);
    let data_status = if is_empty_reading_stats(&stats) {
        "empty"
    } else if stats.mode == "overall" {
        "complete"
    } else {
        "partial"
    }
    .to_string();
    let message = if data_status == "complete" {
        format!(
            "当前可验证口径为{}：累计阅读{}，活跃{}天，书架电子书{}本，其中已读完{}本。",
            range_label,
            total_reading_time_text,
            stats.read_days.unwrap_or(0),
            shelf_book_count,
            finished_book_count
        )
    } else if data_status == "partial" {
        format!(
            "当前没有全部历史缓存，先按{}展示：累计阅读{}，活跃{}天；更早或更细的历史明细需要先同步统计。",
            range_label,
            total_reading_time_text,
            stats.read_days.unwrap_or(0)
        )
    } else {
        "当前统计缓存没有有效阅读时长或活跃天数；可以先同步阅读统计。".to_string()
    };

    Ok(ReadingAssistantStatsAggregateOutput {
        range_label,
        data_status,
        message,
        total_reading_time_text,
        read_days: stats.read_days,
        shelf_book_count,
        finished_book_count,
        reading_book_count,
        candidate_book_count,
        updated_at: Some(updated_at),
        top_categories,
    })
}

fn reading_assistant_stats_aggregate_answer(
    action: &ReadingAssistantStatsAggregateOutput,
) -> String {
    if action.data_status == "empty" {
        return "当前本机还没有可验证的阅读统计缓存。\n\n建议：\n- 先同步阅读统计。\n- 同步后再查看总计历史、分类分布和候选书架关系。".to_string();
    }

    let mut lines = vec![
        format!("累计阅读：{}", action.total_reading_time_text),
        format!("活跃天数：{} 天", action.read_days.unwrap_or(0)),
        format!(
            "书架电子书：{} 本，其中已读完 {} 本、在读 {} 本",
            action.shelf_book_count, action.finished_book_count, action.reading_book_count
        ),
        format!("候选书架：{} 本", action.candidate_book_count),
    ];
    if !action.top_categories.is_empty() {
        let categories = action
            .top_categories
            .iter()
            .take(3)
            .map(|category| {
                let count = category
                    .reading_count
                    .map(|value| format!("，{} 本", value))
                    .unwrap_or_default();
                format!(
                    "{}（{}{}）",
                    category.title, category.reading_time_text, count
                )
            })
            .collect::<Vec<_>>()
            .join("、");
        lines.push(format!("主要分类：{categories}"));
    }

    let scope_sentence = if action.data_status == "complete" {
        format!("当前可验证口径：{}。", action.range_label)
    } else {
        format!(
            "当前只有 {} 的本地统计缓存，更早或更细的历史明细需要先同步统计。",
            action.range_label
        )
    };
    let bullet_list = lines
        .into_iter()
        .map(|line| format!("- {line}"))
        .collect::<Vec<_>>()
        .join("\n");

    format!("{scope_sentence}\n\n核心数据：\n{bullet_list}")
}

fn read_preferred_reading_stats_aggregate_source(
    connection: &rusqlite::Connection,
) -> Result<Option<(ReadingStatsRecord, String)>, AiServiceError> {
    let mut fallback = None;
    for mode in ["overall", "annually", "monthly"] {
        if let Some((stats, updated_at)) = read_latest_reading_stats_by_mode(connection, mode)? {
            if !is_empty_reading_stats(&stats) {
                return Ok(Some((stats, updated_at)));
            }
            if fallback.is_none() {
                fallback = Some((stats, updated_at));
            }
        }
    }

    Ok(fallback)
}

fn read_latest_reading_stats_by_mode(
    connection: &rusqlite::Connection,
    mode: &str,
) -> Result<Option<(ReadingStatsRecord, String)>, AiServiceError> {
    connection
        .query_row(
            "
            SELECT mode, base_time, raw_json, updated_at
            FROM reading_stats
            WHERE mode = ?1
            ORDER BY CAST(updated_at AS INTEGER) DESC, base_time DESC
            LIMIT 1
            ",
            [mode],
            |row| {
                let mode: String = row.get(0)?;
                let base_time: i64 = row.get(1)?;
                let raw_json: String = row.get(2)?;
                let updated_at: String = row.get(3)?;
                let raw = serde_json::from_str::<Value>(&raw_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        2,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok((
                    crate::mappers::stats::map_reading_stats_response(&mode, &raw, Some(base_time)),
                    updated_at,
                ))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)
}

fn read_assistant_shelf_book_counts(
    connection: &rusqlite::Connection,
) -> Result<(i64, i64, i64), AiServiceError> {
    connection
        .query_row(
            "
            SELECT
                COUNT(*),
                COALESCE(SUM(CASE WHEN COALESCE(is_finished, 0) != 0 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN COALESCE(is_finished, 0) = 0 THEN 1 ELSE 0 END), 0)
            FROM shelf_entries
            WHERE type = 'book'
            ",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(AiServiceError::storage)
}

fn read_assistant_candidate_book_count(
    connection: &rusqlite::Connection,
) -> Result<i64, AiServiceError> {
    connection
        .query_row(
            "
            SELECT COUNT(*)
            FROM reading_item_states
            WHERE item_type = 'candidate' AND status = 'toRead'
            ",
            [],
            |row| row.get(0),
        )
        .map_err(AiServiceError::storage)
}

fn reading_assistant_stats_top_categories(
    stats: &ReadingStatsRecord,
) -> Vec<ReadingAssistantStatsCategory> {
    let mut categories = stats
        .categories
        .iter()
        .filter(|category| {
            category.reading_time_seconds.unwrap_or(0) > 0
                || category.reading_count.unwrap_or(0) > 0
        })
        .collect::<Vec<_>>();
    categories.sort_by(|left, right| {
        right
            .reading_time_seconds
            .unwrap_or(0)
            .cmp(&left.reading_time_seconds.unwrap_or(0))
    });

    categories
        .into_iter()
        .take(3)
        .map(|category| ReadingAssistantStatsCategory {
            title: category.title.clone(),
            reading_time_text: category
                .reading_time_seconds
                .map(format_duration_readable)
                .unwrap_or_else(|| "0分钟".to_string()),
            reading_count: category.reading_count,
        })
        .collect()
}

fn reading_assistant_recommended_book(value: &Value) -> Option<ReadingAssistantRecommendedBook> {
    let title = string_value_any(value, &["title", "bookTitle", "name", "书名"])?;
    let title = truncate_text(
        &humanize_route_text(&title),
        MAX_READING_ASSISTANT_RECOMMENDED_FIELD_CHARS,
    );
    if title.trim().is_empty() {
        return None;
    }

    let author = string_value_any(value, &["author", "writer", "作者"])
        .map(|text| {
            truncate_text(
                &humanize_route_text(&text),
                MAX_READING_ASSISTANT_RECOMMENDED_FIELD_CHARS,
            )
        })
        .unwrap_or_default();
    let reason = string_value_any(value, &["reason", "recommendReason", "why", "推荐理由"])
        .map(|text| {
            truncate_text(
                &humanize_route_text(&text),
                MAX_READING_ASSISTANT_RECOMMENDED_FIELD_CHARS,
            )
        })
        .unwrap_or_else(|| "AI 未提供单独推荐理由。".to_string());
    let fit = string_value_any(value, &["fit", "userFit", "suitableReason", "适合点"])
        .map(|text| {
            truncate_text(
                &humanize_route_text(&text),
                MAX_READING_ASSISTANT_RECOMMENDED_FIELD_CHARS,
            )
        })
        .unwrap_or_else(|| "与当前阅读画像存在一定相关性。".to_string());
    let risk = string_value_any(value, &["risk", "tradeoff", "caveat", "风险"])
        .map(|text| {
            truncate_text(
                &humanize_route_text(&text),
                MAX_READING_ASSISTANT_RECOMMENDED_FIELD_CHARS,
            )
        })
        .unwrap_or_else(|| "未确认微信读书可用，加入候选前仍需用户判断。".to_string());

    Some(ReadingAssistantRecommendedBook {
        title,
        author,
        reason,
        fit,
        risk,
    })
}

fn normalize_reading_assistant_message(message: &str) -> Result<String, AiServiceError> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 阅读助手问题不能为空。".to_string(),
        ));
    }

    Ok(trimmed
        .chars()
        .take(MAX_READING_ASSISTANT_MESSAGE_CHARS)
        .collect())
}

fn reading_assistant_thread_title(message: &str) -> String {
    let title = truncate_text(message, 32);
    if title.is_empty() {
        "新的阅读对话".to_string()
    } else {
        title
    }
}

fn reading_assistant_context_summary(bundle: &ReadingAssistantContextBundle) -> Value {
    json!({
        "sourceCount": bundle.source_count,
        "usedContext": bundle.used_context,
        "hasContext": bundle.source_count > 0
    })
}

fn assistant_scope_as_str(scope: &AssistantContextScope) -> &'static str {
    match scope {
        AssistantContextScope::Global => "global",
        AssistantContextScope::BookDetail => "bookDetail",
        AssistantContextScope::BookNotes => "bookNotes",
        AssistantContextScope::ReadingStats => "readingStats",
        AssistantContextScope::CandidateShelf => "candidateShelf",
        AssistantContextScope::AiAsset => "aiAsset",
        AssistantContextScope::LocalReaderSelection => "localReaderSelection",
    }
}

fn reading_assistant_intent_as_str(intent: ReadingAssistantIntent) -> &'static str {
    match intent {
        ReadingAssistantIntent::General => "general",
        ReadingAssistantIntent::NewBookRecommendation => "newBookRecommendation",
        ReadingAssistantIntent::CandidateShelfDecision => "candidateShelfDecision",
        ReadingAssistantIntent::WereadAvailabilitySearch => "wereadAvailabilitySearch",
        ReadingAssistantIntent::BookCatalogQuery => "bookCatalogQuery",
        ReadingAssistantIntent::CategoryBooksQuery => "categoryBooksQuery",
        ReadingAssistantIntent::CategoryBooksAnalysis => "categoryBooksAnalysis",
        ReadingAssistantIntent::ReadingStatsAggregate => "readingStatsAggregate",
        ReadingAssistantIntent::NoteSearchQuery => "noteSearchQuery",
        ReadingAssistantIntent::NoteCountQuery => "noteCountQuery",
        ReadingAssistantIntent::FullNoteSynthesisRequest => "fullNoteSynthesisRequest",
        ReadingAssistantIntent::LibraryNoteSearchQuery => "libraryNoteSearchQuery",
    }
}

fn reading_assistant_intent_supports_streaming(intent: &ReadingAssistantIntent) -> bool {
    matches!(
        intent,
        ReadingAssistantIntent::General | ReadingAssistantIntent::NewBookRecommendation
    )
}

fn infer_reading_assistant_intent(
    scope: &AssistantContextScope,
    message: &str,
) -> ReadingAssistantIntent {
    let normalized = message.trim().to_ascii_lowercase();
    let explicit_new_book_intent = message.contains("推荐新书")
        || message.contains("新书")
        || message.contains("加入候选")
        || message.contains("可加入候选");
    let candidate_intent = matches!(scope, AssistantContextScope::CandidateShelf)
        || message.contains("从候选")
        || message.contains("这些候选")
        || message.contains("候选书里")
        || message.contains("候选书中")
        || message.contains("候选书架里")
        || message.contains("候选书怎么");
    if candidate_intent {
        return ReadingAssistantIntent::CandidateShelfDecision;
    }

    if is_library_note_search_query(scope, message) {
        return ReadingAssistantIntent::LibraryNoteSearchQuery;
    }
    if is_reading_assistant_book_catalog_query_intent(message) {
        return ReadingAssistantIntent::BookCatalogQuery;
    }
    if is_weread_availability_search_intent(scope, message) {
        return ReadingAssistantIntent::WereadAvailabilitySearch;
    }
    if is_reading_assistant_category_books_analysis_intent(message) {
        return ReadingAssistantIntent::CategoryBooksAnalysis;
    }
    if is_reading_assistant_category_books_query_intent(message) {
        return ReadingAssistantIntent::CategoryBooksQuery;
    }
    if is_reading_stats_aggregate_intent(scope, message) {
        return ReadingAssistantIntent::ReadingStatsAggregate;
    }
    if is_full_note_synthesis_request(scope, message) {
        return ReadingAssistantIntent::FullNoteSynthesisRequest;
    }
    if is_note_search_query(scope, message) {
        return ReadingAssistantIntent::NoteSearchQuery;
    }
    if is_note_count_query(scope, message) {
        return ReadingAssistantIntent::NoteCountQuery;
    }

    let asks_new_books = explicit_new_book_intent
        || (message.contains("推荐") && message.contains("书") && !message.contains("这本书"))
        || message.contains("下一本")
        || normalized.contains("recommend book")
        || normalized.contains("new book");
    if asks_new_books {
        ReadingAssistantIntent::NewBookRecommendation
    } else {
        ReadingAssistantIntent::General
    }
}

fn is_reading_assistant_book_catalog_query_intent(message: &str) -> bool {
    parse_reading_assistant_book_catalog_query(message).is_some()
}

fn parse_reading_assistant_book_catalog_query(
    message: &str,
) -> Option<ReadingAssistantBookCatalogQuery> {
    if mentions_note_records(message)
        || message.contains("微信读书")
        || parse_reading_assistant_category_books_query(message).is_some()
        || [
            "推荐",
            "新书",
            "加入候选",
            "候选书",
            "没读过",
            "未读",
            "还没读",
            "想读",
            "收藏",
        ]
        .iter()
        .any(|token| message.contains(token))
    {
        return None;
    }

    let asks_book_list = ["哪些", "哪几本", "有哪些", "有没有", "有吗"]
        .iter()
        .any(|token| message.contains(token));
    let read_filter = if ["读完", "已读完", "看完", "完成"]
        .iter()
        .any(|token| message.contains(token))
    {
        ReadingAssistantBookCatalogReadFilter::Finished
    } else if ["正在读", "在读"]
        .iter()
        .any(|token| message.contains(token))
    {
        ReadingAssistantBookCatalogReadFilter::Started
    } else if ["读过", "看过", "已读", "读了", "阅读过"]
        .iter()
        .any(|token| message.contains(token))
    {
        ReadingAssistantBookCatalogReadFilter::HasEvidence
    } else if asks_book_list {
        ReadingAssistantBookCatalogReadFilter::AllLocalBooks
    } else {
        return None;
    };

    let target_text = extract_quoted_book_title(message).or_else(|| {
        let mut value = message.to_string();
        for token in [
            "我正在读",
            "我读过",
            "我看过",
            "我读完",
            "我已读",
            "我读了",
            "我阅读过",
            "我在读",
            "读完",
            "读过",
            "看过",
            "已读",
            "读了",
            "阅读过",
            "正在读",
            "在读",
            "有哪些",
            "有没有",
            "有吗",
            "哪些",
            "哪几本",
            "吗",
            "请问",
            "帮我",
            "列出",
            "列一下",
            "相关的书",
            "的书",
            "系列书",
            "系列",
        ] {
            value = value.replace(token, "");
        }
        normalize_search_keyword(&value)
    });

    target_text.map(|target_text| ReadingAssistantBookCatalogQuery {
        target_text,
        read_filter,
    })
}

fn is_weread_availability_search_intent(scope: &AssistantContextScope, message: &str) -> bool {
    let mentions_weread = message.contains("微信读书");
    let asks_search = message.contains("搜索")
        || message.contains("搜一下")
        || message.contains("查一下")
        || message.contains("确认")
        || message.contains("找到")
        || message.contains("有没有")
        || message.contains("是否有")
        || message.contains("有吗");
    let has_book_reference = extract_quoted_book_title(message).is_some()
        || (matches!(scope, AssistantContextScope::BookDetail)
            && (message.contains("这本书")
                || message.contains("当前书")
                || message.contains("它")));

    let asks_explicit_weread_availability =
        mentions_weread && extract_quoted_book_title(message).is_some() && message.contains("有《");

    (asks_search || asks_explicit_weread_availability) && (mentions_weread || has_book_reference)
}

fn is_reading_assistant_category_books_query_intent(message: &str) -> bool {
    parse_reading_assistant_category_books_query(message).is_some()
        && !is_reading_assistant_category_books_analysis_request(message)
}

fn is_reading_assistant_category_books_analysis_intent(message: &str) -> bool {
    parse_reading_assistant_category_books_query(message).is_some()
        && is_reading_assistant_category_books_analysis_request(message)
}

fn is_reading_assistant_category_books_analysis_request(message: &str) -> bool {
    [
        "影响",
        "启发",
        "改变",
        "比较",
        "对比",
        "为什么",
        "如何",
        "原因",
        "偏好",
    ]
    .iter()
    .any(|token| message.contains(token))
}

fn is_reading_stats_aggregate_intent(scope: &AssistantContextScope, message: &str) -> bool {
    if message.contains("AI 对话")
        || message.contains("AI历史")
        || message.contains("聊天历史")
        || message.contains("最近对话")
        || mentions_note_records(message)
    {
        return false;
    }

    matches!(scope, AssistantContextScope::ReadingStats)
        || message.contains("总计")
        || message.contains("累计")
        || message.contains("全部历史")
        || message.contains("历史记录")
        || message.contains("总阅读")
        || message.contains("读了多少")
}

fn mentions_note_records(message: &str) -> bool {
    [
        "笔记", "划线", "想法", "摘录", "高亮", "批注", "标注", "书摘",
    ]
    .iter()
    .any(|token| message.contains(token))
}

fn is_library_note_search_query(scope: &AssistantContextScope, message: &str) -> bool {
    let asks_search = ["找", "查", "搜索", "检索", "哪些", "关于", "有关"]
        .iter()
        .any(|token| message.contains(token));
    let asks_unscoped_search = ["找", "查", "搜索", "检索", "哪些", "哪几条"]
        .iter()
        .any(|token| message.contains(token));
    let has_explicit_library_target = [
        "跨书",
        "全库",
        "所有书",
        "我的笔记中",
        "我的笔记里",
        "读过的书里",
        "读过的书中",
        "所有笔记",
    ]
    .iter()
    .any(|token| message.contains(token));
    let has_explicit_book_target = extract_quoted_book_title(message).is_some();
    let defaults_to_library_scope = matches!(
        scope,
        AssistantContextScope::Global | AssistantContextScope::ReadingStats
    ) && !has_explicit_book_target
        && asks_unscoped_search;

    asks_search
        && mentions_note_records(message)
        && (has_explicit_library_target || defaults_to_library_scope)
}

fn is_note_search_query(scope: &AssistantContextScope, message: &str) -> bool {
    let asks_search = ["找出", "查找", "搜索", "检索", "哪些", "关于", "有关"]
        .iter()
        .any(|token| message.contains(token));
    let has_book_target = matches!(
        scope,
        AssistantContextScope::BookDetail | AssistantContextScope::BookNotes
    ) || extract_quoted_book_title(message).is_some();
    asks_search && mentions_note_records(message) && has_book_target
}

fn is_note_count_query(scope: &AssistantContextScope, message: &str) -> bool {
    let asks_count = message.contains("多少条")
        || message.contains("几条")
        || message.contains("数量")
        || message.contains("总数")
        || message.contains("一共多少");
    let has_book_target = matches!(
        scope,
        AssistantContextScope::BookDetail | AssistantContextScope::BookNotes
    ) || extract_quoted_book_title(message).is_some();

    asks_count && mentions_note_records(message) && has_book_target
}

fn is_full_note_synthesis_request(scope: &AssistantContextScope, message: &str) -> bool {
    let asks_full_coverage = ["全部", "所有", "全量", "完整"]
        .iter()
        .any(|token| message.contains(token));
    let asks_synthesis = ["总结", "汇总", "提炼", "归纳", "整理", "梳理", "复盘"]
        .iter()
        .any(|token| message.contains(token));
    let has_book_target = matches!(
        scope,
        AssistantContextScope::BookDetail | AssistantContextScope::BookNotes
    ) || extract_quoted_book_title(message).is_some();

    asks_full_coverage && asks_synthesis && mentions_note_records(message) && has_book_target
}

fn build_reading_assistant_book_review_action(
    connection: &rusqlite::Connection,
    scope: &AssistantContextScope,
    entity_id: Option<&str>,
    message: &str,
    intent: ReadingAssistantIntent,
) -> Result<Option<ReadingAssistantActionOutput>, AiServiceError> {
    if !is_reading_assistant_book_review_action_request(scope, message, intent) {
        return Ok(None);
    }
    let Some((book_id, book)) =
        resolve_reading_assistant_book_review_book(connection, scope, entity_id, message)?
    else {
        return Ok(None);
    };
    let Some(title) = reading_assistant_current_book_title(&book) else {
        return Ok(None);
    };

    Ok(Some(ReadingAssistantActionOutput::BookReview(
        ReadingAssistantBookReviewActionOutput {
            book_id,
            title,
            author: reading_assistant_current_book_author(&book),
            message: "这类正式阅读复盘应进入单本 AI 复盘，由本应用基于本机笔记生成。".to_string(),
            cta_label: "生成 AI 复盘".to_string(),
        },
    )))
}

fn is_reading_assistant_book_review_action_request(
    scope: &AssistantContextScope,
    message: &str,
    intent: ReadingAssistantIntent,
) -> bool {
    matches!(intent, ReadingAssistantIntent::General)
        && !matches!(scope, AssistantContextScope::LocalReaderSelection)
        && !is_reading_route_request(message)
        && !is_existing_review_or_insight_follow_up_request(message)
        && is_note_summary_or_review_request(message)
        && (matches!(
            scope,
            AssistantContextScope::BookDetail | AssistantContextScope::BookNotes
        ) || extract_quoted_book_title(message).is_some())
}

fn resolve_reading_assistant_book_review_book(
    connection: &rusqlite::Connection,
    scope: &AssistantContextScope,
    entity_id: Option<&str>,
    message: &str,
) -> Result<Option<(String, Value)>, AiServiceError> {
    if let Some(title) = extract_quoted_book_title(message) {
        return read_assistant_book_by_exact_title(connection, &title);
    }

    if matches!(
        scope,
        AssistantContextScope::BookDetail | AssistantContextScope::BookNotes
    ) {
        if let Some(book_id) = entity_id {
            if let Some(book) = read_assistant_current_book(connection, book_id)? {
                return Ok(Some((book_id.to_string(), book)));
            }
        }
    }

    Ok(None)
}

fn read_assistant_book_by_exact_title(
    connection: &rusqlite::Connection,
    title: &str,
) -> Result<Option<(String, Value)>, AiServiceError> {
    let title_key = normalize_local_book_title_key(title);
    if title_key.is_empty() {
        return Ok(None);
    }

    let mut book_ids = Vec::new();
    let mut seen = HashSet::new();
    collect_assistant_book_ids_by_title(
        connection,
        "
        SELECT book_id, title
        FROM book_details
        WHERE title IS NOT NULL AND TRIM(title) != ''
        ",
        &title_key,
        &mut seen,
        &mut book_ids,
    )?;
    collect_assistant_book_ids_by_title(
        connection,
        "
        SELECT book_id, title
        FROM notebook_books
        WHERE title IS NOT NULL AND TRIM(title) != ''
        ",
        &title_key,
        &mut seen,
        &mut book_ids,
    )?;
    collect_assistant_book_ids_by_title(
        connection,
        "
        SELECT id, title
        FROM shelf_entries
        WHERE title IS NOT NULL AND TRIM(title) != ''
        ",
        &title_key,
        &mut seen,
        &mut book_ids,
    )?;
    collect_assistant_book_ids_by_title(
        connection,
        "
        SELECT item_id, title
        FROM reading_item_states
        WHERE title IS NOT NULL AND TRIM(title) != ''
        ",
        &title_key,
        &mut seen,
        &mut book_ids,
    )?;

    let [book_id] = book_ids.as_slice() else {
        return Ok(None);
    };
    let Some(book) = read_assistant_current_book(connection, book_id)? else {
        return Ok(None);
    };

    Ok(Some((book_id.clone(), book)))
}

fn collect_assistant_book_ids_by_title(
    connection: &rusqlite::Connection,
    sql: &str,
    title_key: &str,
    seen: &mut HashSet<String>,
    book_ids: &mut Vec<String>,
) -> Result<(), AiServiceError> {
    let mut statement = connection.prepare(sql).map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(AiServiceError::storage)?;

    for row in rows {
        let (book_id, title) = row.map_err(AiServiceError::storage)?;
        if normalize_local_book_title_key(&title) == title_key && seen.insert(book_id.clone()) {
            book_ids.push(book_id);
        }
    }

    Ok(())
}

fn is_reading_route_request(message: &str) -> bool {
    [
        "阅读指南",
        "阅读路线",
        "路线图",
        "后续阅读",
        "接下来怎么读",
        "下一步怎么读",
    ]
    .iter()
    .any(|token| message.contains(token))
}

fn is_note_summary_or_review_request(message: &str) -> bool {
    if !is_explicit_formal_book_review_request(message) && is_direct_note_question_request(message)
    {
        return false;
    }

    let mentions_notes = [
        "笔记", "划线", "想法", "摘录", "高亮", "批注", "标注", "书摘",
    ]
    .iter()
    .any(|token| message.contains(token));
    let asks_summary = ["总结", "汇总", "提炼", "归纳", "整理", "抽取", "梳理"]
        .iter()
        .any(|token| message.contains(token));
    let targets_review_output = [
        "复盘", "重点", "要点", "观点", "主题", "收获", "结论", "问题",
    ]
    .iter()
    .any(|token| message.contains(token));

    is_explicit_formal_book_review_request(message)
        || (mentions_notes && (asks_summary || targets_review_output))
        || (asks_summary && targets_review_output)
}

fn is_direct_note_question_request(message: &str) -> bool {
    let asks_direct_question_output = [
        "有什么",
        "有哪些",
        "哪些",
        "哪几个",
        "什么",
        "为什么",
        "如何",
        "是否",
        "怎么",
        "怎么看",
        "列出",
        "列一下",
        "给出",
        "帮我列",
        "整理",
        "反复问题",
        "后续问题",
        "共同点",
        "矛盾",
        "困惑",
        "张力",
        "反映",
        "背后",
    ]
    .iter()
    .any(|token| message.contains(token));
    let mentions_note_context = [
        "笔记",
        "划线",
        "想法",
        "摘录",
        "高亮",
        "批注",
        "标注",
        "书摘",
        "当前复盘",
        "已有复盘",
    ]
    .iter()
    .any(|token| message.contains(token));

    asks_direct_question_output && (mentions_note_context || message.contains("个问题"))
}

fn is_existing_review_or_insight_follow_up_request(message: &str) -> bool {
    if is_explicit_formal_book_review_request(message) {
        return false;
    }

    let mentions_insight_context = ["阅读洞察", "这条洞察", "这条阅读洞察", "洞察说明"]
        .iter()
        .any(|token| message.contains(token));
    let mentions_existing_review_context = [
        "当前复盘",
        "已有复盘",
        "现有复盘",
        "来源摘录",
        "代表性摘录",
        "反馈沉淀",
        "下一步行动",
        "当前 AI 资产",
        "当前AI资产",
    ]
    .iter()
    .any(|token| message.contains(token));
    let asks_follow_up = [
        "追问",
        "后续问题",
        "继续问",
        "展开",
        "先处理",
        "拆解",
        "执行步骤",
        "最小可完成",
    ]
    .iter()
    .any(|token| message.contains(token));

    (mentions_insight_context && asks_follow_up)
        || (mentions_existing_review_context && asks_follow_up)
        || (message.contains("当前复盘") && message.contains("来源摘录"))
}

fn is_explicit_formal_book_review_request(message: &str) -> bool {
    message.contains("AI 复盘")
        || message.contains("书籍复盘")
        || message.contains("阅读复盘")
        || message.contains("生成复盘")
        || message.contains("正式复盘")
        || message.contains("创建复盘")
        || message.contains("保存为复盘")
}

fn enforce_reading_assistant_book_review_routing(
    output: &mut ReadingAssistantGeneratedOutput,
    action: &ReadingAssistantActionOutput,
) {
    let ReadingAssistantActionOutput::BookReview(payload) = action else {
        return;
    };
    output.answer = reading_assistant_book_review_route_answer(payload);
    output.suggestions = vec![
        format!("帮我先列出《{}》复盘前值得关注的 3 个问题。", payload.title),
        format!("帮我说明《{}》适合从哪些笔记线索开始复盘。", payload.title),
    ];
}

fn reading_assistant_book_review_route_answer(
    payload: &ReadingAssistantBookReviewActionOutput,
) -> String {
    format!(
        "《{}》的正式阅读复盘应进入本应用的单本 AI 复盘生成，不在聊天里临时替代完成。\n\n下一步：\n- 点击下方「{}」。\n- 系统会基于本机已同步的笔记、划线和想法生成结构化复盘。\n- 如果本机笔记不足，复盘页会明确提示依据有限。",
        payload.title, payload.cta_label
    )
}

fn resolve_reading_assistant_search_keyword(
    connection: &rusqlite::Connection,
    scope: &AssistantContextScope,
    entity_id: Option<&str>,
    message: &str,
) -> Result<ReadingAssistantSearchKeywordResolution, AiServiceError> {
    if let Some(title) = extract_quoted_book_title(message) {
        return Ok(ReadingAssistantSearchKeywordResolution {
            keyword: title,
            needs_clarification: false,
            clarification_message: String::new(),
        });
    }

    if matches!(scope, AssistantContextScope::BookDetail)
        && contains_deictic_book_reference(message)
    {
        if let Some(book_id) = entity_id {
            if let Some(book) = read_assistant_current_book(connection, book_id)? {
                if let Some(title) = reading_assistant_current_book_title(&book) {
                    return Ok(ReadingAssistantSearchKeywordResolution {
                        keyword: title,
                        needs_clarification: false,
                        clarification_message: String::new(),
                    });
                }
            }
        }
    }

    if contains_deictic_book_reference(message) {
        return Ok(ReadingAssistantSearchKeywordResolution {
            keyword: String::new(),
            needs_clarification: true,
            clarification_message:
                "我还不能确定“这本书”指哪一本。请用《书名》的形式告诉我，我再帮你搜索微信读书。"
                    .to_string(),
        });
    }

    if let Some(keyword) = extract_plain_search_keyword(message) {
        return Ok(ReadingAssistantSearchKeywordResolution {
            keyword,
            needs_clarification: false,
            clarification_message: String::new(),
        });
    }

    Ok(ReadingAssistantSearchKeywordResolution {
        keyword: String::new(),
        needs_clarification: true,
        clarification_message: "你想确认哪本书？请用《书名》的形式告诉我，我再帮你搜索微信读书。"
            .to_string(),
    })
}

fn extract_quoted_book_title(message: &str) -> Option<String> {
    for (opening, closing) in [
        ('《', '》'),
        ('“', '”'),
        ('「', '」'),
        ('『', '』'),
        ('"', '"'),
    ] {
        let Some(start) = message.find(opening) else {
            continue;
        };
        let rest = &message[start + opening.len_utf8()..];
        let Some(end) = rest.find(closing) else {
            continue;
        };
        if let Some(title) = normalize_search_keyword(&rest[..end]) {
            return Some(title);
        }
    }
    None
}

fn reading_assistant_current_book_title(book: &Value) -> Option<String> {
    ["detail", "shelf", "notebook", "localState"]
        .iter()
        .filter_map(|key| {
            book.get(*key)
                .and_then(|value| value.get("title"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToString::to_string)
        })
        .next()
}

fn reading_assistant_current_book_author(book: &Value) -> Option<String> {
    ["detail", "shelf", "notebook", "localState"]
        .iter()
        .filter_map(|key| {
            book.get(*key)
                .and_then(|value| value.get("author"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToString::to_string)
        })
        .next()
}

fn contains_deictic_book_reference(message: &str) -> bool {
    message.contains("这本书") || message.contains("当前书") || message.trim() == "它"
}

fn extract_plain_search_keyword(message: &str) -> Option<String> {
    let mut keyword = message.trim().to_string();
    for token in [
        "帮我",
        "请",
        "在微信读书",
        "微信读书",
        "是否可以找到",
        "是否能找到",
        "能不能找到",
        "可以找到吗",
        "有没有",
        "是否有",
        "有吗",
        "确认一下",
        "确认",
        "搜索一下",
        "搜一下",
        "搜索",
        "查一下",
        "找到",
    ] {
        keyword = keyword.replace(token, " ");
    }

    normalize_search_keyword(&keyword)
}

fn normalize_search_keyword(value: &str) -> Option<String> {
    let keyword = value
        .trim()
        .trim_matches(['?', '？', '.', '。', ',', '，', ':', '：'])
        .trim();
    if keyword.chars().count() < 2 {
        None
    } else {
        Some(keyword.chars().take(80).collect())
    }
}

fn infer_reading_assistant_question_list_count(message: &str) -> Option<usize> {
    let normalized = message.trim().to_ascii_lowercase();
    let asks_question_list = message.contains("问题")
        && (message.contains("整理")
            || message.contains("生成")
            || message.contains("列出")
            || message.contains("提炼")
            || message.contains("设计")
            || message.contains("复盘")
            || message.contains("追问")
            || normalized.contains("question"));

    if !asks_question_list {
        return None;
    }

    Some(
        requested_count_from_message(message)
            .unwrap_or(3)
            .clamp(1, 6),
    )
}

fn requested_count_from_message(message: &str) -> Option<usize> {
    let mut digits = String::new();
    for character in message.chars() {
        if character.is_ascii_digit() {
            digits.push(character);
        } else if !digits.is_empty() {
            break;
        }
    }

    if !digits.is_empty() {
        return digits.parse::<usize>().ok();
    }

    let chinese_counts = [
        ("一", 1),
        ("两", 2),
        ("二", 2),
        ("三", 3),
        ("四", 4),
        ("五", 5),
        ("六", 6),
    ];
    let question_units = ["个问题", "条问题", "个追问", "条追问"];

    for (prefix, count) in chinese_counts {
        for unit in question_units {
            if message.contains(&format!("{prefix}{unit}")) {
                return Some(count);
            }
        }
    }

    None
}

fn normalize_local_reader_source_item(
    source_item: SourceItemInput,
) -> Result<SourceItemInput, AiServiceError> {
    let source = source_item.source.trim();
    if source != "local" {
        return Err(AiServiceError::InvalidProviderOutput(
            "本地阅读器 AI 提问只允许处理本地图书选区。".to_string(),
        ));
    }

    let source_id = normalize_local_reader_text("本地图书 ID", &source_item.source_id, 160)?;
    Ok(SourceItemInput {
        source: source.to_string(),
        source_id,
    })
}

fn normalize_local_reader_text(
    field_name: &str,
    value: &str,
    max_chars: usize,
) -> Result<String, AiServiceError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(format!(
            "AI 提问{field_name}不能为空。"
        )));
    }

    Ok(trimmed.chars().take(max_chars).collect())
}

fn normalize_local_reader_context_text(
    value: Option<&str>,
    max_chars: usize,
    prefer_tail: bool,
) -> Option<String> {
    let trimmed = value?.trim();
    if trimmed.is_empty() {
        return None;
    }

    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= max_chars {
        return Some(trimmed.to_string());
    }

    if prefer_tail {
        Some(
            chars[chars.len().saturating_sub(max_chars)..]
                .iter()
                .collect(),
        )
    } else {
        Some(chars[..max_chars].iter().collect())
    }
}

fn normalize_book_decision_goal(goal: Option<String>) -> String {
    let normalized = goal.unwrap_or_default().trim().to_string();
    match normalized.as_str() {
        "轻松读" | "延续当前主题" | "推进长期书" | "只有 30 分钟" | "读完能复盘" => {
            normalized
        }
        _ => "轻松读".to_string(),
    }
}

fn normalize_book_decision_reference_factors(
    factors: Vec<String>,
) -> Result<Vec<String>, AiServiceError> {
    let allowed = ["finished", "habits", "recent"];
    let mut normalized = factors
        .into_iter()
        .map(|factor| factor.trim().to_string())
        .filter(|factor| !factor.is_empty())
        .collect::<Vec<_>>();
    if normalized
        .iter()
        .any(|factor| !allowed.contains(&factor.as_str()))
    {
        return Err(AiServiceError::InvalidProviderOutput(
            "选书决策包含不支持的参考因子。".to_string(),
        ));
    }
    normalized.sort();
    normalized.dedup();
    Ok(normalized)
}

fn normalize_book_decision_window(window_days: Option<i64>) -> Result<Option<i64>, AiServiceError> {
    if window_days.is_some_and(|days| ![30, 60, 90, 180, 365].contains(&days)) {
        return Err(AiServiceError::InvalidProviderOutput(
            "选书决策近期阅读时间窗口不合法。".to_string(),
        ));
    }
    Ok(window_days)
}

fn normalize_book_decision_recent_context(
    context: BookDecisionRecentReadingContextInput,
) -> Result<BookDecisionRecentReadingContextInput, AiServiceError> {
    let finished_titles = context
        .finished_titles
        .into_iter()
        .filter_map(|title| normalize_route_optional(Some(title), 160))
        .take(5)
        .collect();
    let active_categories = context
        .active_categories
        .into_iter()
        .filter_map(|category| {
            normalize_route_optional(Some(category.name), 120).map(|name| {
                BookDecisionActiveCategoryInput {
                    name,
                    minutes: category.minutes.clamp(0, 525_600),
                }
            })
        })
        .filter(|category| category.minutes > 0)
        .take(5)
        .collect();
    Ok(BookDecisionRecentReadingContextInput {
        finished_titles,
        active_categories,
        average_daily_minutes: context.average_daily_minutes.clamp(0, 1_440),
    })
}

fn normalize_book_decision_life_status(value: &str) -> Result<String, AiServiceError> {
    let value = value.trim();
    if ["none", "want", "reading", "paused", "finished", "dropped"].contains(&value) {
        Ok(value.to_string())
    } else {
        Err(AiServiceError::InvalidProviderOutput(
            "选书决策候选包含不支持的阅读生命周期。".to_string(),
        ))
    }
}

fn normalize_book_decision_organize_status(value: &str) -> Result<String, AiServiceError> {
    let value = value.trim();
    if ["none", "to_organize", "organized"].contains(&value) {
        Ok(value.to_string())
    } else {
        Err(AiServiceError::InvalidProviderOutput(
            "选书决策候选包含不支持的整理状态。".to_string(),
        ))
    }
}

pub(crate) fn normalize_summary_output(
    value: Value,
    source_stats: BookAiSummarySourceStats,
    generated_at: String,
    prompt_version: &str,
    response_format: Option<AiResponseFormatKind>,
) -> Result<BookAiSummary, AiServiceError> {
    if !value.is_object() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 总结必须是 JSON 对象。".to_string(),
        ));
    }

    let output = summary_output_root(&value);
    let overview = string_value_any(output, &["overview", "summary", "摘要", "概览"])
        .or_else(|| string_value_any(&value, &["overview", "summary", "摘要", "概览"]))
        .ok_or_else(|| {
            AiServiceError::InvalidProviderOutput(
                "AI 返回缺少 overview 概览字段，请重新生成。".to_string(),
            )
        })?;

    Ok(BookAiSummary {
        overview,
        key_ideas: string_list_any(output, &["keyIdeas", "key_ideas", "ideas", "关键观点"])
            .into_iter()
            .take(8)
            .collect(),
        my_focus: string_list_any(
            output,
            &["myFocus", "my_focus", "focus", "关注点", "我的关注点"],
        ),
        action_items: string_list_any(
            output,
            &["actionItems", "action_items", "actions", "行动项"],
        ),
        theme_tags: string_list_any(output, &["themeTags", "theme_tags", "tags", "主题标签"])
            .into_iter()
            .take(10)
            .collect(),
        representative_quotes: representative_quote_list(
            output
                .get("representativeQuotes")
                .or_else(|| output.get("representative_quotes"))
                .or_else(|| output.get("quotes"))
                .or_else(|| output.get("代表性摘录")),
        ),
        reflection_questions: string_list_any(
            output,
            &[
                "reflectionQuestions",
                "reflection_questions",
                "questions",
                "复盘问题",
            ],
        )
        .into_iter()
        .take(6)
        .collect(),
        reading_stage: reading_stage_value(
            output
                .get("readingStage")
                .or_else(|| value.get("readingStage")),
        ),
        source_stats,
        generated_at,
        prompt_version: prompt_version.to_string(),
        response_format,
        basis_notice: "基于本地笔记生成，不代表整本书全文内容。".to_string(),
        feedback_outcome_summary: feedback_outcome_summary_value(
            output
                .get("feedbackOutcomeSummary")
                .or_else(|| output.get("feedback_outcome_summary"))
                .or_else(|| value.get("feedbackOutcomeSummary"))
                .or_else(|| value.get("feedback_outcome_summary")),
        ),
    })
}

fn normalize_reading_stats_review_output(
    value: Value,
    source_stats: ReadingStatsAiReviewSourceStats,
    generated_at: String,
    prompt_version: &str,
    response_format: Option<AiResponseFormatKind>,
) -> Result<ReadingStatsAiReview, AiServiceError> {
    if !value.is_object() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 阅读复盘必须是 JSON 对象。".to_string(),
        ));
    }

    let output = summary_output_root(&value);
    let overview = string_value_any(output, &["overview", "summary", "摘要", "概览"])
        .or_else(|| string_value_any(&value, &["overview", "summary", "摘要", "概览"]))
        .ok_or_else(|| {
            AiServiceError::InvalidProviderOutput(
                "AI 返回缺少 overview 概览字段，请重新生成。".to_string(),
            )
        })?;

    Ok(ReadingStatsAiReview {
        overview: humanize_review_text(&overview),
        rhythm_insights: string_list_any(
            output,
            &[
                "rhythmInsights",
                "rhythm_insights",
                "readingRhythm",
                "节奏洞察",
            ],
        )
        .into_iter()
        .map(|item| humanize_review_text(&item))
        .take(5)
        .collect(),
        preference_insights: string_list_any(
            output,
            &[
                "preferenceInsights",
                "preference_insights",
                "preferences",
                "偏好洞察",
            ],
        )
        .into_iter()
        .map(|item| humanize_review_text(&item))
        .take(5)
        .collect(),
        focus_items: string_list_any(output, &["focusItems", "focus_items", "focus", "关注项"])
            .into_iter()
            .map(|item| humanize_review_text(&item))
            .take(5)
            .collect(),
        next_actions: string_list_any(
            output,
            &[
                "nextActions",
                "next_actions",
                "actions",
                "nextSteps",
                "下一步",
            ],
        )
        .into_iter()
        .map(|item| humanize_review_text(&item))
        .take(5)
        .collect(),
        reading_persona: normalize_reading_persona_patch(
            output
                .get("readingPersona")
                .or_else(|| output.get("reading_persona"))
                .or_else(|| value.get("readingPersona"))
                .or_else(|| value.get("reading_persona")),
        ),
        source_stats,
        generated_at,
        prompt_version: prompt_version.to_string(),
        response_format,
        basis_notice: "基于结构化阅读统计生成，不包含笔记正文或书籍全文。".to_string(),
    })
}

fn normalize_reading_route_output(
    value: Value,
    allowed_book_ids: HashSet<String>,
    source_stats: ReadingRouteSourceStats,
    fallback_stage: Option<ReadingStageSignal>,
    generated_at: String,
    prompt_version: &str,
    response_format: Option<AiResponseFormatKind>,
) -> Result<ReadingRoute, AiServiceError> {
    if !value.is_object() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 阅读指南必须是 JSON 对象。".to_string(),
        ));
    }

    let output = summary_output_root(&value);
    let books = reading_route_book_steps(
        output
            .get("books")
            .or_else(|| output.get("routeBooks"))
            .or_else(|| output.get("steps"))
            .or_else(|| output.get("阅读顺序")),
        &allowed_book_ids,
    );

    if books.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 返回的阅读指南没有可用书籍，请重新生成。".to_string(),
        ));
    }

    let route_overview = string_value_any(
        output,
        &[
            "routeOverview",
            "route_overview",
            "overview",
            "summary",
            "路线总览",
        ],
    )
    .or_else(|| {
        string_value_any(
            &value,
            &[
                "routeOverview",
                "route_overview",
                "overview",
                "summary",
                "路线总览",
            ],
        )
    })
    .unwrap_or_else(|| fallback_reading_route_overview(&books, &source_stats));

    let route = ReadingRoute {
        route_overview: humanize_route_text(&route_overview),
        books: books.into_iter().map(sanitize_reading_route_book).collect(),
        dependencies: reading_route_dependencies(
            output
                .get("dependencies")
                .or_else(|| output.get("依赖关系")),
            &allowed_book_ids,
        ),
        review_checkpoints: reading_route_checkpoints(
            output
                .get("reviewCheckpoints")
                .or_else(|| output.get("checkpoints"))
                .or_else(|| output.get("复盘点")),
        )
        .into_iter()
        .map(sanitize_reading_route_checkpoint)
        .collect(),
        next_actions: string_list_any(
            output,
            &["nextActions", "next_actions", "actions", "下一步", "行动建议"],
        )
        .into_iter()
        .map(|item| humanize_route_text(&item))
        .take(5)
        .collect(),
        reading_stage: reading_stage_value(
            output.get("readingStage").or_else(|| value.get("readingStage")),
        )
        .or(fallback_stage),
        source_stats,
        generated_at,
        prompt_version: prompt_version.to_string(),
        response_format,
        basis_notice:
            "基于本地缓存、已生成复盘和用户选择的候选书生成，不代表微信读书远端计划，也不会写回微信读书。"
                .to_string(),
        feedback_outcome_summary: feedback_outcome_summary_value(
            output
                .get("feedbackOutcomeSummary")
                .or_else(|| output.get("feedback_outcome_summary"))
                .or_else(|| value.get("feedbackOutcomeSummary"))
                .or_else(|| value.get("feedback_outcome_summary")),
        ),
    };

    validate_reading_route_quality(&route)?;

    Ok(route)
}

fn normalize_book_decision_output(
    value: Value,
    allowed_book_ids: HashSet<String>,
    source_stats: BookDecisionSourceStats,
    reference_factors: Vec<String>,
    recent_reading_window_days: Option<i64>,
    generated_at: String,
    prompt_version: &str,
    response_format: Option<AiResponseFormatKind>,
) -> Result<BookDecision, AiServiceError> {
    if !value.is_object() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 选书决策必须是 JSON 对象。".to_string(),
        ));
    }

    let output = summary_output_root(&value);
    let decision_overview = string_value_any(
        output,
        &[
            "decisionOverview",
            "decision_overview",
            "overview",
            "summary",
            "决策总览",
        ],
    )
    .or_else(|| string_value_any(&value, &["decisionOverview", "overview", "summary"]))
    .ok_or_else(|| {
        AiServiceError::InvalidProviderOutput(
            "AI 返回缺少 decisionOverview 决策总览字段，请重新生成。".to_string(),
        )
    })?;
    let top_candidates = book_decision_top_candidates(
        output
            .get("topCandidates")
            .or_else(|| output.get("top_candidates"))
            .or_else(|| output.get("recommendations"))
            .or_else(|| output.get("推荐候选")),
        &allowed_book_ids,
    );

    if top_candidates.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 返回的选书决策没有可用候选书，请重新生成。".to_string(),
        ));
    }
    let primary_title = top_candidates
        .first()
        .map(|candidate| candidate.title.clone());

    Ok(BookDecision {
        decision_overview: humanize_route_text(&decision_overview),
        top_candidates: top_candidates
            .into_iter()
            .map(sanitize_book_decision_candidate)
            .collect(),
        deferred_candidates: book_decision_deferred_candidates(
            output
                .get("deferredCandidates")
                .or_else(|| output.get("deferred_candidates"))
                .or_else(|| output.get("deferred"))
                .or_else(|| output.get("暂缓项")),
            &allowed_book_ids,
        )
        .into_iter()
        .map(sanitize_book_decision_deferred)
        .collect(),
        next_actions: string_list_any(
            output,
            &["nextActions", "next_actions", "actions", "下一步", "行动建议"],
        )
        .into_iter()
        .map(|item| humanize_book_decision_action(&item, primary_title.as_deref()))
        .take(5)
        .collect(),
        source_stats,
        reference_factors: Some(reference_factors),
        recent_reading_window_days,
        generated_at,
        prompt_version: prompt_version.to_string(),
        response_format,
        basis_notice:
            "基于本地候选、已生成复盘和结构化统计信号生成，不代表微信读书远端推荐，也不会写回微信读书。"
                .to_string(),
    })
}

fn normalize_local_reader_selection_answer_output(
    value: Value,
    generated_at: String,
    prompt_version: &str,
    response_format: Option<AiResponseFormatKind>,
) -> Result<LocalReaderSelectionAnswer, AiServiceError> {
    if !value.is_object() {
        return Err(AiServiceError::InvalidProviderOutput(
            "AI 选区回答必须是 JSON 对象。".to_string(),
        ));
    }

    let output = summary_output_root(&value);
    let answer = string_value_any(output, &["answer", "response", "summary", "回答"])
        .or_else(|| string_value_any(&value, &["answer", "response", "summary", "回答"]))
        .ok_or_else(|| {
            AiServiceError::InvalidProviderOutput(
                "AI 返回缺少 answer 回答字段，请重新提问。".to_string(),
            )
        })?;

    Ok(LocalReaderSelectionAnswer {
        answer: truncate_text(&humanize_route_text(&answer), MAX_LOCAL_READER_ANSWER_CHARS),
        key_points: string_list_any(
            output,
            &["keyPoints", "key_points", "points", "要点", "关键点"],
        )
        .into_iter()
        .map(|item| {
            truncate_text(
                &humanize_route_text(&item),
                MAX_LOCAL_READER_LIST_ITEM_CHARS,
            )
        })
        .take(5)
        .collect(),
        follow_up_questions: string_list_any(
            output,
            &[
                "followUpQuestions",
                "follow_up_questions",
                "questions",
                "追问",
                "后续问题",
            ],
        )
        .into_iter()
        .map(|item| {
            truncate_text(
                &humanize_route_text(&item),
                MAX_LOCAL_READER_LIST_ITEM_CHARS,
            )
        })
        .take(MAX_LOCAL_READER_FOLLOW_UP_QUESTIONS)
        .collect(),
        generated_at,
        prompt_version: prompt_version.to_string(),
        response_format,
        basis_notice:
            "仅基于本次选中文本及其前后文生成，不代表整本书全文，也不会读取或合并微信读书数据。"
                .to_string(),
    })
}

fn cached_summary_response(
    book_id: &str,
    current_input_hash: &str,
    cached: AiCachedOutputRecord,
    error_message: Option<String>,
) -> Result<BookAiSummaryResponse, AiServiceError> {
    let summary = serde_json::from_value::<BookAiSummary>(cached.output).map_err(|_| {
        AiServiceError::InvalidProviderOutput("本地 AI 总结缓存无法解析。".to_string())
    })?;
    let source = if error_message.is_some() {
        BookAiSummarySource::StaleCache
    } else {
        BookAiSummarySource::Cache
    };

    Ok(BookAiSummaryResponse {
        book_id: book_id.to_string(),
        prompt_version: cached.prompt_version,
        input_hash: current_input_hash.to_string(),
        provider_model: cached.provider_model,
        source,
        summary,
        cached_updated_at: Some(cached.updated_at),
        error_message,
    })
}

fn cached_reading_stats_review_response(
    stats: &ReadingStatsRecord,
    current_input_hash: &str,
    cached: AiCachedOutputRecord,
    error_message: Option<String>,
) -> Result<ReadingStatsAiReviewResponse, AiServiceError> {
    let mut review =
        serde_json::from_value::<ReadingStatsAiReview>(cached.output).map_err(|_| {
            AiServiceError::InvalidProviderOutput("本地 AI 阅读复盘缓存无法解析。".to_string())
        })?;
    review = sanitize_cached_reading_review(review);
    let source = if error_message.is_some() {
        BookAiSummarySource::StaleCache
    } else {
        BookAiSummarySource::Cache
    };

    Ok(ReadingStatsAiReviewResponse {
        mode: stats.mode.clone(),
        base_time: stats.base_time,
        prompt_version: cached.prompt_version,
        input_hash: current_input_hash.to_string(),
        provider_model: cached.provider_model,
        source,
        review,
        cached_updated_at: Some(cached.updated_at),
        error_message,
    })
}

fn cached_reading_route_response(
    book_id: &str,
    scope_id: &str,
    current_input_hash: &str,
    cached: AiCachedOutputRecord,
    fallback_stage: Option<ReadingStageSignal>,
    error_message: Option<String>,
) -> Result<ReadingRouteResponse, AiServiceError> {
    let mut route = serde_json::from_value::<ReadingRoute>(cached.output).map_err(|_| {
        AiServiceError::InvalidProviderOutput("本地 AI 阅读指南缓存无法解析。".to_string())
    })?;
    if route.reading_stage.is_none() {
        route.reading_stage = fallback_stage;
    }
    let source = if error_message.is_some() {
        BookAiSummarySource::StaleCache
    } else {
        BookAiSummarySource::Cache
    };

    Ok(ReadingRouteResponse {
        book_id: book_id.to_string(),
        scope_id: scope_id.to_string(),
        prompt_version: cached.prompt_version,
        input_hash: current_input_hash.to_string(),
        provider_model: cached.provider_model,
        source,
        route: sanitize_cached_reading_route(route),
        cached_updated_at: Some(cached.updated_at),
        error_message,
    })
}

fn cached_book_decision_response(
    scope_id: &str,
    current_input_hash: &str,
    cached: AiCachedOutputRecord,
    error_message: Option<String>,
) -> Result<BookDecisionResponse, AiServiceError> {
    let decision = serde_json::from_value::<BookDecision>(cached.output).map_err(|_| {
        AiServiceError::InvalidProviderOutput("本地 AI 选书决策缓存无法解析。".to_string())
    })?;
    let source = if error_message.is_some() {
        BookAiSummarySource::StaleCache
    } else {
        BookAiSummarySource::Cache
    };

    let response_input_hash = if error_message.is_some() {
        cached.input_hash.clone()
    } else {
        current_input_hash.to_string()
    };
    Ok(BookDecisionResponse {
        scope_id: scope_id.to_string(),
        prompt_version: cached.prompt_version,
        input_hash: response_input_hash,
        provider_model: cached.provider_model,
        source,
        decision: sanitize_cached_book_decision(decision),
        cached_updated_at: Some(cached.updated_at),
        error_message,
    })
}

fn cached_local_reader_selection_question_response(
    source_item: SourceItemInput,
    current_input_hash: &str,
    cached: AiCachedOutputRecord,
    error_message: Option<String>,
) -> Result<LocalReaderSelectionQuestionResponse, AiServiceError> {
    let mut answer =
        serde_json::from_value::<LocalReaderSelectionAnswer>(cached.output).map_err(|_| {
            AiServiceError::InvalidProviderOutput("本地 AI 选区问答缓存无法解析。".to_string())
        })?;
    answer.answer = truncate_text(
        &humanize_route_text(&answer.answer),
        MAX_LOCAL_READER_ANSWER_CHARS,
    );
    answer.key_points = answer
        .key_points
        .into_iter()
        .map(|item| {
            truncate_text(
                &humanize_route_text(&item),
                MAX_LOCAL_READER_LIST_ITEM_CHARS,
            )
        })
        .take(5)
        .collect();
    answer.follow_up_questions = answer
        .follow_up_questions
        .into_iter()
        .map(|item| {
            truncate_text(
                &humanize_route_text(&item),
                MAX_LOCAL_READER_LIST_ITEM_CHARS,
            )
        })
        .take(MAX_LOCAL_READER_FOLLOW_UP_QUESTIONS)
        .collect();
    let source = if error_message.is_some() {
        BookAiSummarySource::StaleCache
    } else {
        BookAiSummarySource::Cache
    };

    Ok(LocalReaderSelectionQuestionResponse {
        source_item,
        prompt_version: cached.prompt_version,
        input_hash: current_input_hash.to_string(),
        provider_model: cached.provider_model,
        source,
        answer,
        cached_updated_at: Some(cached.updated_at),
        error_message,
    })
}

fn read_local_book_notes(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<BookNotesRecord, AiServiceError> {
    let normalized_book_id = book_id.trim();
    if normalized_book_id.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(
            "缺少书籍 ID，无法读取本地 AI 总结缓存。".to_string(),
        ));
    }

    let book = connection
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
            [normalized_book_id],
            |row| {
                Ok(crate::mappers::notes::NotebookBookRecord {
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
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    let highlights = read_local_highlights(connection, normalized_book_id)?;
    let thoughts = read_local_thoughts(connection, normalized_book_id)?;

    Ok(crate::mappers::notes::build_book_notes_record(
        normalized_book_id,
        book,
        highlights,
        thoughts,
        Vec::new(),
    ))
}

fn read_export_book_meta(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<BookExportMeta, AiServiceError> {
    let normalized_book_id = book_id.trim();
    if normalized_book_id.is_empty() {
        return Ok(BookExportMeta::default());
    }

    let notebook_meta = connection
        .query_row(
            "
            SELECT author, cover
            FROM notebook_books
            WHERE book_id = ?1
            ",
            [normalized_book_id],
            |row| {
                Ok(BookExportMeta {
                    author: row.get(0)?,
                    cover: row.get(1)?,
                })
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    if let Some(meta) = notebook_meta {
        return Ok(meta);
    }

    connection
        .query_row(
            "
            SELECT author, cover
            FROM book_details
            WHERE book_id = ?1
            ",
            [normalized_book_id],
            |row| {
                Ok(BookExportMeta {
                    author: row.get(0)?,
                    cover: row.get(1)?,
                })
            },
        )
        .optional()
        .map(|value| value.unwrap_or_default())
        .map_err(AiServiceError::storage)
}

fn export_cover_asset(cover: Option<String>) -> Option<ExportAsset> {
    cover.map(|url| ExportAsset {
        kind: ExportAssetKind::Cover,
        remote_url: Some(url),
        local_path: None,
        file_name: None,
        mime_type: None,
    })
}

fn append_reading_stage_front_matter(
    front_matter: &mut Vec<ExportMetaField>,
    stage: Option<&ReadingStageSignal>,
) {
    let Some(stage) = stage else {
        return;
    };
    front_matter.push(ExportMetaField {
        key: "readingStage".to_string(),
        value: stage.stage.clone(),
    });
    front_matter.push(ExportMetaField {
        key: "readingStageLabel".to_string(),
        value: stage.label.clone(),
    });
    front_matter.push(ExportMetaField {
        key: "progress".to_string(),
        value: stage.progress_percent.clamp(0, 100).to_string(),
    });
}

fn read_local_highlights(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Vec<crate::mappers::notes::HighlightRecord>, AiServiceError> {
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
            ORDER BY COALESCE(create_time, 0) ASC, bookmark_id ASC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([book_id], |row| {
            Ok(crate::mappers::notes::HighlightRecord {
                bookmark_id: row.get(0)?,
                book_id: row.get(1)?,
                chapter_uid: row.get(2)?,
                chapter_title: row.get(3)?,
                mark_text: row.get(4)?,
                create_time: row.get(5)?,
                range_text: row.get(6)?,
                deep_link: None,
                raw_json: row.get(7)?,
            })
        })
        .map_err(AiServiceError::storage)?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)
}

fn read_local_thoughts(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Vec<crate::mappers::notes::ThoughtRecord>, AiServiceError> {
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
            ORDER BY COALESCE(create_time, 0) ASC, review_id ASC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([book_id], |row| {
            let is_finish: Option<i64> = row.get(10)?;
            Ok(crate::mappers::notes::ThoughtRecord {
                review_id: row.get(0)?,
                book_id: row.get(1)?,
                content: row.get(2)?,
                abstract_text: row.get(3)?,
                create_time: row.get(4)?,
                star: row.get(5)?,
                chapter_name: row.get(6)?,
                chapter_uid: row.get(7)?,
                range_text: row.get(8)?,
                deep_link: row.get(9)?,
                is_finish: is_finish.map(|value| value != 0),
                raw_json: row.get(11)?,
            })
        })
        .map_err(AiServiceError::storage)?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)
}

fn empty_summary_response(
    book_id: &str,
    input_hash: &str,
    source_stats: BookAiSummarySourceStats,
) -> BookAiSummaryResponse {
    BookAiSummaryResponse {
        book_id: book_id.to_string(),
        prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
        input_hash: input_hash.to_string(),
        provider_model: None,
        source: BookAiSummarySource::Empty,
        summary: BookAiSummary {
            overview: "这本书当前没有可用于 AI 总结的划线或想法/点评。".to_string(),
            key_ideas: Vec::new(),
            my_focus: Vec::new(),
            action_items: Vec::new(),
            theme_tags: Vec::new(),
            representative_quotes: Vec::new(),
            reflection_questions: Vec::new(),
            reading_stage: None,
            source_stats,
            generated_at: current_unix_seconds(),
            prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
            response_format: None,
            basis_notice: "基于本地笔记生成，不代表整本书全文内容。".to_string(),
            feedback_outcome_summary: None,
        },
        cached_updated_at: None,
        error_message: None,
    }
}

fn require_ai_credential_for_uncached_summary(
    api_key: Result<String, AiServiceError>,
) -> Result<String, AiServiceError> {
    api_key
}

fn empty_reading_stats_review_response(
    stats: &ReadingStatsRecord,
    input_hash: &str,
    source_stats: ReadingStatsAiReviewSourceStats,
) -> ReadingStatsAiReviewResponse {
    ReadingStatsAiReviewResponse {
        mode: stats.mode.clone(),
        base_time: stats.base_time,
        prompt_version: READING_STATS_REVIEW_PROMPT_VERSION.to_string(),
        input_hash: input_hash.to_string(),
        provider_model: None,
        source: BookAiSummarySource::Empty,
        review: ReadingStatsAiReview {
            overview: "当前周期还没有可用于 AI 阅读复盘的统计数据。".to_string(),
            rhythm_insights: Vec::new(),
            preference_insights: Vec::new(),
            focus_items: Vec::new(),
            next_actions: Vec::new(),
            reading_persona: None,
            source_stats,
            generated_at: current_unix_seconds(),
            prompt_version: READING_STATS_REVIEW_PROMPT_VERSION.to_string(),
            response_format: None,
            basis_notice: "基于结构化阅读统计生成，不包含笔记正文或书籍全文。".to_string(),
        },
        cached_updated_at: None,
        error_message: None,
    }
}

fn sanitize_cached_reading_review(mut review: ReadingStatsAiReview) -> ReadingStatsAiReview {
    review.overview = humanize_review_text(&review.overview);
    review.rhythm_insights = review
        .rhythm_insights
        .into_iter()
        .map(|item| humanize_review_text(&item))
        .collect();
    review.preference_insights = review
        .preference_insights
        .into_iter()
        .map(|item| humanize_review_text(&item))
        .collect();
    review.focus_items = review
        .focus_items
        .into_iter()
        .map(|item| humanize_review_text(&item))
        .collect();
    review.next_actions = review
        .next_actions
        .into_iter()
        .map(|item| humanize_review_text(&item))
        .collect();
    review.reading_persona = review.reading_persona.and_then(|patch| {
        let summary = patch
            .summary
            .as_deref()
            .map(humanize_review_text)
            .filter(|text| !text.trim().is_empty());
        let suggestion = patch
            .suggestion
            .as_deref()
            .map(humanize_review_text)
            .filter(|text| !text.trim().is_empty());

        if summary.is_none() && suggestion.is_none() {
            return None;
        }

        Some(ReadingPersonaPatch {
            summary,
            suggestion,
        })
    });
    review
}

fn normalize_route_book_input(
    book: ReadingRouteBookInput,
) -> Result<ReadingRouteBookInput, AiServiceError> {
    let book_id = normalize_route_text("bookId", &book.book_id, 128)?;
    let title = normalize_route_text("title", &book.title, 160)?;

    Ok(ReadingRouteBookInput {
        book_id,
        title,
        author: normalize_route_optional(book.author, 120),
        category: normalize_route_optional(book.category, 120),
        local_status: normalize_route_optional(book.local_status, 40),
        progress_percent: book.progress_percent.map(|value| value.clamp(0, 100)),
        is_finished: book.is_finished,
    })
}

fn normalize_route_candidates(
    candidates: Vec<ReadingRouteBookInput>,
    current_book_id: &str,
) -> Result<Vec<ReadingRouteBookInput>, AiServiceError> {
    let mut seen = HashSet::from([current_book_id.to_string()]);
    let mut normalized = Vec::new();

    for candidate in candidates {
        let candidate = normalize_route_book_input(candidate)?;
        if !seen.insert(candidate.book_id.clone()) {
            continue;
        }

        normalized.push(candidate);
        if normalized.len() >= MAX_ROUTE_CANDIDATES {
            break;
        }
    }

    Ok(normalized)
}

fn normalize_book_decision_candidates(
    candidates: Vec<BookDecisionCandidateInput>,
) -> Result<Vec<BookDecisionCandidateInput>, AiServiceError> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();

    for candidate in candidates {
        let candidate = normalize_book_decision_candidate_input(candidate)?;
        if !seen.insert(candidate.book_id.clone()) {
            continue;
        }

        normalized.push(candidate);
        if normalized.len() >= MAX_BOOK_DECISION_CANDIDATES {
            break;
        }
    }

    Ok(normalized)
}

fn normalize_book_decision_candidate_input(
    book: BookDecisionCandidateInput,
) -> Result<BookDecisionCandidateInput, AiServiceError> {
    let book_id = normalize_route_text("bookId", &book.book_id, 128)?;
    let title = normalize_route_text("title", &book.title, 160)?;

    Ok(BookDecisionCandidateInput {
        book_id,
        title,
        author: normalize_route_optional(book.author, 120),
        category: normalize_route_optional(book.category, 120),
        life_status: normalize_book_decision_life_status(&book.life_status)?,
        organize_status: normalize_book_decision_organize_status(&book.organize_status)?,
    })
}

fn normalize_route_text(
    field_name: &str,
    value: &str,
    max_len: usize,
) -> Result<String, AiServiceError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(format!(
            "阅读指南输入 {field_name} 不能为空。"
        )));
    }

    if trimmed.chars().count() > max_len {
        return Err(AiServiceError::InvalidProviderOutput(format!(
            "阅读指南输入 {field_name} 过长。"
        )));
    }

    Ok(trimmed.to_string())
}

fn normalize_route_optional(value: Option<String>, max_len: usize) -> Option<String> {
    value
        .map(|item| item.trim().chars().take(max_len).collect::<String>())
        .filter(|item| !item.is_empty())
}

fn sanitize_cached_reading_route(mut route: ReadingRoute) -> ReadingRoute {
    route.route_overview = humanize_route_text(&route.route_overview);
    route.books = route
        .books
        .into_iter()
        .map(sanitize_reading_route_book)
        .collect();
    route.dependencies = route
        .dependencies
        .into_iter()
        .map(sanitize_reading_route_dependency)
        .collect();
    route.review_checkpoints = route
        .review_checkpoints
        .into_iter()
        .map(sanitize_reading_route_checkpoint)
        .collect();
    route.next_actions = route
        .next_actions
        .into_iter()
        .map(|item| humanize_route_text(&item))
        .collect();
    if let Some(summary) = route.feedback_outcome_summary.as_mut() {
        summary.summary = humanize_route_text(&summary.summary);
        summary.applied_changes = summary
            .applied_changes
            .iter()
            .map(|item| humanize_route_text(item))
            .filter(|item| !item.is_empty())
            .take(3)
            .collect();
    }
    route
}

fn reading_stage_value(value: Option<&Value>) -> Option<ReadingStageSignal> {
    value
        .cloned()
        .and_then(|item| serde_json::from_value::<ReadingStageSignal>(item).ok())
}

fn feedback_outcome_summary_value(value: Option<&Value>) -> Option<FeedbackOutcomeSummary> {
    let value = value?;
    let summary = string_value_any(value, &["summary", "overview", "成果回顾"])
        .map(|item| humanize_route_text(&item))
        .filter(|item| !item.is_empty())?;
    let applied_changes = string_list_any(
        value,
        &["appliedChanges", "applied_changes", "changes", "调整说明"],
    )
    .into_iter()
    .map(|item| humanize_route_text(&item))
    .filter(|item| !item.is_empty())
    .take(3)
    .collect();

    Some(FeedbackOutcomeSummary {
        summary,
        applied_changes,
    })
}

fn sanitize_cached_book_decision(mut decision: BookDecision) -> BookDecision {
    decision.decision_overview = humanize_route_text(&decision.decision_overview);
    decision.top_candidates = decision
        .top_candidates
        .into_iter()
        .map(sanitize_book_decision_candidate)
        .collect();
    decision.deferred_candidates = decision
        .deferred_candidates
        .into_iter()
        .map(sanitize_book_decision_deferred)
        .collect();
    let primary_title = decision
        .top_candidates
        .first()
        .map(|candidate| candidate.title.clone());
    decision.next_actions = decision
        .next_actions
        .into_iter()
        .map(|item| humanize_book_decision_action(&item, primary_title.as_deref()))
        .collect();
    decision
}

fn sanitize_book_decision_candidate(
    mut candidate: BookDecisionTopCandidate,
) -> BookDecisionTopCandidate {
    candidate.why_now = humanize_route_text(&candidate.why_now);
    candidate.tradeoff = humanize_route_text(&candidate.tradeoff);
    candidate.estimated_effort = humanize_route_text(&candidate.estimated_effort);
    candidate.prerequisite_action = humanize_route_text(&candidate.prerequisite_action);
    candidate.review_trigger = humanize_route_text(&candidate.review_trigger);
    candidate.basis = humanize_route_text(&candidate.basis);
    candidate
}

fn sanitize_book_decision_deferred(
    mut candidate: BookDecisionDeferredCandidate,
) -> BookDecisionDeferredCandidate {
    candidate.reason = humanize_route_text(&candidate.reason);
    candidate
}

fn sanitize_reading_route_book(mut book: ReadingRouteBookStep) -> ReadingRouteBookStep {
    book.role = humanize_route_text(&book.role);
    book.reading_purpose = humanize_route_text(&book.reading_purpose);
    book.estimated_effort = humanize_route_text(&book.estimated_effort);
    book.local_status = book
        .local_status
        .map(|local_status| humanize_route_text(&local_status));
    book.basis = humanize_route_text(&book.basis);
    book
}

fn sanitize_reading_route_checkpoint(
    mut checkpoint: ReadingRouteCheckpoint,
) -> ReadingRouteCheckpoint {
    checkpoint.timing = humanize_route_text(&checkpoint.timing);
    checkpoint.question = humanize_route_text(&checkpoint.question);
    checkpoint.suggested_output = humanize_route_text(&checkpoint.suggested_output);
    checkpoint
}

fn sanitize_reading_route_dependency(
    mut dependency: ReadingRouteDependency,
) -> ReadingRouteDependency {
    dependency.reason = humanize_route_text(&dependency.reason);
    dependency
}

fn validate_reading_route_quality(route: &ReadingRoute) -> Result<(), AiServiceError> {
    if route.source_stats.candidate_count > 0 || route.books.len() != 1 {
        return Ok(());
    }

    let Some(book) = route.books.first() else {
        return Ok(());
    };

    let checkpoint_text = route
        .review_checkpoints
        .iter()
        .map(|checkpoint| {
            format!(
                "{} {} {}",
                checkpoint.timing, checkpoint.question, checkpoint.suggested_output
            )
        })
        .collect::<Vec<_>>()
        .join(" ");
    let actions_text = route.next_actions.join(" ");

    if has_concrete_reading_scope(book)
        && has_concrete_review_output(&checkpoint_text)
        && has_concrete_action_standard(&actions_text)
        && !is_generic_single_book_guidance(book, &checkpoint_text, &actions_text)
    {
        return Ok(());
    }

    Err(AiServiceError::InvalidProviderOutput(
        "AI 返回的单书阅读指南缺少具体阅读范围、复盘输出或验收标准，请重新生成。".to_string(),
    ))
}

fn has_concrete_reading_scope(book: &ReadingRouteBookStep) -> bool {
    let text = format!(
        "{} {} {}",
        book.reading_purpose, book.estimated_effort, book.basis
    );

    contains_any(
        &text,
        &[
            "第",
            "章",
            "节",
            "页",
            "%",
            "当前进度",
            "下一段",
            "本周",
            "今天",
            "分钟",
            "小时",
            "阅读时段",
        ],
    )
}

fn has_concrete_review_output(text: &str) -> bool {
    contains_any(
        text,
        &[
            "1", "2", "3", "一", "二", "三", "条", "个", "份", "页", "清单", "标准", "输出", "写",
        ],
    )
}

fn has_concrete_action_standard(text: &str) -> bool {
    contains_any(
        text,
        &[
            "完成标准",
            "验收",
            "分钟",
            "小时",
            "今天",
            "本周",
            "一周",
            "24小时",
            "记录",
            "保存",
            "输出",
            "写",
            "条",
        ],
    )
}

fn is_generic_single_book_guidance(
    book: &ReadingRouteBookStep,
    checkpoint_text: &str,
    actions_text: &str,
) -> bool {
    let text = format!(
        "{} {} {} {} {}",
        book.reading_purpose, book.estimated_effort, book.basis, checkpoint_text, actions_text
    );

    contains_any(
        &text,
        &[
            "建立稳定",
            "整书复盘沉淀",
            "沉淀模板",
            "长期投入",
            "可复用方法论",
            "持续推进",
        ],
    ) && !contains_any(
        &text,
        &["第", "章", "页", "%", "分钟", "小时", "完成标准", "验收"],
    )
}

fn contains_any(text: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| text.contains(needle))
}

fn read_route_item_states(
    connection: &rusqlite::Connection,
    book_ids: &[String],
) -> Result<HashMap<String, Value>, AiServiceError> {
    let mut states = HashMap::new();
    let mut statement = connection
        .prepare(
            "
            SELECT
                item_id,
                item_type,
                status,
                title,
                author,
                category,
                note,
                updated_at,
                COALESCE(life_status, 'none'),
                COALESCE(
                    organize_status,
                    CASE status
                        WHEN 'reviewing' THEN 'to_organize'
                        WHEN 'organized' THEN 'organized'
                        ELSE 'none'
                    END
                ),
                user_note
            FROM reading_item_states
            WHERE item_id = ?1
            ",
        )
        .map_err(AiServiceError::storage)?;

    for book_id in book_ids {
        if let Some(state) = statement
            .query_row([book_id], |row| {
                Ok(json!({
                    "itemId": row.get::<_, String>(0)?,
                    "itemType": row.get::<_, String>(1)?,
                    "status": row.get::<_, String>(2)?,
                    "title": row.get::<_, Option<String>>(3)?,
                    "author": row.get::<_, Option<String>>(4)?,
                    "category": row.get::<_, Option<String>>(5)?,
                    "note": row.get::<_, Option<String>>(6)?,
                    "updatedAt": row.get::<_, String>(7)?,
                    "lifeStatus": row.get::<_, String>(8)?,
                    "organizeStatus": row.get::<_, String>(9)?,
                    "userNote": row.get::<_, Option<String>>(10)?
                }))
            })
            .optional()
            .map_err(AiServiceError::storage)?
        {
            states.insert(book_id.clone(), state);
        }
    }

    Ok(states)
}

fn read_route_book_summaries(
    connection: &rusqlite::Connection,
    book_ids: &[String],
) -> Result<HashMap<String, Value>, AiServiceError> {
    let mut summaries = HashMap::new();

    for book_id in book_ids {
        let Some(cached) = read_latest_ai_output(
            connection,
            BOOK_NOTES_SUMMARY_FEATURE,
            book_id,
            BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        )?
        else {
            continue;
        };
        let summary = serde_json::from_value::<BookAiSummary>(cached.output).map_err(|_| {
            AiServiceError::InvalidProviderOutput("本地 AI 总结缓存无法解析。".to_string())
        })?;

        summaries.insert(
            book_id.clone(),
            json!({
                "overview": summary.overview,
                "keyIdeas": summary.key_ideas,
                "myFocus": summary.my_focus,
                "actionItems": summary.action_items,
                "themeTags": summary.theme_tags,
                "sourceStats": summary.source_stats,
                "promptVersion": summary.prompt_version,
                "cachedUpdatedAt": cached.updated_at
            }),
        );
    }

    Ok(summaries)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RouteBookProgress {
    progress_percent: i64,
    chapter_uid: Option<i64>,
    is_finished: bool,
}

fn read_route_book_progress(
    connection: &rusqlite::Connection,
    book_ids: &[String],
) -> Result<HashMap<String, RouteBookProgress>, AiServiceError> {
    let mut progress_by_book = HashMap::new();
    let mut statement = connection
        .prepare(
            "
            SELECT progress_percent, chapter_uid, finish_time
            FROM book_progress
            WHERE book_id = ?1
            ",
        )
        .map_err(AiServiceError::storage)?;

    for book_id in book_ids {
        if let Some(progress) = statement
            .query_row([book_id], |row| {
                let progress_percent = row.get::<_, i64>(0)?.clamp(0, 100);
                let finish_time = row.get::<_, Option<i64>>(2)?;
                Ok(RouteBookProgress {
                    progress_percent,
                    chapter_uid: row.get(1)?,
                    is_finished: progress_percent == 100 && finish_time.unwrap_or(0) > 0,
                })
            })
            .optional()
            .map_err(AiServiceError::storage)?
        {
            progress_by_book.insert(book_id.clone(), progress);
        }
    }

    Ok(progress_by_book)
}

fn read_route_chapter_signals(
    connection: &rusqlite::Connection,
    book_ids: &[String],
) -> Result<HashMap<String, ChapterSignals>, AiServiceError> {
    let mut signals = HashMap::new();
    let mut count_statement = connection
        .prepare("SELECT COUNT(*) FROM chapters WHERE book_id = ?1")
        .map_err(AiServiceError::storage)?;
    let mut current_statement = connection
        .prepare(
            "
            SELECT title
            FROM chapters
            WHERE book_id = ?1 AND chapter_uid = (
                SELECT chapter_uid FROM book_progress WHERE book_id = ?1
            )
            ",
        )
        .map_err(AiServiceError::storage)?;
    let mut progress_statement = connection
        .prepare("SELECT chapter_uid FROM book_progress WHERE book_id = ?1")
        .map_err(AiServiceError::storage)?;

    for book_id in book_ids {
        let chapter_count = count_statement
            .query_row([book_id], |row| row.get::<_, i64>(0))
            .map_err(AiServiceError::storage)?
            .max(0) as usize;
        let current_chapter_uid = progress_statement
            .query_row([book_id], |row| row.get::<_, Option<i64>>(0))
            .optional()
            .map_err(AiServiceError::storage)?
            .flatten();
        let current_chapter_title = current_statement
            .query_row([book_id], |row| row.get::<_, String>(0))
            .optional()
            .map_err(AiServiceError::storage)?;

        signals.insert(
            book_id.clone(),
            ChapterSignals {
                has_cached_chapters: chapter_count > 0,
                chapter_count,
                current_chapter_uid,
                current_chapter_title,
                fallback:
                    "章节缺失或目录未缓存时，回退到阅读进度、最近笔记、本地状态和已有复盘摘要。"
                        .to_string(),
            },
        );
    }

    Ok(signals)
}

fn default_chapter_signals(current_chapter_uid: Option<i64>) -> ChapterSignals {
    ChapterSignals {
        has_cached_chapters: false,
        chapter_count: 0,
        current_chapter_uid,
        current_chapter_title: None,
        fallback: "章节缺失或目录未缓存时，回退到阅读进度、最近笔记、本地状态和已有复盘摘要。"
            .to_string(),
    }
}

fn reading_stage_signal(progress_percent: i64, is_finished: bool) -> ReadingStageSignal {
    let progress_percent = progress_percent.clamp(0, 100);
    let (stage, label, refresh_reason) = if is_finished || progress_percent >= 100 {
        ("completed", "完成归档", Some("completed"))
    } else if progress_percent >= 70 {
        ("closing", "收束整理", Some("stage_changed"))
    } else if progress_percent >= 40 {
        ("deepening", "深入推进", Some("stage_changed"))
    } else if progress_percent >= 15 {
        ("framing", "建立主线", Some("stage_changed"))
    } else {
        ("starting", "起步", None)
    };

    ReadingStageSignal {
        stage: stage.to_string(),
        label: label.to_string(),
        progress_percent,
        refresh_reason: refresh_reason.map(str::to_string),
    }
}

fn read_route_latest_stats_review(
    connection: &rusqlite::Connection,
) -> Result<Option<Value>, AiServiceError> {
    let Some(cached) = read_latest_feature_output(
        connection,
        READING_STATS_REVIEW_FEATURE,
        READING_STATS_REVIEW_PROMPT_VERSION,
    )?
    else {
        return Ok(None);
    };
    let review = serde_json::from_value::<ReadingStatsAiReview>(cached.output).map_err(|_| {
        AiServiceError::InvalidProviderOutput("本地 AI 阅读复盘缓存无法解析。".to_string())
    })?;

    Ok(Some(json!({
        "overview": review.overview,
        "rhythmInsights": review.rhythm_insights,
        "preferenceInsights": review.preference_insights,
        "focusItems": review.focus_items,
        "nextActions": review.next_actions,
        "sourceStats": review.source_stats,
        "promptVersion": review.prompt_version,
        "cachedUpdatedAt": cached.updated_at
    })))
}

fn read_route_latest_stats(
    connection: &rusqlite::Connection,
) -> Result<Option<ReadingStatsRecord>, AiServiceError> {
    connection
        .query_row(
            "
            SELECT mode, base_time, raw_json
            FROM reading_stats
            ORDER BY updated_at DESC
            LIMIT 1
            ",
            [],
            |row| {
                let mode: String = row.get(0)?;
                let base_time: i64 = row.get(1)?;
                let raw_json: String = row.get(2)?;
                let raw = serde_json::from_str::<Value>(&raw_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        2,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;

                Ok(crate::mappers::stats::map_reading_stats_response(
                    &mode,
                    &raw,
                    Some(base_time),
                ))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)
}

fn route_stats_signal_payload(stats: ReadingStatsRecord) -> Value {
    let mode = stats.mode;
    let base_time = stats.base_time;
    let read_days = stats.read_days;
    let total_read_time_seconds = stats.total_read_time_seconds;
    let day_average_read_time_seconds = stats.day_average_read_time_seconds;
    let longest_items = stats
        .longest_items
        .into_iter()
        .take(5)
        .map(|item| {
            json!({
                "title": item.title,
                "author": item.author,
                "type": item.item_type,
                "displayDuration": format_duration_readable(item.read_time_seconds),
                "tags": item.tags
            })
        })
        .collect::<Vec<_>>();
    let categories = stats
        .categories
        .into_iter()
        .take(8)
        .map(|category| {
            json!({
                "title": category.title,
                "parentTitle": category.parent_title,
                "displayDuration": category.reading_time_seconds.map(format_duration_readable),
                "readingCount": category.reading_count
            })
        })
        .collect::<Vec<_>>();

    json!({
        "mode": mode,
        "baseTime": base_time,
        "displayPeriod": format_stats_period(&mode, base_time),
        "readDays": read_days,
        "displayTotalReadTime": total_read_time_seconds.map(format_duration_readable),
        "displayDayAverageReadTime": day_average_read_time_seconds.map(format_duration_readable),
        "longestItems": longest_items,
        "categories": categories
    })
}

fn book_decision_stats_signal_payload(stats: ReadingStatsRecord) -> Value {
    let mode = stats.mode;
    let base_time = stats.base_time;
    let longest_items = stats
        .longest_items
        .into_iter()
        .take(3)
        .map(|item| {
            json!({
                "title": item.title,
                "author": item.author,
                "type": item.item_type,
                "displayDuration": format_duration_readable(item.read_time_seconds),
                "tags": item.tags
            })
        })
        .collect::<Vec<_>>();
    let categories = stats
        .categories
        .into_iter()
        .take(5)
        .map(|category| {
            json!({
                "title": category.title,
                "parentTitle": category.parent_title,
                "displayDuration": category.reading_time_seconds.map(format_duration_readable),
                "readingCount": category.reading_count
            })
        })
        .collect::<Vec<_>>();

    json!({
        "mode": mode,
        "baseTime": base_time,
        "displayPeriod": format_stats_period(&mode, base_time),
        "longestItems": longest_items,
        "categories": categories
    })
}

fn reading_route_book_steps(
    value: Option<&Value>,
    allowed_book_ids: &HashSet<String>,
) -> Vec<ReadingRouteBookStep> {
    let Some(Value::Array(items)) = value else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    items
        .iter()
        .filter_map(|item| {
            let book_id = string_value_any(item, &["bookId", "book_id", "id", "书籍ID"])?;
            if !allowed_book_ids.contains(&book_id) || !seen.insert(book_id.clone()) {
                return None;
            }

            Some(ReadingRouteBookStep {
                book_id,
                title: string_value_any(item, &["title", "bookTitle", "书名"])
                    .unwrap_or_else(|| "未命名书籍".to_string()),
                author: string_value_any(item, &["author", "作者"]),
                order: positive_usize_value_any(item, &["order", "step", "sequence", "顺序"])
                    .unwrap_or(seen.len()),
                role: string_value_any(item, &["role", "定位", "角色"])
                    .unwrap_or_else(|| "路线节点".to_string()),
                reading_purpose: string_value_any(
                    item,
                    &["readingPurpose", "reading_purpose", "purpose", "阅读目的"],
                )
                .unwrap_or_else(|| "围绕当前主题继续阅读。".to_string()),
                estimated_effort: string_value_any(
                    item,
                    &["estimatedEffort", "estimated_effort", "effort", "预计投入"],
                )
                .unwrap_or_else(|| "按个人节奏安排".to_string()),
                local_status: string_value_any(item, &["localStatus", "local_status", "status"]),
                basis: string_value_any(item, &["basis", "reason", "依据", "理由"])
                    .unwrap_or_else(|| "基于输入中的书籍、复盘或本地状态。".to_string()),
            })
        })
        .take(MAX_ROUTE_CANDIDATES + 1)
        .collect()
}

fn book_decision_top_candidates(
    value: Option<&Value>,
    allowed_book_ids: &HashSet<String>,
) -> Vec<BookDecisionTopCandidate> {
    let Some(Value::Array(items)) = value else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    items
        .iter()
        .filter_map(|item| {
            let book_id = string_value_any(item, &["bookId", "book_id", "id", "书籍ID"])?;
            if !allowed_book_ids.contains(&book_id) || !seen.insert(book_id.clone()) {
                return None;
            }

            Some(BookDecisionTopCandidate {
                book_id,
                title: string_value_any(item, &["title", "bookTitle", "书名"])
                    .unwrap_or_else(|| "未命名书籍".to_string()),
                author: string_value_any(item, &["author", "作者"]),
                rank: positive_usize_value_any(item, &["rank", "order", "排序"])
                    .unwrap_or(seen.len()),
                why_now: string_value_any(item, &["whyNow", "why_now", "reason", "为什么现在读"])
                    .unwrap_or_else(|| "当前候选中最适合先推进。".to_string()),
                tradeoff: string_value_any(item, &["tradeoff", "tradeOff", "取舍理由"])
                    .unwrap_or_else(|| "先读这本意味着暂缓其他候选。".to_string()),
                estimated_effort: string_value_any(
                    item,
                    &["estimatedEffort", "estimated_effort", "effort", "预计投入"],
                )
                .unwrap_or_else(|| "按个人节奏安排".to_string()),
                prerequisite_action: string_value_any(
                    item,
                    &[
                        "prerequisiteAction",
                        "prerequisite_action",
                        "preAction",
                        "前置动作",
                    ],
                )
                .unwrap_or_else(|| "先打开详情确认阅读意图。".to_string()),
                review_trigger: string_value_any(
                    item,
                    &["reviewTrigger", "review_trigger", "trigger", "复盘触发点"],
                )
                .unwrap_or_else(|| "读完第一个关键节点后写一段简短复盘。".to_string()),
                basis: string_value_any(item, &["basis", "依据"])
                    .unwrap_or_else(|| "基于本地候选和结构化信号。".to_string()),
            })
        })
        .take(3)
        .collect()
}

fn book_decision_deferred_candidates(
    value: Option<&Value>,
    allowed_book_ids: &HashSet<String>,
) -> Vec<BookDecisionDeferredCandidate> {
    let Some(Value::Array(items)) = value else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    items
        .iter()
        .filter_map(|item| {
            let book_id = string_value_any(item, &["bookId", "book_id", "id", "书籍ID"])?;
            if !allowed_book_ids.contains(&book_id) || !seen.insert(book_id.clone()) {
                return None;
            }

            Some(BookDecisionDeferredCandidate {
                book_id,
                title: string_value_any(item, &["title", "bookTitle", "书名"])
                    .unwrap_or_else(|| "未命名书籍".to_string()),
                reason: string_value_any(item, &["reason", "basis", "暂缓理由", "理由"])
                    .unwrap_or_else(|| "当前不是最优先的下一本。".to_string()),
            })
        })
        .take(MAX_BOOK_DECISION_CANDIDATES)
        .collect()
}

fn fallback_reading_route_overview(
    books: &[ReadingRouteBookStep],
    source_stats: &ReadingRouteSourceStats,
) -> String {
    let Some(first_book) = books.first() else {
        return "这份阅读指南基于当前输入生成，建议先确认当前书的阅读目的，再决定下一步是否补充候选书。".to_string();
    };

    if source_stats.candidate_count == 0 || books.len() == 1 {
        return format!(
            "围绕《{}》先完成关键阅读、复盘输出和可执行沉淀。",
            first_book.title
        );
    }

    let last_title = books
        .last()
        .map(|book| book.title.as_str())
        .unwrap_or(first_book.title.as_str());

    format!(
        "从《{}》出发，先完成当前书复盘，再推进到《{}》等候选节点。",
        first_book.title, last_title
    )
}

fn reading_route_dependencies(
    value: Option<&Value>,
    allowed_book_ids: &HashSet<String>,
) -> Vec<ReadingRouteDependency> {
    let Some(Value::Array(items)) = value else {
        return Vec::new();
    };

    items
        .iter()
        .filter_map(|item| {
            let from_book_id =
                string_value_any(item, &["fromBookId", "from_book_id", "from", "前置书"])?;
            let to_book_id = string_value_any(item, &["toBookId", "to_book_id", "to", "后续书"])?;

            if !allowed_book_ids.contains(&from_book_id) || !allowed_book_ids.contains(&to_book_id)
            {
                return None;
            }

            Some(ReadingRouteDependency {
                from_book_id,
                to_book_id,
                reason: string_value_any(item, &["reason", "basis", "理由", "依赖原因"])
                    .unwrap_or_else(|| "阅读理解上的前后关系。".to_string()),
            })
        })
        .take(MAX_ROUTE_CANDIDATES)
        .collect()
}

fn reading_route_checkpoints(value: Option<&Value>) -> Vec<ReadingRouteCheckpoint> {
    let Some(Value::Array(items)) = value else {
        return Vec::new();
    };

    items
        .iter()
        .filter_map(|item| {
            Some(ReadingRouteCheckpoint {
                timing: string_value_any(item, &["timing", "time", "触发时机"])
                    .unwrap_or_else(|| "读完一个节点后".to_string()),
                question: string_value_any(item, &["question", "prompt", "复盘问题"])?,
                suggested_output: string_value_any(
                    item,
                    &[
                        "suggestedOutput",
                        "suggested_output",
                        "output",
                        "建议输出物",
                    ],
                )
                .unwrap_or_else(|| "写一段简短复盘".to_string()),
            })
        })
        .take(6)
        .collect()
}

fn positive_usize_value_any(value: &Value, keys: &[&str]) -> Option<usize> {
    keys.iter().find_map(|key| match value.get(*key) {
        Some(Value::Number(number)) => number
            .as_u64()
            .and_then(|value| usize::try_from(value).ok()),
        Some(Value::String(text)) => text.trim().parse::<usize>().ok(),
        _ => None,
    })
}

fn reading_route_source_count(source_stats: &ReadingRouteSourceStats) -> i64 {
    (source_stats.current_book_count
        + source_stats.candidate_count
        + source_stats.summary_count
        + source_stats.stats_signal_count
        + source_stats.local_status_count) as i64
}

fn book_decision_source_count(source_stats: &BookDecisionSourceStats) -> i64 {
    (source_stats.candidate_count
        + source_stats.summary_count
        + source_stats.stats_signal_count
        + source_stats.local_status_count) as i64
}

fn humanize_review_text(text: &str) -> String {
    let mut normalized = text.to_string();

    for raw in [
        "totalReadTimeSeconds",
        "dayAverageReadTimeSeconds",
        "readTimeSeconds",
        "readingTimeSeconds",
    ] {
        normalized = normalized.replace(raw, "阅读时长");
    }

    normalized = normalized.replace("baseTime", "周期基准日");
    normalized = normalized.replace("startTime", "时间点");

    normalized = replace_unix_timestamps(&normalized);
    normalized = replace_duration_seconds(&normalized);
    normalized
}

fn humanize_route_text(text: &str) -> String {
    let mut normalized = text.to_string();

    for (raw, replacement) in [
        ("latestStatsReview.nextActions", "阅读统计中的下一步建议"),
        ("latestStatsReview.rhythmInsights", "阅读节奏洞察"),
        ("latestStatsReview.preferenceInsights", "阅读偏好洞察"),
        (
            "latestStatsSignals.sourceStats.candidateCount",
            "候选书数量",
        ),
        ("latestStatsSignals", "阅读统计"),
        ("latestStatsReview", "阅读复盘"),
        ("currentCore", "当前书信息"),
        ("candidateCount", "候选书数量"),
        ("sourceStats", "来源统计"),
        ("summary", "本书复盘"),
    ] {
        normalized = normalized.replace(raw, replacement);
    }

    normalized = remove_technical_parentheticals(&normalized);
    normalized = humanize_review_text(&normalized);
    collapse_spaces_preserving_line_breaks(&normalized)
}

fn humanize_book_decision_action(text: &str, primary_title: Option<&str>) -> String {
    let normalized = humanize_route_text(text);
    match normalized.trim() {
        "openDetails" => primary_title
            .map(|title| format!("打开《{}》详情，确认目录和试读入口。", title))
            .unwrap_or_else(|| "打开推荐书详情，确认目录和试读入口。".to_string()),
        "scheduleReadingBlock" => "安排一个 30-45 分钟阅读时段，先完成第一段试读。".to_string(),
        "postReadReview" => "读完后写 3 条复盘：收获、疑问、下一步。".to_string(),
        other if looks_like_internal_action_token(other) => primary_title
            .map(|title| format!("围绕《{}》完成一次可验证的阅读动作。", title))
            .unwrap_or_else(|| "完成一次可验证的阅读动作。".to_string()),
        _ => normalized,
    }
}

fn looks_like_internal_action_token(text: &str) -> bool {
    let mut has_lowercase = false;
    let mut has_uppercase_after_lowercase = false;

    for ch in text.chars() {
        if ch.is_ascii_lowercase() {
            has_lowercase = true;
        } else if ch.is_ascii_uppercase() && has_lowercase {
            has_uppercase_after_lowercase = true;
        } else if !ch.is_ascii_digit() {
            return false;
        }
    }

    has_lowercase && has_uppercase_after_lowercase
}

fn remove_technical_parentheticals(text: &str) -> String {
    let mut result = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();

    while let Some(ch) = chars.next() {
        if ch == '(' || ch == '（' {
            let closing = if ch == '(' { ')' } else { '）' };
            let mut inner = String::new();
            let mut found_closing = false;

            while let Some(next) = chars.next() {
                if next == closing {
                    found_closing = true;
                    break;
                }
                inner.push(next);
            }

            if found_closing && looks_like_technical_fragment(&inner) {
                continue;
            }

            result.push(ch);
            result.push_str(&inner);
            if found_closing {
                result.push(closing);
            }
            continue;
        }

        result.push(ch);
    }

    result
}

fn looks_like_technical_fragment(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }

    trimmed.contains('=')
        || trimmed.contains("latestStats")
        || trimmed.contains("currentCore")
        || trimmed.contains("sourceStats")
        || trimmed.contains("candidateCount")
        || trimmed.contains(".")
}

fn collapse_spaces_preserving_line_breaks(text: &str) -> String {
    let mut normalized = text
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>()
        .join("\n");

    while normalized.contains("\n\n\n") {
        normalized = normalized.replace("\n\n\n", "\n\n");
    }

    normalized.trim().to_string()
}

fn replace_duration_seconds(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut result = String::with_capacity(text.len());
    let mut index = 0;

    while index < bytes.len() {
        if bytes[index].is_ascii_digit() {
            let start = index;
            while index < bytes.len() && bytes[index].is_ascii_digit() {
                index += 1;
            }

            let digits = &text[start..index];
            let next = text[index..].chars().next();
            if matches!(next, Some('秒')) {
                if let Ok(seconds) = digits.parse::<i64>() {
                    result.push_str(&format_duration_readable(seconds));
                } else {
                    result.push_str(digits);
                    result.push('秒');
                }
                index += '秒'.len_utf8();
                continue;
            }

            result.push_str(digits);
            continue;
        }

        let ch = text[index..].chars().next().unwrap_or_default();
        result.push(ch);
        index += ch.len_utf8();
    }

    result
}

fn replace_unix_timestamps(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut result = String::with_capacity(text.len());
    let mut index = 0;

    while index < bytes.len() {
        if bytes[index].is_ascii_digit() {
            let start = index;
            while index < bytes.len() && bytes[index].is_ascii_digit() {
                index += 1;
            }
            let digits = &text[start..index];
            if digits.len() >= 10 {
                if let Ok(timestamp) = digits.parse::<i64>() {
                    if let Some(label) = format_timestamp_label(timestamp) {
                        result.push_str(&label);
                        continue;
                    }
                }
            }

            result.push_str(digits);
            continue;
        }

        let ch = text[index..].chars().next().unwrap_or_default();
        result.push(ch);
        index += ch.len_utf8();
    }

    result
}

fn format_duration_readable(total_seconds: i64) -> String {
    if total_seconds <= 0 {
        return "0分钟".to_string();
    }

    let hours = total_seconds / 3600;
    let minutes = (total_seconds % 3600) / 60;

    if hours > 0 && minutes > 0 {
        return format!("{hours}小时{minutes}分钟");
    }

    if hours > 0 {
        return format!("{hours}小时");
    }

    format!("{}分钟", minutes.max(1))
}

fn format_stats_period(mode: &str, base_time: i64) -> Option<String> {
    if base_time <= 0 {
        return if mode == "overall" {
            Some("全部历史".to_string())
        } else {
            None
        };
    }

    let (year, month, day) = timestamp_ymd(base_time)?;
    let label = match mode {
        "weekly" => format!("{month}月{day}日所在周期"),
        "monthly" => format!("{year}年{month}月"),
        "annually" => format!("{year}年"),
        "overall" => "全部历史".to_string(),
        _ => format!("{year}年{month}月{day}日"),
    };

    Some(label)
}

fn format_bucket_display_label(mode: &str, timestamp: i64) -> Option<String> {
    let (year, month, day) = timestamp_ymd(timestamp)?;
    let label = match mode {
        "overall" => format!("{year}年"),
        "annually" => format!("{month}月"),
        _ => format!("{month}月{day}日"),
    };

    Some(label)
}

fn format_timestamp_label(timestamp: i64) -> Option<String> {
    let (year, month, day) = timestamp_ymd(timestamp)?;
    Some(format!("{year}年{month}月{day}日"))
}

fn timestamp_ymd(timestamp: i64) -> Option<(i32, u32, u32)> {
    if !(0..=4_102_444_800).contains(&timestamp) {
        return None;
    }

    let datetime = chrono::DateTime::from_timestamp(timestamp, 0)?;
    let local = datetime.with_timezone(&chrono::Local);
    Some((local.year(), local.month(), local.day()))
}

fn reading_stats_scope_id(stats: &ReadingStatsRecord) -> String {
    format!("{}:{}", stats.mode, stats.base_time)
}

fn normalize_optional_book_ids(book_ids: Option<Vec<String>>) -> Option<Vec<String>> {
    book_ids
        .map(|ids| {
            ids.into_iter()
                .map(|id| id.trim().to_string())
                .filter(|id| !id.is_empty())
                .collect::<Vec<_>>()
        })
        .filter(|ids| !ids.is_empty())
}

fn serialize_book_summary_export_index(
    export_id: &str,
    exported_at: &str,
    items: &[(String, BookSummaryExportItem)],
) -> String {
    let mut markdown = String::new();
    let _ = writeln!(markdown, "# 书籍复盘导出索引");
    let _ = writeln!(markdown);
    let _ = writeln!(markdown, "- 导出 ID：{export_id}");
    let _ = writeln!(markdown, "- 导出时间：{exported_at}");
    let _ = writeln!(markdown, "- 复盘数量：{} 本", items.len());
    let _ = writeln!(markdown);
    let _ = writeln!(
        markdown,
        "> 本导出只包含已经生成的书籍复盘缓存，不会自动生成复盘，也不会同步或读取远端笔记。"
    );
    let _ = writeln!(markdown);

    for (index, (file_name, item)) in items.iter().enumerate() {
        let _ = writeln!(markdown, "## {}. {}", index + 1, item.title);
        let _ = writeln!(markdown);
        let _ = writeln!(markdown, "- 书籍 ID：{}", item.book_id);
        let _ = writeln!(
            markdown,
            "- 作者：{}",
            item.author.as_deref().unwrap_or("未知作者")
        );
        let _ = writeln!(markdown, "- 文件：{file_name}");
        let _ = writeln!(markdown, "- 缓存更新：{}", item.cached_updated_at);
        let _ = writeln!(markdown, "- Prompt 版本：{}", item.prompt_version);
        if let Some(provider_model) = item.provider_model.as_deref() {
            let _ = writeln!(markdown, "- 模型：{provider_model}");
        }
        let _ = writeln!(markdown);
    }

    markdown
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

fn is_empty_reading_stats(stats: &ReadingStatsRecord) -> bool {
    stats.total_read_time_seconds.unwrap_or(0) <= 0
        && stats.read_days.unwrap_or(0) <= 0
        && stats.buckets.is_empty()
        && stats.longest_items.is_empty()
        && stats.categories.is_empty()
}

fn reading_stats_source_count(stats: &ReadingStatsRecord) -> i64 {
    (stats.buckets.len() + stats.longest_items.len() + stats.categories.len()) as i64
}

fn stable_hash_json(value: &Value) -> Result<String, AiServiceError> {
    let canonical = canonicalize_json(value);
    let bytes = serde_json::to_vec(&canonical).map_err(AiServiceError::storage)?;
    let mut hash = 0xcbf29ce484222325_u64;

    for byte in bytes {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }

    Ok(format!("{hash:016x}"))
}

fn canonicalize_json(value: &Value) -> Value {
    match value {
        Value::Object(object) => {
            let mut keys = object.keys().collect::<Vec<_>>();
            keys.sort();
            let mut canonical = Map::new();
            for key in keys {
                if let Some(child) = object.get(key) {
                    canonical.insert(key.clone(), canonicalize_json(child));
                }
            }
            Value::Object(canonical)
        }
        Value::Array(items) => Value::Array(items.iter().map(canonicalize_json).collect()),
        _ => value.clone(),
    }
}

fn truncate_text(value: &str, max_chars: usize) -> String {
    let trimmed = value.trim();
    let truncated = trimmed.chars().take(max_chars).collect::<String>();

    if trimmed.chars().count() > max_chars {
        format!("{truncated}...")
    } else {
        truncated
    }
}

fn string_value(value: Option<&Value>) -> Option<String> {
    value.and_then(|field| match field {
        Value::String(text) if !text.trim().is_empty() => Some(text.trim().to_string()),
        _ => None,
    })
}

fn summary_output_root(value: &Value) -> &Value {
    value
        .get("summary")
        .filter(|field| field.is_object())
        .or_else(|| value.get("result").filter(|field| field.is_object()))
        .or_else(|| value.get("data").filter(|field| field.is_object()))
        .unwrap_or(value)
}

fn string_value_any(value: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| string_value(value.get(*key)))
}

fn string_list_any(value: &Value, keys: &[&str]) -> Vec<String> {
    keys.iter()
        .find_map(|key| {
            let items = string_list(value.get(*key));
            (!items.is_empty()).then_some(items)
        })
        .unwrap_or_default()
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|item| string_from_list_item(Some(item)))
            .collect(),
        Some(Value::String(text)) if !text.trim().is_empty() => vec![text.trim().to_string()],
        _ => Vec::new(),
    }
}

fn normalize_reading_persona_patch(value: Option<&Value>) -> Option<ReadingPersonaPatch> {
    let field = value?.as_object()?;
    let summary = string_value_any(
        &Value::Object(field.clone()),
        &["summary", "personaSummary"],
    )
    .map(|text| humanize_review_text(&text));
    let suggestion = string_value_any(
        &Value::Object(field.clone()),
        &["suggestion", "personaSuggestion"],
    )
    .map(|text| humanize_review_text(&text));

    if summary.is_none() && suggestion.is_none() {
        return None;
    }

    Some(ReadingPersonaPatch {
        summary,
        suggestion,
    })
}

fn string_from_list_item(value: Option<&Value>) -> Option<String> {
    let field = value?;

    match field {
        Value::String(text) if !text.trim().is_empty() => Some(text.trim().to_string()),
        Value::Object(_) => string_value_any(
            field,
            &[
                "text", "content", "value", "title", "idea", "point", "action", "question",
            ],
        ),
        _ => None,
    }
}

fn representative_quote_list(value: Option<&Value>) -> Vec<BookAiRepresentativeQuote> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|item| {
                let quote = string_value_any(
                    item,
                    &[
                        "quote", "text", "excerpt", "content", "markText", "原文", "摘录",
                    ],
                )?;
                Some(BookAiRepresentativeQuote {
                    quote,
                    reason: string_value_any(item, &["reason", "explanation", "rationale", "理由"])
                        .unwrap_or_else(|| "代表性笔记".to_string()),
                    chapter: string_value_any(
                        item,
                        &["chapter", "chapterTitle", "chapterName", "章节"],
                    ),
                    note_type: normalize_note_type(
                        string_value_any(
                            item,
                            &["noteType", "note_type", "type", "sourceType", "类型"],
                        )
                        .as_deref(),
                    ),
                })
            })
            .take(6)
            .collect(),
        _ => Vec::new(),
    }
}

fn normalize_note_type(value: Option<&str>) -> String {
    match value.map(str::trim).filter(|text| !text.is_empty()) {
        Some("highlight") | Some("Highlight") | Some("划线") => "划线".to_string(),
        Some("thought") | Some("Thought") | Some("review") | Some("Review") | Some("想法")
        | Some("点评") => "想法".to_string(),
        Some(text) => text.to_string(),
        None => "笔记".to_string(),
    }
}

#[derive(Debug, Clone)]
struct AiOutputCacheKey {
    feature: String,
    scope_id: String,
    prompt_version: String,
    input_hash: String,
}

fn read_metadata(bytes: Option<Vec<u8>>) -> AiCredentialMetadata {
    bytes
        .and_then(|value| serde_json::from_slice::<AiCredentialMetadata>(&value).ok())
        .unwrap_or_default()
}

fn read_provider_settings(bytes: Option<Vec<u8>>) -> AiProviderSettings {
    bytes
        .and_then(|value| serde_json::from_slice::<AiProviderSettings>(&value).ok())
        .unwrap_or_else(default_provider_settings)
}

fn default_stored_provider_preset_id() -> String {
    CUSTOM_AI_PROVIDER_PRESET_ID.to_string()
}

fn default_provider_settings() -> AiProviderSettings {
    AiProviderSettings {
        base_url: DEFAULT_AI_BASE_URL.to_string(),
        model: DEFAULT_AI_MODEL.to_string(),
        preset_id: DEFAULT_AI_PROVIDER_PRESET_ID.to_string(),
        response_format_policy: AiResponseFormatPolicy::JsonSchemaFirst,
    }
}

fn normalize_provider_settings(
    base_url: Option<&str>,
    model: Option<&str>,
    preset_id: Option<&str>,
    response_format_policy: Option<AiResponseFormatPolicy>,
) -> Result<AiProviderSettings, AiServiceError> {
    let base_url = normalize_provider_base_url(base_url)?;
    let model = match model {
        Some(value) => value.trim(),
        None => DEFAULT_AI_MODEL,
    };

    if model.is_empty() {
        return Err(AiServiceError::InvalidProviderSettings(
            "AI 模型名称不能为空。".to_string(),
        ));
    }

    if model.chars().any(char::is_whitespace) {
        return Err(AiServiceError::InvalidProviderSettings(
            "AI 模型名称不能包含空白字符。".to_string(),
        ));
    }
    let preset_id = normalize_provider_preset_id(preset_id)?;

    Ok(AiProviderSettings {
        base_url,
        model: model.to_string(),
        preset_id,
        response_format_policy: response_format_policy.unwrap_or_default(),
    })
}

fn normalize_provider_base_url(base_url: Option<&str>) -> Result<String, AiServiceError> {
    let base_url = match base_url {
        Some(value) => value.trim(),
        None => DEFAULT_AI_BASE_URL,
    };

    if base_url.is_empty() {
        return Err(AiServiceError::InvalidProviderSettings(
            "AI Base URL 不能为空。".to_string(),
        ));
    }

    if !base_url.starts_with("https://") && !base_url.starts_with("http://") {
        return Err(AiServiceError::InvalidProviderSettings(
            "AI Base URL 必须以 http:// 或 https:// 开头。".to_string(),
        ));
    }

    if base_url.chars().any(char::is_whitespace) {
        return Err(AiServiceError::InvalidProviderSettings(
            "AI Base URL 不能包含空白字符。".to_string(),
        ));
    }

    Ok(base_url.trim_end_matches('/').to_string())
}

fn normalize_provider_preset_id(preset_id: Option<&str>) -> Result<String, AiServiceError> {
    let preset_id = preset_id
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(CUSTOM_AI_PROVIDER_PRESET_ID);

    if preset_id.len() > 64 {
        return Err(AiServiceError::InvalidProviderSettings(
            "AI Provider 预设标识过长。".to_string(),
        ));
    }

    if !preset_id
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_')
    {
        return Err(AiServiceError::InvalidProviderSettings(
            "AI Provider 预设标识只能包含英文、数字、连字符或下划线。".to_string(),
        ));
    }

    Ok(preset_id.to_string())
}

fn normalize_cache_key(
    feature: String,
    scope_id: String,
    prompt_version: String,
    input_hash: String,
) -> Result<AiOutputCacheKey, AiServiceError> {
    Ok(AiOutputCacheKey {
        feature: normalize_cache_key_part("feature", &feature, 64)?,
        scope_id: normalize_cache_key_part("scopeId", &scope_id, 128)?,
        prompt_version: normalize_cache_key_part("promptVersion", &prompt_version, 80)?,
        input_hash: normalize_cache_key_part("inputHash", &input_hash, 128)?,
    })
}

fn normalize_cache_key_part(
    field_name: &str,
    value: &str,
    max_len: usize,
) -> Result<String, AiServiceError> {
    let trimmed = value.trim();

    if trimmed.is_empty() {
        return Err(AiServiceError::InvalidCacheKey(format!(
            "AI 缓存键 {field_name} 不能为空。"
        )));
    }

    if trimmed.len() > max_len {
        return Err(AiServiceError::InvalidCacheKey(format!(
            "AI 缓存键 {field_name} 过长。"
        )));
    }

    if !trimmed.chars().all(|character| {
        character.is_ascii_alphanumeric()
            || character == '_'
            || character == '-'
            || character == '.'
            || character == ':'
    }) {
        return Err(AiServiceError::InvalidCacheKey(format!(
            "AI 缓存键 {field_name} 只能包含字母、数字、下划线、连字符、点或冒号。"
        )));
    }

    Ok(trimmed.to_string())
}

fn read_ai_output(
    connection: &rusqlite::Connection,
    feature: &str,
    scope_id: &str,
    prompt_version: &str,
    input_hash: &str,
) -> Result<Option<AiCachedOutputRecord>, AiServiceError> {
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
            WHERE feature = ?1
                AND scope_id = ?2
                AND prompt_version = ?3
                AND input_hash = ?4
            ",
            params![feature, scope_id, prompt_version, input_hash],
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
        .map_err(AiServiceError::storage)
}

fn read_preferred_book_notes_summary_output(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<AiCachedOutputRecord>, AiServiceError> {
    if let Some(cached) = read_latest_ai_output(
        connection,
        BOOK_NOTES_SUMMARY_FEATURE,
        book_id,
        BOOK_NOTES_SUMMARY_FULL_PROMPT_VERSION,
    )? {
        return Ok(Some(cached));
    }

    read_latest_ai_output(
        connection,
        BOOK_NOTES_SUMMARY_FEATURE,
        book_id,
        BOOK_NOTES_SUMMARY_PROMPT_VERSION,
    )
}

fn read_latest_ai_output(
    connection: &rusqlite::Connection,
    feature: &str,
    scope_id: &str,
    prompt_version: &str,
) -> Result<Option<AiCachedOutputRecord>, AiServiceError> {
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
            WHERE feature = ?1
                AND scope_id = ?2
                AND prompt_version = ?3
            ORDER BY updated_at DESC
            LIMIT 1
            ",
            params![feature, scope_id, prompt_version],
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
        .map_err(AiServiceError::storage)
}

fn read_latest_feature_output(
    connection: &rusqlite::Connection,
    feature: &str,
    prompt_version: &str,
) -> Result<Option<AiCachedOutputRecord>, AiServiceError> {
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
            WHERE feature = ?1
                AND prompt_version = ?2
            ORDER BY updated_at DESC
            LIMIT 1
            ",
            params![feature, prompt_version],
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
        .map_err(AiServiceError::storage)
}

fn read_book_summary_list(
    connection: &rusqlite::Connection,
) -> Result<Vec<BookAiSummaryListItem>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                outputs.scope_id,
                outputs.output_json,
                outputs.provider_model,
                outputs.updated_at,
                books.title,
                books.author,
                books.cover,
                COALESCE(feedback.feedback_count, 0)
            FROM ai_outputs AS outputs
            INNER JOIN (
                SELECT scope_id, MAX(updated_at) AS updated_at
                FROM ai_outputs
                WHERE feature = ?1 AND prompt_version = ?2
                GROUP BY scope_id
            ) AS latest
                ON latest.scope_id = outputs.scope_id
                AND latest.updated_at = outputs.updated_at
            LEFT JOIN notebook_books AS books
                ON books.book_id = outputs.scope_id
            LEFT JOIN (
                SELECT scope_id, input_hash, COUNT(*) AS feedback_count
                FROM ai_feedback_records
                WHERE feature = 'book-review'
                GROUP BY scope_id, input_hash
            ) AS feedback
                ON feedback.scope_id = outputs.scope_id
                AND feedback.input_hash = outputs.input_hash
            WHERE outputs.feature = ?1 AND outputs.prompt_version = ?2
            ORDER BY outputs.updated_at DESC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map(
            params![
                BOOK_NOTES_SUMMARY_FEATURE,
                BOOK_NOTES_SUMMARY_PROMPT_VERSION
            ],
            |row| {
                let scope_id: String = row.get(0)?;
                let output_json: String = row.get(1)?;
                let summary =
                    serde_json::from_str::<BookAiSummary>(&output_json).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            1,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
                let title: Option<String> = row.get(4)?;

                Ok(BookAiSummaryListItem {
                    book_id: scope_id.clone(),
                    title: title.unwrap_or_else(|| scope_id.clone()),
                    author: row.get(5)?,
                    cover: row.get(6)?,
                    overview: summary.overview,
                    cached_updated_at: row.get(3)?,
                    provider_model: row.get(2)?,
                    feedback_count: row.get::<_, i64>(7)?.max(0) as usize,
                })
            },
        )
        .map_err(AiServiceError::storage)?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)
}

#[derive(Debug, Clone)]
struct AiAssetDraft {
    book_id: String,
    title: Option<String>,
    author: Option<String>,
    cover: Option<String>,
    progress: Option<i64>,
    is_finished: bool,
    local_status: Option<String>,
    has_single_guide: bool,
    cross_route_count: usize,
    has_book_review: bool,
    refresh_reason: Option<String>,
    cached_reading_stage: Option<String>,
    notebook_updated_at: Option<String>,
    last_read_at: Option<i64>,
    updated_at: Option<String>,
}

#[derive(Debug, Clone)]
struct AiAssetRouteRef {
    version: AssetVersionRef,
    book_ids: HashSet<String>,
}

impl AiAssetDraft {
    fn new(book_id: String) -> Self {
        Self {
            book_id,
            title: None,
            author: None,
            cover: None,
            progress: None,
            is_finished: false,
            local_status: None,
            has_single_guide: false,
            cross_route_count: 0,
            has_book_review: false,
            refresh_reason: None,
            cached_reading_stage: None,
            notebook_updated_at: None,
            last_read_at: None,
            updated_at: None,
        }
    }

    fn touch(&mut self, updated_at: String) {
        if self
            .updated_at
            .as_ref()
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0)
            <= updated_at.parse::<i64>().unwrap_or(0)
        {
            self.updated_at = Some(updated_at);
        }
    }
}

fn read_ai_asset_summaries(
    connection: &rusqlite::Connection,
) -> Result<Vec<AiAssetSummary>, AiServiceError> {
    let mut drafts = HashMap::<String, AiAssetDraft>::new();
    read_ai_asset_route_outputs(connection, &mut drafts)?;
    read_ai_asset_book_review_outputs(connection, &mut drafts)?;

    if drafts.is_empty() {
        return Ok(Vec::new());
    }

    hydrate_ai_asset_book_metadata(connection, &mut drafts)?;
    hydrate_ai_asset_progress(connection, &mut drafts)?;
    hydrate_ai_asset_local_status(connection, &mut drafts)?;
    hydrate_ai_asset_last_read_at(connection, &mut drafts)?;

    let mut summaries = drafts
        .into_values()
        .map(ai_asset_summary_from_draft)
        .collect::<Vec<_>>();
    summaries.sort_by(|left, right| {
        right
            .updated_at
            .cmp(&left.updated_at)
            .then_with(|| left.title.cmp(&right.title))
    });

    Ok(summaries)
}

fn read_ai_asset_route_outputs(
    connection: &rusqlite::Connection,
    drafts: &mut HashMap<String, AiAssetDraft>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT outputs.scope_id, outputs.updated_at, outputs.output_json
            FROM ai_outputs AS outputs
            INNER JOIN (
                SELECT scope_id, MAX(updated_at) AS updated_at
                FROM ai_outputs
                WHERE feature = ?1 AND prompt_version = ?2
                GROUP BY scope_id
            ) AS latest
                ON latest.scope_id = outputs.scope_id
                AND latest.updated_at = outputs.updated_at
            WHERE outputs.feature = ?1 AND outputs.prompt_version = ?2
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map(
            params![READING_ROUTE_FEATURE, READING_ROUTE_PROMPT_VERSION],
            |row| {
                let output_json: String = row.get(2)?;
                let output = serde_json::from_str::<Value>(&output_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        2,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    reading_stage_value(output.get("readingStage")).map(|item| item.stage),
                ))
            },
        )
        .map_err(AiServiceError::storage)?;

    for row in rows {
        let (scope_id, updated_at, cached_reading_stage) = row.map_err(AiServiceError::storage)?;
        let Some(book_id) = route_scope_current_book_id(&scope_id) else {
            continue;
        };
        let draft = drafts
            .entry(book_id.clone())
            .or_insert_with(|| AiAssetDraft::new(book_id));
        if scope_id == format!("book:{}", draft.book_id) {
            draft.has_single_guide = true;
            if draft
                .updated_at
                .as_ref()
                .and_then(|value| value.parse::<i64>().ok())
                .unwrap_or(0)
                <= updated_at.parse::<i64>().unwrap_or(0)
            {
                draft.cached_reading_stage = cached_reading_stage;
            }
        } else {
            draft.cross_route_count += 1;
        }
        draft.touch(updated_at);
    }

    Ok(())
}

fn read_ai_asset_book_review_outputs(
    connection: &rusqlite::Connection,
    drafts: &mut HashMap<String, AiAssetDraft>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT outputs.scope_id, outputs.updated_at, outputs.output_json
            FROM ai_outputs AS outputs
            INNER JOIN (
                SELECT scope_id, MAX(updated_at) AS updated_at
                FROM ai_outputs
                WHERE feature = ?1 AND prompt_version = ?2
                GROUP BY scope_id
            ) AS latest
                ON latest.scope_id = outputs.scope_id
                AND latest.updated_at = outputs.updated_at
            WHERE outputs.feature = ?1 AND outputs.prompt_version = ?2
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map(
            params![
                BOOK_NOTES_SUMMARY_FEATURE,
                BOOK_NOTES_SUMMARY_PROMPT_VERSION
            ],
            |row| {
                let output_json: String = row.get(2)?;
                let output = serde_json::from_str::<Value>(&output_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        2,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    reading_stage_value(output.get("readingStage")).map(|item| item.stage),
                ))
            },
        )
        .map_err(AiServiceError::storage)?;

    for row in rows {
        let (book_id, updated_at, cached_reading_stage) = row.map_err(AiServiceError::storage)?;
        let draft = drafts
            .entry(book_id.clone())
            .or_insert_with(|| AiAssetDraft::new(book_id));
        draft.has_book_review = true;
        if draft
            .updated_at
            .as_ref()
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0)
            <= updated_at.parse::<i64>().unwrap_or(0)
        {
            draft.cached_reading_stage = cached_reading_stage;
        }
        draft.touch(updated_at);
    }

    Ok(())
}

fn hydrate_ai_asset_book_metadata(
    connection: &rusqlite::Connection,
    drafts: &mut HashMap<String, AiAssetDraft>,
) -> Result<(), AiServiceError> {
    let mut notebook_statement = connection
        .prepare("SELECT title, author, cover, updated_at FROM notebook_books WHERE book_id = ?1")
        .map_err(AiServiceError::storage)?;
    let mut detail_statement = connection
        .prepare("SELECT title, author, cover FROM book_details WHERE book_id = ?1")
        .map_err(AiServiceError::storage)?;

    for draft in drafts.values_mut() {
        if let Some((title, author, cover, updated_at)) = notebook_statement
            .query_row([&draft.book_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .optional()
            .map_err(AiServiceError::storage)?
        {
            draft.title = Some(title);
            draft.author = author;
            draft.cover = cover;
            draft.notebook_updated_at = Some(updated_at);
            continue;
        }

        if let Some((title, author, cover)) = detail_statement
            .query_row([&draft.book_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            })
            .optional()
            .map_err(AiServiceError::storage)?
        {
            draft.title = Some(title);
            draft.author = author;
            draft.cover = cover;
        }
    }

    Ok(())
}

fn hydrate_ai_asset_progress(
    connection: &rusqlite::Connection,
    drafts: &mut HashMap<String, AiAssetDraft>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare("SELECT progress_percent, finish_time FROM book_progress WHERE book_id = ?1")
        .map_err(AiServiceError::storage)?;

    for draft in drafts.values_mut() {
        if let Some((progress, finish_time)) = statement
            .query_row([&draft.book_id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, Option<i64>>(1)?))
            })
            .optional()
            .map_err(AiServiceError::storage)?
        {
            let progress = progress.clamp(0, 100);
            draft.progress = Some(progress);
            draft.is_finished = progress >= 100 || finish_time.unwrap_or(0) > 0;
        }
    }

    Ok(())
}

fn hydrate_ai_asset_local_status(
    connection: &rusqlite::Connection,
    drafts: &mut HashMap<String, AiAssetDraft>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare("SELECT status, title, author, cover FROM reading_item_states WHERE item_id = ?1")
        .map_err(AiServiceError::storage)?;

    for draft in drafts.values_mut() {
        if let Some((status, title, author, cover)) = statement
            .query_row([&draft.book_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            })
            .optional()
            .map_err(AiServiceError::storage)?
        {
            draft.local_status = Some(status);
            if draft.title.is_none() {
                draft.title = title;
            }
            if draft.author.is_none() {
                draft.author = author;
            }
            if draft.cover.is_none() {
                draft.cover = cover;
            }
        }
    }

    Ok(())
}

fn hydrate_ai_asset_last_read_at(
    connection: &rusqlite::Connection,
    drafts: &mut HashMap<String, AiAssetDraft>,
) -> Result<(), AiServiceError> {
    let mut statement = connection
        .prepare("SELECT last_read_at FROM shelf_entries WHERE id = ?1")
        .map_err(AiServiceError::storage)?;

    for draft in drafts.values_mut() {
        draft.last_read_at = statement
            .query_row([&draft.book_id], |row| row.get::<_, Option<i64>>(0))
            .optional()
            .map_err(AiServiceError::storage)?
            .flatten();
    }

    Ok(())
}

const AI_ASSET_STALLED_THRESHOLD_SECONDS: i64 = 30 * 24 * 60 * 60;

fn ai_asset_refresh_reason(
    draft: &AiAssetDraft,
    stage: Option<&ReadingStageSignal>,
) -> Option<String> {
    if let Some(reason) = draft.refresh_reason.clone() {
        return Some(reason);
    }

    if draft.is_finished {
        return Some("completed".to_string());
    }

    let latest_asset_updated_at = draft
        .updated_at
        .as_ref()
        .and_then(|value| value.parse::<i64>().ok());
    let notebook_updated_at = draft
        .notebook_updated_at
        .as_ref()
        .and_then(|value| value.parse::<i64>().ok());
    if notebook_updated_at
        .zip(latest_asset_updated_at)
        .is_some_and(|(notes, asset)| notes > asset)
    {
        return Some("notes_changed".to_string());
    }

    if draft
        .last_read_at
        .zip(latest_asset_updated_at)
        .is_some_and(|(last_read_at, asset)| {
            asset - last_read_at >= AI_ASSET_STALLED_THRESHOLD_SECONDS
        })
    {
        return Some("stalled".to_string());
    }

    if stage
        .zip(draft.cached_reading_stage.as_deref())
        .is_some_and(|(current_stage, cached_stage)| current_stage.stage != cached_stage)
    {
        return Some("stage_changed".to_string());
    }

    None
}

fn ai_asset_summary_from_draft(draft: AiAssetDraft) -> AiAssetSummary {
    let stage = draft
        .progress
        .map(|progress| reading_stage_signal(progress, draft.is_finished));
    let refresh_reason = ai_asset_refresh_reason(&draft, stage.as_ref());

    AiAssetSummary {
        book_id: draft.book_id.clone(),
        title: draft.title.unwrap_or_else(|| draft.book_id.clone()),
        author: draft.author,
        cover: draft.cover,
        progress: draft.progress,
        reading_stage: stage.as_ref().map(|item| item.stage.clone()),
        reading_stage_label: stage.as_ref().map(|item| item.label.clone()),
        local_status: draft.local_status,
        has_single_guide: draft.has_single_guide,
        cross_route_count: draft.cross_route_count,
        has_book_review: draft.has_book_review,
        refresh_state: if refresh_reason.is_some() {
            "suggested".to_string()
        } else {
            "none".to_string()
        },
        refresh_reason,
        updated_at: draft.updated_at,
    }
}

fn read_ai_asset_detail(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<AiAssetDetail>, AiServiceError> {
    let normalized_book_id = normalize_route_text("bookId", book_id, 128)?;
    let mut drafts = HashMap::<String, AiAssetDraft>::new();
    drafts.insert(
        normalized_book_id.clone(),
        AiAssetDraft::new(normalized_book_id.clone()),
    );
    read_ai_asset_route_outputs(connection, &mut drafts)?;
    read_ai_asset_book_review_outputs(connection, &mut drafts)?;
    hydrate_ai_asset_book_metadata(connection, &mut drafts)?;
    hydrate_ai_asset_progress(connection, &mut drafts)?;
    hydrate_ai_asset_local_status(connection, &mut drafts)?;
    hydrate_ai_asset_last_read_at(connection, &mut drafts)?;
    let draft = drafts
        .remove(&normalized_book_id)
        .unwrap_or_else(|| AiAssetDraft::new(normalized_book_id.clone()));
    let routes = read_ai_asset_route_refs(connection)?;
    let current_guide = routes
        .iter()
        .find(|item| item.version.scope_id == format!("book:{normalized_book_id}"))
        .map(|item| item.version.clone());
    let main_cross_routes = routes
        .iter()
        .filter(|item| {
            route_scope_current_book_id(&item.version.scope_id).as_deref()
                == Some(normalized_book_id.as_str())
                && item.version.scope_id.contains(":candidates:")
        })
        .map(|item| item.version.clone())
        .collect::<Vec<_>>();
    let participant_cross_routes = routes
        .iter()
        .filter(|item| {
            route_scope_current_book_id(&item.version.scope_id).as_deref()
                != Some(normalized_book_id.as_str())
                && item.book_ids.contains(&normalized_book_id)
        })
        .map(|item| item.version.clone())
        .collect::<Vec<_>>();
    let current_book_review = read_ai_asset_book_review_ref(connection, &normalized_book_id)?;

    if current_guide.is_none()
        && main_cross_routes.is_empty()
        && participant_cross_routes.is_empty()
        && current_book_review.is_none()
    {
        return Ok(None);
    }

    let stage = draft
        .progress
        .map(|progress| reading_stage_signal(progress, draft.is_finished));
    let refresh_reason = ai_asset_refresh_reason(&draft, stage.as_ref());

    Ok(Some(AiAssetDetail {
        book_id: normalized_book_id.clone(),
        title: draft.title.unwrap_or_else(|| normalized_book_id.clone()),
        author: draft.author,
        cover: draft.cover,
        progress: draft.progress,
        reading_stage: stage.as_ref().map(|item| item.stage.clone()),
        reading_stage_label: stage.as_ref().map(|item| item.label.clone()),
        local_status: draft.local_status,
        refresh_state: if refresh_reason.is_some() {
            "suggested".to_string()
        } else {
            "none".to_string()
        },
        refresh_reason,
        current_guide,
        main_cross_routes,
        participant_cross_routes,
        current_book_review,
    }))
}

fn read_ai_asset_version_detail(
    connection: &rusqlite::Connection,
    feature: &str,
    scope_id: &str,
    input_hash: &str,
) -> Result<Option<AiAssetVersionDetail>, AiServiceError> {
    let normalized_feature = normalize_route_text("feature", feature, 64)?;
    let normalized_scope_id = normalize_route_text("scopeId", scope_id, 256)?;
    let normalized_input_hash = normalize_route_text("inputHash", input_hash, 128)?;
    let prompt_version = match normalized_feature.as_str() {
        "reading-route" => READING_ROUTE_PROMPT_VERSION,
        "book-review" => BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        _ => {
            return Err(AiServiceError::InvalidProviderOutput(
                "暂不支持读取该 AI 资产版本详情。".to_string(),
            ))
        }
    };
    let cache_feature = if normalized_feature == "book-review" {
        BOOK_NOTES_SUMMARY_FEATURE
    } else {
        READING_ROUTE_FEATURE
    };
    let Some(cached) = read_ai_output(
        connection,
        cache_feature,
        &normalized_scope_id,
        prompt_version,
        &normalized_input_hash,
    )?
    else {
        return Ok(None);
    };

    let book_id = match normalized_feature.as_str() {
        "reading-route" => route_scope_current_book_id(&normalized_scope_id)
            .or_else(|| {
                cached
                    .output
                    .get("books")
                    .and_then(Value::as_array)
                    .and_then(|items| items.first())
                    .and_then(|item| string_value(item.get("bookId")))
            })
            .unwrap_or_else(|| normalized_scope_id.clone()),
        "book-review" => normalized_scope_id.clone(),
        _ => normalized_scope_id.clone(),
    };

    let mut drafts = HashMap::<String, AiAssetDraft>::new();
    drafts.insert(book_id.clone(), AiAssetDraft::new(book_id.clone()));
    hydrate_ai_asset_book_metadata(connection, &mut drafts)?;
    hydrate_ai_asset_progress(connection, &mut drafts)?;
    hydrate_ai_asset_local_status(connection, &mut drafts)?;
    hydrate_ai_asset_last_read_at(connection, &mut drafts)?;

    let mut draft = drafts
        .remove(&book_id)
        .unwrap_or_else(|| AiAssetDraft::new(book_id.clone()));
    draft.updated_at = Some(cached.updated_at.clone());
    draft.cached_reading_stage =
        reading_stage_value(cached.output.get("readingStage")).map(|item| item.stage);
    draft.refresh_reason = match normalized_feature.as_str() {
        "reading-route" => None,
        "book-review" if draft.is_finished => Some("completed".to_string()),
        _ => None,
    };

    let stage = draft
        .progress
        .map(|progress| reading_stage_signal(progress, draft.is_finished));
    let refresh_reason = ai_asset_refresh_reason(&draft, stage.as_ref());
    let reading_stage = reading_stage_value(cached.output.get("readingStage")).or(stage.clone());
    let title = match normalized_feature.as_str() {
        "reading-route" => route_ref_title(&normalized_scope_id, &cached.output),
        "book-review" => Some(book_review_ref_title(draft.title.as_deref())),
        _ => None,
    };
    let basis_notice = string_value(cached.output.get("basisNotice")).unwrap_or_else(|| {
        if normalized_feature == "book-review" {
            "基于本地笔记生成，不代表整本书全文内容。".to_string()
        } else {
            "基于本地缓存生成，不代表远端计划。".to_string()
        }
    });
    let source_stats = cached
        .output
        .get("sourceStats")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let previous_version = read_previous_ai_asset_version_ref(
        connection,
        &normalized_feature,
        &normalized_scope_id,
        &normalized_input_hash,
    )?;

    let (reading_route, book_summary) = if normalized_feature == "reading-route" {
        let route =
            serde_json::from_value::<ReadingRoute>(cached.output.clone()).map_err(|_| {
                AiServiceError::InvalidProviderOutput("本地 AI 阅读指南缓存无法解析。".to_string())
            })?;
        (Some(sanitize_cached_reading_route(route)), None)
    } else {
        let summary =
            serde_json::from_value::<BookAiSummary>(cached.output.clone()).map_err(|_| {
                AiServiceError::InvalidProviderOutput("本地 AI 复盘缓存无法解析。".to_string())
            })?;
        (None, Some(summary))
    };

    Ok(Some(AiAssetVersionDetail {
        feature: normalized_feature,
        scope_id: normalized_scope_id,
        input_hash: normalized_input_hash,
        prompt_version: cached.prompt_version,
        generated_at: string_value(cached.output.get("generatedAt"))
            .unwrap_or_else(|| cached.created_at.clone()),
        updated_at: cached.updated_at,
        source: "cache".to_string(),
        title,
        provider_model: cached.provider_model,
        reading_stage: reading_stage.as_ref().map(|item| item.stage.clone()),
        reading_stage_label: reading_stage.as_ref().map(|item| item.label.clone()),
        progress: draft.progress,
        refresh_reason,
        basis_notice,
        source_stats,
        reading_route,
        book_summary,
        previous_version,
    }))
}

fn read_previous_ai_asset_version_ref(
    connection: &rusqlite::Connection,
    feature: &str,
    scope_id: &str,
    input_hash: &str,
) -> Result<Option<AssetVersionRef>, AiServiceError> {
    let prompt_version = match feature {
        "reading-route" => READING_ROUTE_PROMPT_VERSION,
        "book-review" => BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        _ => return Ok(None),
    };
    let cache_feature = if feature == "book-review" {
        BOOK_NOTES_SUMMARY_FEATURE
    } else {
        READING_ROUTE_FEATURE
    };
    let current_updated_at = connection
        .query_row(
            "
            SELECT updated_at
            FROM ai_outputs
            WHERE feature = ?1
                AND scope_id = ?2
                AND prompt_version = ?3
                AND input_hash = ?4
            ORDER BY updated_at DESC
            LIMIT 1
            ",
            params![cache_feature, scope_id, prompt_version, input_hash],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(AiServiceError::storage)?;

    let Some(current_updated_at) = current_updated_at else {
        return Ok(None);
    };

    let mut statement = connection
        .prepare(
            "
            SELECT
                outputs.scope_id,
                outputs.input_hash,
                outputs.prompt_version,
                outputs.output_json,
                outputs.provider_model,
                outputs.created_at,
                outputs.updated_at
            FROM ai_outputs AS outputs
            WHERE outputs.feature = ?1
                AND outputs.prompt_version = ?2
                AND outputs.scope_id = ?3
                AND outputs.updated_at < ?4
            ORDER BY outputs.updated_at DESC
            LIMIT 1
            ",
        )
        .map_err(AiServiceError::storage)?;
    let previous = statement
        .query_row(
            params![cache_feature, prompt_version, scope_id, current_updated_at],
            |row| {
                let output_json: String = row.get(3)?;
                let output = serde_json::from_str::<Value>(&output_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        3,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;

                Ok(AssetVersionRef {
                    feature: feature.to_string(),
                    scope_id: row.get(0)?,
                    input_hash: row.get(1)?,
                    prompt_version: row.get(2)?,
                    generated_at: string_value(output.get("generatedAt"))
                        .unwrap_or_else(|| row.get::<_, String>(5).unwrap_or_default()),
                    updated_at: row.get(6)?,
                    source: "cache".to_string(),
                    title: match feature {
                        "reading-route" => route_ref_title(scope_id, &output),
                        "book-review" => Some(book_review_ref_title(None)),
                        _ => None,
                    },
                    provider_model: row.get(4)?,
                })
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;

    Ok(previous)
}

fn read_ai_asset_version_history(
    connection: &rusqlite::Connection,
    feature: &str,
    scope_id: &str,
) -> Result<Vec<AiAssetVersionSummary>, AiServiceError> {
    let normalized_feature = normalize_route_text("feature", feature, 64)?;
    let normalized_scope_id = normalize_route_text("scopeId", scope_id, 256)?;
    let prompt_version = match normalized_feature.as_str() {
        "reading-route" => READING_ROUTE_PROMPT_VERSION,
        "book-review" => BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        _ => {
            return Err(AiServiceError::InvalidProviderOutput(
                "暂不支持读取该 AI 资产历史版本。".to_string(),
            ))
        }
    };
    let cache_feature = if normalized_feature == "book-review" {
        BOOK_NOTES_SUMMARY_FEATURE
    } else {
        READING_ROUTE_FEATURE
    };
    let mut statement = connection
        .prepare(
            "
            SELECT
                feature,
                scope_id,
                prompt_version,
                input_hash,
                output_json,
                provider_model,
                created_at,
                updated_at
            FROM ai_outputs
            WHERE feature = ?1
                AND scope_id = ?2
                AND prompt_version = ?3
            ORDER BY updated_at DESC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map(
            params![cache_feature, normalized_scope_id, prompt_version],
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
                    source_count: None,
                    provider_model: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                })
            },
        )
        .map_err(AiServiceError::storage)?;
    let cached_versions = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)?;

    if cached_versions.len() <= 1 {
        return Ok(Vec::new());
    }

    let latest_input_hash = cached_versions
        .first()
        .map(|item| item.input_hash.clone())
        .unwrap_or_default();

    let mut histories = Vec::with_capacity(cached_versions.len().saturating_sub(1));
    for (index, cached) in cached_versions.iter().enumerate().skip(1) {
        let previous_version = cached_versions.get(index + 1);
        histories.push(ai_asset_version_summary_from_cached(
            connection,
            &normalized_feature,
            &normalized_scope_id,
            cached.clone(),
            &latest_input_hash,
            previous_version,
        )?);
    }

    Ok(histories)
}

fn ai_asset_version_summary_from_cached(
    connection: &rusqlite::Connection,
    feature: &str,
    scope_id: &str,
    cached: AiCachedOutputRecord,
    latest_input_hash: &str,
    previous_cached: Option<&AiCachedOutputRecord>,
) -> Result<AiAssetVersionSummary, AiServiceError> {
    let book_id = match feature {
        "reading-route" => route_scope_current_book_id(scope_id)
            .or_else(|| {
                cached
                    .output
                    .get("books")
                    .and_then(Value::as_array)
                    .and_then(|items| items.first())
                    .and_then(|item| string_value(item.get("bookId")))
            })
            .unwrap_or_else(|| scope_id.to_string()),
        "book-review" => scope_id.to_string(),
        _ => scope_id.to_string(),
    };

    let mut drafts = HashMap::<String, AiAssetDraft>::new();
    drafts.insert(book_id.clone(), AiAssetDraft::new(book_id.clone()));
    hydrate_ai_asset_book_metadata(connection, &mut drafts)?;
    hydrate_ai_asset_progress(connection, &mut drafts)?;
    hydrate_ai_asset_local_status(connection, &mut drafts)?;
    hydrate_ai_asset_last_read_at(connection, &mut drafts)?;

    let mut draft = drafts
        .remove(&book_id)
        .unwrap_or_else(|| AiAssetDraft::new(book_id.clone()));
    draft.updated_at = Some(cached.updated_at.clone());
    draft.cached_reading_stage =
        reading_stage_value(cached.output.get("readingStage")).map(|item| item.stage);
    draft.refresh_reason = match feature {
        "book-review" if draft.is_finished => Some("completed".to_string()),
        _ => None,
    };

    let stage = draft
        .progress
        .map(|progress| reading_stage_signal(progress, draft.is_finished));
    let reading_stage = reading_stage_value(cached.output.get("readingStage")).or(stage.clone());
    let previous_version = previous_cached.map(|previous| AssetVersionRef {
        feature: feature.to_string(),
        scope_id: scope_id.to_string(),
        input_hash: previous.input_hash.clone(),
        prompt_version: previous.prompt_version.clone(),
        generated_at: string_value(previous.output.get("generatedAt"))
            .unwrap_or_else(|| previous.created_at.clone()),
        updated_at: previous.updated_at.clone(),
        source: "cache".to_string(),
        title: match feature {
            "reading-route" => route_ref_title(scope_id, &previous.output),
            "book-review" => Some(book_review_version_title(&draft.title)),
            _ => None,
        },
        provider_model: previous.provider_model.clone(),
    });
    let title = match feature {
        "reading-route" => route_ref_title(scope_id, &cached.output),
        "book-review" => Some(book_review_version_title(&draft.title)),
        _ => None,
    };

    Ok(AiAssetVersionSummary {
        feature: feature.to_string(),
        scope_id: scope_id.to_string(),
        input_hash: cached.input_hash.clone(),
        prompt_version: cached.prompt_version,
        generated_at: string_value(cached.output.get("generatedAt"))
            .unwrap_or_else(|| cached.created_at.clone()),
        updated_at: cached.updated_at,
        source: "cache".to_string(),
        title,
        provider_model: cached.provider_model,
        reading_stage: reading_stage.as_ref().map(|item| item.stage.clone()),
        reading_stage_label: reading_stage.as_ref().map(|item| item.label.clone()),
        progress: draft.progress,
        refresh_reason: ai_asset_refresh_reason(&draft, stage.as_ref()),
        is_current: cached.input_hash == latest_input_hash,
        previous_version,
    })
}

fn read_ai_review_feedback(
    connection: &rusqlite::Connection,
    feature: &str,
    scope_id: &str,
    input_hash: &str,
) -> Result<AiReviewFeedbackState, AiServiceError> {
    let identity = normalize_ai_feedback_identity(feature, scope_id, input_hash)?;
    let mut statement = connection
        .prepare(
            "
            SELECT item_kind, item_id, status, note, updated_at
            FROM ai_feedback_records
            WHERE feature = ?1
                AND scope_id = ?2
                AND input_hash = ?3
            ORDER BY item_kind ASC, item_id ASC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map(params![identity.0, identity.1, identity.2], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                AiFeedbackExportRecord {
                    status: row.get(2)?,
                    note: row.get(3)?,
                    updated_at: row.get(4)?,
                },
            ))
        })
        .map_err(AiServiceError::storage)?;

    let mut feedback = AiReviewFeedbackState::default();
    for row in rows {
        let (item_kind, item_id, record) = row.map_err(AiServiceError::storage)?;
        match item_kind.as_str() {
            "actionItem" => {
                feedback.action_items.insert(item_id, record);
            }
            "reflectionQuestion" => {
                feedback.reflection_questions.insert(item_id, record);
            }
            _ => {}
        }
    }

    Ok(feedback)
}

fn save_ai_review_feedback(
    connection: &mut rusqlite::Connection,
    feature: &str,
    scope_id: &str,
    input_hash: &str,
    feedback: AiReviewFeedbackState,
) -> Result<AiReviewFeedbackState, AiServiceError> {
    let (feature, scope_id, input_hash) =
        normalize_ai_feedback_identity(feature, scope_id, input_hash)?;
    let drafts = normalize_ai_review_feedback(feedback)?;
    let transaction = connection.transaction().map_err(AiServiceError::storage)?;

    transaction
        .execute(
            "
            DELETE FROM ai_feedback_records
            WHERE feature = ?1
                AND scope_id = ?2
                AND input_hash = ?3
            ",
            params![&feature, &scope_id, &input_hash],
        )
        .map_err(AiServiceError::storage)?;

    for draft in drafts {
        let created_at = draft.updated_at.as_deref().unwrap_or("0");
        transaction
            .execute(
                "
                INSERT INTO ai_feedback_records (
                    feature,
                    scope_id,
                    input_hash,
                    item_kind,
                    item_id,
                    status,
                    note,
                    created_at,
                    updated_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                ",
                params![
                    &feature,
                    &scope_id,
                    &input_hash,
                    &draft.item_kind,
                    &draft.item_id,
                    &draft.status,
                    &draft.note,
                    created_at,
                    draft.updated_at.as_deref().unwrap_or(created_at)
                ],
            )
            .map_err(AiServiceError::storage)?;
    }

    transaction.commit().map_err(AiServiceError::storage)?;
    read_ai_review_feedback(connection, &feature, &scope_id, &input_hash)
}

fn normalize_ai_review_feedback(
    feedback: AiReviewFeedbackState,
) -> Result<Vec<AiFeedbackRecordDraft>, AiServiceError> {
    let mut drafts = Vec::new();
    append_ai_feedback_drafts(&mut drafts, "actionItem", feedback.action_items)?;
    append_ai_feedback_drafts(
        &mut drafts,
        "reflectionQuestion",
        feedback.reflection_questions,
    )?;

    Ok(drafts)
}

fn append_ai_feedback_drafts(
    drafts: &mut Vec<AiFeedbackRecordDraft>,
    item_kind: &str,
    feedback_by_item_id: HashMap<String, AiFeedbackExportRecord>,
) -> Result<(), AiServiceError> {
    for (item_id, record) in feedback_by_item_id {
        let item_id = normalize_ai_feedback_text("itemId", &item_id, 700)?;
        let status = normalize_ai_feedback_status(&record.status)?;
        let note = record
            .note
            .as_deref()
            .map(|note| normalize_ai_feedback_note(note))
            .filter(|note| !note.is_empty());

        if status == "todo" && note.is_none() {
            continue;
        }

        drafts.push(AiFeedbackRecordDraft {
            item_kind: item_kind.to_string(),
            item_id,
            status,
            note,
            updated_at: Some(normalize_ai_feedback_text(
                "updatedAt",
                &record.updated_at,
                80,
            )?),
        });
    }

    Ok(())
}

fn normalize_ai_feedback_identity(
    feature: &str,
    scope_id: &str,
    input_hash: &str,
) -> Result<(String, String, String), AiServiceError> {
    let feature = normalize_ai_feedback_text("feature", feature, 64)?;
    if feature != "book-review" && feature != "reading-route" {
        return Err(AiServiceError::InvalidCacheKey(
            "暂不支持保存该 AI 资产类型的反馈记录。".to_string(),
        ));
    }

    Ok((
        feature,
        normalize_ai_feedback_text("scopeId", scope_id, 256)?,
        normalize_ai_feedback_text("inputHash", input_hash, 128)?,
    ))
}

fn normalize_ai_feedback_text(
    field_name: &str,
    value: &str,
    max_len: usize,
) -> Result<String, AiServiceError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AiServiceError::InvalidCacheKey(format!(
            "AI 反馈字段 {field_name} 不能为空。"
        )));
    }

    if trimmed.chars().count() > max_len {
        return Err(AiServiceError::InvalidCacheKey(format!(
            "AI 反馈字段 {field_name} 过长。"
        )));
    }

    Ok(trimmed.to_string())
}

fn normalize_ai_feedback_status(status: &str) -> Result<String, AiServiceError> {
    match status {
        "todo" | "completed" | "skipped" | "notApplicable" => Ok(status.to_string()),
        _ => Err(AiServiceError::InvalidProviderOutput(
            "AI 反馈状态不支持。".to_string(),
        )),
    }
}

fn normalize_ai_feedback_note(note: &str) -> String {
    let mut normalized = note
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .lines()
        .map(|line| line.trim().split_whitespace().collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>()
        .join("\n");

    while normalized.contains("\n\n\n") {
        normalized = normalized.replace("\n\n\n", "\n\n");
    }

    normalized.trim().chars().take(500).collect()
}

fn book_review_target_failure(
    target: ExternalExportTarget,
    code: &str,
    message: &str,
    detail: Option<String>,
) -> ExportTargetResult {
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
            code: code.to_string(),
            message: message.to_string(),
            detail,
        }),
    }
}

fn merge_ai_review_feedback(
    mut stored: AiReviewFeedbackExport,
    override_feedback: AiReviewFeedbackExport,
) -> AiReviewFeedbackExport {
    stored.action_items.extend(override_feedback.action_items);
    stored
        .reflection_questions
        .extend(override_feedback.reflection_questions);
    stored
}

fn read_ai_asset_route_refs(
    connection: &rusqlite::Connection,
) -> Result<Vec<AiAssetRouteRef>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                outputs.scope_id,
                outputs.input_hash,
                outputs.prompt_version,
                outputs.output_json,
                outputs.provider_model,
                outputs.created_at,
                outputs.updated_at
            FROM ai_outputs AS outputs
            INNER JOIN (
                SELECT scope_id, MAX(updated_at) AS updated_at
                FROM ai_outputs
                WHERE feature = ?1 AND prompt_version = ?2
                GROUP BY scope_id
            ) AS latest
                ON latest.scope_id = outputs.scope_id
                AND latest.updated_at = outputs.updated_at
            WHERE outputs.feature = ?1 AND outputs.prompt_version = ?2
            ORDER BY outputs.updated_at DESC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map(
            params![READING_ROUTE_FEATURE, READING_ROUTE_PROMPT_VERSION],
            |row| {
                let output_json: String = row.get(3)?;
                let output = serde_json::from_str::<Value>(&output_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        3,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                let scope_id: String = row.get(0)?;
                let title = route_ref_title(&scope_id, &output);
                let book_ids = route_ref_book_ids(&scope_id, &output);

                Ok(AiAssetRouteRef {
                    version: AssetVersionRef {
                        feature: READING_ROUTE_FEATURE.to_string(),
                        scope_id,
                        input_hash: row.get(1)?,
                        prompt_version: row.get(2)?,
                        generated_at: string_value(output.get("generatedAt"))
                            .unwrap_or_else(|| row.get::<_, String>(5).unwrap_or_default()),
                        updated_at: row.get(6)?,
                        source: "cache".to_string(),
                        title,
                        provider_model: row.get(4)?,
                    },
                    book_ids,
                })
            },
        )
        .map_err(AiServiceError::storage)?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)
}

fn read_ai_asset_book_review_ref(
    connection: &rusqlite::Connection,
    book_id: &str,
) -> Result<Option<AssetVersionRef>, AiServiceError> {
    let book_title = connection
        .query_row(
            "SELECT title FROM notebook_books WHERE book_id = ?1",
            [book_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    let ref_title = book_review_ref_title(book_title.as_deref());

    read_latest_ai_output(
        connection,
        BOOK_NOTES_SUMMARY_FEATURE,
        book_id,
        BOOK_NOTES_SUMMARY_PROMPT_VERSION,
    )
    .map(|cached| {
        cached.map(|item| AssetVersionRef {
            feature: "book-review".to_string(),
            scope_id: item.scope_id,
            input_hash: item.input_hash,
            prompt_version: item.prompt_version,
            generated_at: string_value(item.output.get("generatedAt"))
                .unwrap_or_else(|| item.created_at.clone()),
            updated_at: item.updated_at,
            source: "cache".to_string(),
            title: Some(ref_title.clone()),
            provider_model: item.provider_model,
        })
    })
}

fn book_review_ref_title(book_title: Option<&str>) -> String {
    let title = book_title.map(str::trim).filter(|value| !value.is_empty());
    if let Some(title) = title {
        format!("《{}》书籍复盘", title)
    } else {
        "当前书籍复盘".to_string()
    }
}

fn book_review_version_title(book_title: &Option<String>) -> String {
    book_review_ref_title(book_title.as_deref())
}

fn route_ref_title(scope_id: &str, output: &Value) -> Option<String> {
    let overview = string_value(output.get("routeOverview"));
    let books = output.get("books").and_then(Value::as_array);
    let title = if scope_id.contains(":candidates:") {
        let titles = books
            .into_iter()
            .flatten()
            .filter_map(|book| string_value(book.get("title")))
            .take(3)
            .collect::<Vec<_>>();
        (!titles.is_empty()).then(|| titles.join(" → "))
    } else {
        books
            .and_then(|items| items.first())
            .and_then(|book| string_value(book.get("title")))
            .map(|title| format!("{title} 阅读指南"))
    };

    title.or(overview)
}

fn route_ref_book_ids(scope_id: &str, output: &Value) -> HashSet<String> {
    let mut book_ids = HashSet::new();
    if let Some(book_id) = route_scope_current_book_id(scope_id) {
        book_ids.insert(book_id);
    }
    if let Some(books) = output.get("books").and_then(Value::as_array) {
        for book in books {
            if let Some(book_id) = string_value(book.get("bookId")) {
                book_ids.insert(book_id);
            }
        }
    }

    book_ids
}

fn route_scope_current_book_id(scope_id: &str) -> Option<String> {
    let rest = scope_id.strip_prefix("book:")?;
    let book_id = rest.split(":candidates:").next()?.trim();
    (!book_id.is_empty()).then(|| book_id.to_string())
}

fn read_book_summary_export_items(
    connection: &rusqlite::Connection,
    book_ids: Option<&[String]>,
) -> Result<Vec<BookSummaryExportItem>, AiServiceError> {
    let allowed_book_ids = book_ids.map(|ids| ids.iter().cloned().collect::<HashSet<_>>());
    let mut statement = connection
        .prepare(
            "
            SELECT
                outputs.scope_id,
                outputs.prompt_version,
                outputs.input_hash,
                outputs.output_json,
                outputs.provider_model,
                outputs.updated_at,
                books.title,
                books.author
            FROM ai_outputs AS outputs
            INNER JOIN (
                SELECT scope_id, MAX(updated_at) AS updated_at
                FROM ai_outputs
                WHERE feature = ?1 AND prompt_version = ?2
                GROUP BY scope_id
            ) AS latest
                ON latest.scope_id = outputs.scope_id
                AND latest.updated_at = outputs.updated_at
            LEFT JOIN notebook_books AS books
                ON books.book_id = outputs.scope_id
            WHERE outputs.feature = ?1 AND outputs.prompt_version = ?2
            ORDER BY outputs.updated_at DESC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map(
            params![
                BOOK_NOTES_SUMMARY_FEATURE,
                BOOK_NOTES_SUMMARY_PROMPT_VERSION
            ],
            |row| {
                let book_id: String = row.get(0)?;
                let output_json: String = row.get(3)?;
                let summary =
                    serde_json::from_str::<BookAiSummary>(&output_json).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            3,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
                let title: Option<String> = row.get(6)?;

                Ok(BookSummaryExportItem {
                    book_id: book_id.clone(),
                    title: title.unwrap_or_else(|| book_id.clone()),
                    author: row.get(7)?,
                    prompt_version: row.get(1)?,
                    input_hash: row.get(2)?,
                    provider_model: row.get(4)?,
                    cached_updated_at: row.get(5)?,
                    summary,
                })
            },
        )
        .map_err(AiServiceError::storage)?;
    let mut items = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)?;

    if let Some(allowed) = allowed_book_ids {
        items.retain(|item| allowed.contains(&item.book_id));
    }

    Ok(items)
}

pub(crate) fn upsert_ai_output(
    connection: &rusqlite::Connection,
    draft: &AiOutputUpsert,
    updated_at: &str,
) -> Result<(), AiServiceError> {
    let output_json = serde_json::to_string(&draft.output).map_err(AiServiceError::storage)?;
    connection
        .execute(
            "
            INSERT INTO ai_outputs (
                feature,
                scope_id,
                prompt_version,
                input_hash,
                output_json,
                source_count,
                provider_model,
                created_at,
                updated_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
            ON CONFLICT(feature, scope_id, prompt_version, input_hash) DO UPDATE SET
                output_json = excluded.output_json,
                source_count = excluded.source_count,
                provider_model = excluded.provider_model,
                updated_at = excluded.updated_at
            ",
            params![
                &draft.feature,
                &draft.scope_id,
                &draft.prompt_version,
                &draft.input_hash,
                output_json,
                draft.source_count,
                &draft.provider_model,
                updated_at
            ],
        )
        .map_err(AiServiceError::storage)?;

    Ok(())
}

fn read_reading_assistant_preferences(
    connection: &rusqlite::Connection,
) -> Result<ReadingAssistantPreferences, AiServiceError> {
    let value_json = connection
        .query_row(
            "SELECT value_json FROM ai_assistant_preferences WHERE key = ?1",
            [READING_ASSISTANT_PREFERENCES_KEY],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(AiServiceError::storage)?;

    match value_json {
        Some(value) => serde_json::from_str::<ReadingAssistantPreferences>(&value)
            .map_err(AiServiceError::storage),
        None => Ok(ReadingAssistantPreferences::default()),
    }
}

fn read_reading_assistant_thread_summaries(
    connection: &rusqlite::Connection,
) -> Result<Vec<ReadingAssistantThreadSummary>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                threads.id,
                threads.scope,
                threads.entity_id,
                threads.title,
                threads.updated_at,
                threads.created_at,
                COUNT(messages.id) AS message_count
            FROM ai_assistant_threads AS threads
            LEFT JOIN ai_assistant_messages AS messages
                ON messages.thread_id = threads.id
            GROUP BY
                threads.id,
                threads.scope,
                threads.entity_id,
                threads.title,
                threads.updated_at,
                threads.created_at
            ORDER BY CAST(threads.updated_at AS INTEGER) DESC, threads.id DESC
            LIMIT 50
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, i64>(6)?,
            ))
        })
        .map_err(AiServiceError::storage)?;

    rows.map(|row| {
        let (id, scope_text, entity_id, title, updated_at, created_at, message_count) =
            row.map_err(AiServiceError::storage)?;
        Ok(ReadingAssistantThreadSummary {
            id,
            scope: assistant_scope_from_str(&scope_text)?,
            entity_id,
            title,
            updated_at,
            created_at,
            message_count: message_count.max(0) as usize,
        })
    })
    .collect()
}

fn read_reading_assistant_thread_detail(
    connection: &rusqlite::Connection,
    thread_id: &str,
) -> Result<Option<ReadingAssistantThreadDetail>, AiServiceError> {
    let thread = connection
        .query_row(
            "
            SELECT id, scope, entity_id, title, context_summary_json, created_at, updated_at
            FROM ai_assistant_threads
            WHERE id = ?1
            ",
            [thread_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                ))
            },
        )
        .optional()
        .map_err(AiServiceError::storage)?;

    let Some((id, scope_text, entity_id, title, context_json, created_at, updated_at)) = thread
    else {
        return Ok(None);
    };

    let messages = read_reading_assistant_messages(connection, &id)?;
    Ok(Some(ReadingAssistantThreadDetail {
        id,
        scope: assistant_scope_from_str(&scope_text)?,
        entity_id,
        title,
        context_summary: parse_json_value_or_empty_object(&context_json),
        created_at,
        updated_at,
        messages,
    }))
}

fn read_reading_assistant_messages(
    connection: &rusqlite::Connection,
    thread_id: &str,
) -> Result<Vec<ReadingAssistantMessage>, AiServiceError> {
    let mut statement = connection
        .prepare(
            "
            SELECT
                id,
                role,
                content,
                status,
                used_context_json,
                output_json,
                prompt_version,
                input_hash,
                provider_model,
                error_code,
                error_message,
                created_at
            FROM ai_assistant_messages
            WHERE thread_id = ?1
            ORDER BY CAST(created_at AS INTEGER) ASC, rowid ASC
            ",
        )
        .map_err(AiServiceError::storage)?;
    let rows = statement
        .query_map([thread_id], |row| {
            let used_context_json: String = row.get(4)?;
            let output_json: Option<String> = row.get(5)?;
            Ok(ReadingAssistantMessage {
                id: row.get(0)?,
                role: row.get(1)?,
                content: row.get(2)?,
                status: row.get(3)?,
                used_context: parse_used_context_list(&used_context_json),
                output: parse_reading_assistant_message_output(output_json.as_deref()),
                prompt_version: row.get(6)?,
                input_hash: row.get(7)?,
                provider_model: row.get(8)?,
                error_code: row.get(9)?,
                error_message: row.get(10)?,
                created_at: row.get(11)?,
            })
        })
        .map_err(AiServiceError::storage)?;

    let mut messages = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(AiServiceError::storage)?;
    for message in &mut messages {
        if let Some(output) = &mut message.output {
            if !output.recommended_books.is_empty() {
                output.recommended_books = filter_existing_reading_assistant_recommended_books(
                    connection,
                    std::mem::take(&mut output.recommended_books),
                )?;
            }
        }
    }

    Ok(messages)
}

fn upsert_reading_assistant_thread(
    connection: &rusqlite::Connection,
    thread_id: &str,
    scope: &AssistantContextScope,
    entity_id: Option<&str>,
    title: &str,
    context_summary: &Value,
    updated_at: &str,
) -> Result<(), AiServiceError> {
    let context_summary_json =
        serde_json::to_string(context_summary).map_err(AiServiceError::storage)?;
    connection
        .execute(
            "
            INSERT INTO ai_assistant_threads (
                id, scope, entity_id, title, context_summary_json, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
            ON CONFLICT(id) DO UPDATE SET
                context_summary_json = excluded.context_summary_json,
                updated_at = excluded.updated_at
            ",
            params![
                thread_id,
                assistant_scope_as_str(scope),
                entity_id,
                title,
                context_summary_json,
                updated_at
            ],
        )
        .map_err(AiServiceError::storage)?;

    Ok(())
}

fn touch_reading_assistant_thread(
    connection: &rusqlite::Connection,
    thread_id: &str,
    updated_at: &str,
) -> Result<(), AiServiceError> {
    connection
        .execute(
            "UPDATE ai_assistant_threads SET updated_at = ?2 WHERE id = ?1",
            params![thread_id, updated_at],
        )
        .map_err(AiServiceError::storage)?;

    Ok(())
}

fn replace_reading_assistant_thread_tail(
    connection: &mut rusqlite::Connection,
    thread_id: &str,
    target_message_id: &str,
    replacement_message_id: &str,
    scope: &AssistantContextScope,
    entity_id: Option<&str>,
    content: &str,
    created_at: &str,
) -> Result<(), AiServiceError> {
    let transaction = connection.transaction().map_err(AiServiceError::storage)?;
    let target = transaction
        .query_row(
            "
            SELECT rowid, role
            FROM ai_assistant_messages
            WHERE id = ?1 AND thread_id = ?2
            ",
            params![target_message_id, thread_id],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(AiServiceError::storage)?;
    let Some((target_rowid, role)) = target else {
        return Err(AiServiceError::InvalidProviderOutput(
            "要重新生成的用户消息不存在。".to_string(),
        ));
    };
    if role != "user" {
        return Err(AiServiceError::InvalidProviderOutput(
            "只能编辑最后一条用户消息并重新生成。".to_string(),
        ));
    }

    let later_user_count: i64 = transaction
        .query_row(
            "
            SELECT COUNT(*)
            FROM ai_assistant_messages
            WHERE thread_id = ?1 AND role = 'user' AND rowid > ?2
            ",
            params![thread_id, target_rowid],
            |row| row.get(0),
        )
        .map_err(AiServiceError::storage)?;
    if later_user_count > 0 {
        return Err(AiServiceError::InvalidProviderOutput(
            "只能编辑最后一条用户消息并重新生成。".to_string(),
        ));
    }

    transaction
        .execute(
            "
            DELETE FROM ai_assistant_messages
            WHERE thread_id = ?1 AND rowid >= ?2
            ",
            params![thread_id, target_rowid],
        )
        .map_err(AiServiceError::storage)?;

    let context_summary_json =
        serde_json::to_string(&json!({})).map_err(AiServiceError::storage)?;
    transaction
        .execute(
            "
            INSERT INTO ai_assistant_threads (
                id, scope, entity_id, title, context_summary_json, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
            ON CONFLICT(id) DO UPDATE SET
                scope = excluded.scope,
                entity_id = excluded.entity_id,
                title = excluded.title,
                context_summary_json = excluded.context_summary_json,
                updated_at = excluded.updated_at
            ",
            params![
                thread_id,
                assistant_scope_as_str(scope),
                entity_id,
                reading_assistant_thread_title(content),
                context_summary_json,
                created_at
            ],
        )
        .map_err(AiServiceError::storage)?;
    insert_reading_assistant_message(
        &transaction,
        &ReadingAssistantMessageDraft {
            id: replacement_message_id.to_string(),
            thread_id: thread_id.to_string(),
            role: "user".to_string(),
            content: content.to_string(),
            status: "answered".to_string(),
            used_context: Vec::new(),
            output: None,
            prompt_version: None,
            input_hash: None,
            provider_model: None,
            error_code: None,
            error_message: None,
            created_at: created_at.to_string(),
        },
    )?;
    transaction.commit().map_err(AiServiceError::storage)?;

    Ok(())
}

fn update_reading_assistant_message_input_hash(
    connection: &rusqlite::Connection,
    message_id: &str,
    input_hash: &str,
) -> Result<(), AiServiceError> {
    let updated = connection
        .execute(
            "
            UPDATE ai_assistant_messages
            SET input_hash = ?2
            WHERE id = ?1
            ",
            params![message_id, input_hash],
        )
        .map_err(AiServiceError::storage)?;
    if updated == 0 {
        return Err(AiServiceError::InvalidProviderOutput(
            "重新生成的用户消息已不存在。".to_string(),
        ));
    }

    Ok(())
}

fn insert_reading_assistant_message(
    connection: &rusqlite::Connection,
    draft: &ReadingAssistantMessageDraft,
) -> Result<(), AiServiceError> {
    let used_context_json =
        serde_json::to_string(&draft.used_context).map_err(AiServiceError::storage)?;
    let output_json = draft
        .output
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(AiServiceError::storage)?;
    connection
        .execute(
            "
            INSERT INTO ai_assistant_messages (
                id,
                thread_id,
                role,
                content,
                status,
                used_context_json,
                output_json,
                prompt_version,
                input_hash,
                provider_model,
                error_code,
                error_message,
                created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            ",
            params![
                &draft.id,
                &draft.thread_id,
                &draft.role,
                &draft.content,
                &draft.status,
                used_context_json,
                output_json,
                &draft.prompt_version,
                &draft.input_hash,
                &draft.provider_model,
                &draft.error_code,
                &draft.error_message,
                &draft.created_at
            ],
        )
        .map_err(AiServiceError::storage)?;

    Ok(())
}

fn assistant_scope_from_str(value: &str) -> Result<AssistantContextScope, AiServiceError> {
    match value {
        "global" => Ok(AssistantContextScope::Global),
        "bookDetail" => Ok(AssistantContextScope::BookDetail),
        "bookNotes" => Ok(AssistantContextScope::BookNotes),
        "readingStats" => Ok(AssistantContextScope::ReadingStats),
        "candidateShelf" => Ok(AssistantContextScope::CandidateShelf),
        "aiAsset" => Ok(AssistantContextScope::AiAsset),
        "localReaderSelection" => Ok(AssistantContextScope::LocalReaderSelection),
        _ => Err(AiServiceError::InvalidProviderOutput(
            "本地 AI 阅读助手对话来源无法识别。".to_string(),
        )),
    }
}

fn parse_used_context_list(value: &str) -> Vec<ReadingAssistantUsedContext> {
    serde_json::from_str::<Vec<ReadingAssistantUsedContext>>(value).unwrap_or_default()
}

fn parse_reading_assistant_message_output(
    value: Option<&str>,
) -> Option<ReadingAssistantMessageOutput> {
    let value = value?.trim();
    if value.is_empty() {
        return None;
    }

    serde_json::from_str::<ReadingAssistantMessageOutput>(value)
        .ok()
        .map(|mut output| {
            output.suggestions = output
                .suggestions
                .into_iter()
                .filter_map(|item| normalize_reading_assistant_suggestion(&item))
                .take(MAX_READING_ASSISTANT_SUGGESTIONS)
                .collect();
            output
        })
}

fn parse_json_value_or_empty_object(value: &str) -> Value {
    serde_json::from_str::<Value>(value).unwrap_or_else(|_| json!({}))
}

fn reading_assistant_stream_cancel_requests() -> &'static Mutex<HashSet<String>> {
    READING_ASSISTANT_STREAM_CANCEL_REQUESTS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn take_reading_assistant_stream_cancel_request(stream_id: &str) -> bool {
    reading_assistant_stream_cancel_requests()
        .lock()
        .map(|mut requests| requests.remove(stream_id))
        .unwrap_or(false)
}

fn normalize_reading_assistant_id(field_name: &str, value: &str) -> Result<String, AiServiceError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AiServiceError::InvalidProviderOutput(format!(
            "{field_name}不能为空。"
        )));
    }

    Ok(trimmed.chars().take(120).collect())
}

fn generate_reading_assistant_id(prefix: &str, seed: &Value) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos().to_string())
        .unwrap_or_else(|_| current_unix_seconds());
    let hash = stable_hash_json(&json!({
        "prefix": prefix,
        "seed": seed,
        "nanos": nanos
    }))
    .unwrap_or_else(|_| nanos);

    format!("{prefix}_{hash}")
}

fn current_unix_seconds() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};

    use rusqlite::Connection;
    use serde::Deserialize;
    use serde_json::{json, Value};

    use crate::{
        db::initialize_schema,
        mappers::discovery::DiscoveryBookRecord,
        mappers::notes::{BookNotesRecord, HighlightRecord, ThoughtRecord},
        mappers::stats::{
            map_reading_stats_response, ReadingCategoryRecord, ReadingRankItemRecord,
            ReadingStatsRecord, ReadingTimeBucketRecord,
        },
        services::retrieval::{
            NoteRetrievalMode, NoteRetrievalResult, RetrievalDiagnostic, RetrievalHit,
        },
    };

    use super::{
        add_reading_assistant_raw_note_context, book_decision_json_schema,
        book_notes_summary_json_schema, build_book_decision_input, build_chat_completion_payload,
        build_chat_completion_payload_without_response_format, build_chat_completion_probe_payload,
        build_chat_completion_stream_payload,
        build_chat_completion_stream_payload_without_response_format,
        build_local_reader_selection_question_input, build_reading_assistant_book_catalog_output,
        build_reading_assistant_book_review_action, build_reading_assistant_category_books_output,
        build_reading_assistant_context, build_reading_assistant_payload,
        build_reading_assistant_stats_aggregate_output, build_reading_route_input,
        build_reading_stats_review_input, build_summary_input, cached_book_decision_response,
        cached_reading_route_response, cached_reading_stats_review_response,
        chat_completion_stream_delta_from_frame, chat_completions_url,
        default_json_object_response_format, default_provider_settings,
        enforce_reading_assistant_book_review_routing, extract_chat_completion_json,
        filter_existing_reading_assistant_recommended_books, humanize_review_text,
        infer_reading_assistant_intent, insert_reading_assistant_message, is_empty_reading_stats,
        is_unsupported_json_schema_response, local_reader_selection_question_json_schema,
        local_reader_selection_question_system_prompt, models_url, normalize_book_decision_output,
        normalize_local_reader_selection_answer_output, normalize_provider_settings,
        normalize_reading_assistant_output, normalize_reading_route_output,
        normalize_reading_stats_review_output, normalize_summary_output, parse_provider_model_list,
        provider_capability_probe_json_schema, provider_network_http_status,
        provider_network_user_message, read_ai_asset_detail, read_ai_asset_summaries,
        read_ai_asset_version_detail, read_ai_asset_version_history, read_ai_output,
        read_ai_review_feedback, read_assistant_local_book_index,
        read_assistant_raw_book_notes_context, read_book_summary_export_items,
        read_book_summary_list, read_latest_ai_output, read_local_book_notes,
        read_preferred_book_notes_summary_output, read_provider_settings,
        read_reading_assistant_messages, read_reading_assistant_preferences,
        reading_assistant_category_books_analysis_unavailable_answer,
        reading_assistant_category_books_answer, reading_assistant_intent_supports_streaming,
        reading_assistant_json_schema, reading_assistant_retrieved_book_notes_context,
        reading_assistant_stats_aggregate_answer, reading_assistant_system_prompt,
        reading_assistant_weread_search_answer, reading_assistant_weread_search_result,
        reading_route_json_schema, reading_route_update_context, reading_stage_signal,
        reading_stats_review_json_schema, recommend_response_format_policy,
        replace_reading_assistant_thread_tail, require_ai_credential_for_uncached_summary,
        resolve_book_summary_update_context, resolve_reading_assistant_search_keyword,
        resolve_reading_persona, response_format_attempts_for_policy, save_ai_review_feedback,
        select_balanced_raw_note_items, select_summary_candidates,
        serialize_book_summary_export_index, should_retry_json_format_attempt, stable_hash_json,
        streamed_json_string_field_prefix, update_reading_assistant_message_input_hash,
        upsert_ai_output, upsert_reading_assistant_thread, AiCachedOutputRecord,
        AiFeedbackExportRecord, AiOutputUpsert, AiProviderCapabilityStatus, AiResponseFormatKind,
        AiResponseFormatPolicy, AiReviewFeedbackExport, AiReviewFeedbackState, AiService,
        AiServiceError, AssistantContextScope, BookAiSummarySource, BookAiSummarySourceStats,
        BookAiSummaryUpdateContext, BookDecision, BookDecisionActiveCategoryInput,
        BookDecisionCandidateInput, BookDecisionRecentReadingContextInput, BookDecisionSourceStats,
        BookDecisionTopCandidate, BookSummaryExportItem, BookSummaryUpdateContext,
        LocalReaderSelectionBookInput, LocalReaderSelectionContextInput, LocalReaderSelectionInput,
        LocalReaderSelectionQuestionInput, ReadingAssistantActionOutput,
        ReadingAssistantBookReviewActionOutput, ReadingAssistantCategoryBooksOutput,
        ReadingAssistantContextBuildRequest, ReadingAssistantContextBundle,
        ReadingAssistantContextOption, ReadingAssistantDiagnostic, ReadingAssistantGeneratedOutput,
        ReadingAssistantIntent, ReadingAssistantMessageDraft, ReadingAssistantMessageOutput,
        ReadingAssistantPreferences, ReadingAssistantRecommendedBook, ReadingAssistantUsedContext,
        ReadingPersonaPatch, ReadingRouteBookInput, ReadingRouteRequest, ReadingRouteSourceStats,
        ReadingRouteUpdateContext, ReadingRouteUpdateContextData, ReadingStageSignal,
        ReadingStatsAiReviewSourceStats, SourceItemInput, SummaryNoteCandidate,
        BOOK_DECISION_PROMPT_VERSION, BOOK_NOTES_SUMMARY_FEATURE,
        BOOK_NOTES_SUMMARY_FULL_PROMPT_VERSION, BOOK_NOTES_SUMMARY_PROMPT_VERSION,
        LOCAL_READER_SELECTION_QA_PROMPT_VERSION, MAX_LOCAL_READER_ANSWER_CHARS,
        MAX_LOCAL_READER_CONTEXT_TEXT_CHARS, MAX_LOCAL_READER_LIST_ITEM_CHARS,
        READING_ROUTE_FEATURE, READING_ROUTE_PROMPT_VERSION, READING_STATS_REVIEW_FEATURE,
        READING_STATS_REVIEW_PROMPT_VERSION,
    };

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ReadingPersonaFixtureCase {
        id: String,
        stats: ReadingPersonaFixtureStats,
        expected: ReadingPersonaFixtureExpected,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ReadingPersonaFixtureStats {
        mode: String,
        base_time: i64,
        read_days: Option<i64>,
        total_read_time_seconds: Option<i64>,
        day_average_read_time_seconds: Option<i64>,
        compare: Option<f64>,
        #[serde(default)]
        buckets: Vec<ReadingPersonaFixtureBucket>,
        #[serde(default)]
        longest_items: Vec<ReadingPersonaFixtureItem>,
        #[serde(default)]
        categories: Vec<ReadingPersonaFixtureCategory>,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ReadingPersonaFixtureBucket {
        start_time: i64,
        read_time_seconds: i64,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ReadingPersonaFixtureItem {
        id: String,
        title: String,
        author: Option<String>,
        #[serde(rename = "type")]
        item_type: String,
        read_time_seconds: i64,
        #[serde(default)]
        tags: Vec<String>,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ReadingPersonaFixtureCategory {
        category_id: Option<String>,
        title: String,
        parent_title: Option<String>,
        reading_time_seconds: Option<i64>,
        reading_count: Option<i64>,
        value: Option<f64>,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ReadingPersonaFixtureExpected {
        status: String,
        code: Option<String>,
        label: Option<String>,
        display_title: Option<String>,
        palette_group: Option<String>,
        accent_tone: Option<String>,
        dimension_keys: Vec<String>,
        confidence: Option<f64>,
        evidence_count: usize,
    }

    fn load_reading_persona_fixture_cases() -> Vec<ReadingPersonaFixtureCase> {
        serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/reading-persona.fixtures.json"
        )))
        .expect("reading persona fixtures should be valid JSON")
    }

    fn test_reading_assistant_message(
        id: &str,
        thread_id: &str,
        role: &str,
        content: &str,
        created_at: &str,
    ) -> ReadingAssistantMessageDraft {
        ReadingAssistantMessageDraft {
            id: id.to_string(),
            thread_id: thread_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            status: "answered".to_string(),
            used_context: Vec::new(),
            output: None,
            prompt_version: None,
            input_hash: None,
            provider_model: None,
            error_code: None,
            error_message: None,
            created_at: created_at.to_string(),
        }
    }

    fn reading_stats_record_from_fixture(stats: &ReadingPersonaFixtureStats) -> ReadingStatsRecord {
        ReadingStatsRecord {
            mode: stats.mode.clone(),
            base_time: stats.base_time,
            read_days: stats.read_days,
            total_read_time_seconds: stats.total_read_time_seconds,
            day_average_read_time_seconds: stats.day_average_read_time_seconds,
            compare: stats.compare,
            buckets: stats
                .buckets
                .iter()
                .map(|bucket| ReadingTimeBucketRecord {
                    start_time: bucket.start_time,
                    read_time_seconds: bucket.read_time_seconds,
                })
                .collect(),
            longest_items: stats
                .longest_items
                .iter()
                .map(|item| ReadingRankItemRecord {
                    id: item.id.clone(),
                    title: item.title.clone(),
                    author: item.author.clone(),
                    cover: None,
                    item_type: item.item_type.clone(),
                    read_time_seconds: item.read_time_seconds,
                    record_reading_time_seconds: None,
                    tags: item.tags.clone(),
                })
                .collect(),
            categories: stats
                .categories
                .iter()
                .map(|category| ReadingCategoryRecord {
                    category_id: category.category_id.clone(),
                    title: category.title.clone(),
                    parent_category_id: None,
                    parent_title: category.parent_title.clone(),
                    value: category.value,
                    reading_time_seconds: category.reading_time_seconds,
                    reading_count: category.reading_count,
                    category_type: None,
                })
                .collect(),
            raw: serde_json::Value::Null,
        }
    }

    #[test]
    fn reading_stage_signal_keeps_closing_and_completion_boundaries_stable() {
        let cases = [
            (69, false, "deepening", "深入推进", Some("stage_changed")),
            (70, false, "closing", "收束整理", Some("stage_changed")),
            (95, false, "closing", "收束整理", Some("stage_changed")),
            (99, false, "closing", "收束整理", Some("stage_changed")),
            (100, false, "completed", "完成归档", Some("completed")),
            (69, true, "completed", "完成归档", Some("completed")),
        ];

        for (progress, is_finished, stage, label, refresh_reason) in cases {
            let signal = reading_stage_signal(progress, is_finished);

            assert_eq!(signal.progress_percent, progress);
            assert_eq!(signal.stage, stage);
            assert_eq!(signal.label, label);
            assert_eq!(signal.refresh_reason.as_deref(), refresh_reason);
        }
    }

    #[test]
    fn validate_ai_credential_rejects_empty_key() {
        let result = AiService::validate_credential_input("   ", None, None, None, None);

        assert!(!result.is_valid);
        assert_eq!(result.message, Some("AI API Key 不能为空。".to_string()));
    }

    #[test]
    fn validate_ai_credential_rejects_invalid_provider_url() {
        let result = AiService::validate_credential_input(
            "sk-1234567890abcdef",
            Some("api.example.com"),
            Some("gpt-4o-mini"),
            None,
            None,
        );

        assert!(!result.is_valid);
        assert_eq!(
            result.message,
            Some("AI Base URL 必须以 http:// 或 https:// 开头。".to_string())
        );
    }

    #[test]
    fn provider_settings_trim_trailing_slashes() {
        let settings = normalize_provider_settings(
            Some(" https://api.example.com/v1/ "),
            Some("gpt-4o-mini"),
            Some("deepseek"),
            Some(AiResponseFormatPolicy::NoResponseFormatFirst),
        )
        .expect("provider settings should normalize");

        assert_eq!(settings.base_url, "https://api.example.com/v1");
        assert_eq!(settings.model, "gpt-4o-mini");
        assert_eq!(settings.preset_id, "deepseek");
        assert_eq!(
            settings.response_format_policy,
            AiResponseFormatPolicy::NoResponseFormatFirst
        );
    }

    #[test]
    fn provider_settings_read_legacy_record_with_safe_defaults() {
        let bytes = serde_json::to_vec(&json!({
            "baseUrl": "https://api.example.com/v1",
            "model": "gpt-4o-mini"
        }))
        .expect("legacy provider settings should serialize");

        let settings = read_provider_settings(Some(bytes));

        assert_eq!(settings.base_url, "https://api.example.com/v1");
        assert_eq!(settings.model, "gpt-4o-mini");
        assert_eq!(settings.preset_id, "custom");
        assert_eq!(
            settings.response_format_policy,
            AiResponseFormatPolicy::Auto
        );
    }

    #[test]
    fn default_provider_settings_use_openai_json_schema_preset() {
        let settings = default_provider_settings();

        assert_eq!(settings.base_url, "https://api.openai.com/v1");
        assert_eq!(settings.model, "gpt-4o-mini");
        assert_eq!(settings.preset_id, "openai");
        assert_eq!(
            settings.response_format_policy,
            AiResponseFormatPolicy::JsonSchemaFirst
        );
    }

    #[test]
    fn reading_route_prompt_requires_concrete_single_book_prescription() {
        let prompt = super::reading_route_system_prompt();

        assert_eq!(READING_ROUTE_PROMPT_VERSION, "reading-route-v2.1");
        assert!(prompt.contains("单本书阅读指南"));
        assert!(prompt.contains("下一段先读哪里"));
        assert!(prompt.contains("带着什么问题读"));
        assert!(prompt.contains("读完交付什么"));
        assert!(prompt.contains("不写“建立习惯、沉淀模板、长期投入、可复用方法论”等空泛话术"));
        assert!(prompt.contains("suggestedOutput 必须包含数量或格式和验收标准"));
        assert!(prompt.contains("nextActions 是 2-5 条可执行下一步"));
        assert!(prompt.contains("readingStage"));
        assert!(prompt.contains("currentBookStage"));
        assert!(prompt.contains("进度阶段"));
        assert!(prompt.contains("章节只能作为辅助依据"));
        assert!(prompt.contains("缺少章节"));
        assert!(prompt.contains("不得生成逐章任务清单"));
        assert!(prompt.contains("不得承诺实时章节追踪"));
    }

    #[test]
    fn book_notes_summary_prompt_separates_actions_questions_and_feedback_outcome() {
        let prompt = super::book_notes_summary_system_prompt();

        assert!(prompt.contains("actionItems 是 0-3 条下一步行动"));
        assert!(prompt.contains("必须是可执行任务，不是观点复述或复盘问题"));
        assert!(prompt.contains("reflectionQuestions"));
        assert!(prompt.contains("必须是问句"));
        assert!(prompt.contains("不要在 actionItems 和 reflectionQuestions 中输出语义重复的条目"));
        assert!(prompt.contains("只能基于 updateContext 中的用户明确反馈"));
        assert!(prompt.contains("没有真实反馈时必须返回 null"));
        assert!(prompt.contains("不得评价用户执行力、完成率、坚持程度或表现"));
    }

    #[test]
    fn ai_review_feedback_round_trips_action_and_reflection_records() {
        let mut connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let mut feedback = AiReviewFeedbackState::default();
        feedback.action_items.insert(
            "0:写一页复盘".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("第一段\r\n\r\n第二段".to_string()),
                updated_at: "2024-01-01T00:00:00.000Z".to_string(),
            },
        );
        feedback.action_items.insert(
            "1:空记录".to_string(),
            AiFeedbackExportRecord {
                status: "todo".to_string(),
                note: None,
                updated_at: "2024-01-02T00:00:00.000Z".to_string(),
            },
        );
        feedback.reflection_questions.insert(
            "0:你如何定义成功？".to_string(),
            AiFeedbackExportRecord {
                status: "skipped".to_string(),
                note: Some("暂时不答".to_string()),
                updated_at: "2024-01-03T00:00:00.000Z".to_string(),
            },
        );

        let saved = save_ai_review_feedback(
            &mut connection,
            "book-review",
            "book_1",
            "summary_hash",
            feedback,
        )
        .expect("feedback should save");
        let loaded = read_ai_review_feedback(&connection, "book-review", "book_1", "summary_hash")
            .expect("feedback should load");

        assert_eq!(saved, loaded);
        assert_eq!(loaded.action_items.len(), 1);
        assert_eq!(
            loaded.action_items["0:写一页复盘"].note.as_deref(),
            Some("第一段\n\n第二段")
        );
        assert_eq!(loaded.reflection_questions.len(), 1);
        assert_eq!(
            loaded.reflection_questions["0:你如何定义成功？"].status,
            "skipped"
        );
    }

    #[test]
    fn ai_review_feedback_save_replaces_current_scope_state() {
        let mut connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let mut initial = AiReviewFeedbackState::default();
        initial.action_items.insert(
            "0:旧行动".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: None,
                updated_at: "2024-01-01T00:00:00.000Z".to_string(),
            },
        );
        save_ai_review_feedback(
            &mut connection,
            "book-review",
            "book_1",
            "summary_hash",
            initial,
        )
        .expect("initial feedback should save");

        let mut next = AiReviewFeedbackState::default();
        next.reflection_questions.insert(
            "0:新问题".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("已回答".to_string()),
                updated_at: "2024-01-02T00:00:00.000Z".to_string(),
            },
        );
        save_ai_review_feedback(
            &mut connection,
            "book-review",
            "book_1",
            "summary_hash",
            next,
        )
        .expect("replacement feedback should save");

        let loaded = read_ai_review_feedback(&connection, "book-review", "book_1", "summary_hash")
            .expect("feedback should load");

        assert!(loaded.action_items.is_empty());
        assert_eq!(loaded.reflection_questions.len(), 1);
    }

    #[test]
    fn reading_route_input_includes_stage_and_chapter_fallback_policy() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, ?2, NULL, NULL, NULL, '{}', '100')
                ",
                rusqlite::params!["book_deep_work", 55],
            )
            .expect("progress should save");

        let input = build_reading_route_input(
            &connection,
            ReadingRouteRequest {
                book: ReadingRouteBookInput {
                    book_id: "book_deep_work".to_string(),
                    title: "深度工作".to_string(),
                    author: Some("卡尔".to_string()),
                    category: Some("效率".to_string()),
                    local_status: Some("reading".to_string()),
                    progress_percent: None,
                    is_finished: None,
                },
                candidates: Vec::new(),
            },
            None,
        )
        .expect("reading route input should build");

        assert_eq!(input.payload["promptVersion"], json!("reading-route-v2.1"));
        assert_eq!(
            input.payload["currentBookStage"]["stage"],
            json!("deepening")
        );
        assert_eq!(
            input.payload["currentBookStage"]["label"],
            json!("深入推进")
        );
        assert_eq!(
            input.payload["currentBookStage"]["progressPercent"],
            json!(55)
        );
        assert_eq!(
            input.payload["chapterPolicy"]["fallback"],
            json!("章节缺失或目录未缓存时，必须回退到阅读进度、最近笔记、本地状态和已有复盘摘要。")
        );
        assert_eq!(
            input.payload["books"][0]["readingStage"]["stage"],
            json!("deepening")
        );
        assert_eq!(
            input.payload["books"][0]["chapterSignals"]["hasCachedChapters"],
            json!(false)
        );
    }

    #[test]
    fn reading_route_input_includes_update_context_action_feedback() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let request = ReadingRouteRequest {
            book: ReadingRouteBookInput {
                book_id: "book_deep_work".to_string(),
                title: "深度工作".to_string(),
                author: Some("卡尔".to_string()),
                category: Some("效率".to_string()),
                local_status: Some("reading".to_string()),
                progress_percent: Some(55),
                is_finished: Some(false),
            },
            candidates: Vec::new(),
        };
        let without_context = build_reading_route_input(&connection, request.clone(), None)
            .expect("reading route input should build");
        let mut action_items = HashMap::new();
        action_items.insert(
            "0:今天安排45分钟读完第2章".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("已整理成一页笔记".to_string()),
                updated_at: "2026-05-23T00:00:00Z".to_string(),
            },
        );
        let update_context = ReadingRouteUpdateContextData {
            source_input_hash: "route-hash-v1".to_string(),
            feedback: AiReviewFeedbackExport {
                action_items,
                reflection_questions: HashMap::new(),
            },
        };
        let with_context = build_reading_route_input(&connection, request, Some(&update_context))
            .expect("reading route input with update context should build");

        let without_hash = stable_hash_json(&without_context.payload).expect("hash should build");
        let with_hash = stable_hash_json(&with_context.payload).expect("hash should build");

        assert_ne!(without_hash, with_hash);
        assert_eq!(
            with_context.payload["updateContext"]["sourceInputHash"],
            json!("route-hash-v1")
        );
        assert_eq!(
            with_context.payload["updateContext"]["actionFeedback"][0]["status"],
            json!("completed")
        );
        assert_eq!(
            with_context.payload["updateContext"]["actionFeedback"][0]["note"],
            json!("已整理成一页笔记")
        );
        assert!(with_context.payload["basis"]
            .as_str()
            .expect("basis should be a string")
            .contains("上一版阅读指南行动反馈"));
    }

    #[test]
    fn reading_route_update_context_requires_regenerate_matching_route_scope() {
        let mut connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let mut feedback = AiReviewFeedbackState::default();
        feedback.action_items.insert(
            "0:今天安排45分钟读完第2章".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("已整理成一页笔记".to_string()),
                updated_at: "2026-05-23T00:00:00Z".to_string(),
            },
        );
        save_ai_review_feedback(
            &mut connection,
            "reading-route",
            "book:book_deep_work",
            "route-hash-v1",
            feedback,
        )
        .expect("feedback should save");

        let matching_update = ReadingRouteUpdateContext {
            feature: "reading-route".to_string(),
            scope_id: "book:book_deep_work".to_string(),
            input_hash: "route-hash-v1".to_string(),
        };

        assert!(reading_route_update_context(
            &connection,
            "book:book_deep_work",
            Some(matching_update.clone()),
            false,
        )
        .expect("update context should resolve")
        .is_none());
        assert!(reading_route_update_context(
            &connection,
            "book:other",
            Some(matching_update.clone()),
            true,
        )
        .expect("update context should resolve")
        .is_none());
        assert!(reading_route_update_context(
            &connection,
            "book:book_deep_work",
            Some(ReadingRouteUpdateContext {
                feature: "book-review".to_string(),
                ..matching_update.clone()
            }),
            true,
        )
        .expect("update context should resolve")
        .is_none());
        assert!(reading_route_update_context(
            &connection,
            "book:book_deep_work",
            Some(ReadingRouteUpdateContext {
                input_hash: "route-hash-empty".to_string(),
                ..matching_update.clone()
            }),
            true,
        )
        .expect("empty feedback should resolve")
        .is_none());

        let mut reflection_only = AiReviewFeedbackState::default();
        reflection_only.reflection_questions.insert(
            "0:这一段如何复盘？".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("这里只是历史兼容数据".to_string()),
                updated_at: "2026-05-24T00:00:00Z".to_string(),
            },
        );
        save_ai_review_feedback(
            &mut connection,
            "reading-route",
            "book:book_deep_work",
            "route-hash-reflection-only",
            reflection_only,
        )
        .expect("reflection-only feedback should save");
        assert!(reading_route_update_context(
            &connection,
            "book:book_deep_work",
            Some(ReadingRouteUpdateContext {
                input_hash: "route-hash-reflection-only".to_string(),
                ..matching_update.clone()
            }),
            true,
        )
        .expect("reflection-only feedback should resolve")
        .is_none());

        let context = reading_route_update_context(
            &connection,
            "book:book_deep_work",
            Some(matching_update),
            true,
        )
        .expect("update context should resolve")
        .expect("matching route update should include feedback");

        assert_eq!(context.source_input_hash, "route-hash-v1");
        assert_eq!(
            context.feedback.action_items["0:今天安排45分钟读完第2章"]
                .note
                .as_deref(),
            Some("已整理成一页笔记")
        );
    }

    #[test]
    fn book_decision_input_uses_only_local_candidates_and_structured_signals() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        insert_book_decision_fixture(&connection);

        let candidates = vec![
            BookDecisionCandidateInput {
                book_id: "candidate_moon".to_string(),
                title: "月亮与六便士".to_string(),
                author: Some("毛姆".to_string()),
                category: Some("文学".to_string()),
                life_status: "want".to_string(),
                organize_status: "none".to_string(),
            },
            BookDecisionCandidateInput {
                book_id: "candidate_focus".to_string(),
                title: "专注力".to_string(),
                author: Some("作者".to_string()),
                category: Some("效率".to_string()),
                life_status: "reading".to_string(),
                organize_status: "to_organize".to_string(),
            },
        ];
        let context = BookDecisionRecentReadingContextInput {
            finished_titles: vec!["深度工作".to_string()],
            active_categories: vec![BookDecisionActiveCategoryInput {
                name: "文学".to_string(),
                minutes: 90,
            }],
            average_daily_minutes: 35,
        };
        let input = build_book_decision_input(
            &connection,
            candidates.clone(),
            Some("推进长期书".to_string()),
            vec![
                "recent".to_string(),
                "habits".to_string(),
                "finished".to_string(),
                "recent".to_string(),
            ],
            Some(60),
            context.clone(),
        )
        .expect("decision input should build");
        let payload_text = input.payload.to_string();

        assert_eq!(input.source_stats.candidate_count, 2);
        assert_eq!(input.source_stats.summary_count, 1);
        assert_eq!(input.source_stats.local_status_count, 2);
        assert_eq!(
            input.payload["referenceFactors"],
            json!(["finished", "habits", "recent"])
        );
        assert_eq!(input.payload["recentReadingWindowDays"], json!(60));
        assert_eq!(
            input.payload["recentReadingContext"]["averageDailyMinutes"],
            json!(35)
        );
        assert_eq!(input.payload["candidates"][0]["lifeStatus"], json!("want"));
        assert_eq!(
            input.payload["candidates"][1]["organizeStatus"],
            json!("to_organize")
        );
        assert!(payload_text.contains("月亮与六便士"));
        assert!(payload_text.contains("复盘概览"));
        assert!(payload_text.contains("推进长期书"));
        assert!(payload_text.contains("深度工作"));
        assert!(!payload_text.contains("shelf_entries"));
        assert!(!payload_text.contains("raw_json"));
        assert!(!payload_text.contains("sk-"));
        assert!(!payload_text.contains("app.db"));
        assert!(!payload_text.contains("原始划线正文不应进入选书决策"));

        let reordered = build_book_decision_input(
            &connection,
            candidates.clone(),
            Some("推进长期书".to_string()),
            vec![
                "habits".to_string(),
                "finished".to_string(),
                "recent".to_string(),
            ],
            Some(60),
            context.clone(),
        )
        .expect("reordered factors should build");
        assert_eq!(
            stable_hash_json(&input.payload).expect("input should hash"),
            stable_hash_json(&reordered.payload).expect("reordered input should hash")
        );

        let changed_window = build_book_decision_input(
            &connection,
            candidates.clone(),
            Some("推进长期书".to_string()),
            vec![
                "recent".to_string(),
                "finished".to_string(),
                "habits".to_string(),
            ],
            Some(90),
            context.clone(),
        )
        .expect("changed window should build");
        assert_ne!(
            stable_hash_json(&input.payload).expect("input should hash"),
            stable_hash_json(&changed_window.payload).expect("changed window should hash")
        );

        let changed_context = build_book_decision_input(
            &connection,
            candidates,
            Some("推进长期书".to_string()),
            vec![
                "recent".to_string(),
                "finished".to_string(),
                "habits".to_string(),
            ],
            Some(60),
            BookDecisionRecentReadingContextInput {
                average_daily_minutes: 50,
                ..context
            },
        )
        .expect("changed context should build");
        assert_ne!(
            stable_hash_json(&input.payload).expect("input should hash"),
            stable_hash_json(&changed_context.payload).expect("changed context should hash")
        );
    }

    #[test]
    fn book_decision_input_rejects_unknown_factors_windows_and_states() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let context = BookDecisionRecentReadingContextInput {
            finished_titles: Vec::new(),
            active_categories: Vec::new(),
            average_daily_minutes: 0,
        };
        let candidate = BookDecisionCandidateInput {
            book_id: "candidate".to_string(),
            title: "候选书".to_string(),
            author: None,
            category: None,
            life_status: "want".to_string(),
            organize_status: "none".to_string(),
        };

        assert!(build_book_decision_input(
            &connection,
            vec![candidate.clone()],
            None,
            vec!["unknown".to_string()],
            Some(60),
            context.clone(),
        )
        .is_err());
        assert!(build_book_decision_input(
            &connection,
            vec![candidate.clone()],
            None,
            vec!["recent".to_string()],
            Some(45),
            context.clone(),
        )
        .is_err());
        assert!(build_book_decision_input(
            &connection,
            vec![BookDecisionCandidateInput {
                life_status: "toRead".to_string(),
                ..candidate.clone()
            }],
            None,
            Vec::new(),
            None,
            context.clone(),
        )
        .is_err());
        assert!(build_book_decision_input(
            &connection,
            vec![BookDecisionCandidateInput {
                organize_status: "reviewing".to_string(),
                ..candidate
            }],
            None,
            Vec::new(),
            None,
            context,
        )
        .is_err());
    }

    #[test]
    fn cached_book_decision_response_uses_cached_hash_for_stale_fallback() {
        let decision = BookDecision {
            decision_overview: "先读候选书。".to_string(),
            top_candidates: vec![BookDecisionTopCandidate {
                book_id: "candidate".to_string(),
                title: "候选书".to_string(),
                author: None,
                rank: 1,
                why_now: "当前最匹配。".to_string(),
                tradeoff: "暂缓其他书。".to_string(),
                estimated_effort: "30 分钟".to_string(),
                prerequisite_action: "打开详情。".to_string(),
                review_trigger: "读完后复盘。".to_string(),
                basis: "来自本地候选。".to_string(),
            }],
            deferred_candidates: Vec::new(),
            next_actions: vec!["打开详情。".to_string()],
            source_stats: BookDecisionSourceStats {
                candidate_count: 1,
                summary_count: 0,
                stats_signal_count: 0,
                local_status_count: 1,
            },
            reference_factors: Some(vec!["finished".to_string()]),
            recent_reading_window_days: Some(30),
            generated_at: "100".to_string(),
            prompt_version: BOOK_DECISION_PROMPT_VERSION.to_string(),
            response_format: None,
            basis_notice: "基于本地候选。".to_string(),
        };
        let cached = AiCachedOutputRecord {
            feature: "book-decision".to_string(),
            scope_id: "candidates:fixture".to_string(),
            prompt_version: BOOK_DECISION_PROMPT_VERSION.to_string(),
            input_hash: "cached-input-hash".to_string(),
            output: serde_json::to_value(decision).expect("decision should serialize"),
            source_count: Some(1),
            provider_model: Some("fixture-model".to_string()),
            created_at: "100".to_string(),
            updated_at: "120".to_string(),
        };

        let strict = cached_book_decision_response(
            "candidates:fixture",
            "current-input-hash",
            cached.clone(),
            None,
        )
        .expect("strict cache response should build");
        assert_eq!(strict.source, BookAiSummarySource::Cache);
        assert_eq!(strict.input_hash, "current-input-hash");
        assert_eq!(
            strict.decision.reference_factors,
            Some(vec!["finished".to_string()])
        );
        assert_eq!(strict.decision.recent_reading_window_days, Some(30));

        let stale = cached_book_decision_response(
            "candidates:fixture",
            "current-input-hash",
            cached,
            Some("AI 请求失败".to_string()),
        )
        .expect("stale cache response should build");
        assert_eq!(stale.source, BookAiSummarySource::StaleCache);
        assert_eq!(stale.input_hash, "cached-input-hash");
        assert_eq!(
            stale.decision.reference_factors,
            Some(vec!["finished".to_string()])
        );
        assert_eq!(stale.decision.recent_reading_window_days, Some(30));
        assert_eq!(stale.error_message.as_deref(), Some("AI 请求失败"));
    }

    #[test]
    fn book_decision_deserializes_legacy_cache_without_request_metadata() {
        let decision = serde_json::from_value::<BookDecision>(json!({
            "decisionOverview": "旧缓存决策。",
            "topCandidates": [],
            "deferredCandidates": [],
            "nextActions": [],
            "sourceStats": {
                "candidateCount": 1,
                "summaryCount": 0,
                "statsSignalCount": 0,
                "localStatusCount": 1
            },
            "generatedAt": "100",
            "promptVersion": BOOK_DECISION_PROMPT_VERSION,
            "responseFormat": null,
            "basisNotice": "旧缓存。"
        }))
        .expect("legacy book decision cache should deserialize");

        assert_eq!(decision.reference_factors, None);
        assert_eq!(decision.recent_reading_window_days, None);
    }

    #[test]
    fn local_reader_selection_question_input_uses_only_selection_payload() {
        let input =
            build_local_reader_selection_question_input(LocalReaderSelectionQuestionInput {
                source_item: SourceItemInput {
                    source: "local".to_string(),
                    source_id: "local_fnv1a64_sensitive_file_hash".to_string(),
                },
                book: LocalReaderSelectionBookInput {
                    title: "本地图书".to_string(),
                    author: Some("作者".to_string()),
                },
                selection: LocalReaderSelectionInput {
                    text: "这是一段用户手动选择的文本。".to_string(),
                    start_offset: 12,
                    end_offset: 28,
                    context: None,
                },
                question: "这段话如何理解？".to_string(),
            })
            .expect("local reader selection question input should build");
        let payload_text = input.payload.to_string();

        assert_eq!(
            input.payload["promptVersion"],
            json!(LOCAL_READER_SELECTION_QA_PROMPT_VERSION)
        );
        assert_eq!(input.payload["source"], json!("local"));
        assert_eq!(
            input.payload["selection"]["text"],
            json!("这是一段用户手动选择的文本。")
        );
        assert_eq!(input.payload["question"], json!("这段话如何理解？"));
        assert_eq!(
            input.scope_id,
            "local:local_fnv1a64_sensitive_file_hash:12-28"
        );
        assert!(!payload_text.contains("local_fnv1a64_sensitive_file_hash"));
        assert!(!payload_text.contains("storagePath"));
        assert!(!payload_text.contains("fileHash"));
        assert!(!payload_text.contains("app.db"));
        assert!(!payload_text.contains("sk-"));
        assert!(!payload_text.contains("wx_session"));
        assert!(!payload_text.contains("整本书正文不应进入选区提问"));
    }

    #[test]
    fn local_reader_selection_question_input_includes_bounded_context() {
        let input =
            build_local_reader_selection_question_input(LocalReaderSelectionQuestionInput {
                source_item: SourceItemInput {
                    source: "local".to_string(),
                    source_id: "local_book".to_string(),
                },
                book: LocalReaderSelectionBookInput {
                    title: "本地图书".to_string(),
                    author: None,
                },
                selection: LocalReaderSelectionInput {
                    text: "柴静".to_string(),
                    start_offset: 20,
                    end_offset: 22,
                    context: Some(LocalReaderSelectionContextInput {
                        before_text: Some(format!(
                            "敏感路径 C:/Books/private.txt {}",
                            "前".repeat(MAX_LOCAL_READER_CONTEXT_TEXT_CHARS + 20)
                        )),
                        after_text: Some(format!(
                            "{} wx_session",
                            "后".repeat(MAX_LOCAL_READER_CONTEXT_TEXT_CHARS + 20)
                        )),
                    }),
                },
                question: "这里的她是谁？".to_string(),
            })
            .expect("local reader selection question input should include context");
        let payload_text = input.payload.to_string();

        assert_eq!(input.payload["selection"]["text"], json!("柴静"));
        assert_eq!(
            input.payload["selection"]["context"]["beforeText"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            MAX_LOCAL_READER_CONTEXT_TEXT_CHARS
        );
        assert_eq!(
            input.payload["selection"]["context"]["afterText"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            MAX_LOCAL_READER_CONTEXT_TEXT_CHARS
        );
        assert!(!payload_text.contains("C:/Books/private.txt"));
        assert!(!payload_text.contains("wx_session"));
    }

    #[test]
    fn local_reader_selection_question_rejects_invalid_source_or_range() {
        let weread_result =
            build_local_reader_selection_question_input(LocalReaderSelectionQuestionInput {
                source_item: SourceItemInput {
                    source: "weread".to_string(),
                    source_id: "book_1".to_string(),
                },
                book: LocalReaderSelectionBookInput {
                    title: "微信书".to_string(),
                    author: None,
                },
                selection: LocalReaderSelectionInput {
                    text: "选区".to_string(),
                    start_offset: 0,
                    end_offset: 2,
                    context: None,
                },
                question: "问题".to_string(),
            });
        assert!(weread_result.is_err());

        let invalid_range =
            build_local_reader_selection_question_input(LocalReaderSelectionQuestionInput {
                source_item: SourceItemInput {
                    source: "local".to_string(),
                    source_id: "local_book".to_string(),
                },
                book: LocalReaderSelectionBookInput {
                    title: "本地图书".to_string(),
                    author: None,
                },
                selection: LocalReaderSelectionInput {
                    text: "选区".to_string(),
                    start_offset: 10,
                    end_offset: 10,
                    context: None,
                },
                question: "问题".to_string(),
            });
        assert!(invalid_range.is_err());
    }

    #[test]
    fn normalize_local_reader_selection_answer_limits_follow_ups() {
        let answer = normalize_local_reader_selection_answer_output(
            json!({
                "answer": "仅凭选中文本看，这段话强调阅读器应该围绕正文保持克制。",
                "keyPoints": ["围绕正文", "不读取整本书"],
                "followUpQuestions": ["还能选择哪段？", "作者前文如何铺垫？", "后文是否转折？", "多余问题"]
            }),
            "100".to_string(),
            LOCAL_READER_SELECTION_QA_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("selection answer should normalize");

        assert_eq!(answer.key_points.len(), 2);
        assert_eq!(
            answer.follow_up_questions,
            vec![
                "还能选择哪段？".to_string(),
                "作者前文如何铺垫？".to_string(),
                "后文是否转折？".to_string(),
            ]
        );
        assert_eq!(
            answer.response_format,
            Some(AiResponseFormatKind::JsonSchema)
        );
        assert!(answer.basis_notice.contains("选中文本"));
    }

    #[test]
    fn normalize_local_reader_selection_answer_limits_long_items() {
        let long_answer = "a".repeat(MAX_LOCAL_READER_ANSWER_CHARS + 20);
        let long_item = "b".repeat(MAX_LOCAL_READER_LIST_ITEM_CHARS + 20);
        let answer = normalize_local_reader_selection_answer_output(
            json!({
                "answer": long_answer,
                "keyPoints": [long_item, long_item, long_item, long_item, long_item, long_item],
                "followUpQuestions": [long_item, long_item, long_item, long_item]
            }),
            "100".to_string(),
            LOCAL_READER_SELECTION_QA_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("selection answer should normalize");

        assert_eq!(
            answer.answer.chars().count(),
            MAX_LOCAL_READER_ANSWER_CHARS + 3
        );
        assert_eq!(answer.key_points.len(), 5);
        assert_eq!(answer.follow_up_questions.len(), 3);
        assert_eq!(
            answer.key_points[0].chars().count(),
            MAX_LOCAL_READER_LIST_ITEM_CHARS + 3
        );
        assert!(answer.key_points[0].ends_with("..."));
        assert!(answer.follow_up_questions[0].ends_with("..."));
    }

    #[test]
    fn local_reader_selection_prompt_and_schema_lock_privacy_boundary() {
        let prompt = local_reader_selection_question_system_prompt();
        let schema = local_reader_selection_question_json_schema();

        assert!(prompt.contains("selection.context.beforeText"));
        assert!(prompt.contains("先直接回答用户问题"));
        assert!(prompt.contains("不假装读过整本书"));
        assert!(prompt.contains("文件 hash"));
        assert!(prompt.contains("微信凭据"));
        assert_eq!(
            schema["required"],
            json!(["answer", "keyPoints", "followUpQuestions"])
        );
    }

    #[test]
    fn reading_assistant_book_detail_context_excludes_sensitive_raw_fields() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES (
                    'book_1', '深度工作', '卡尔', NULL, '效率', '专注工作的介绍',
                    '{\"apiKey\":\"sk-should-not-appear\",\"databasePath\":\"C:/tmp/secret.db\"}',
                    '100'
                )
                ",
                [],
            )
            .expect("book detail should insert");
        connection
            .execute(
                "
                INSERT INTO highlights (
                    bookmark_id, book_id, chapter_uid, chapter_title, mark_text,
                    create_time, range_text, raw_json, updated_at
                ) VALUES (
                    'h1', 'book_1', 1, '第一章', '原始划线正文不应默认进入助手上下文',
                    100, NULL, '{}', '100'
                )
                ",
                [],
            )
            .expect("highlight should insert");
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "book_1".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "summary_hash".to_string(),
                output: json!({
                    "overview": "这本书的本地复盘围绕专注和时间块。",
                    "keyIdeas": ["深度工作需要无干扰时段"],
                    "myFocus": ["安排阅读时段"],
                    "actionItems": ["今天读 30 分钟"],
                    "themeTags": ["专注"],
                    "representativeQuotes": [],
                    "reflectionQuestions": [],
                    "sourceStats": {
                        "highlightCount": 1,
                        "thoughtCount": 0,
                        "bookmarkCount": 0,
                        "chapterCount": 0,
                        "includedHighlightCount": 1,
                        "includedThoughtCount": 0
                    },
                    "generatedAt": "100",
                    "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                    "basisNotice": "基于本地笔记生成，不代表整本书全文内容。"
                }),
                source_count: Some(1),
                provider_model: Some("gpt-4o-mini".to_string()),
            },
            "120",
        )
        .expect("summary output should insert");

        let bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::BookDetail,
                entity_id: Some("book_1".to_string()),
                enabled_context: Vec::new(),
                thread_id: None,
                preferences: ReadingAssistantPreferences::default(),
                intent: ReadingAssistantIntent::General,
                user_message: "测试笔记问题".to_string(),
                category_books_analysis: None,
            },
        )
        .expect("assistant context should build");
        let serialized = bundle.payload.to_string();
        let serialized_used_context =
            serde_json::to_string(&bundle.used_context).expect("used context should serialize");

        assert!(serialized.contains("深度工作"));
        assert!(serialized.contains("这本书的本地复盘"));
        assert!(!serialized.contains("apiKey"));
        assert!(!serialized.contains("databasePath"));
        assert!(!serialized.contains("sk-should-not-appear"));
        assert!(!serialized.contains("原始划线正文不应默认进入助手上下文"));
        assert!(!serialized_used_context.contains("apiKey"));
        assert!(!serialized_used_context.contains("databasePath"));
        assert!(!serialized_used_context.contains("sk-should-not-appear"));
        assert!(!serialized_used_context.contains("C:/tmp/secret.db"));
        assert!(bundle
            .used_context
            .iter()
            .any(|item| { item.context_type == ReadingAssistantContextOption::CurrentBook }));
        assert!(bundle
            .used_context
            .iter()
            .any(|item| { item.context_type == ReadingAssistantContextOption::BookNotesSummary }));

        let mut raw_bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::BookDetail,
                entity_id: Some("book_1".to_string()),
                enabled_context: Vec::new(),
                thread_id: None,
                preferences: ReadingAssistantPreferences {
                    allow_raw_book_notes: true,
                    ..ReadingAssistantPreferences::default()
                },
                intent: ReadingAssistantIntent::General,
                user_message: "找出包含“原始划线正文”的笔记".to_string(),
                category_books_analysis: None,
            },
        )
        .expect("assistant context should build before asynchronous note retrieval");
        assert!(!raw_bundle.payload.to_string().contains("rawBookNotes"));

        let notes = reading_assistant_retrieved_book_notes_context(NoteRetrievalResult {
            mode: NoteRetrievalMode::Hybrid,
            query_text: "原始划线正文".to_string(),
            available_item_count: 1,
            matched_item_count: 1,
            exhaustive_match: false,
            truncated: false,
            has_more: false,
            next_cursor: None,
            diagnostic: RetrievalDiagnostic {
                scope: "book".to_string(),
                strategy: "hybrid".to_string(),
                available_item_count: 1,
                matched_item_count: 1,
                included_item_count: 1,
                matched_count_meaning: "hybridCandidates".to_string(),
                coverage: "sampled".to_string(),
                index_status: Some("ready".to_string()),
                reason: None,
            },
            hits: vec![RetrievalHit {
                document_id: "note:highlight:h1".to_string(),
                source_type: "highlight".to_string(),
                source_id: "h1".to_string(),
                book_id: "book_1".to_string(),
                book_title: Some("测试书籍".to_string()),
                chapter_uid: Some(1),
                chapter_title: Some("第一章".to_string()),
                text: "原始划线正文不应默认进入助手上下文".to_string(),
                created_at: Some(100),
                score: 0.9,
            }],
        })
        .expect("retrieved notes should produce context");
        add_reading_assistant_raw_note_context(&mut raw_bundle, "book_1", notes)
            .expect("retrieved notes should attach to assistant context");
        let raw_serialized = raw_bundle.payload.to_string();

        assert!(raw_serialized.contains("rawBookNotes"));
        assert_eq!(
            raw_bundle.payload["context"]["rawBookNotes"]["selectionStrategy"],
            "dynamicTopK"
        );
        assert_eq!(
            raw_bundle.payload["context"]["rawBookNotes"]["retrievalMode"],
            "hybrid"
        );
        assert_eq!(
            raw_bundle.payload["context"]["rawBookNotes"]["matchedItemCount"],
            1
        );
        assert!(raw_serialized.contains("原始划线正文不应默认进入助手上下文"));
        assert!(!raw_serialized.contains("apiKey"));
        assert!(!raw_serialized.contains("databasePath"));
        assert!(raw_bundle
            .used_context
            .iter()
            .any(|item| { item.context_type == ReadingAssistantContextOption::RawBookNotes }));
    }

    #[test]
    fn reading_assistant_candidate_context_limits_candidates() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        for index in 0..10 {
            connection
                .execute(
                    "
                    INSERT INTO reading_item_states (
                        item_id, item_type, status, title, author, cover, category, note, created_at, updated_at
                    ) VALUES (?1, 'candidate', 'toRead', ?2, '作者', NULL, '分类', NULL, '100', ?3)
                    ",
                    rusqlite::params![
                        format!("candidate_{index}"),
                        format!("候选书 {index}"),
                        format!("{}", 100 + index)
                    ],
                )
                .expect("candidate should insert");
        }

        let bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::CandidateShelf,
                entity_id: None,
                enabled_context: vec![ReadingAssistantContextOption::CandidateBooks],
                thread_id: None,
                preferences: ReadingAssistantPreferences::default(),
                intent: ReadingAssistantIntent::CandidateShelfDecision,
                user_message: "测试候选书问题".to_string(),
                category_books_analysis: None,
            },
        )
        .expect("assistant context should build");
        let candidates = bundle.payload["context"]["candidateBooks"]
            .as_array()
            .expect("candidateBooks should be an array");

        assert_eq!(candidates.len(), 8);
        assert_eq!(
            bundle
                .used_context
                .iter()
                .find(|item| item.context_type == ReadingAssistantContextOption::CandidateBooks)
                .expect("candidate context should be tracked")
                .item_count,
            8
        );
    }

    #[test]
    fn reading_assistant_new_book_recommendation_uses_exclusion_list_without_candidate_pool() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note, created_at, updated_at
                ) VALUES ('candidate_1', 'candidate', 'toRead', '已候选的书', '作者 A', NULL, '文学', NULL, '100', '120')
                ",
                [],
            )
            .expect("candidate should insert");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES ('book_1', 'book', '已读过的书', '作者 B', NULL, '社科', 0, 0, 1, 110, '{}', '130')
                ",
                [],
            )
            .expect("shelf entry should insert");

        let bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::Global,
                entity_id: None,
                enabled_context: Vec::new(),
                thread_id: None,
                preferences: ReadingAssistantPreferences::default(),
                intent: ReadingAssistantIntent::NewBookRecommendation,
                user_message: "测试新书推荐问题".to_string(),
                category_books_analysis: None,
            },
        )
        .expect("assistant context should build");
        let context = &bundle.payload["context"];

        assert!(context.get("candidateBooks").is_none());
        let exclusions = context["bookExclusionList"]
            .as_array()
            .expect("bookExclusionList should be an array");
        assert!(exclusions
            .iter()
            .any(|item| item["title"].as_str() == Some("已候选的书")));
        assert!(exclusions
            .iter()
            .any(|item| item["title"].as_str() == Some("已读过的书")));
        assert!(bundle
            .used_context
            .iter()
            .any(|item| { item.context_type == ReadingAssistantContextOption::BookExclusionList }));
    }

    #[test]
    fn reading_assistant_payload_marks_new_book_recommendation_policy() {
        let bundle = ReadingAssistantContextBundle {
            payload: json!({
                "basis": "test",
                "scope": "global",
                "context": {}
            }),
            used_context: Vec::new(),
            source_count: 0,
        };

        let payload = build_reading_assistant_payload(
            &AssistantContextScope::Global,
            None,
            "推荐 3 本可加入候选书架的新书",
            &bundle,
            ReadingAssistantIntent::NewBookRecommendation,
        )
        .expect("payload should build");

        assert_eq!(payload["intent"], "newBookRecommendation");
        assert_eq!(
            payload["recommendationPolicy"]["candidateBooksAsExclusionOnly"],
            true
        );
        assert_eq!(
            payload["recommendationPolicy"]["mustNotPersistCandidates"],
            true
        );
        assert!(payload["outputContract"]["recommendedBooks"]
            .as_str()
            .expect("recommendedBooks contract should be a string")
            .contains("3-5 本具体新书"));
        assert!(payload["outputContract"]["answer"]
            .as_str()
            .expect("answer contract should be a string")
            .contains("不得逐本展开推荐理由"));
        assert!(payload["outputContract"]["answer"]
            .as_str()
            .expect("answer contract should be a string")
            .contains("具体书籍详情必须放入 recommendedBooks"));
        assert!(reading_assistant_system_prompt().contains("Markdown-lite"));
        assert!(reading_assistant_system_prompt().contains("不逐本展开推荐理由"));
    }

    #[test]
    fn reading_assistant_json_schema_requires_recommended_books() {
        let schema = reading_assistant_json_schema();
        let required = schema["required"]
            .as_array()
            .expect("required should be an array");

        assert!(required
            .iter()
            .any(|item| item.as_str() == Some("recommendedBooks")));
        assert_eq!(
            schema["properties"]["recommendedBooks"]["items"]["required"],
            json!(["title", "author", "reason", "fit", "risk"])
        );
    }

    #[test]
    fn reading_assistant_streaming_supports_chat_and_new_book_recommendation() {
        assert!(reading_assistant_intent_supports_streaming(
            &ReadingAssistantIntent::General
        ));
        assert!(reading_assistant_intent_supports_streaming(
            &ReadingAssistantIntent::NewBookRecommendation
        ));
        assert!(!reading_assistant_intent_supports_streaming(
            &ReadingAssistantIntent::CandidateShelfDecision
        ));
    }

    #[test]
    fn response_format_attempts_use_policy_order() {
        let schema = json!({ "type": "object" });

        let strict_attempts = response_format_attempts_for_policy(
            AiResponseFormatPolicy::JsonSchemaFirst,
            "reading_assistant_response",
            &schema,
        );
        assert_eq!(strict_attempts.len(), 3);
        assert_eq!(
            strict_attempts[0].as_ref().map(|(_, kind)| *kind),
            Some(AiResponseFormatKind::JsonSchema)
        );
        assert_eq!(
            strict_attempts[1].as_ref().map(|(_, kind)| *kind),
            Some(AiResponseFormatKind::JsonObject)
        );
        assert!(strict_attempts[2].is_none());

        let loose_attempts = response_format_attempts_for_policy(
            AiResponseFormatPolicy::NoResponseFormatFirst,
            "reading_assistant_response",
            &schema,
        );
        assert_eq!(loose_attempts.len(), 2);
        assert!(loose_attempts[0].is_none());
        assert_eq!(
            loose_attempts[1].as_ref().map(|(_, kind)| *kind),
            Some(AiResponseFormatKind::JsonObject)
        );
    }

    #[test]
    fn build_chat_completion_stream_payload_sets_stream_flag() {
        let payload = build_chat_completion_stream_payload(
            "gpt-test",
            "system",
            &json!({ "userMessage": "解释一下" }),
            default_json_object_response_format(),
        );

        assert_eq!(payload["stream"], true);
        assert_eq!(payload["model"], "gpt-test");
        assert_eq!(payload["response_format"]["type"], "json_object");
    }

    #[test]
    fn build_chat_completion_stream_payload_can_omit_response_format() {
        let payload = build_chat_completion_stream_payload_without_response_format(
            "deepseek-v4-flash",
            "system",
            &json!({ "userMessage": "解释一下" }),
        );

        assert_eq!(payload["stream"], true);
        assert_eq!(payload["model"], "deepseek-v4-flash");
        assert!(payload.get("response_format").is_none());
    }

    #[test]
    fn chat_completion_stream_delta_reads_openai_compatible_frame() {
        let frame =
            "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"answer\\\":\\\"你好\"}}]}\n\n";

        let delta = chat_completion_stream_delta_from_frame(frame)
            .expect("frame should parse")
            .expect("delta should exist");

        assert_eq!(delta, "{\"answer\":\"你好");
    }

    #[test]
    fn streamed_json_string_field_prefix_reads_partial_answer() {
        assert_eq!(
            streamed_json_string_field_prefix("{\"answer\":\"你好，先读", "answer"),
            Some("你好，先读".to_string())
        );
        assert_eq!(
            streamed_json_string_field_prefix(
                "{\"answer\":\"你好，先读第一章。\",\"suggestions\":[]}",
                "answer"
            ),
            Some("你好，先读第一章。".to_string())
        );
    }

    #[test]
    fn normalize_reading_assistant_output_reads_recommended_books() {
        let output = normalize_reading_assistant_output(json!({
            "answer": "基于你的阅读画像，建议先看这几本。",
            "suggestions": [],
            "basisNotice": "基于本地阅读画像生成。",
            "recommendedBooks": [
                {
                    "title": "可能性的艺术",
                    "author": "作者甲",
                    "reason": "延续你关注的成长主题。",
                    "fit": "适合继续追问选择和行动。",
                    "risk": "理论密度可能偏高。"
                },
                {
                    "title": "",
                    "author": "作者乙",
                    "reason": "空标题应被过滤。",
                    "fit": "",
                    "risk": ""
                }
            ]
        }))
        .expect("assistant output should normalize");

        assert_eq!(output.recommended_books.len(), 1);
        assert_eq!(output.recommended_books[0].title, "可能性的艺术");
        assert_eq!(output.recommended_books[0].author, "作者甲");
    }

    #[test]
    fn normalize_reading_assistant_output_defaults_empty_recommended_books() {
        let output = normalize_reading_assistant_output(json!({
            "answer": "可以先围绕当前书继续提问。",
            "suggestions": ["帮我整理 3 个问题"],
            "basisNotice": "基于本地上下文生成。"
        }))
        .expect("assistant output should normalize");

        assert!(output.recommended_books.is_empty());
    }

    #[test]
    fn normalize_reading_assistant_output_preserves_markdown_lite_layout() {
        let output = normalize_reading_assistant_output(json!({
            "answer": "结论：\n\n1.   先看 **来源摘录**\n2. 再问 `复盘问题`\n\n下一步：\n- 记录一个疑问\n- 回到当前复盘",
            "suggestions": [],
            "basisNotice": "基于当前复盘。\n\n不读取整本书。",
            "recommendedBooks": []
        }))
        .expect("assistant output should normalize");

        assert_eq!(
            output.answer,
            [
                "结论：",
                "",
                "1. 先看 **来源摘录**",
                "2. 再问 `复盘问题`",
                "",
                "下一步：",
                "- 记录一个疑问",
                "- 回到当前复盘"
            ]
            .join("\n")
        );
        assert_eq!(output.basis_notice, "基于当前复盘。\n\n不读取整本书。");
    }

    #[test]
    fn normalize_reading_assistant_output_rewrites_suggestions_to_user_perspective() {
        let output = normalize_reading_assistant_output(json!({
            "answer": "可以从三本候选里继续做取舍。",
            "suggestions": [
                "你对《黑客与画家》中关于编程与创业的观点感兴趣吗？",
                "是否想先试读《雪国》的开头章节，看看是否延续《伊豆的舞女》的阅读体验？",
                "《被讨厌的勇气》与《世界尽头的咖啡馆》主题类似，需要先看对比吗？"
            ],
            "basisNotice": "基于本地阅读画像生成。",
            "recommendedBooks": []
        }))
        .expect("assistant output should normalize");

        assert_eq!(
            output.suggestions,
            vec![
                "帮我判断《黑客与画家》中关于编程与创业的观点是否值得继续了解。",
                "帮我判断是否应该先试读《雪国》的开头章节，看看是否延续《伊豆的舞女》的阅读体验。",
                "帮我对比《被讨厌的勇气》与《世界尽头的咖啡馆》的主题差异。"
            ]
        );
        assert!(reading_assistant_system_prompt().contains("不得给是/否式选项"));
    }

    #[test]
    fn reading_assistant_filters_recommended_books_already_in_local_library() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES (
                    'book_courage', 'book', '被讨厌的勇气', '[日]岸见一郎、古贺史健',
                    NULL, '心理', 0, 0, 1, 100, '{}', '100'
                )
                ",
                [],
            )
            .expect("finished shelf book should insert");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note,
                    created_at, updated_at
                ) VALUES (
                    'candidate_existing', 'candidate', 'toRead', '已候选的书', '作者甲',
                    NULL, '文学', NULL, '100', '100'
                )
                ",
                [],
            )
            .expect("candidate state should insert");

        let books = vec![
            ReadingAssistantRecommendedBook {
                title: "被讨厌的勇气".to_string(),
                author: "岸见一郎 / 古贺史健".to_string(),
                reason: "不应继续推荐已读书。".to_string(),
                fit: "已读完。".to_string(),
                risk: "会重复候选。".to_string(),
            },
            ReadingAssistantRecommendedBook {
                title: "已候选的书".to_string(),
                author: "作者甲".to_string(),
                reason: "不应重复候选。".to_string(),
                fit: "已在候选池。".to_string(),
                risk: "会重复候选。".to_string(),
            },
            ReadingAssistantRecommendedBook {
                title: "全新的书".to_string(),
                author: "作者乙".to_string(),
                reason: "可以作为新候选。".to_string(),
                fit: "匹配当前兴趣。".to_string(),
                risk: "需要搜索确认。".to_string(),
            },
        ];

        let filtered = filter_existing_reading_assistant_recommended_books(&connection, books)
            .expect("recommended books should filter");

        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].title, "全新的书");
    }

    #[test]
    fn reading_assistant_payload_requires_direct_question_list() {
        let bundle = ReadingAssistantContextBundle {
            payload: json!({
                "basis": "test",
                "scope": "bookNotes",
                "context": {}
            }),
            used_context: Vec::new(),
            source_count: 0,
        };

        let payload = build_reading_assistant_payload(
            &AssistantContextScope::BookNotes,
            Some("book_1"),
            "帮我整理 3 个问题",
            &bundle,
            ReadingAssistantIntent::General,
        )
        .expect("payload should build");

        assert_eq!(payload["questionListPolicy"]["mustListQuestions"], true);
        assert_eq!(payload["questionListPolicy"]["requestedQuestionCount"], 3);
        assert!(payload["outputContract"]["answer"]
            .as_str()
            .expect("answer contract should be a string")
            .contains("直接列出 3 个编号问题"));
        assert_eq!(
            payload["outputContract"]["fieldOrder"],
            json!(["answer", "suggestions", "basisNotice", "recommendedBooks"])
        );
        assert!(payload["taskRoutingPolicy"]["noteSummaryRequests"]
            .as_str()
            .expect("note summary policy should be a string")
            .contains("生成 AI 复盘"));
        assert!(payload["taskRoutingPolicy"]["noteSummaryRequests"]
            .as_str()
            .expect("note summary policy should be a string")
            .contains("不引导到生成阅读指南"));
        assert!(reading_assistant_system_prompt().contains("输出字段顺序必须先 answer"));
        assert!(reading_assistant_system_prompt().contains("不是「生成阅读指南」"));
        assert!(reading_assistant_system_prompt().contains("不得只说明已整理"));
        assert!(reading_assistant_system_prompt().contains("coverage=sampled"));
        assert!(reading_assistant_system_prompt().contains("不得声称覆盖了全部"));
        assert!(payload["taskRoutingPolicy"]["sampledContextIntegrity"]
            .as_str()
            .expect("sampled context integrity policy should be a string")
            .contains("不得声称覆盖全部、所有、全量或完整笔记"));
        assert!(reading_assistant_system_prompt().contains("阅读洞察"));
        assert!(reading_assistant_system_prompt().contains("反馈沉淀"));
        assert!(reading_assistant_system_prompt().contains("下一步行动"));
        assert!(payload["taskRoutingPolicy"]["noteSummaryRequests"]
            .as_str()
            .expect("note summary policy should be a string")
            .contains("阅读洞察"));
        assert!(payload["taskRoutingPolicy"]["noteSummaryRequests"]
            .as_str()
            .expect("note summary policy should be a string")
            .contains("反馈沉淀"));
    }

    #[test]
    fn reading_assistant_intent_distinguishes_new_books_from_candidate_decision() {
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "帮我确认《显微镜下的大明》在微信读书是否可以找到"
            ),
            ReadingAssistantIntent::WereadAvailabilitySearch
        );
        assert_eq!(
            infer_reading_assistant_intent(&AssistantContextScope::Global, "总计历史记录呢"),
            ReadingAssistantIntent::ReadingStatsAggregate
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::ReadingStats,
                "我读过哪些理财类书籍"
            ),
            ReadingAssistantIntent::CategoryBooksQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "推荐 3 本可加入候选书架的新书"
            ),
            ReadingAssistantIntent::NewBookRecommendation
        );
        assert_eq!(
            infer_reading_assistant_intent(&AssistantContextScope::Global, "推荐 3 本理财类书"),
            ReadingAssistantIntent::NewBookRecommendation
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "从候选书架里先读哪本？"
            ),
            ReadingAssistantIntent::CandidateShelfDecision
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::BookDetail,
                "为什么推荐这本书？"
            ),
            ReadingAssistantIntent::General
        );
    }

    #[test]
    fn reading_assistant_intent_routes_note_counts_and_full_synthesis_without_conflicts() {
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "关于我的笔记，下一步如何复盘？"
            ),
            ReadingAssistantIntent::General
        );
        assert_eq!(
            infer_reading_assistant_intent(&AssistantContextScope::Global, "找出与宽恕有关的笔记"),
            ReadingAssistantIntent::LibraryNoteSearchQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::ReadingStats,
                "找出与宽恕有关的笔记"
            ),
            ReadingAssistantIntent::LibraryNoteSearchQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::ReadingStats,
                "关于我的笔记，下一步如何复盘？"
            ),
            ReadingAssistantIntent::General
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "找出《富爸爸穷爸爸》里与复利有关的笔记"
            ),
            ReadingAssistantIntent::NoteSearchQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::ReadingStats,
                "找出《富爸爸穷爸爸》里与复利有关的笔记"
            ),
            ReadingAssistantIntent::NoteSearchQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "从我的笔记中找跨书的经济理财主题"
            ),
            ReadingAssistantIntent::LibraryNoteSearchQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(&AssistantContextScope::Global, "我读过哪些理财类书籍"),
            ReadingAssistantIntent::CategoryBooksQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::BookNotes,
                "这本书一共有多少条笔记？"
            ),
            ReadingAssistantIntent::NoteCountQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::BookDetail,
                "请汇总这本书的全部划线和想法"
            ),
            ReadingAssistantIntent::FullNoteSynthesisRequest
        );
        assert_eq!(
            infer_reading_assistant_intent(&AssistantContextScope::BookNotes, "累计有多少条笔记？"),
            ReadingAssistantIntent::NoteCountQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::ReadingStats,
                "我读过哪些理财类书籍"
            ),
            ReadingAssistantIntent::CategoryBooksQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "推荐 3 本可加入候选书架的新书"
            ),
            ReadingAssistantIntent::NewBookRecommendation
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::CandidateShelf,
                "把全部候选笔记整理一下"
            ),
            ReadingAssistantIntent::CandidateShelfDecision
        );
    }

    #[test]
    fn reading_assistant_book_catalog_query_routes_local_reading_facts_before_remote_search() {
        assert_eq!(
            infer_reading_assistant_intent(&AssistantContextScope::Global, "我读过富爸爸的书吗"),
            ReadingAssistantIntent::BookCatalogQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "微信读书有《富爸爸穷爸爸》吗"
            ),
            ReadingAssistantIntent::WereadAvailabilitySearch
        );
        assert_ne!(
            infer_reading_assistant_intent(&AssistantContextScope::Global, "我没读过富爸爸的书吗"),
            ReadingAssistantIntent::BookCatalogQuery
        );
        assert_ne!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "富爸爸的笔记里哪些内容讲复利"
            ),
            ReadingAssistantIntent::BookCatalogQuery
        );
    }

    #[test]
    fn reading_assistant_book_catalog_query_uses_complete_catalog_and_optional_note_counts() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES
                    ('book_finished', 'book', '富爸爸穷爸爸', '罗伯特·清崎', NULL, '经济理财', 0, 0, 1, 200, '{}', '200'),
                    ('book_started', 'book', '富爸爸投资指南', '罗伯特·清崎', NULL, '经济理财', 0, 0, 0, NULL, '{}', '200'),
                    ('book_unread', 'book', '富爸爸现金流', '罗伯特·清崎', NULL, '经济理财', 0, 0, 0, NULL, '{}', '200'),
                    ('audio_match', 'album', '富爸爸音频版', '罗伯特·清崎', NULL, '经济理财', 0, 0, 1, 300, '{}', '200')
                ",
                [],
            )
            .expect("shelf entries should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid, record_reading_time_seconds,
                    finish_time, raw_json, updated_at
                ) VALUES ('book_started', 13, NULL, 600, NULL, '{}', '210')
                ",
                [],
            )
            .expect("book progress should insert");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count, bookmark_count,
                    total_note_count, sort, raw_json, updated_at
                ) VALUES ('book_finished', '富爸爸穷爸爸', '罗伯特·清崎', NULL, 15, 405, 6, 426, 0, '{}', '220')
                ",
                [],
            )
            .expect("notebook summary should insert");

        let output = build_reading_assistant_book_catalog_output(&connection, "我读过富爸爸的书吗")
            .expect("book catalog output should build");

        assert_eq!(output.query_kind, "title");
        assert_eq!(output.query_text, "富爸爸");
        assert_eq!(output.matched_metadata_count, 3);
        assert_eq!(output.matched_reading_count, 2);
        assert_eq!(output.listed_count, 2);
        assert_eq!(output.query_status, "found");
        assert!(output
            .books
            .iter()
            .all(|book| book.book_id != "book_unread"));
        assert_eq!(output.unconfirmed_books.len(), 1);
        assert_eq!(output.unconfirmed_books[0].book_id, "book_unread");
        assert!(output
            .books
            .iter()
            .all(|book| book.book_id != "audio_match"));
        let finished = output
            .books
            .iter()
            .find(|book| book.book_id == "book_finished")
            .expect("finished book should be listed");
        assert_eq!(finished.read_status, "finished");
        assert_eq!(finished.total_note_count, Some(426));
        assert_eq!(finished.highlight_count, Some(405));
        assert_eq!(finished.thought_count, Some(15));
        assert!(finished
            .sources
            .iter()
            .any(|source| source == "notebookBooks"));

        let all_local_output =
            build_reading_assistant_book_catalog_output(&connection, "富爸爸的书有哪些")
                .expect("all local catalog output should build");
        assert_eq!(all_local_output.listed_count, 3);
        assert!(all_local_output
            .books
            .iter()
            .any(|book| book.book_id == "book_unread" && book.read_status == "unknown"));

        let author_output =
            build_reading_assistant_book_catalog_output(&connection, "罗伯特·清崎的书我读过哪些")
                .expect("author catalog output should build");
        assert_eq!(author_output.query_kind, "author");
        assert_eq!(author_output.listed_count, 2);

        let finished_by_quoted_keyword = build_reading_assistant_book_catalog_output(
            &connection,
            "帮我查询书名含“富爸爸”且已读完的书。",
        )
        .expect("quoted title-prefix catalog output should build");
        assert_eq!(finished_by_quoted_keyword.query_text, "富爸爸");
        assert_eq!(
            finished_by_quoted_keyword.listed_count, 1,
            "the Chinese quoted keyword should not include query suffixes"
        );
        assert_eq!(finished_by_quoted_keyword.books[0].book_id, "book_finished");
        assert_eq!(finished_by_quoted_keyword.unconfirmed_books.len(), 2);
        assert!(finished_by_quoted_keyword
            .unconfirmed_books
            .iter()
            .any(|book| book.book_id == "book_started"));
    }

    #[test]
    fn reading_assistant_book_catalog_query_uses_note_library_as_partial_reading_evidence() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count, bookmark_count,
                    total_note_count, sort, raw_json, updated_at
                ) VALUES ('notes_only', '富爸爸笔记版', '罗伯特·清崎', NULL, 4, 12, 0, 16, 0, '{}', '220')
                ",
                [],
            )
            .expect("notebook summary should insert");

        let output = build_reading_assistant_book_catalog_output(&connection, "我读过富爸爸的书吗")
            .expect("note-backed catalog output should build");

        assert_eq!(output.query_status, "found");
        assert_eq!(output.matched_metadata_count, 1);
        assert_eq!(output.matched_reading_count, 1);
        assert_eq!(output.books[0].read_status, "started");
        assert_eq!(output.diagnostics.catalog_coverage, "partial");
        assert!(output
            .diagnostics
            .missing_reasons
            .iter()
            .any(|reason| reason == "bookMetadataNotSynced"));
    }

    #[test]
    fn reading_assistant_book_catalog_query_keeps_finished_books_removed_from_shelf() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('archived_book', '富爸爸现金流', '罗伯特·清崎', NULL, '经济理财', NULL, '{}', '200')
                ",
                [],
            )
            .expect("book detail should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid, record_reading_time_seconds,
                    finish_time, raw_json, updated_at
                ) VALUES ('archived_book', 99, NULL, 1200, NULL, '{}', '210')
                ",
                [],
            )
            .expect("book progress should insert");

        let output = build_reading_assistant_book_catalog_output(&connection, "我读过富爸爸的书吗")
            .expect("archived book catalog output should build");

        assert_eq!(output.query_status, "found");
        assert_eq!(output.listed_count, 1);
        assert_eq!(output.matched_reading_count, 1);
        assert_eq!(output.books[0].book_id, "archived_book");
        assert_eq!(output.books[0].read_status, "finished");
        assert_eq!(output.books[0].progress_percent, Some(99));
        assert!(output.unconfirmed_books.is_empty());
    }

    #[test]
    fn balanced_raw_note_selection_reserves_thoughts_and_fills_single_type_budget() {
        let highlights = (0..25)
            .map(|index| json!({ "type": "highlight", "index": index }))
            .collect::<Vec<_>>();
        let thoughts = (0..6)
            .map(|index| json!({ "type": "thought", "index": index }))
            .collect::<Vec<_>>();

        let balanced = select_balanced_raw_note_items(highlights.clone(), thoughts.clone(), 20);
        assert_eq!(balanced.len(), 20);
        assert_eq!(
            balanced
                .iter()
                .filter(|item| item["type"].as_str() == Some("highlight"))
                .count(),
            16
        );
        assert_eq!(
            balanced
                .iter()
                .filter(|item| item["type"].as_str() == Some("thought"))
                .count(),
            4
        );

        let highlights_only = select_balanced_raw_note_items(highlights, Vec::new(), 20);
        assert_eq!(highlights_only.len(), 20);
        assert!(highlights_only
            .iter()
            .all(|item| item["type"].as_str() == Some("highlight")));

        let thoughts_only = select_balanced_raw_note_items(Vec::new(), thoughts, 20);
        assert_eq!(thoughts_only.len(), 6);
        assert!(thoughts_only
            .iter()
            .all(|item| item["type"].as_str() == Some("thought")));

        let many_thoughts = (0..25)
            .map(|index| json!({ "type": "thought", "index": index }))
            .collect::<Vec<_>>();
        assert_eq!(
            select_balanced_raw_note_items(Vec::new(), many_thoughts, 20).len(),
            20
        );
    }

    #[test]
    fn raw_note_context_reports_available_count_and_sampled_coverage() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");

        for index in 0..25 {
            connection
                .execute(
                    "INSERT INTO highlights (bookmark_id, book_id, chapter_uid, chapter_title, mark_text, create_time, range_text, raw_json, updated_at) VALUES (?1, 'book_1', 1, '第一章', ?2, ?3, NULL, '{}', '100')",
                    rusqlite::params![format!("mark_{index}"), format!("划线 {index}"), index],
                )
                .expect("highlight should insert");
        }
        for index in 0..6 {
            connection
                .execute(
                    "INSERT INTO thoughts (review_id, book_id, content, abstract_text, create_time, star, chapter_name, chapter_uid, range_text, deep_link, is_finish, raw_json, updated_at) VALUES (?1, 'book_1', ?2, NULL, ?3, NULL, '第一章', 1, NULL, NULL, NULL, '{}', '100')",
                    rusqlite::params![format!("thought_{index}"), format!("想法 {index}"), index],
                )
                .expect("thought should insert");
        }

        let context = read_assistant_raw_book_notes_context(&connection, "book_1")
            .expect("raw note context should build")
            .expect("raw note context should exist");

        assert_eq!(context["includedItemCount"], 20);
        assert_eq!(context["availableItemCount"], 31);
        assert_eq!(context["highlightCount"], 25);
        assert_eq!(context["thoughtCount"], 6);
        assert_eq!(context["coverage"], "sampled");
        assert_eq!(context["selectionStrategy"], "balancedSample");
        assert_eq!(context["truncated"], true);
        let items = context["items"]
            .as_array()
            .expect("raw note items should be an array");
        assert_eq!(items.len(), 20);
        assert_eq!(
            items
                .iter()
                .filter(|item| item["type"].as_str() == Some("thought"))
                .count(),
            4
        );
    }

    #[test]
    fn note_search_request_defaults_to_local_only_and_accepts_sync_intent() {
        let local: super::ReadingAssistantNoteSearchRequest = serde_json::from_value(json!({
            "scope": "library",
            "query": "主题"
        }))
        .expect("legacy request should deserialize");
        assert_eq!(local.sync_intent, None);
        assert_eq!(local.sync_job_id, None);

        let synced: super::ReadingAssistantNoteSearchRequest = serde_json::from_value(json!({
            "scope": "library",
            "query": "主题",
            "syncIntent": "syncBeforeSearch",
            "syncJobId": "job-1"
        }))
        .expect("sync request should deserialize");
        assert_eq!(synced.sync_intent.as_deref(), Some("syncBeforeSearch"));
        assert_eq!(synced.sync_job_id.as_deref(), Some("job-1"));
    }

    #[test]
    fn reading_assistant_used_context_deserializes_legacy_history() {
        let context: ReadingAssistantUsedContext = serde_json::from_value(json!({
            "contextType": "rawBookNotes",
            "label": "原始笔记片段",
            "sourceRefs": ["notes:book_1"],
            "itemCount": 20
        }))
        .expect("legacy used context should deserialize");

        assert_eq!(context.item_count, 20);
        assert_eq!(context.available_item_count, None);
        assert_eq!(context.matched_item_count, None);
        assert_eq!(context.coverage, None);
        assert_eq!(context.truncated, None);
    }

    #[test]
    fn reading_assistant_note_search_output_deserializes_legacy_string_diagnostic() {
        let output = super::parse_reading_assistant_message_output(Some(
            &json!({
                "suggestions": [],
                "recommendedBooks": [],
                "basisNotice": "旧版本",
                "action": {
                    "type": "noteSearch",
                    "payload": {
                        "scope": "book",
                        "bookId": "book_1",
                        "searchedBookCount": 1,
                        "diagnostic": "旧版本词法检索说明",
                        "queryText": "宽恕",
                        "mode": "lexical",
                        "coverage": "exhaustiveMatch",
                        "matchedItemCount": 1,
                        "includedItemCount": 1,
                        "truncated": false,
                        "hasMore": false,
                        "noteTypes": ["highlight"],
                        "items": []
                    }
                }
            })
            .to_string(),
        ));

        let action = output
            .and_then(|value| value.action)
            .expect("legacy note search action should deserialize");
        match action {
            ReadingAssistantActionOutput::NoteSearch(payload) => {
                assert!(matches!(
                    payload.diagnostic,
                    Some(ReadingAssistantDiagnostic::Legacy(message))
                        if message == "旧版本词法检索说明"
                ));
            }
            _ => panic!("expected note search action"),
        }
    }

    #[test]
    fn reading_assistant_category_books_query_lists_local_books_with_stats_boundary() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO reading_stats (
                    mode, base_time, total_read_time_seconds, read_days, raw_json, updated_at
                ) VALUES (
                    'overall', 0, 255000, 71,
                    '{\"baseTime\":0,\"totalReadTime\":255000,\"readDays\":71,\"preferCategory\":[{\"categoryTitle\":\"经济理财\",\"readingTime\":12480,\"readingCount\":4}]}',
                    '200'
                )
                ",
                [],
            )
            .expect("overall stats should insert");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES
                    ('book_money', 'book', '小狗钱钱', '博多·舍费尔', NULL, '经济理财', 0, 0, 1, 200, '{}', '200'),
                    ('book_history', 'book', '显微镜下的大明', '马伯庸', NULL, '历史', 0, 0, 1, 100, '{}', '100')
                ",
                [],
            )
            .expect("shelf entries should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid, record_reading_time_seconds,
                    finish_time, raw_json, updated_at
                ) VALUES ('book_money', 100, NULL, 3600, 180, '{}', '200')
                ",
                [],
            )
            .expect("book progress should insert");

        let output =
            build_reading_assistant_category_books_output(&connection, "我读过哪些理财类书籍")
                .expect("category books output should build");

        assert_eq!(output.category_label, "经济理财");
        assert_eq!(output.total_stat_count, Some(4));
        assert_eq!(output.listed_count, 1);
        assert_eq!(output.query_status, "partial");
        assert_eq!(output.books[0].title, "小狗钱钱");
        assert!(output.message.contains("不补写缺失书名"));
        let answer = reading_assistant_category_books_answer(&output);
        assert!(answer.contains("范围说明："));
        assert!(answer.contains("- 统计聚合显示共 4 本"));
        assert!(answer.contains("- 这里只列本地书架"));
    }

    #[test]
    fn reading_assistant_category_books_query_filters_finished_books() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES
                    ('book_done', 'book', '富爸爸穷爸爸', '作者甲', NULL, '经济理财', 0, 0, 1, 200, '{}', '200'),
                    ('book_reading', 'book', '慢慢变富', '作者乙', NULL, '经济理财', 0, 0, 0, 100, '{}', '100')
                ",
                [],
            )
            .expect("shelf entries should insert");

        let output =
            build_reading_assistant_category_books_output(&connection, "我读完了哪些经济类书")
                .expect("category books output should build");

        assert_eq!(output.listed_count, 1);
        assert_eq!(output.books[0].book_id, "book_done");
    }

    #[test]
    fn reading_assistant_category_books_query_routes_catalog_summary_and_excludes_unread_books() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES
                    ('book_done', 'book', '富爸爸穷爸爸', '作者甲', NULL, '经济理财', 0, 0, 1, 200, '{}', '200'),
                    ('book_started', 'book', '慢慢变富', '作者乙', NULL, '经济理财', 0, 0, 0, 100, '{}', '100'),
                    ('book_unread', 'book', '理财入门', '作者丙', NULL, '经济理财', 0, 0, 0, 0, '{}', '100')
                ",
                [],
            )
            .expect("shelf entries should insert");

        let output = build_reading_assistant_category_books_output(
            &connection,
            "帮我根据现有记录梳理读过的经济理财类书籍",
        )
        .expect("category books output should build");

        assert_eq!(output.listed_count, 2);
        assert!(output.books.iter().any(|book| book.book_id == "book_done"));
        assert!(output
            .books
            .iter()
            .any(|book| book.book_id == "book_started"));
        assert!(!output
            .books
            .iter()
            .any(|book| book.book_id == "book_unread"));
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "帮我根据现有记录梳理读过的经济理财类书籍"
            ),
            ReadingAssistantIntent::CategoryBooksQuery
        );
        assert_eq!(
            infer_reading_assistant_intent(
                &AssistantContextScope::Global,
                "梳理我读过的理财书如何影响投资观"
            ),
            ReadingAssistantIntent::CategoryBooksAnalysis
        );

        let analysis_bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::BookDetail,
                entity_id: Some("book_done".to_string()),
                enabled_context: Vec::new(),
                thread_id: Some("thread_1".to_string()),
                preferences: ReadingAssistantPreferences {
                    allow_raw_book_notes: true,
                    ..ReadingAssistantPreferences::default()
                },
                intent: ReadingAssistantIntent::CategoryBooksAnalysis,
                user_message: "梳理我读过的理财书如何影响投资观".to_string(),
                category_books_analysis: Some(output.clone()),
            },
        )
        .expect("catalog analysis context should build");
        let serialized = analysis_bundle.payload.to_string();
        assert!(serialized.contains("catalogAnalysis"));
        assert!(serialized.contains("富爸爸穷爸爸"));
        assert!(serialized.contains("慢慢变富"));
        assert!(serialized.contains("readStatus"));
        assert!(!serialized.contains("rawBookNotes"));
        assert!(!serialized.contains("readingMemory"));
        assert!(!serialized.contains("conversationHistory"));
        assert!(analysis_bundle.used_context.iter().any(|item| {
            item.context_type == ReadingAssistantContextOption::BookCatalog
                && item.label == "分类书目"
                && item.item_count == 2
        }));

        let no_catalog_answer = reading_assistant_category_books_analysis_unavailable_answer(
            &ReadingAssistantCategoryBooksOutput {
                category_label: "经济理财".to_string(),
                matched_category_titles: Vec::new(),
                query_status: "partial".to_string(),
                total_stat_count: Some(4),
                total_stat_reading_time_text: None,
                listed_count: 0,
                message: String::new(),
                books: Vec::new(),
            },
            false,
        );
        assert!(no_catalog_answer.contains("无法可靠分析"));
        assert!(no_catalog_answer.contains("不会根据分类统计总数推测书名"));
    }

    #[test]
    fn reading_assistant_category_books_query_uses_matching_detail_category_when_shelf_differs() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES ('book_money', 'book', '小狗钱钱', '博多·舍费尔', NULL, '畅销', 0, 0, 1, 200, '{}', '200')
                ",
                [],
            )
            .expect("shelf entry should insert");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_money', '小狗钱钱', '博多·舍费尔', NULL, '经济理财', NULL, '{}', '200')
                ",
                [],
            )
            .expect("book detail should insert");

        let output = build_reading_assistant_category_books_output(
            &connection,
            "列出我读过的经济理财类书籍",
        )
        .expect("category books output should build");

        assert_eq!(output.listed_count, 1);
        assert_eq!(output.books[0].category.as_deref(), Some("经济理财"));
    }

    #[test]
    fn reading_assistant_category_books_query_merges_completion_evidence_across_sources() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES ('book_money', 'book', '小狗钱钱', '博多·舍费尔', NULL, '经济理财', 0, 0, 0, 0, '{}', '200')
                ",
                [],
            )
            .expect("shelf entry should insert");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note, created_at, updated_at
                ) VALUES ('book_money', 'book', 'organized', '小狗钱钱', '博多·舍费尔', NULL, '经济理财', NULL, '100', '200')
                ",
                [],
            )
            .expect("reading item state should insert");

        let output = build_reading_assistant_category_books_output(
            &connection,
            "列出我读完的经济理财类书籍",
        )
        .expect("category books output should build");

        assert_eq!(output.listed_count, 1);
        assert!(output.books[0].is_finished);
        assert!(output.books[0].has_reading_evidence);
        assert!(output.books[0].source.contains("书架"));
        assert!(output.books[0].source.contains("本地状态"));
    }

    #[test]
    fn reading_assistant_weread_search_answer_uses_markdown_lite_steps() {
        let found = reading_assistant_weread_search_answer("创业维艰", 2);
        assert!(found.contains("下一步："));
        assert!(found.contains("- 先在下方结果中确认作者和版本。"));
        assert!(found.contains("- 确认后再加入本地候选书架。"));

        let not_found = reading_assistant_weread_search_answer("不存在的书", 0);
        assert!(not_found.contains("没有在微信读书搜索到"));
        assert!(not_found.contains("- 换一个关键词继续搜索。"));
    }

    #[test]
    fn reading_assistant_search_keyword_respects_explicit_and_current_book() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '显微镜下的大明', '马伯庸', NULL, '历史', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let explicit = resolve_reading_assistant_search_keyword(
            &connection,
            &AssistantContextScope::Global,
            None,
            "帮我确认《黑客与画家》在微信读书是否可以找到",
        )
        .expect("keyword should resolve");
        assert_eq!(explicit.keyword, "黑客与画家");
        assert!(!explicit.needs_clarification);

        let current_book = resolve_reading_assistant_search_keyword(
            &connection,
            &AssistantContextScope::BookDetail,
            Some("book_1"),
            "这本书微信读书有吗",
        )
        .expect("current book keyword should resolve");
        assert_eq!(current_book.keyword, "显微镜下的大明");
        assert!(!current_book.needs_clarification);

        let unclear = resolve_reading_assistant_search_keyword(
            &connection,
            &AssistantContextScope::Global,
            None,
            "这本书微信读书有吗",
        )
        .expect("unclear keyword should not fail");
        assert!(unclear.needs_clarification);
    }

    #[test]
    fn reading_assistant_book_review_action_detects_note_summary_request() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '富爸爸穷爸爸', '罗伯特·清崎', NULL, '理财', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::BookNotes,
            Some("book_1"),
            "基于我的笔记总结重点",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should build")
        .expect("book review action should exist");

        match action {
            ReadingAssistantActionOutput::BookReview(payload) => {
                assert_eq!(payload.book_id, "book_1");
                assert_eq!(payload.title, "富爸爸穷爸爸");
                assert_eq!(payload.author.as_deref(), Some("罗伯特·清崎"));
                assert_eq!(payload.cta_label, "生成 AI 复盘");
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn reading_assistant_book_review_action_skips_direct_note_question_request() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '大医（全集）', '马伯庸', NULL, '历史', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        for message in [
            "这些笔记背后有什么反复问题?",
            "帮我整理 3 个问题",
            "这些笔记背后的共同点是什么?",
            "这些摘录反映了什么矛盾?",
        ] {
            let action = build_reading_assistant_book_review_action(
                &connection,
                &AssistantContextScope::BookNotes,
                Some("book_1"),
                message,
                ReadingAssistantIntent::General,
            )
            .expect("book review action should not fail");

            assert!(action.is_none(), "{message} should stay in chat");
        }
    }

    #[test]
    fn reading_assistant_book_review_action_detects_formal_reading_review_request() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '世界尽头的咖啡馆', '约翰·史崔勒基', NULL, '心理', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::BookDetail,
            Some("book_1"),
            "请为我生成《世界尽头的咖啡馆》的阅读复盘",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should build")
        .expect("reading review request should route to book review action");

        match action {
            ReadingAssistantActionOutput::BookReview(payload) => {
                assert_eq!(payload.book_id, "book_1");
                assert_eq!(payload.title, "世界尽头的咖啡馆");
                assert_eq!(payload.cta_label, "生成 AI 复盘");
                assert!(payload.message.contains("本应用"));
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn reading_assistant_book_review_action_skips_insight_follow_up_in_book_notes() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '明朝那些事儿（全集）', '当年明月', NULL, '历史', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::BookNotes,
            Some("book_1"),
            "围绕这条阅读洞察继续追问：「对“气节”这一抽象概念的具体化理解」。\n洞察说明：成功只有一个——按照自己的方式，去度过人生。\n请结合当前复盘和来源摘录，给出 3 个后续问题，并指出最值得先处理的一步。",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should not fail");

        assert!(action.is_none());
    }

    #[test]
    fn reading_assistant_book_review_action_skips_ai_asset_insight_follow_up_with_title() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '明朝那些事儿（全集）', '当年明月', NULL, '历史', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::AiAsset,
            Some("book_1"),
            "围绕这条阅读洞察继续追问：「《明朝那些事儿（全集）》里的气节选择」。请结合当前复盘和来源摘录，给出 3 个后续问题。",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should not fail");

        assert!(action.is_none());
    }

    #[test]
    fn reading_assistant_book_review_action_skips_insight_question_follow_up() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '深度工作', '卡尔·纽波特', NULL, '效率', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::AiAsset,
            Some("book_1"),
            "围绕这个复盘问题继续追问：\n「我每天是否保留了不被打断的深度时段？」\n\n关联洞察：「关注每日复盘和可执行习惯」\n洞察说明：深度工作需要长时间无干扰投入\n\n请结合当前复盘、阅读洞察和来源摘录回答，并给出 1 个最值得继续展开的方向。",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should not fail");

        assert!(action.is_none());
    }

    #[test]
    fn reading_assistant_book_review_action_skips_feedback_outcome_follow_up() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '深度工作', '卡尔·纽波特', NULL, '效率', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::BookNotes,
            Some("book_1"),
            "围绕当前复盘中的反馈沉淀继续追问。\n反馈沉淀：上一版已完成观点整理，本次压缩下一步行动。\n请结合当前复盘，说明这次反馈沉淀最值得保留的判断。",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should not fail");

        assert!(action.is_none());
    }

    #[test]
    fn reading_assistant_book_review_action_skips_action_item_breakdown_follow_up() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '深度工作', '卡尔·纽波特', NULL, '效率', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::BookNotes,
            Some("book_1"),
            "围绕这条下一步行动继续拆解：「整理 3 条摘录」。\n请结合当前复盘、阅读洞察和来源摘录，给出 3 个执行步骤，并说明最小可完成版本。",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should not fail");

        assert!(action.is_none());
    }

    #[test]
    fn reading_assistant_book_review_action_resolves_explicit_title_from_global_scope() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_cafe', '世界尽头的咖啡馆', '约翰·史崔勒基', NULL, '心理', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::Global,
            None,
            "请为我生成《世界尽头的咖啡馆》的阅读复盘",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should build")
        .expect("explicit title should route to local book review action");

        match action {
            ReadingAssistantActionOutput::BookReview(payload) => {
                assert_eq!(payload.book_id, "book_cafe");
                assert_eq!(payload.title, "世界尽头的咖啡馆");
                assert_eq!(payload.cta_label, "生成 AI 复盘");
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn reading_assistant_book_review_action_prefers_explicit_title_over_current_scope() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        for (book_id, title) in [
            ("book_current", "当前页面的书"),
            ("book_cafe", "世界尽头的咖啡馆"),
        ] {
            connection
                .execute(
                    "
                    INSERT INTO book_details (
                        book_id, title, author, cover, category, intro, raw_json, updated_at
                    ) VALUES (?1, ?2, '作者', NULL, '心理', NULL, '{}', '100')
                    ",
                    rusqlite::params![book_id, title],
                )
                .expect("book detail should insert");
        }

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::BookDetail,
            Some("book_current"),
            "请为我生成《世界尽头的咖啡馆》的阅读复盘",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should build")
        .expect("explicit title should route to the requested book");

        match action {
            ReadingAssistantActionOutput::BookReview(payload) => {
                assert_eq!(payload.book_id, "book_cafe");
                assert_eq!(payload.title, "世界尽头的咖啡馆");
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn reading_assistant_book_review_action_ignores_ambiguous_explicit_title() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        for (book_id, author) in [("book_cafe_a", "作者甲"), ("book_cafe_b", "作者乙")] {
            connection
                .execute(
                    "
                    INSERT INTO book_details (
                        book_id, title, author, cover, category, intro, raw_json, updated_at
                    ) VALUES (?1, '世界尽头的咖啡馆', ?2, NULL, '心理', NULL, '{}', '100')
                    ",
                    rusqlite::params![book_id, author],
                )
                .expect("book detail should insert");
        }

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::Global,
            None,
            "请为我生成《世界尽头的咖啡馆》的阅读复盘",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should not fail");

        assert!(action.is_none());
    }

    #[test]
    fn reading_assistant_book_review_routing_overrides_provider_detour_text() {
        let action =
            ReadingAssistantActionOutput::BookReview(ReadingAssistantBookReviewActionOutput {
                book_id: "book_1".to_string(),
                title: "世界尽头的咖啡馆".to_string(),
                author: None,
                message: "这类正式阅读复盘应进入单本 AI 复盘，由本应用基于本机笔记生成。"
                    .to_string(),
                cta_label: "生成 AI 复盘".to_string(),
            });
        let mut output = ReadingAssistantGeneratedOutput {
            answer: "建议你在微信读书中打开这本书，使用 AI 复盘 功能。".to_string(),
            suggestions: vec!["帮我生成阅读指南".to_string()],
            basis_notice: "基于当前书籍上下文。".to_string(),
            recommended_books: Vec::new(),
            action: None,
        };

        enforce_reading_assistant_book_review_routing(&mut output, &action);

        assert!(output.answer.contains("本应用"));
        assert!(output.answer.contains("生成 AI 复盘"));
        assert!(output.answer.contains("下一步："));
        assert!(output.answer.contains("- 点击下方"));
        assert!(!output.answer.contains("微信读书"));
        assert!(!output.answer.contains("阅读指南"));
        assert!(output.suggestions[0].contains("复盘前值得关注"));
    }

    #[test]
    fn reading_assistant_book_review_action_keeps_reading_route_requests_separate() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '富爸爸穷爸爸', '罗伯特·清崎', NULL, '理财', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let action = build_reading_assistant_book_review_action(
            &connection,
            &AssistantContextScope::BookDetail,
            Some("book_1"),
            "帮我生成阅读指南，规划后续怎么读",
            ReadingAssistantIntent::General,
        )
        .expect("book review action should not fail");

        assert!(action.is_none());
    }

    #[test]
    fn reading_assistant_weread_search_result_marks_local_matches() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES (
                    'book_finished', 'book', '显微镜下的大明', '马伯庸',
                    NULL, '历史', 0, 0, 1, 100, '{}', '100'
                )
                ",
                [],
            )
            .expect("shelf entry should insert");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note,
                    created_at, updated_at
                ) VALUES (
                    'candidate_1', 'candidate', 'toRead', '黑客与画家', '保罗',
                    NULL, '计算机', NULL, '100', '100'
                )
                ",
                [],
            )
            .expect("candidate should insert");
        let index = read_assistant_local_book_index(&connection).expect("index should read");

        let finished = reading_assistant_weread_search_result(
            &DiscoveryBookRecord {
                book_id: "other_id".to_string(),
                title: "显微镜下的大明".to_string(),
                author: Some("马伯庸".to_string()),
                cover: None,
                intro: None,
                category: Some("历史".to_string()),
                publisher: None,
                rating_percent: None,
                rating_count: None,
                rating_title: None,
                reading_count: None,
                soldout: None,
                search_idx: Some(1),
                reader_link: None,
                deep_link: None,
                reason: None,
                raw_json: "{}".to_string(),
            },
            &index,
        );
        assert_eq!(finished.local_status, "inLibrary");
        assert_eq!(finished.local_label, "已读完");
        assert!(!finished.can_add_to_candidate);

        let candidate = reading_assistant_weread_search_result(
            &DiscoveryBookRecord {
                book_id: "candidate_1".to_string(),
                title: "黑客与画家".to_string(),
                author: Some("保罗".to_string()),
                cover: None,
                intro: None,
                category: Some("计算机".to_string()),
                publisher: None,
                rating_percent: None,
                rating_count: None,
                rating_title: None,
                reading_count: None,
                soldout: None,
                search_idx: Some(2),
                reader_link: None,
                deep_link: None,
                reason: None,
                raw_json: "{}".to_string(),
            },
            &index,
        );
        assert_eq!(candidate.local_status, "inCandidate");
        assert!(!candidate.can_add_to_candidate);
    }

    #[test]
    fn reading_assistant_stats_aggregate_uses_cached_overall_stats() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO reading_stats (
                    mode, base_time, total_read_time_seconds, read_days, raw_json, updated_at
                ) VALUES (
                    'overall', 0, 255000, 71,
                    '{\"baseTime\":0,\"totalReadTime\":255000,\"readDays\":71,\"preferCategory\":[{\"categoryTitle\":\"经济理财\",\"readingTime\":12480,\"readingCount\":4}]}',
                    '200'
                )
                ",
                [],
            )
            .expect("overall stats should insert");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES
                    ('book_done', 'book', '读完的书', '作者', NULL, '历史', 0, 0, 1, 100, '{}', '100'),
                    ('book_reading', 'book', '在读的书', '作者', NULL, '历史', 0, 0, 0, 120, '{}', '120')
                ",
                [],
            )
            .expect("shelf entries should insert");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note,
                    created_at, updated_at
                ) VALUES (
                    'candidate_1', 'candidate', 'toRead', '候选书', '作者',
                    NULL, '文学', NULL, '100', '100'
                )
                ",
                [],
            )
            .expect("candidate should insert");

        let output = build_reading_assistant_stats_aggregate_output(&connection)
            .expect("stats aggregate should build");

        assert_eq!(output.data_status, "complete");
        assert_eq!(output.total_reading_time_text, "70小时50分钟");
        assert_eq!(output.read_days, Some(71));
        assert_eq!(output.shelf_book_count, 2);
        assert_eq!(output.finished_book_count, 1);
        assert_eq!(output.candidate_book_count, 1);
        assert_eq!(output.top_categories[0].title, "经济理财");
        let answer = reading_assistant_stats_aggregate_answer(&output);
        assert!(answer.contains("核心数据："));
        assert!(answer.contains("- 累计阅读：70小时50分钟"));
        assert!(answer.contains("- 主要分类：经济理财"));
    }

    #[test]
    fn reading_assistant_context_respects_personalized_context_toggle() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO book_details (
                    book_id, title, author, cover, category, intro, raw_json, updated_at
                ) VALUES ('book_1', '不应出现的书', '作者', NULL, '分类', NULL, '{}', '100')
                ",
                [],
            )
            .expect("book detail should insert");

        let bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::BookDetail,
                entity_id: Some("book_1".to_string()),
                enabled_context: vec![
                    ReadingAssistantContextOption::CurrentBook,
                    ReadingAssistantContextOption::BookNotesSummary,
                ],
                thread_id: None,
                preferences: ReadingAssistantPreferences {
                    use_personalized_context: false,
                    ..ReadingAssistantPreferences::default()
                },
                intent: ReadingAssistantIntent::General,
                user_message: "测试笔记问题".to_string(),
                category_books_analysis: None,
            },
        )
        .expect("assistant context should build");

        assert_eq!(bundle.source_count, 0);
        assert!(bundle.used_context.is_empty());
        assert!(!bundle.payload.to_string().contains("不应出现的书"));
    }

    #[test]
    fn reading_assistant_context_includes_reading_memory_lite_when_enabled() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, category, note, created_at, updated_at
                ) VALUES (
                    'candidate_1',
                    'candidate',
                    'toRead',
                    '可能性的艺术',
                    '作者甲',
                    '社科',
                    '适合作为下一阶段候选。',
                    '100',
                    '100'
                )
                ",
                [],
            )
            .expect("candidate state should insert");

        let bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::Global,
                entity_id: None,
                enabled_context: Vec::new(),
                thread_id: None,
                preferences: ReadingAssistantPreferences::default(),
                intent: ReadingAssistantIntent::General,
                user_message: "测试笔记问题".to_string(),
                category_books_analysis: None,
            },
        )
        .expect("assistant context should build");

        let memory = &bundle.payload["context"]["readingMemory"];
        assert_eq!(
            memory["items"][0]["sourceRef"].as_str(),
            Some("candidate-memory:recent")
        );
        assert!(memory["basis"]
            .as_str()
            .expect("basis should be a string")
            .contains("可追溯"));
        assert!(bundle.used_context.iter().any(|context| {
            context.context_type == ReadingAssistantContextOption::ReadingMemory
                && context.source_refs == vec!["candidate-memory:recent".to_string()]
        }));
        assert!(!bundle.payload.to_string().contains("rawBookNotes"));
    }

    #[test]
    fn reading_assistant_context_omits_reading_memory_when_disabled() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, created_at, updated_at
                ) VALUES ('candidate_1', 'candidate', 'toRead', '可能性的艺术', '100', '100')
                ",
                [],
            )
            .expect("candidate state should insert");

        let bundle = build_reading_assistant_context(
            &connection,
            &ReadingAssistantContextBuildRequest {
                scope: AssistantContextScope::Global,
                entity_id: None,
                enabled_context: Vec::new(),
                thread_id: None,
                preferences: ReadingAssistantPreferences {
                    use_reading_memory: false,
                    ..ReadingAssistantPreferences::default()
                },
                intent: ReadingAssistantIntent::General,
                user_message: "测试笔记问题".to_string(),
                category_books_analysis: None,
            },
        )
        .expect("assistant context should build");

        assert!(bundle.payload["context"].get("readingMemory").is_none());
        assert!(!bundle
            .used_context
            .iter()
            .any(|context| context.context_type == ReadingAssistantContextOption::ReadingMemory));
    }

    #[test]
    fn reading_assistant_history_restores_structured_output() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        upsert_reading_assistant_thread(
            &connection,
            "thread_1",
            &AssistantContextScope::Global,
            None,
            "推荐下一本书",
            &json!({}),
            "100",
        )
        .expect("thread should insert");

        insert_reading_assistant_message(
            &connection,
            &ReadingAssistantMessageDraft {
                id: "msg_1".to_string(),
                thread_id: "thread_1".to_string(),
                role: "assistant".to_string(),
                content: "这几本更适合继续加入候选。".to_string(),
                status: "answered".to_string(),
                used_context: Vec::new(),
                output: Some(ReadingAssistantMessageOutput {
                    suggestions: vec!["是否想比较前两本候选书的取舍？".to_string()],
                    recommended_books: vec![ReadingAssistantRecommendedBook {
                        title: "可能性的艺术".to_string(),
                        author: "作者甲".to_string(),
                        reason: "延续成长主题。".to_string(),
                        fit: "适合继续追问选择和行动。".to_string(),
                        risk: "理论密度可能偏高。".to_string(),
                    }],
                    basis_notice: "基于本地阅读画像和统计生成。".to_string(),
                    action: None,
                }),
                prompt_version: Some("reading-assistant-chat-v1.3".to_string()),
                input_hash: Some("hash_1".to_string()),
                provider_model: Some("gpt-4o-mini".to_string()),
                error_code: None,
                error_message: None,
                created_at: "101".to_string(),
            },
        )
        .expect("message should insert");

        let messages =
            read_reading_assistant_messages(&connection, "thread_1").expect("messages should read");

        let output = messages[0].output.as_ref().expect("output should restore");
        assert_eq!(
            output.suggestions,
            vec!["帮我判断是否应该比较前两本候选书的取舍。"]
        );
        assert_eq!(output.recommended_books[0].title, "可能性的艺术");
        assert_eq!(output.basis_notice, "基于本地阅读画像和统计生成。");
    }

    #[test]
    fn reading_assistant_history_keeps_insert_order_for_same_second_messages() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        upsert_reading_assistant_thread(
            &connection,
            "thread_1",
            &AssistantContextScope::Global,
            None,
            "我读过哪些理财类书籍",
            &json!({}),
            "100",
        )
        .expect("thread should insert");
        for draft in [
            test_reading_assistant_message(
                "msg_z_user",
                "thread_1",
                "user",
                "我读过哪些理财类书籍",
                "101",
            ),
            test_reading_assistant_message(
                "msg_a_assistant",
                "thread_1",
                "assistant",
                "当前本地明细可验证到 3 本。",
                "101",
            ),
        ] {
            insert_reading_assistant_message(&connection, &draft).expect("message should insert");
        }

        let messages =
            read_reading_assistant_messages(&connection, "thread_1").expect("messages should read");

        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].id, "msg_z_user");
        assert_eq!(messages[1].id, "msg_a_assistant");
    }

    #[test]
    fn reading_assistant_replace_thread_tail_replaces_last_user_message() {
        let mut connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        upsert_reading_assistant_thread(
            &connection,
            "thread_1",
            &AssistantContextScope::Global,
            None,
            "原始问题",
            &json!({}),
            "100",
        )
        .expect("thread should insert");
        for draft in [
            test_reading_assistant_message("msg_u1", "thread_1", "user", "第一问", "101"),
            test_reading_assistant_message("msg_a1", "thread_1", "assistant", "第一答", "102"),
            test_reading_assistant_message("msg_u2", "thread_1", "user", "旧问题", "103"),
            test_reading_assistant_message("msg_a2", "thread_1", "assistant", "旧回答", "104"),
        ] {
            insert_reading_assistant_message(&connection, &draft).expect("message should insert");
        }

        replace_reading_assistant_thread_tail(
            &mut connection,
            "thread_1",
            "msg_u2",
            "msg_u3",
            &AssistantContextScope::Global,
            None,
            "编辑后的问题",
            "200",
        )
        .expect("last user tail should replace");
        update_reading_assistant_message_input_hash(&connection, "msg_u3", "hash_edited")
            .expect("input hash should update");

        let messages =
            read_reading_assistant_messages(&connection, "thread_1").expect("messages should read");
        assert_eq!(messages.len(), 3);
        assert_eq!(messages[0].id, "msg_u1");
        assert_eq!(messages[1].id, "msg_a1");
        assert_eq!(messages[2].id, "msg_u3");
        assert_eq!(messages[2].content, "编辑后的问题");
        assert_eq!(messages[2].input_hash.as_deref(), Some("hash_edited"));
        assert!(!messages.iter().any(|message| message.id == "msg_a2"));
    }

    #[test]
    fn reading_assistant_replace_thread_tail_rejects_non_last_user_message() {
        let mut connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");
        upsert_reading_assistant_thread(
            &connection,
            "thread_1",
            &AssistantContextScope::Global,
            None,
            "原始问题",
            &json!({}),
            "100",
        )
        .expect("thread should insert");
        for draft in [
            test_reading_assistant_message("msg_u1", "thread_1", "user", "第一问", "101"),
            test_reading_assistant_message("msg_a1", "thread_1", "assistant", "第一答", "102"),
            test_reading_assistant_message("msg_u2", "thread_1", "user", "第二问", "103"),
        ] {
            insert_reading_assistant_message(&connection, &draft).expect("message should insert");
        }

        let error = replace_reading_assistant_thread_tail(
            &mut connection,
            "thread_1",
            "msg_u1",
            "msg_u3",
            &AssistantContextScope::Global,
            None,
            "编辑第一问",
            "200",
        )
        .expect_err("non-last user message should be rejected");

        assert_eq!(error.user_message(), "只能编辑最后一条用户消息并重新生成。");
        let messages =
            read_reading_assistant_messages(&connection, "thread_1").expect("messages should read");
        assert_eq!(messages.len(), 3);
        assert!(messages.iter().any(|message| message.id == "msg_u1"));
        assert!(messages.iter().any(|message| message.id == "msg_u2"));
        assert!(!messages.iter().any(|message| message.id == "msg_u3"));
    }

    #[test]
    fn reading_assistant_preferences_default_to_private_boundaries() {
        let connection = Connection::open_in_memory().expect("in-memory db should open");
        initialize_schema(&connection).expect("schema should initialize");

        let preferences =
            read_reading_assistant_preferences(&connection).expect("preferences should read");

        assert!(preferences.use_personalized_context);
        assert!(preferences.use_reading_memory);
        assert!(!preferences.allow_raw_book_notes);
        assert!(preferences.save_conversation_history);
    }

    #[test]
    fn normalize_book_decision_output_limits_candidates_and_requires_decision_fields() {
        let decision = normalize_book_decision_output(
            json!({
                "decisionOverview": "先读《月亮与六便士》，因为它能承接最近的文学主题，同时投入可控。",
                "topCandidates": [
                    {
                        "bookId": "candidate_moon",
                        "title": "月亮与六便士",
                        "author": "毛姆",
                        "rank": 1,
                        "whyNow": "最近文学主题较多，现在读能形成对个人选择的复盘。",
                        "tradeoff": "暂缓效率类书，避免连续读方法论造成输入单一。",
                        "estimatedEffort": "3 个 45 分钟阅读时段",
                        "prerequisiteAction": "先打开详情确认是否仍想读。",
                        "reviewTrigger": "读完第一章后写 3 条关于选择代价的问题。",
                        "basis": "来自本地候选和已生成复盘摘要。"
                    },
                    {
                        "bookId": "candidate_focus",
                        "title": "专注力",
                        "author": "作者",
                        "rank": 2,
                        "whyNow": "可补充当前效率主题。",
                        "tradeoff": "和近期《深度工作》主题接近，信息增量较小。",
                        "estimatedEffort": "2 个阅读时段",
                        "prerequisiteAction": "先看目录。",
                        "reviewTrigger": "读完后更新行动清单。",
                        "basis": "来自本地候选分类。"
                    },
                    {
                        "bookId": "candidate_extra",
                        "title": "应被截断",
                        "rank": 3,
                        "whyNow": "多余",
                        "tradeoff": "多余",
                        "estimatedEffort": "1 小时",
                        "prerequisiteAction": "多余",
                        "reviewTrigger": "多余",
                        "basis": "多余"
                    },
                    {
                        "bookId": "candidate_fourth",
                        "title": "第四本",
                        "rank": 4,
                        "whyNow": "多余",
                        "tradeoff": "多余",
                        "estimatedEffort": "1 小时",
                        "prerequisiteAction": "多余",
                        "reviewTrigger": "多余",
                        "basis": "多余"
                    }
                ],
                "deferredCandidates": [
                    {
                        "bookId": "candidate_focus",
                        "title": "专注力",
                        "reason": "与近期主题重复，先暂缓。"
                    }
                ],
                "nextActions": ["今天先打开《月亮与六便士》详情，确认是否继续读。", "读完第一章后写 3 条选择代价问题。"],
                "referenceFactors": ["habits"],
                "recentReadingWindowDays": 365
            }),
            HashSet::from(["candidate_moon".to_string(), "candidate_focus".to_string()]),
            BookDecisionSourceStats {
                candidate_count: 2,
                summary_count: 1,
                stats_signal_count: 1,
                local_status_count: 2,
            },
            vec!["finished".to_string(), "recent".to_string()],
            Some(60),
            "100".to_string(),
            BOOK_DECISION_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("decision should normalize");

        assert_eq!(decision.top_candidates.len(), 2);
        assert_eq!(decision.top_candidates[0].book_id, "candidate_moon");
        assert_eq!(
            decision.top_candidates[0].why_now,
            "最近文学主题较多，现在读能形成对个人选择的复盘。"
        );
        assert_eq!(decision.deferred_candidates.len(), 1);
        assert_eq!(decision.next_actions.len(), 2);
        assert_eq!(
            decision.reference_factors,
            Some(vec!["finished".to_string(), "recent".to_string()])
        );
        assert_eq!(decision.recent_reading_window_days, Some(60));
        assert_eq!(decision.prompt_version, BOOK_DECISION_PROMPT_VERSION);
        assert_eq!(
            decision.response_format,
            Some(AiResponseFormatKind::JsonSchema)
        );
        assert!(decision.basis_notice.contains("本地候选"));
    }

    #[test]
    fn normalize_book_decision_output_humanizes_internal_action_tokens() {
        let decision = normalize_book_decision_output(
            json!({
                "decisionOverview": "先读《月亮与六便士》，因为它能承接最近的文学主题。",
                "topCandidates": [
                    {
                        "bookId": "candidate_moon",
                        "title": "月亮与六便士",
                        "author": "毛姆",
                        "rank": 1,
                        "whyNow": "最近文学主题较多，现在读能形成对个人选择的复盘。",
                        "tradeoff": "暂缓其他长篇，避免阅读线过多。",
                        "estimatedEffort": "3 个 45 分钟阅读时段",
                        "prerequisiteAction": "先打开详情确认目录。",
                        "reviewTrigger": "读完第一章后写 3 条选择代价问题。",
                        "basis": "来自本地候选。"
                    }
                ],
                "deferredCandidates": [],
                "nextActions": ["openDetails", "scheduleReadingBlock", "postReadReview"]
            }),
            HashSet::from(["candidate_moon".to_string()]),
            BookDecisionSourceStats {
                candidate_count: 1,
                summary_count: 0,
                stats_signal_count: 0,
                local_status_count: 1,
            },
            vec!["habits".to_string()],
            Some(30),
            "100".to_string(),
            BOOK_DECISION_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonObject),
        )
        .expect("decision should normalize");

        assert_eq!(
            decision.next_actions,
            vec![
                "打开《月亮与六便士》详情，确认目录和试读入口。".to_string(),
                "安排一个 30-45 分钟阅读时段，先完成第一段试读。".to_string(),
                "读完后写 3 条复盘：收获、疑问、下一步。".to_string(),
            ]
        );
        assert_eq!(
            decision.response_format,
            Some(AiResponseFormatKind::JsonObject)
        );
    }

    #[test]
    fn ai_output_cache_upserts_and_reads_json() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let draft = AiOutputUpsert {
            feature: "book-notes-summary".to_string(),
            scope_id: "book_1".to_string(),
            prompt_version: "book-notes-summary-v3".to_string(),
            input_hash: "abc123".to_string(),
            output: json!({ "summary": "初版" }),
            source_count: Some(3),
            provider_model: Some("gpt-4o-mini".to_string()),
        };

        upsert_ai_output(&connection, &draft, "100").expect("AI output should save");
        let mut updated = draft.clone();
        updated.output = json!({ "summary": "新版" });
        upsert_ai_output(&connection, &updated, "120").expect("AI output should update");

        let saved = read_ai_output(
            &connection,
            "book-notes-summary",
            "book_1",
            "book-notes-summary-v3",
            "abc123",
        )
        .expect("AI output should query")
        .expect("AI output should exist");

        assert_eq!(saved.output, json!({ "summary": "新版" }));
        assert_eq!(saved.source_count, Some(3));
        assert_eq!(saved.created_at, "100");
        assert_eq!(saved.updated_at, "120");
    }

    #[test]
    fn preferred_book_notes_summary_output_uses_full_asset_before_legacy_cache() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");

        let legacy = AiOutputUpsert {
            feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
            scope_id: "book_1".to_string(),
            prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
            input_hash: "legacy_hash".to_string(),
            output: json!({ "overview": "旧版" }),
            source_count: Some(2),
            provider_model: Some("legacy-model".to_string()),
        };
        upsert_ai_output(&connection, &legacy, "100").expect("legacy cache should save");

        let full = AiOutputUpsert {
            feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
            scope_id: "book_1".to_string(),
            prompt_version: BOOK_NOTES_SUMMARY_FULL_PROMPT_VERSION.to_string(),
            input_hash: "full_hash".to_string(),
            output: json!({ "overview": "全量版" }),
            source_count: Some(5),
            provider_model: Some("full-model".to_string()),
        };
        upsert_ai_output(&connection, &full, "90").expect("full cache should save");

        let preferred = read_preferred_book_notes_summary_output(&connection, "book_1")
            .expect("preferred cache should query")
            .expect("preferred cache should exist");

        assert_eq!(
            preferred.prompt_version,
            BOOK_NOTES_SUMMARY_FULL_PROMPT_VERSION
        );
        assert_eq!(preferred.input_hash, "full_hash");
        assert_eq!(preferred.provider_model.as_deref(), Some("full-model"));
    }

    #[test]
    fn preferred_book_notes_summary_output_falls_back_to_legacy_cache() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let legacy = AiOutputUpsert {
            feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
            scope_id: "book_1".to_string(),
            prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
            input_hash: "legacy_hash".to_string(),
            output: json!({ "overview": "旧版" }),
            source_count: Some(2),
            provider_model: Some("legacy-model".to_string()),
        };
        upsert_ai_output(&connection, &legacy, "100").expect("legacy cache should save");

        let preferred = read_preferred_book_notes_summary_output(&connection, "book_1")
            .expect("preferred cache should query")
            .expect("legacy cache should be returned");

        assert_eq!(preferred.prompt_version, BOOK_NOTES_SUMMARY_PROMPT_VERSION);
        assert_eq!(preferred.input_hash, "legacy_hash");
    }

    #[test]
    fn reading_stats_review_uses_latest_cache_when_input_hash_changes() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let output = json!({
            "overview": "旧缓存复盘",
            "rhythmInsights": ["旧节奏"],
            "preferenceInsights": ["旧偏好"],
            "focusItems": ["旧重点"],
            "nextActions": ["旧行动"],
            "sourceStats": {
                "mode": "overall",
                "baseTime": 0,
                "bucketCount": 1,
                "longestItemCount": 1,
                "categoryCount": 1
            },
            "generatedAt": "100",
            "promptVersion": READING_STATS_REVIEW_PROMPT_VERSION,
            "basisNotice": "基于结构化阅读统计生成，不包含笔记正文或书籍全文。"
        });
        let old_draft = AiOutputUpsert {
            feature: READING_STATS_REVIEW_FEATURE.to_string(),
            scope_id: "overall:0".to_string(),
            prompt_version: READING_STATS_REVIEW_PROMPT_VERSION.to_string(),
            input_hash: "old_hash".to_string(),
            output,
            source_count: Some(3),
            provider_model: Some("gpt-5.2".to_string()),
        };
        upsert_ai_output(&connection, &old_draft, "100").expect("old cache should save");

        let latest = read_latest_ai_output(
            &connection,
            READING_STATS_REVIEW_FEATURE,
            "overall:0",
            READING_STATS_REVIEW_PROMPT_VERSION,
        )
        .expect("latest cache should query")
        .expect("latest cache should exist");
        let stats = map_reading_stats_response(
            "overall",
            &json!({ "baseTime": 0, "totalReadTime": 120, "readDays": 2 }),
            Some(0),
        );
        let response = cached_reading_stats_review_response(
            &stats,
            "new_hash",
            latest,
            Some("统计已变化，使用最近缓存。".to_string()),
        )
        .expect("stale cache response should build");

        assert_eq!(response.source, BookAiSummarySource::StaleCache);
        assert_eq!(response.input_hash, "new_hash");
        assert_eq!(response.cached_updated_at, Some("100".to_string()));
        assert_eq!(response.review.overview, "旧缓存复盘");
        assert_eq!(response.review.response_format, None);
    }

    #[test]
    fn cached_reading_route_response_backfills_missing_stage_from_current_input() {
        let cached = AiCachedOutputRecord {
            feature: READING_ROUTE_FEATURE.to_string(),
            scope_id: "book:book_deep_work".to_string(),
            prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
            input_hash: "old_hash".to_string(),
            output: json!({
                "routeOverview": "先完成关键阅读，再输出 1 页复盘。",
                "books": [{
                    "bookId": "book_deep_work",
                    "title": "深度工作",
                    "author": "卡尔·纽波特",
                    "order": 1,
                    "role": "当前书",
                    "readingPurpose": "今天先读当前进度后的下一段，确认 1 个最难坚持的专注场景。",
                    "estimatedEffort": "1 个 45 分钟阅读时段",
                    "localStatus": "reading",
                    "basis": "当前进度 55%，已进入深入推进阶段。"
                }],
                "dependencies": [],
                "reviewCheckpoints": [{
                    "timing": "读完这一段后",
                    "question": "哪条专注规则最值得本周先试一次？",
                    "suggestedOutput": "写 3 条观察，并选 1 条作为本周实验。"
                }],
                "nextActions": ["今天读 45 分钟并写 3 条专注观察，完成标准：选出 1 条本周实验。"],
                "sourceStats": {
                    "currentBookCount": 1,
                    "candidateCount": 0,
                    "summaryCount": 0,
                    "statsSignalCount": 0,
                    "localStatusCount": 1
                },
                "generatedAt": "100",
                "promptVersion": READING_ROUTE_PROMPT_VERSION,
                "basisNotice": "基于本地缓存生成。"
            }),
            source_count: Some(2),
            provider_model: Some("deepseek-v3".to_string()),
            created_at: "100".to_string(),
            updated_at: "100".to_string(),
        };

        let response = cached_reading_route_response(
            "book_deep_work",
            "book:book_deep_work",
            "new_hash",
            cached,
            Some(ReadingStageSignal {
                stage: "deepening".to_string(),
                label: "深入推进".to_string(),
                progress_percent: 55,
                refresh_reason: None,
            }),
            None,
        )
        .expect("cached route should parse");

        assert_eq!(response.input_hash, "new_hash");
        assert_eq!(
            response.route.reading_stage,
            Some(ReadingStageSignal {
                stage: "deepening".to_string(),
                label: "深入推进".to_string(),
                progress_percent: 55,
                refresh_reason: None,
            })
        );
        assert_eq!(response.route.response_format, None);
    }

    #[test]
    fn book_summary_list_reads_latest_per_book() {
        let mut connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 0, 0, 0, 0, 0, '{}', '100')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("book should save");

        for (hash, overview, updated_at) in [("old", "旧复盘", "100"), ("new", "新复盘", "120")]
        {
            upsert_ai_output(
                &connection,
                &AiOutputUpsert {
                    feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                    scope_id: "book_1".to_string(),
                    prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                    input_hash: hash.to_string(),
                    output: json!({
                        "overview": overview,
                        "keyIdeas": [],
                        "myFocus": [],
                        "actionItems": [],
                        "themeTags": [],
                        "representativeQuotes": [],
                        "reflectionQuestions": [],
                        "sourceStats": {
                            "highlightCount": 1,
                            "thoughtCount": 0,
                            "bookmarkCount": 0,
                            "chapterCount": 0,
                            "includedHighlightCount": 1,
                            "includedThoughtCount": 0
                        },
                        "generatedAt": updated_at,
                        "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                        "basisNotice": "基于本地笔记生成，不代表整本书全文内容。"
                    }),
                    source_count: Some(1),
                    provider_model: Some("gpt-5.2".to_string()),
                },
                updated_at,
            )
            .expect("summary cache should save");
        }

        let mut feedback = AiReviewFeedbackState::default();
        feedback.action_items.insert(
            "0:写一页复盘".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("已完成".to_string()),
                updated_at: "2024-01-01T00:00:00.000Z".to_string(),
            },
        );
        save_ai_review_feedback(&mut connection, "book-review", "book_1", "new", feedback)
            .expect("feedback should save");

        let items = read_book_summary_list(&connection).expect("summary list should read");

        assert_eq!(items.len(), 1);
        assert_eq!(items[0].book_id, "book_1");
        assert_eq!(items[0].title, "深度工作");
        assert_eq!(items[0].overview, "新复盘");
        assert_eq!(items[0].cached_updated_at, "120");
        assert_eq!(items[0].feedback_count, 1);
    }

    #[test]
    fn ai_asset_summaries_group_guides_and_reviews_by_book() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 2, 3, 0, 5, 0, '{}', '100')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("notebook book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 72, NULL, NULL, NULL, '{}', '110')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note, created_at, updated_at
                ) VALUES (?1, 'book', 'reading', ?2, ?3, NULL, '效率', NULL, '100', '110')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("reading state should insert");

        for (scope_id, hash, updated_at) in [
            ("book:book_1", "single_hash", "120"),
            ("book:book_1:candidates:abc123", "cross_hash", "130"),
        ] {
            upsert_ai_output(
                &connection,
                &AiOutputUpsert {
                    feature: "reading-route".to_string(),
                    scope_id: scope_id.to_string(),
                    prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                    input_hash: hash.to_string(),
                    output: json!({ "asset": scope_id }),
                    source_count: Some(1),
                    provider_model: Some("gpt-5.2".to_string()),
                },
                updated_at,
            )
            .expect("route cache should save");
        }
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "book_1".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "summary_hash".to_string(),
                output: json!({
                    "overview": "book review",
                    "keyIdeas": [],
                    "myFocus": [],
                    "actionItems": [],
                    "themeTags": [],
                    "representativeQuotes": [],
                    "reflectionQuestions": [],
                    "readingStage": {
                        "stage": "deepening",
                        "label": "深入推进",
                        "progressPercent": 55
                    },
                    "sourceStats": {
                        "highlightCount": 1,
                        "thoughtCount": 0,
                        "bookmarkCount": 0,
                        "chapterCount": 0,
                        "includedHighlightCount": 1,
                        "includedThoughtCount": 0
                    },
                    "generatedAt": "140",
                    "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                    "basisNotice": "基于本地笔记生成。"
                }),
                source_count: Some(5),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "140",
        )
        .expect("summary cache should save");

        let summaries = read_ai_asset_summaries(&connection).expect("asset summaries should read");

        assert_eq!(summaries.len(), 1);
        let summary = &summaries[0];
        assert_eq!(summary.book_id, "book_1");
        assert_eq!(summary.title, "深度工作");
        assert_eq!(summary.author, Some("卡尔".to_string()));
        assert_eq!(summary.progress, Some(72));
        assert_eq!(summary.reading_stage.as_deref(), Some("closing"));
        assert_eq!(summary.local_status.as_deref(), Some("reading"));
        assert!(summary.has_single_guide);
        assert_eq!(summary.cross_route_count, 1);
        assert!(summary.has_book_review);
        assert_eq!(summary.refresh_state, "suggested");
        assert_eq!(summary.refresh_reason.as_deref(), Some("stage_changed"));
        assert_eq!(summary.updated_at.as_deref(), Some("140"));
    }

    #[test]
    fn ai_asset_summaries_do_not_suggest_stage_refresh_when_latest_route_stage_matches_current_stage(
    ) {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 2, 3, 0, 5, 0, '{}', '100')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("notebook book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 55, NULL, NULL, NULL, '{}', '110')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");

        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: "reading-route".to_string(),
                scope_id: "book:book_1".to_string(),
                prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                input_hash: "single_hash".to_string(),
                output: json!({
                    "routeOverview": "阅读路线",
                    "books": [{ "bookId": "book_1", "title": "深度工作" }],
                    "dependencies": [],
                    "reviewCheckpoints": [],
                    "nextActions": ["今天读 30 分钟并写 3 条记录。"],
                    "readingStage": {
                        "stage": "deepening",
                        "label": "深入推进",
                        "progressPercent": 55
                    },
                    "sourceStats": {
                        "currentBookCount": 1,
                        "candidateCount": 0,
                        "summaryCount": 0,
                        "statsSignalCount": 0,
                        "localStatusCount": 0
                    },
                    "generatedAt": "140",
                    "promptVersion": READING_ROUTE_PROMPT_VERSION,
                    "basisNotice": "基于本地输入生成。"
                }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "140",
        )
        .expect("route cache should save");

        let summaries = read_ai_asset_summaries(&connection).expect("asset summaries should read");

        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].refresh_state, "none");
        assert_eq!(summaries[0].refresh_reason, None);
    }

    #[test]
    fn ai_asset_summaries_prefer_notes_changed_when_notebook_updates_after_latest_asset() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 4, 6, 0, 10, 0, '{}', '220')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("notebook book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 72, NULL, NULL, NULL, '{}', '110')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: "reading-route".to_string(),
                scope_id: "book:book_1".to_string(),
                prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                input_hash: "single_hash".to_string(),
                output: json!({ "asset": "book:book_1" }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "140",
        )
        .expect("route cache should save");

        let summaries = read_ai_asset_summaries(&connection).expect("asset summaries should read");

        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].refresh_state, "suggested");
        assert_eq!(
            summaries[0].refresh_reason.as_deref(),
            Some("notes_changed")
        );
    }

    #[test]
    fn ai_asset_summaries_mark_stalled_when_last_read_is_long_ago() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let last_read_at = 1_700_000_000_i64;
        let asset_updated_at = (last_read_at + 30 * 24 * 60 * 60 + 10).to_string();
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 1, 1, 0, 2, 0, '{}', '100')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("notebook book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 10, NULL, NULL, NULL, '{}', '110')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note, created_at, updated_at
                ) VALUES (?1, 'book', 'reading', ?2, ?3, NULL, '效率', NULL, '100', '110')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("reading state should insert");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, is_top, is_secret, is_finished,
                    last_read_at, raw_json, updated_at
                ) VALUES (?1, 'book', ?2, ?3, NULL, '效率', 0, 0, 0, 1, '{}', '110')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("shelf entry should insert");
        connection
            .execute(
                "UPDATE shelf_entries SET last_read_at = ?2 WHERE id = ?1",
                rusqlite::params!["book_1", last_read_at],
            )
            .expect("shelf entry last_read_at should update");
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: "reading-route".to_string(),
                scope_id: "book:book_1".to_string(),
                prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                input_hash: "single_hash".to_string(),
                output: json!({ "asset": "book:book_1" }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            &asset_updated_at,
        )
        .expect("route cache should save");

        let summaries = read_ai_asset_summaries(&connection).expect("asset summaries should read");

        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].refresh_state, "suggested");
        assert_eq!(summaries[0].refresh_reason.as_deref(), Some("stalled"));
    }

    #[test]
    fn ai_asset_detail_groups_current_refs_without_exposing_output_json() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES
                    ('book_1', '深度工作', '卡尔', NULL, 2, 3, 0, 5, 0, '{}', '100'),
                    ('book_2', '刻意练习', '作者', NULL, 1, 1, 0, 2, 0, '{}', '100')
                ",
                [],
            )
            .expect("books should insert");

        for (scope_id, hash, books, updated_at) in [
            (
                "book:book_1",
                "single_hash",
                json!([{ "bookId": "book_1", "title": "深度工作" }]),
                "120",
            ),
            (
                "book:book_1:candidates:abc123",
                "main_cross_hash",
                json!([
                    { "bookId": "book_1", "title": "深度工作" },
                    { "bookId": "book_2", "title": "刻意练习" }
                ]),
                "130",
            ),
            (
                "book:book_2:candidates:def456",
                "participant_cross_hash",
                json!([
                    { "bookId": "book_2", "title": "刻意练习" },
                    { "bookId": "book_1", "title": "深度工作" }
                ]),
                "135",
            ),
        ] {
            upsert_ai_output(
                &connection,
                &AiOutputUpsert {
                    feature: "reading-route".to_string(),
                    scope_id: scope_id.to_string(),
                    prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                    input_hash: hash.to_string(),
                    output: json!({
                        "routeOverview": "阅读路线",
                        "books": books,
                        "dependencies": [],
                        "reviewCheckpoints": [],
                        "nextActions": ["今天读 30 分钟并写 3 条记录。"],
                        "sourceStats": {
                            "currentBookCount": 1,
                            "candidateCount": 0,
                            "summaryCount": 0,
                            "statsSignalCount": 0,
                            "localStatusCount": 0
                        },
                        "generatedAt": updated_at,
                        "promptVersion": READING_ROUTE_PROMPT_VERSION,
                        "basisNotice": "基于本地输入生成。"
                    }),
                    source_count: Some(1),
                    provider_model: Some("gpt-5.2".to_string()),
                },
                updated_at,
            )
            .expect("route cache should save");
        }
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "book_1".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "summary_hash".to_string(),
                output: json!({
                    "overview": "复盘概览",
                    "keyIdeas": [],
                    "myFocus": [],
                    "actionItems": [],
                    "themeTags": [],
                    "representativeQuotes": [],
                    "reflectionQuestions": [],
                    "sourceStats": {
                        "highlightCount": 1,
                        "thoughtCount": 0,
                        "bookmarkCount": 0,
                        "chapterCount": 0,
                        "includedHighlightCount": 1,
                        "includedThoughtCount": 0
                    },
                    "generatedAt": "140",
                    "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                    "basisNotice": "基于本地笔记生成。"
                }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "140",
        )
        .expect("summary cache should save");

        let detail = read_ai_asset_detail(&connection, "book_1")
            .expect("detail should read")
            .expect("detail should exist");

        assert_eq!(detail.book_id, "book_1");
        assert_eq!(detail.title, "深度工作");
        assert_eq!(
            detail
                .current_guide
                .as_ref()
                .map(|item| item.scope_id.as_str()),
            Some("book:book_1")
        );
        assert_eq!(detail.main_cross_routes.len(), 1);
        assert_eq!(
            detail.main_cross_routes[0].scope_id,
            "book:book_1:candidates:abc123"
        );
        assert_eq!(detail.participant_cross_routes.len(), 1);
        assert_eq!(
            detail.participant_cross_routes[0].scope_id,
            "book:book_2:candidates:def456"
        );
        assert_eq!(
            detail
                .current_book_review
                .as_ref()
                .map(|item| item.scope_id.as_str()),
            Some("book_1")
        );
        assert_eq!(
            detail
                .current_book_review
                .as_ref()
                .map(|item| item.feature.as_str()),
            Some("book-review")
        );
        assert_eq!(detail.main_cross_routes[0].generated_at, "130");
    }

    #[test]
    fn ai_asset_detail_exposes_refresh_reason_for_current_book_assets() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 4, 6, 0, 10, 0, '{}', '220')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("notebook book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 72, NULL, NULL, NULL, '{}', '110')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: "reading-route".to_string(),
                scope_id: "book:book_1".to_string(),
                prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                input_hash: "single_hash".to_string(),
                output: json!({
                    "routeOverview": "阅读路线",
                    "books": [{ "bookId": "book_1", "title": "深度工作" }],
                    "dependencies": [],
                    "reviewCheckpoints": [],
                    "nextActions": ["今天读 30 分钟并写 3 条记录。"],
                    "sourceStats": {
                        "currentBookCount": 1,
                        "candidateCount": 0,
                        "summaryCount": 0,
                        "statsSignalCount": 0,
                        "localStatusCount": 0
                    },
                    "generatedAt": "140",
                    "promptVersion": READING_ROUTE_PROMPT_VERSION,
                    "basisNotice": "基于本地输入生成。"
                }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "140",
        )
        .expect("route cache should save");

        let detail = read_ai_asset_detail(&connection, "book_1")
            .expect("detail should read")
            .expect("detail should exist");

        assert_eq!(detail.refresh_state, "suggested");
        assert_eq!(detail.refresh_reason.as_deref(), Some("notes_changed"));
    }

    #[test]
    fn ai_asset_version_detail_reads_route_content_with_stage_and_basis_notice() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 1, 2, 0, 3, 0, '{}', '220')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("notebook book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 72, NULL, NULL, NULL, '{}', '110')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");

        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: "reading-route".to_string(),
                scope_id: "book:book_1".to_string(),
                prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                input_hash: "route_hash".to_string(),
                output: json!({
                    "routeOverview": "先收束主线，再整理方法论。",
                    "books": [{
                        "bookId": "book_1",
                        "title": "深度工作",
                        "author": "卡尔",
                        "order": 1,
                        "role": "当前主书",
                        "readingPurpose": "完成本书主线梳理",
                        "estimatedEffort": "2 天",
                        "localStatus": "reading",
                        "basis": "当前进度已进入收束整理阶段"
                    }],
                    "dependencies": [],
                    "reviewCheckpoints": [{
                        "timing": "读完最后两章后",
                        "question": "本书的方法论能否迁移到当前工作流？",
                        "suggestedOutput": "写 1 页复盘，并给出 2 个可执行动作"
                    }],
                    "nextActions": ["今天整理本书专注工作清单，输出 3 条本周可执行动作。"],
                    "sourceStats": {
                        "currentBookCount": 1,
                        "candidateCount": 0,
                        "summaryCount": 1,
                        "statsSignalCount": 0,
                        "localStatusCount": 1
                    },
                    "generatedAt": "140",
                    "promptVersion": READING_ROUTE_PROMPT_VERSION,
                    "basisNotice": "基于本地缓存、进度和已生成复盘得出，不代表远端计划。",
                    "readingStage": {
                        "stage": "closing",
                        "label": "收束整理",
                        "progressPercent": 72
                    }
                }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "140",
        )
        .expect("route cache should save");

        let detail =
            read_ai_asset_version_detail(&connection, "reading-route", "book:book_1", "route_hash")
                .expect("detail should read")
                .expect("detail should exist");

        assert_eq!(detail.feature, "reading-route");
        assert_eq!(detail.scope_id, "book:book_1");
        assert_eq!(detail.input_hash, "route_hash");
        assert_eq!(detail.prompt_version, READING_ROUTE_PROMPT_VERSION);
        assert_eq!(detail.generated_at, "140");
        assert_eq!(detail.updated_at, "140");
        assert_eq!(detail.provider_model.as_deref(), Some("gpt-5.2"));
        assert_eq!(detail.reading_stage.as_deref(), Some("closing"));
        assert_eq!(detail.reading_stage_label.as_deref(), Some("收束整理"));
        assert_eq!(detail.progress, Some(72));
        assert_eq!(detail.refresh_reason.as_deref(), Some("notes_changed"));
        assert_eq!(
            detail.basis_notice,
            "基于本地缓存、进度和已生成复盘得出，不代表远端计划。"
        );
        assert!(detail.book_summary.is_none());
        assert_eq!(
            detail
                .reading_route
                .as_ref()
                .map(|item| item.route_overview.as_str()),
            Some("先收束主线，再整理方法论。")
        );
        assert_eq!(
            detail
                .reading_route
                .as_ref()
                .and_then(|item| item.reading_stage.as_ref())
                .map(|item| item.stage.as_str()),
            Some("closing")
        );
    }

    #[test]
    fn ai_asset_version_detail_reads_book_review_content_with_source_stats_and_quotes() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 3, 5, 1, 9, 0, '{}', '220')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("notebook book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 100, NULL, NULL, 999, '{}', '210')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");

        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "book_1".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "summary_hash".to_string(),
                output: json!({
                    "overview": "这本书最大的价值在于重建专注工作的执行边界。",
                    "keyIdeas": ["深度工作需要主动排除浅层干扰"],
                    "myFocus": ["把方法迁移到日常排期"],
                    "actionItems": ["本周固定两段无打扰时段"],
                    "themeTags": ["专注", "执行"],
                    "representativeQuotes": [{
                        "quote": "专注不是意志力，而是环境设计。",
                        "reason": "这句话直接对应当前工作流改造。",
                        "chapter": "第 8 章",
                        "noteType": "thought"
                    }],
                    "reflectionQuestions": ["如果只能保留一个动作，我会选哪一个？"],
                    "sourceStats": {
                        "highlightCount": 5,
                        "thoughtCount": 3,
                        "bookmarkCount": 1,
                        "chapterCount": 4,
                        "includedHighlightCount": 4,
                        "includedThoughtCount": 2
                    },
                    "generatedAt": "240",
                    "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                    "basisNotice": "仅基于本地笔记与划线生成，不代表整本书全文。 ",
                    "readingStage": {
                        "stage": "completed",
                        "label": "完成归档",
                        "progressPercent": 100
                    }
                }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "240",
        )
        .expect("summary cache should save");

        let detail =
            read_ai_asset_version_detail(&connection, "book-review", "book_1", "summary_hash")
                .expect("detail should read")
                .expect("detail should exist");

        assert_eq!(detail.feature, "book-review");
        assert_eq!(detail.scope_id, "book_1");
        assert_eq!(detail.input_hash, "summary_hash");
        assert_eq!(detail.prompt_version, BOOK_NOTES_SUMMARY_PROMPT_VERSION);
        assert_eq!(detail.generated_at, "240");
        assert_eq!(detail.updated_at, "240");
        assert_eq!(detail.reading_stage.as_deref(), Some("completed"));
        assert_eq!(detail.reading_stage_label.as_deref(), Some("完成归档"));
        assert_eq!(detail.progress, Some(100));
        assert_eq!(detail.refresh_reason.as_deref(), Some("completed"));
        assert_eq!(detail.reading_route, None);
        assert_eq!(
            detail
                .book_summary
                .as_ref()
                .map(|item| item.overview.as_str()),
            Some("这本书最大的价值在于重建专注工作的执行边界。")
        );
        assert_eq!(
            detail
                .book_summary
                .as_ref()
                .map(|item| item.source_stats.highlight_count),
            Some(5)
        );
        assert_eq!(
            detail
                .book_summary
                .as_ref()
                .and_then(|item| item.representative_quotes.first())
                .map(|item| item.chapter.as_deref()),
            Some(Some("第 8 章"))
        );
    }

    #[test]
    fn ai_asset_version_detail_returns_none_when_cache_record_missing() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");

        let detail = read_ai_asset_version_detail(
            &connection,
            "reading-route",
            "book:missing",
            "missing_hash",
        )
        .expect("detail should read");

        assert!(detail.is_none());
    }

    #[test]
    fn ai_asset_version_history_lists_prior_route_versions_for_same_scope() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 2, 4, 0, 6, 0, '{}', '220')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 72, NULL, NULL, NULL, '{}', '210')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");

        for (input_hash, updated_at, stage, label, progress_percent) in [
            ("route_hash_v1", "120", "framing", "建立主线", 28),
            ("route_hash_v2", "140", "deepening", "深入推进", 55),
            ("route_hash_v3", "160", "closing", "收束整理", 72),
        ] {
            upsert_ai_output(
                &connection,
                &AiOutputUpsert {
                    feature: "reading-route".to_string(),
                    scope_id: "book:book_1".to_string(),
                    prompt_version: READING_ROUTE_PROMPT_VERSION.to_string(),
                    input_hash: input_hash.to_string(),
                    output: json!({
                        "routeOverview": format!("版本 {input_hash}"),
                        "books": [{
                            "bookId": "book_1",
                            "title": "深度工作",
                            "author": "卡尔",
                            "order": 1,
                            "role": "当前主书",
                            "readingPurpose": "推进主线",
                            "estimatedEffort": "2 天",
                            "localStatus": "reading",
                            "basis": "基于当前阶段生成"
                        }],
                        "dependencies": [],
                        "reviewCheckpoints": [],
                        "nextActions": ["今天继续读 45 分钟并写 3 条记录。"],
                        "sourceStats": {
                            "currentBookCount": 1,
                            "candidateCount": 0,
                            "summaryCount": 0,
                            "statsSignalCount": 0,
                            "localStatusCount": 1
                        },
                        "generatedAt": updated_at,
                        "promptVersion": READING_ROUTE_PROMPT_VERSION,
                        "basisNotice": "基于本地缓存生成。",
                        "readingStage": {
                            "stage": stage,
                            "label": label,
                            "progressPercent": progress_percent
                        }
                    }),
                    source_count: Some(1),
                    provider_model: Some("gpt-5.2".to_string()),
                },
                updated_at,
            )
            .expect("route cache should save");
        }

        let versions = read_ai_asset_version_history(&connection, "reading-route", "book:book_1")
            .expect("history should read");

        assert_eq!(versions.len(), 2);
        assert_eq!(versions[0].input_hash, "route_hash_v2");
        assert_eq!(versions[0].reading_stage.as_deref(), Some("deepening"));
        assert_eq!(versions[0].reading_stage_label.as_deref(), Some("深入推进"));
        assert_eq!(versions[0].progress, Some(72));
        assert_eq!(versions[0].refresh_reason.as_deref(), Some("notes_changed"));
        assert!(!versions[0].is_current);
        assert_eq!(
            versions[0]
                .previous_version
                .as_ref()
                .map(|version| version.input_hash.as_str()),
            Some("route_hash_v1")
        );
        assert_eq!(versions[1].input_hash, "route_hash_v1");
        assert!(versions[1].previous_version.is_none());
    }

    #[test]
    fn ai_asset_version_history_lists_prior_book_review_versions_for_same_book() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 3, 5, 0, 8, 0, '{}', '260')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("book should insert");
        connection
            .execute(
                "
                INSERT INTO book_progress (
                    book_id, progress_percent, chapter_uid,
                    record_reading_time_seconds, finish_time, raw_json, updated_at
                ) VALUES (?1, 100, NULL, NULL, 999, '{}', '250')
                ",
                rusqlite::params!["book_1"],
            )
            .expect("progress should insert");

        for (input_hash, updated_at, overview, stage, label, progress_percent) in [
            (
                "summary_hash_v1",
                "180",
                "第一版复盘",
                "deepening",
                "深入推进",
                60,
            ),
            (
                "summary_hash_v2",
                "220",
                "第二版复盘",
                "closing",
                "收束整理",
                88,
            ),
            (
                "summary_hash_v3",
                "240",
                "第三版复盘",
                "completed",
                "完成归档",
                100,
            ),
        ] {
            upsert_ai_output(
                &connection,
                &AiOutputUpsert {
                    feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                    scope_id: "book_1".to_string(),
                    prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                    input_hash: input_hash.to_string(),
                    output: json!({
                        "overview": overview,
                        "keyIdeas": [],
                        "myFocus": [],
                        "actionItems": [],
                        "themeTags": [],
                        "representativeQuotes": [],
                        "reflectionQuestions": [],
                        "sourceStats": {
                            "highlightCount": 5,
                            "thoughtCount": 3,
                            "bookmarkCount": 0,
                            "chapterCount": 4,
                            "includedHighlightCount": 4,
                            "includedThoughtCount": 2
                        },
                        "generatedAt": updated_at,
                        "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                        "basisNotice": "仅基于本地笔记生成。",
                        "readingStage": {
                            "stage": stage,
                            "label": label,
                            "progressPercent": progress_percent
                        }
                    }),
                    source_count: Some(1),
                    provider_model: Some("gpt-5.2".to_string()),
                },
                updated_at,
            )
            .expect("summary cache should save");
        }

        let versions = read_ai_asset_version_history(&connection, "book-review", "book_1")
            .expect("history should read");

        assert_eq!(versions.len(), 2);
        assert_eq!(versions[0].input_hash, "summary_hash_v2");
        assert_eq!(versions[0].title.as_deref(), Some("《深度工作》书籍复盘"));
        assert_eq!(versions[0].reading_stage.as_deref(), Some("closing"));
        assert_eq!(
            versions[0]
                .previous_version
                .as_ref()
                .map(|version| version.input_hash.as_str()),
            Some("summary_hash_v1")
        );
        assert_eq!(versions[1].input_hash, "summary_hash_v1");
        assert_eq!(versions[1].title.as_deref(), Some("《深度工作》书籍复盘"));
        assert!(versions[1].previous_version.is_none());
    }

    #[test]
    fn ai_asset_book_review_ref_uses_book_title_not_overview() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 3, 5, 0, 8, 0, '{}', '260')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("book should insert");
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "book_1".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "summary_hash_v1".to_string(),
                output: json!({
                    "overview": "这是一个很长的概要，不应该被当作标题。",
                    "keyIdeas": [],
                    "myFocus": [],
                    "actionItems": [],
                    "themeTags": [],
                    "representativeQuotes": [],
                    "reflectionQuestions": [],
                    "sourceStats": {
                        "highlightCount": 1,
                        "thoughtCount": 0,
                        "bookmarkCount": 0,
                        "chapterCount": 0,
                        "includedHighlightCount": 1,
                        "includedThoughtCount": 0
                    },
                    "generatedAt": "180",
                    "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                    "basisNotice": "基于本地笔记生成。"
                }),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "180",
        )
        .expect("summary cache should save");

        let version_detail =
            read_ai_asset_version_detail(&connection, "book-review", "book_1", "summary_hash_v1");
        assert_eq!(
            version_detail
                .expect("version detail should read")
                .expect("version detail should exist")
                .title
                .as_deref(),
            Some("《深度工作》书籍复盘")
        );
        assert_eq!(
            read_ai_asset_detail(&connection, "book_1")
                .expect("detail should read")
                .expect("detail should exist")
                .current_book_review
                .as_ref()
                .and_then(|item| item.title.as_deref()),
            Some("《深度工作》书籍复盘")
        );
    }

    #[test]
    fn book_summary_export_items_read_latest_cache_without_note_rows() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let output = json!({
            "overview": "缓存复盘",
            "keyIdeas": [],
            "myFocus": [],
            "actionItems": [],
            "themeTags": [],
            "representativeQuotes": [],
            "reflectionQuestions": [],
            "sourceStats": {
                "highlightCount": 1,
                "thoughtCount": 0,
                "bookmarkCount": 0,
                "chapterCount": 0,
                "includedHighlightCount": 1,
                "includedThoughtCount": 0
            },
            "generatedAt": "120",
            "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
            "basisNotice": "基于本地笔记生成，不代表整本书全文内容。"
        });
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, ?2, ?3, NULL, 0, 0, 0, 0, 0, '{}', '100')
                ",
                rusqlite::params!["book_1", "深度工作", "卡尔"],
            )
            .expect("book should save");

        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "book_1".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "hash_1".to_string(),
                output: output.clone(),
                source_count: Some(1),
                provider_model: Some("gpt-5.2".to_string()),
            },
            "120",
        )
        .expect("summary cache should save");

        let items = read_book_summary_export_items(&connection, Some(&["book_1".to_string()]))
            .expect("export items should read");

        assert_eq!(
            items,
            vec![BookSummaryExportItem {
                book_id: "book_1".to_string(),
                title: "深度工作".to_string(),
                author: Some("卡尔".to_string()),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "hash_1".to_string(),
                provider_model: Some("gpt-5.2".to_string()),
                cached_updated_at: "120".to_string(),
                summary: serde_json::from_value(output).expect("summary should parse"),
            }]
        );
        let notes = read_local_book_notes(&connection, "book_1")
            .expect("book metadata can produce an empty note record");
        assert_eq!(notes.exportable_count, 0);
        assert!(notes.chapter_groups.is_empty());
    }

    #[test]
    fn book_summary_export_feedback_uses_latest_summary_input_hash() {
        let mut connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let output = json!({
            "overview": "缓存复盘",
            "keyIdeas": [],
            "myFocus": [],
            "actionItems": ["写一页复盘"],
            "themeTags": [],
            "representativeQuotes": [],
            "reflectionQuestions": ["你如何定义成功？"],
            "sourceStats": {
                "highlightCount": 1,
                "thoughtCount": 0,
                "bookmarkCount": 0,
                "chapterCount": 0,
                "includedHighlightCount": 1,
                "includedThoughtCount": 0
            },
            "generatedAt": "120",
            "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
            "basisNotice": "基于本地笔记生成，不代表整本书全文内容。"
        });
        upsert_ai_output(
            &connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "book_1".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "hash_1".to_string(),
                output,
                source_count: Some(1),
                provider_model: None,
            },
            "120",
        )
        .expect("summary cache should save");
        let mut feedback = AiReviewFeedbackState::default();
        feedback.action_items.insert(
            "0:写一页复盘".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("已完成初稿".to_string()),
                updated_at: "2024-01-01T00:00:00.000Z".to_string(),
            },
        );
        save_ai_review_feedback(&mut connection, "book-review", "book_1", "hash_1", feedback)
            .expect("feedback should save");

        let item = read_book_summary_export_items(&connection, Some(&["book_1".to_string()]))
            .expect("export items should read")
            .pop()
            .expect("one export item should exist");
        let loaded_feedback =
            read_ai_review_feedback(&connection, "book-review", &item.book_id, &item.input_hash)
                .expect("feedback should load");

        assert_eq!(
            loaded_feedback.action_items["0:写一页复盘"].note.as_deref(),
            Some("已完成初稿")
        );
    }

    #[test]
    fn book_summary_export_index_includes_cache_metadata() {
        let item = BookSummaryExportItem {
            book_id: "book_1".to_string(),
            title: "深度工作".to_string(),
            author: Some("卡尔".to_string()),
            prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
            input_hash: "hash_1".to_string(),
            provider_model: Some("gpt-5.2".to_string()),
            cached_updated_at: "120".to_string(),
            summary: serde_json::from_value(json!({
                "overview": "缓存复盘",
                "keyIdeas": [],
                "myFocus": [],
                "actionItems": [],
                "themeTags": [],
                "representativeQuotes": [],
                "reflectionQuestions": [],
                "sourceStats": {
                    "highlightCount": 1,
                    "thoughtCount": 0,
                    "bookmarkCount": 0,
                    "chapterCount": 0,
                    "includedHighlightCount": 1,
                    "includedThoughtCount": 0
                },
                "generatedAt": "120",
                "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                "basisNotice": "基于本地笔记生成，不代表整本书全文内容。"
            }))
            .expect("summary should parse"),
        };

        let markdown = serialize_book_summary_export_index(
            "wxreadmaster-book-reviews-130",
            "130",
            &[("深度工作-ai-summary-130.md".to_string(), item)],
        );

        assert!(markdown.contains("# 书籍复盘导出索引"));
        assert!(markdown.contains("深度工作"));
        assert!(markdown.contains("深度工作-ai-summary-130.md"));
        assert!(markdown.contains("gpt-5.2"));
        assert!(markdown.contains("缓存更新：120"));
    }

    #[test]
    fn summarize_book_notes_requires_credential_after_cache_miss() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        insert_book_notes_fixture(&connection, "book_1");
        let notes =
            read_local_book_notes(&connection, "book_1").expect("local notes should be readable");
        let summary_input = build_summary_input(&notes, None).expect("summary input should build");
        let input_hash = stable_hash_json(&summary_input.payload).expect("hash should build");

        let cached = read_ai_output(
            &connection,
            BOOK_NOTES_SUMMARY_FEATURE,
            "book_1",
            BOOK_NOTES_SUMMARY_PROMPT_VERSION,
            &input_hash,
        )
        .expect("cache should query");
        assert!(cached.is_none());
        let error =
            require_ai_credential_for_uncached_summary(Err(AiServiceError::MissingCredential))
                .expect_err("missing credential should block uncached generation");

        assert_eq!(error.code(), "ai_credential_missing");
        assert_eq!(error.user_message(), "还没有保存 AI API Key。");
    }

    #[test]
    fn summarize_book_notes_update_context_changes_input_hash() {
        let connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        insert_book_notes_fixture(&connection, "book_1");
        let notes =
            read_local_book_notes(&connection, "book_1").expect("local notes should be readable");

        let without_context =
            build_summary_input(&notes, None).expect("summary input should build");
        let mut action_items = HashMap::new();
        action_items.insert(
            "action-1".to_string(),
            AiFeedbackExportRecord {
                status: "已完成".to_string(),
                note: Some("已写完 500 字笔记".to_string()),
                updated_at: "2026-05-23T00:00:00Z".to_string(),
            },
        );
        let update_context = BookSummaryUpdateContext {
            source_input_hash: "source-hash-1".to_string(),
            feedback: AiReviewFeedbackExport {
                action_items,
                reflection_questions: HashMap::new(),
            },
        };
        let with_context = build_summary_input(&notes, Some(&update_context))
            .expect("summary input with update context should build");

        let without_hash = stable_hash_json(&without_context.payload).expect("hash should build");
        let with_hash = stable_hash_json(&with_context.payload).expect("hash should build");

        assert_ne!(without_hash, with_hash);
        assert!(with_context
            .payload
            .as_object()
            .expect("summary payload should be an object")
            .contains_key("updateContext"));
    }

    #[test]
    fn book_summary_update_context_requires_matching_scope_and_real_feedback() {
        let mut connection = Connection::open_in_memory().expect("in-memory database should open");
        initialize_schema(&connection).expect("schema should initialize");
        let mut feedback = AiReviewFeedbackState::default();
        feedback.reflection_questions.insert(
            "0:这本书改变了什么判断？".to_string(),
            AiFeedbackExportRecord {
                status: "completed".to_string(),
                note: Some("明确了接下来先收敛输入源".to_string()),
                updated_at: "2026-05-23T00:00:00Z".to_string(),
            },
        );
        save_ai_review_feedback(
            &mut connection,
            "book-review",
            "book_1",
            "summary-hash-v1",
            feedback,
        )
        .expect("feedback should save");

        let matching_update = BookAiSummaryUpdateContext {
            feature: "book-review".to_string(),
            scope_id: "book_1".to_string(),
            input_hash: "summary-hash-v1".to_string(),
        };

        assert!(resolve_book_summary_update_context(
            &connection,
            "book_2",
            Some(matching_update.clone()),
        )
        .expect("update context should resolve")
        .is_none());
        assert!(resolve_book_summary_update_context(
            &connection,
            "book_1",
            Some(BookAiSummaryUpdateContext {
                feature: "reading-route".to_string(),
                ..matching_update.clone()
            }),
        )
        .expect("update context should resolve")
        .is_none());
        assert!(resolve_book_summary_update_context(
            &connection,
            "book_1",
            Some(BookAiSummaryUpdateContext {
                input_hash: "summary-hash-empty".to_string(),
                ..matching_update.clone()
            }),
        )
        .expect("empty feedback should resolve")
        .is_none());

        let context =
            resolve_book_summary_update_context(&connection, "book_1", Some(matching_update))
                .expect("update context should resolve")
                .expect("matching book summary update should include feedback");

        assert_eq!(context.source_input_hash, "summary-hash-v1");
        assert_eq!(
            context.feedback.reflection_questions["0:这本书改变了什么判断？"]
                .note
                .as_deref(),
            Some("明确了接下来先收敛输入源")
        );
    }

    #[test]
    fn humanize_review_text_rewrites_seconds_and_timestamps() {
        let text = "本月总阅读时长 7112秒，单次高峰时段出现在 1777996800 对应的时间（3739秒）。";
        let output = humanize_review_text(text);

        assert!(output.contains("1小时58分钟"));
        assert!(output.contains("1小时2分钟"));
        assert!(!output.contains("7112秒"));
        assert!(!output.contains("3739秒"));
        assert!(!output.contains("1777996800"));
    }

    #[test]
    fn chat_completions_url_accepts_root_v1_or_full_endpoint() {
        assert_eq!(
            chat_completions_url("https://api.example.com"),
            "https://api.example.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://api.example.com/v1/"),
            "https://api.example.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://api.example.com/v1/chat/completions"),
            "https://api.example.com/v1/chat/completions"
        );
    }

    #[test]
    fn models_url_accepts_root_v1_models_or_chat_endpoint() {
        assert_eq!(
            models_url("https://api.example.com"),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            models_url("https://api.example.com/v1/"),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            models_url("https://api.example.com/v1/models"),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            models_url("https://api.example.com/v1/chat/completions"),
            "https://api.example.com/v1/models"
        );
    }

    #[test]
    fn parse_provider_model_list_reads_openai_compatible_response() {
        let models = parse_provider_model_list(&json!({
            "object": "list",
            "data": [
                { "id": "gpt-4o-mini", "owned_by": "openai" },
                { "id": "deepseek-chat", "ownedBy": "deepseek" },
                { "id": "" },
                { "object": "model" }
            ]
        }))
        .expect("model list should parse");

        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "gpt-4o-mini");
        assert_eq!(models[0].owned_by.as_deref(), Some("openai"));
        assert_eq!(models[1].id, "deepseek-chat");
        assert_eq!(models[1].owned_by.as_deref(), Some("deepseek"));
    }

    #[test]
    fn build_chat_completion_payload_allows_large_json_outputs() {
        let payload = build_chat_completion_payload(
            "deepseekv4pro",
            "system",
            &json!({ "books": [1, 2, 3, 4, 5, 6] }),
            default_json_object_response_format(),
        );

        assert!(
            payload["max_tokens"].as_i64().unwrap_or_default() >= 4000,
            "reading route JSON output must not be truncated by a small token cap"
        );
        assert_eq!(payload["response_format"]["type"], "json_object");
    }

    #[test]
    fn build_chat_completion_payload_accepts_json_schema_response_format() {
        let payload = build_chat_completion_payload(
            "deepseekv4pro",
            "system",
            &json!({ "book": "deep-work" }),
            json!({
                "type": "json_schema",
                "json_schema": {
                    "name": "reading_route_response",
                    "strict": true,
                    "schema": reading_route_json_schema()
                }
            }),
        );

        assert_eq!(payload["response_format"]["type"], "json_schema");
        assert_eq!(
            payload["response_format"]["json_schema"]["name"],
            "reading_route_response"
        );
        assert_eq!(
            payload["response_format"]["json_schema"]["schema"]["required"][5],
            "readingStage"
        );
    }

    #[test]
    fn build_chat_completion_payload_can_omit_response_format() {
        let payload = build_chat_completion_payload_without_response_format(
            "deepseek-v4-flash",
            "system",
            &json!({ "question": "她是谁？" }),
        );

        assert!(payload.get("response_format").is_none());
        assert_eq!(payload["model"], "deepseek-v4-flash");
    }

    #[test]
    fn build_chat_completion_probe_payload_uses_small_json_probe() {
        let payload = build_chat_completion_probe_payload(
            "deepseek-chat",
            Some(default_json_object_response_format()),
        );

        assert_eq!(payload["model"], "deepseek-chat");
        assert_eq!(payload["max_tokens"], 30);
        assert_eq!(payload["response_format"]["type"], "json_object");
        assert!(payload["messages"][1]["content"]
            .as_str()
            .unwrap_or_default()
            .contains("{\"ok\":true}"));
    }

    #[test]
    fn provider_capability_probe_schema_requires_ok_boolean() {
        let schema = provider_capability_probe_json_schema();

        assert_eq!(schema["additionalProperties"], false);
        assert_eq!(schema["required"][0], "ok");
        assert_eq!(schema["properties"]["ok"]["type"], "boolean");
    }

    #[test]
    fn provider_capability_probe_recommends_strictest_supported_policy() {
        assert_eq!(
            recommend_response_format_policy(
                AiProviderCapabilityStatus::Passed,
                AiProviderCapabilityStatus::Passed
            ),
            AiResponseFormatPolicy::JsonSchemaFirst
        );
        assert_eq!(
            recommend_response_format_policy(
                AiProviderCapabilityStatus::Passed,
                AiProviderCapabilityStatus::Failed
            ),
            AiResponseFormatPolicy::JsonObjectFirst
        );
        assert_eq!(
            recommend_response_format_policy(
                AiProviderCapabilityStatus::Failed,
                AiProviderCapabilityStatus::Failed
            ),
            AiResponseFormatPolicy::NoResponseFormatFirst
        );
    }

    #[test]
    fn book_notes_summary_json_schema_requires_quote_structure() {
        let schema = book_notes_summary_json_schema();

        assert_eq!(schema["required"][0], "overview");
        assert_eq!(schema["required"][5], "representativeQuotes");
        assert_eq!(schema["required"][7], "feedbackOutcomeSummary");
        assert_eq!(
            schema["properties"]["representativeQuotes"]["items"]["required"][2],
            "chapter"
        );
        assert_eq!(
            schema["properties"]["representativeQuotes"]["items"]["required"][3],
            "noteType"
        );
        assert_eq!(
            schema["properties"]["representativeQuotes"]["items"]["properties"]["noteType"]["enum"]
                [1],
            "想法"
        );
    }

    fn assert_strict_schema_required_fields(schema: &Value, path: &str) {
        let Some(object) = schema.as_object() else {
            return;
        };

        if let Some(properties) = object.get("properties").and_then(Value::as_object) {
            let required = object
                .get("required")
                .and_then(Value::as_array)
                .unwrap_or_else(|| panic!("{path} must declare required for properties"));
            let required = required
                .iter()
                .filter_map(Value::as_str)
                .collect::<HashSet<_>>();

            for property_name in properties.keys() {
                assert!(
                    required.contains(property_name.as_str()),
                    "{path} is missing required property {property_name}"
                );
                assert_strict_schema_required_fields(
                    &properties[property_name],
                    &format!("{path}.properties.{property_name}"),
                );
            }
        }

        if let Some(items) = object.get("items") {
            assert_strict_schema_required_fields(items, &format!("{path}.items"));
        }

        for keyword in ["allOf", "anyOf", "oneOf"] {
            if let Some(branches) = object.get(keyword).and_then(Value::as_array) {
                for (index, branch) in branches.iter().enumerate() {
                    assert_strict_schema_required_fields(
                        branch,
                        &format!("{path}.{keyword}[{index}]"),
                    );
                }
            }
        }
    }

    #[test]
    fn strict_response_schemas_require_every_declared_property() {
        let schemas = [
            ("book_notes_summary", book_notes_summary_json_schema()),
            ("reading_stats_review", reading_stats_review_json_schema()),
            ("reading_route", reading_route_json_schema()),
            ("book_decision", book_decision_json_schema()),
            (
                "local_reader_selection_question",
                local_reader_selection_question_json_schema(),
            ),
            ("reading_assistant", reading_assistant_json_schema()),
            (
                "provider_capability_probe",
                provider_capability_probe_json_schema(),
            ),
        ];

        for (name, schema) in schemas {
            assert_strict_schema_required_fields(&schema, name);
        }
    }

    #[test]
    fn reading_stats_review_json_schema_requires_core_sections() {
        let schema = reading_stats_review_json_schema();

        assert_eq!(schema["required"][0], "overview");
        assert_eq!(schema["required"][1], "rhythmInsights");
        assert_eq!(schema["required"][4], "nextActions");
        assert_eq!(
            schema["properties"]["readingPersona"]["type"],
            json!(["object", "null"])
        );
        assert_eq!(
            schema["properties"]["readingPersona"]["properties"]["summary"]["type"],
            "string"
        );
        assert_eq!(
            schema["properties"]["readingPersona"]["required"],
            json!(["summary", "suggestion"])
        );
        assert!(schema["required"]
            .as_array()
            .expect("required should be an array")
            .iter()
            .any(|item| item == "readingPersona"));
    }

    #[test]
    fn book_decision_json_schema_requires_ranked_candidates() {
        let schema = book_decision_json_schema();

        assert_eq!(schema["required"][0], "decisionOverview");
        assert!(schema["properties"]["topCandidates"]["items"]["required"]
            .as_array()
            .expect("top candidate required should be an array")
            .iter()
            .any(|item| item == "estimatedEffort"));
        assert_eq!(
            schema["properties"]["deferredCandidates"]["items"]["required"][2],
            "reason"
        );
    }

    #[test]
    fn detect_unsupported_json_schema_provider_response() {
        assert!(is_unsupported_json_schema_response(
            "AI Provider 返回 HTTP 400：response_format json_schema is not supported by this model."
        ));
        assert!(is_unsupported_json_schema_response(
            "AI Provider 返回 HTTP 400：Unknown parameter: response_format.json_schema.strict"
        ));
        assert!(is_unsupported_json_schema_response(
            "AI Provider 返回 HTTP 400：This response_format type is unavailable now"
        ));
        assert!(!is_unsupported_json_schema_response(
            "AI 返回内容不是有效 JSON。"
        ));
    }

    #[test]
    fn stable_hash_json_is_independent_of_object_key_order() {
        let left = stable_hash_json(&json!({ "b": 2, "a": { "d": 4, "c": 3 } }))
            .expect("hash should build");
        let right = stable_hash_json(&json!({ "a": { "c": 3, "d": 4 }, "b": 2 }))
            .expect("hash should build");

        assert_eq!(left, right);
    }

    #[test]
    fn quick_summary_sampling_is_stable_and_covers_chapters() {
        let candidates = (0..12)
            .map(|index| SummaryNoteCandidate {
                index,
                source_id: format!("note-{index}"),
                chapter_key: format!("chapter-{}", index % 4),
                chapter_sort_key: format!("chapter-{}", index % 4),
                priority: super::stable_sampling_hash(&[
                    "book-1",
                    super::BOOK_NOTES_SUMMARY_SAMPLING_VERSION,
                    "highlight",
                    &format!("note-{index}"),
                ]),
            })
            .collect::<Vec<_>>();
        let reordered = candidates.iter().rev().cloned().collect::<Vec<_>>();

        let first = select_summary_candidates(&candidates, 4, "book-1", "highlight");
        let second = select_summary_candidates(&reordered, 4, "book-1", "highlight");
        assert_eq!(first.indices, second.indices);
        assert_eq!(first.indices.len(), 4);
        assert_eq!(first.chapter_keys.len(), 4);
    }

    #[test]
    fn quick_summary_sampling_returns_all_candidates_below_budget_in_canonical_order() {
        let candidates = vec![
            SummaryNoteCandidate {
                index: 0,
                source_id: "note-b".to_string(),
                chapter_key: "chapter-b".to_string(),
                chapter_sort_key: "chapter-b".to_string(),
                priority: "02".to_string(),
            },
            SummaryNoteCandidate {
                index: 1,
                source_id: "note-a".to_string(),
                chapter_key: "chapter-a".to_string(),
                chapter_sort_key: "chapter-a".to_string(),
                priority: "01".to_string(),
            },
        ];

        let selected = select_summary_candidates(&candidates, 20, "book-1", "thought");
        let ids = selected
            .indices
            .iter()
            .map(|index| candidates[*index].source_id.as_str())
            .collect::<Vec<_>>();

        assert_eq!(ids, vec!["note-a", "note-b"]);
        assert_eq!(selected.chapter_keys.len(), 2);
    }

    #[test]
    fn quick_summary_input_applies_independent_highlight_and_thought_budgets() {
        let highlights = (0..100)
            .map(|index| HighlightRecord {
                bookmark_id: format!("highlight-{index}"),
                book_id: "book-1".to_string(),
                chapter_uid: Some((index % 10) as i64),
                chapter_title: Some(format!("第 {} 章", index % 10)),
                mark_text: format!("划线 {index}"),
                create_time: Some(index as i64),
                range_text: None,
                deep_link: None,
                raw_json: "{}".to_string(),
            })
            .collect::<Vec<_>>();
        let thoughts = (0..50)
            .map(|index| ThoughtRecord {
                review_id: format!("thought-{index}"),
                book_id: "book-1".to_string(),
                content: format!("想法 {index}"),
                abstract_text: None,
                create_time: Some(index as i64),
                star: None,
                chapter_name: Some(format!("第 {} 章", index % 10)),
                chapter_uid: Some((index % 10) as i64),
                range_text: None,
                deep_link: None,
                is_finish: None,
                raw_json: "{}".to_string(),
            })
            .collect::<Vec<_>>();
        let notes = BookNotesRecord {
            book_id: "book-1".to_string(),
            book: None,
            highlights,
            thoughts,
            chapters: Vec::new(),
            chapter_groups: Vec::new(),
            bookmark_count: 0,
            exportable_count: 150,
            bookmark_content_notice: String::new(),
        };

        let input = build_summary_input(&notes, None).expect("summary input should build");
        let payload_highlights = input.payload["notes"]["highlights"]
            .as_array()
            .expect("highlights should be an array");
        let payload_thoughts = input.payload["notes"]["thoughts"]
            .as_array()
            .expect("thoughts should be an array");

        assert_eq!(payload_highlights.len(), 80);
        assert_eq!(payload_thoughts.len(), 20);
        assert_eq!(input.source_stats.included_highlight_count, 80);
        assert_eq!(input.source_stats.included_thought_count, 20);
        assert_eq!(
            input
                .source_stats
                .selection
                .as_ref()
                .map(|selection| selection.covered_chapter_count),
            Some(10)
        );
    }

    #[test]
    fn extract_chat_completion_json_reads_message_content() {
        let value = extract_chat_completion_json(
            reqwest::StatusCode::OK,
            json!({
                "choices": [{
                    "message": {
                        "content": "{\"overview\":\"概览\",\"keyIdeas\":[\"观点\"]}"
                    }
                }]
            }),
        )
        .expect("content JSON should parse");

        assert_eq!(value["overview"], "概览");
    }

    #[test]
    fn extract_chat_completion_json_reads_message_content_text_parts() {
        let value = extract_chat_completion_json(
            reqwest::StatusCode::OK,
            json!({
                "choices": [{
                    "message": {
                        "content": [
                            {
                                "type": "text",
                                "text": "{\"overview\":\"概览\",\"keyIdeas\":[\"观点\"]}"
                            }
                        ]
                    }
                }]
            }),
        )
        .expect("content text parts JSON should parse");

        assert_eq!(value["overview"], "概览");
    }

    #[test]
    fn extract_chat_completion_json_reads_markdown_fenced_content() {
        let value = extract_chat_completion_json(
            reqwest::StatusCode::OK,
            json!({
                "choices": [{
                    "message": {
                        "content": "```json\n{\"overview\":\"概览\",\"keyIdeas\":[\"观点\"]}\n```"
                    }
                }]
            }),
        )
        .expect("fenced content JSON should parse");

        assert_eq!(value["overview"], "概览");
    }

    #[test]
    fn extract_chat_completion_json_reads_json_object_from_wrapped_content() {
        let value = extract_chat_completion_json(
            reqwest::StatusCode::OK,
            json!({
                "choices": [{
                    "message": {
                        "content": "下面是 JSON：\n{\"overview\":\"概览\",\"keyIdeas\":[\"观点\"]}\n请查收。"
                    }
                }]
            }),
        )
        .expect("wrapped content JSON should parse");

        assert_eq!(value["overview"], "概览");
    }

    #[test]
    fn extract_chat_completion_json_reports_truncated_provider_output() {
        let error = extract_chat_completion_json(
            reqwest::StatusCode::OK,
            json!({
                "choices": [{
                    "finish_reason": "length",
                    "message": {
                        "content": "{\"overview\":\"概览\",\"keyIdeas\":[\"观点\"]"
                    }
                }]
            }),
        )
        .expect_err("truncated provider output should be explicit");

        assert_eq!(
            error.user_message(),
            "AI 返回内容被模型截断，请重新生成或减少候选书数量。"
        );
    }

    #[test]
    fn extract_chat_completion_json_keeps_provider_error_message() {
        let error = extract_chat_completion_json(
            reqwest::StatusCode::BAD_REQUEST,
            json!({
                "error": {
                    "message": "model not found"
                }
            }),
        )
        .expect_err("provider error should be returned");

        assert_eq!(
            error.user_message(),
            "AI Provider 返回 HTTP 400：model not found"
        );
    }

    #[test]
    fn provider_network_user_message_includes_http_status() {
        assert_eq!(
            provider_network_user_message("HTTP 404"),
            "AI Provider 请求失败（HTTP 404）。请检查 Base URL 是否为 OpenAI-compatible 地址、模型是否可用，或稍后重试。"
        );
        assert_eq!(
            provider_network_user_message("HTTP 502：上游网关返回 Bad Gateway"),
            "AI Provider 请求失败（HTTP 502）。请检查 Base URL 是否为 OpenAI-compatible 地址、模型是否可用，或稍后重试。"
        );
        assert_eq!(
            provider_network_http_status("HTTP 502：上游网关返回 Bad Gateway"),
            Some(502)
        );
    }

    #[test]
    fn response_format_bad_gateway_retries_only_for_formatted_attempt() {
        let bad_gateway = AiServiceError::ProviderNetwork("HTTP 502".to_string());
        let service_unavailable = AiServiceError::ProviderNetwork("HTTP 503".to_string());

        assert!(should_retry_json_format_attempt(&bad_gateway, true));
        assert!(!should_retry_json_format_attempt(&bad_gateway, false));
        assert!(!should_retry_json_format_attempt(
            &service_unavailable,
            true
        ));
    }

    #[test]
    fn normalize_summary_output_adds_local_metadata() {
        let summary = normalize_summary_output(
            json!({
                "overview": "概览",
                "keyIdeas": ["观点一"],
                "myFocus": ["关注点"],
                "actionItems": ["行动"],
                "themeTags": ["专注"],
                "representativeQuotes": [{
                    "quote": "原文摘录",
                    "reason": "可以代表关注点",
                    "chapter": "第一章",
                    "noteType": "划线"
                }],
                "reflectionQuestions": ["我能如何应用？"],
                "feedbackOutcomeSummary": {
                    "summary": "上一版已完成观点整理，本次聚焦复盘输出。",
                    "appliedChanges": ["不再重复生成观点整理", "保留现实应用输出"]
                }
            }),
            BookAiSummarySourceStats {
                highlight_count: 1,
                thought_count: 1,
                bookmark_count: 0,
                chapter_count: 1,
                included_highlight_count: 1,
                included_thought_count: 1,
                selection: None,
            },
            "100".to_string(),
            "book-notes-summary-v3",
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("summary should normalize");

        assert_eq!(summary.overview, "概览");
        assert_eq!(summary.key_ideas, vec!["观点一".to_string()]);
        assert_eq!(summary.generated_at, "100");
        assert_eq!(summary.prompt_version, "book-notes-summary-v3");
        assert_eq!(
            summary.response_format,
            Some(AiResponseFormatKind::JsonSchema)
        );
        assert_eq!(summary.theme_tags, vec!["专注".to_string()]);
        assert_eq!(summary.representative_quotes[0].quote, "原文摘录");
        assert_eq!(
            summary.reflection_questions,
            vec!["我能如何应用？".to_string()]
        );
        assert_eq!(
            summary
                .feedback_outcome_summary
                .as_ref()
                .map(|item| item.summary.as_str()),
            Some("上一版已完成观点整理，本次聚焦复盘输出。")
        );
        assert_eq!(
            summary
                .feedback_outcome_summary
                .as_ref()
                .map(|item| item.applied_changes.clone()),
            Some(vec![
                "不再重复生成观点整理".to_string(),
                "保留现实应用输出".to_string()
            ])
        );
    }

    #[test]
    fn normalize_summary_output_reads_common_provider_aliases() {
        let summary = normalize_summary_output(
            json!({
                "summary": {
                    "摘要": "别名概览",
                    "关键观点": [{ "text": "观点对象" }],
                    "我的关注点": ["关注点"],
                    "行动项": ["行动"],
                    "主题标签": ["标签"],
                    "代表性摘录": [{
                        "text": "原文摘录",
                        "explanation": "别名理由",
                        "chapterTitle": "第二章",
                        "type": "highlight"
                    }],
                    "复盘问题": [{ "question": "如何应用？" }]
                }
            }),
            BookAiSummarySourceStats {
                highlight_count: 1,
                thought_count: 1,
                bookmark_count: 0,
                chapter_count: 1,
                included_highlight_count: 1,
                included_thought_count: 1,
                selection: None,
            },
            "100".to_string(),
            "book-notes-summary-v3",
            Some(AiResponseFormatKind::JsonObject),
        )
        .expect("summary aliases should normalize");

        assert_eq!(summary.overview, "别名概览");
        assert_eq!(summary.key_ideas, vec!["观点对象".to_string()]);
        assert_eq!(summary.theme_tags, vec!["标签".to_string()]);
        assert_eq!(
            summary.response_format,
            Some(AiResponseFormatKind::JsonObject)
        );
        assert_eq!(summary.representative_quotes[0].reason, "别名理由");
        assert_eq!(
            summary.representative_quotes[0].chapter,
            Some("第二章".to_string())
        );
        assert_eq!(summary.representative_quotes[0].note_type, "划线");
        assert_eq!(summary.reflection_questions, vec!["如何应用？".to_string()]);
    }

    #[test]
    fn normalize_outputs_ignore_invalid_feedback_outcome_summary() {
        let summary = normalize_summary_output(
            json!({
                "overview": "概览",
                "keyIdeas": ["观点一"],
                "myFocus": ["关注点"],
                "actionItems": ["行动"],
                "themeTags": ["专注"],
                "representativeQuotes": [{
                    "quote": "原文摘录",
                    "reason": "可以代表关注点",
                    "chapter": "第一章",
                    "noteType": "划线"
                }],
                "reflectionQuestions": ["我能如何应用？"],
                "feedbackOutcomeSummary": {
                    "appliedChanges": ["缺少 summary 时应忽略"]
                }
            }),
            BookAiSummarySourceStats {
                highlight_count: 1,
                thought_count: 1,
                bookmark_count: 0,
                chapter_count: 1,
                included_highlight_count: 1,
                included_thought_count: 1,
                selection: None,
            },
            "100".to_string(),
            "book-notes-summary-v3",
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("summary should normalize without optional feedback outcome summary");

        assert_eq!(summary.overview, "概览");
        assert!(summary.feedback_outcome_summary.is_none());

        let route = normalize_reading_route_output(
            json!({
                "routeOverview": "围绕《深度工作》先完成关键阅读，再输出 1 页复盘。",
                "books": [{
                    "bookId": "book_deep_work",
                    "title": "深度工作",
                    "author": "卡尔·纽波特",
                    "order": 1,
                    "role": "当前书",
                    "readingPurpose": "今天先读当前进度后的下一段，确认专注工作最难坚持的 1 个场景。",
                    "estimatedEffort": "1 个 45 分钟阅读时段",
                    "localStatus": "reading",
                    "basis": "当前进度 55%，已进入深入推进阶段。"
                }],
                "dependencies": [],
                "reviewCheckpoints": [{
                    "timing": "读完这一段后",
                    "question": "哪条专注规则最值得本周先试一次？",
                    "suggestedOutput": "写 3 条观察，并选 1 条作为本周实验，完成标准：能落实到具体场景。"
                }],
                "nextActions": ["今天读 45 分钟并写 3 条专注观察，完成标准：选出 1 条本周实验。"],
                "feedbackOutcomeSummary": {
                    "summary": ""
                }
            }),
            HashSet::from(["book_deep_work".to_string()]),
            ReadingRouteSourceStats {
                current_book_count: 1,
                candidate_count: 0,
                summary_count: 0,
                stats_signal_count: 0,
                local_status_count: 1,
            },
            None,
            "100".to_string(),
            READING_ROUTE_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("route should normalize without optional feedback outcome summary");

        assert_eq!(route.books.len(), 1);
        assert!(route.feedback_outcome_summary.is_none());
    }

    #[test]
    fn normalize_summary_output_rejects_missing_overview() {
        let error = normalize_summary_output(
            json!({
                "keyIdeas": ["观点一"]
            }),
            BookAiSummarySourceStats {
                highlight_count: 1,
                thought_count: 0,
                bookmark_count: 0,
                chapter_count: 1,
                included_highlight_count: 1,
                included_thought_count: 0,
                selection: None,
            },
            "100".to_string(),
            "book-notes-summary-v3",
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect_err("missing overview should fail");

        assert_eq!(
            error.user_message(),
            "AI 返回缺少 overview 概览字段，请重新生成。"
        );
    }

    #[test]
    fn normalize_reading_route_output_falls_back_when_route_overview_missing() {
        let route = normalize_reading_route_output(
            json!({
                "books": [{
                    "bookId": "book_deep_work",
                    "title": "深度工作",
                    "author": "卡尔·纽波特",
                    "order": 1,
                    "role": "方法基座",
                    "readingPurpose": "读完第2章并提炼专注训练方法。",
                    "estimatedEffort": "2 个 45 分钟深度阅读时段",
                    "localStatus": "reviewing",
                    "basis": "当前进度约25%，优先完成第2章到第3章。"
                }],
                "dependencies": [],
                "reviewCheckpoints": [{
                    "timing": "读完第3章后",
                    "question": "哪些专注方法可以在本周执行？",
                    "suggestedOutput": "写3条专注行动，并为每条补1个完成标准。"
                }],
                "nextActions": ["今天安排45分钟读完第2章，完成标准：输出3条专注行动。"],
                "feedbackOutcomeSummary": {
                    "summary": "上一版已完成基础整理，本次转为验证行动。",
                    "appliedChanges": ["跳过已完成整理", "保留验证问题", "压缩下一步行动", "忽略多余变化"]
                }
            }),
            HashSet::from(["book_deep_work".to_string()]),
            ReadingRouteSourceStats {
                current_book_count: 1,
                candidate_count: 0,
                summary_count: 1,
                stats_signal_count: 0,
                local_status_count: 1,
            },
            Some(ReadingStageSignal {
                stage: "framing".to_string(),
                label: "建立主线".to_string(),
                progress_percent: 25,
                refresh_reason: None,
            }),
            "100".to_string(),
            READING_ROUTE_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("route should normalize without routeOverview");

        assert!(route.route_overview.contains("《深度工作》"));
        assert!(route.route_overview.contains("关键阅读"));
        assert_eq!(route.books.len(), 1);
        assert_eq!(route.books[0].book_id, "book_deep_work");
        assert_eq!(route.review_checkpoints.len(), 1);
        assert_eq!(
            route.response_format,
            Some(AiResponseFormatKind::JsonSchema)
        );
        assert_eq!(
            route.next_actions,
            vec!["今天安排45分钟读完第2章，完成标准：输出3条专注行动。".to_string()]
        );
        assert_eq!(
            route
                .feedback_outcome_summary
                .as_ref()
                .map(|item| item.summary.as_str()),
            Some("上一版已完成基础整理，本次转为验证行动。")
        );
        assert_eq!(
            route
                .feedback_outcome_summary
                .as_ref()
                .map(|item| item.applied_changes.clone()),
            Some(vec![
                "跳过已完成整理".to_string(),
                "保留验证问题".to_string(),
                "压缩下一步行动".to_string()
            ])
        );
    }

    #[test]
    fn normalize_reading_route_output_removes_internal_signal_names() {
        let route = normalize_reading_route_output(
            json!({
                "routeOverview": "根据 latestStatsReview.nextActions 与 currentCore 安排本书阅读。",
                "books": [{
                    "bookId": "book_deep_work",
                    "title": "深度工作",
                    "author": "卡尔·纽波特",
                    "order": 1,
                    "role": "当前书",
                    "readingPurpose": "读完第2章并整理当前书的核心问题。",
                    "estimatedEffort": "2 个 45 分钟阅读时段，参考 latestStatsReview.nextActions。",
                    "localStatus": "reviewing",
                    "basis": "来自 latestStatsSignals 和 summary 为空的输入，当前范围为第2章到第3章。"
                }],
                "dependencies": [],
                "reviewCheckpoints": [{
                    "timing": "读到全书约25%时",
                    "question": "currentCore 提到的关键点是什么？",
                    "suggestedOutput": "写3条关键点，并为每条补1个完成标准，参考 latestStatsReview.rhythmInsights。"
                }],
                "nextActions": ["今天阅读45分钟并把 currentCore 写进计划，完成标准：输出3条关键点。", "参考 latestStatsReview.nextActions 安排短读。"]
            }),
            HashSet::from(["book_deep_work".to_string()]),
            ReadingRouteSourceStats {
                current_book_count: 1,
                candidate_count: 0,
                summary_count: 0,
                stats_signal_count: 1,
                local_status_count: 1,
            },
            None,
            "100".to_string(),
            READING_ROUTE_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("route should normalize");

        let mut visible_text = route.route_overview.clone();
        for book in &route.books {
            visible_text.push_str(&book.role);
            visible_text.push_str(&book.reading_purpose);
            visible_text.push_str(&book.estimated_effort);
            if let Some(local_status) = book.local_status.as_deref() {
                visible_text.push_str(local_status);
            }
            visible_text.push_str(&book.basis);
        }
        for checkpoint in &route.review_checkpoints {
            visible_text.push_str(&checkpoint.timing);
            visible_text.push_str(&checkpoint.question);
            visible_text.push_str(&checkpoint.suggested_output);
        }
        for action in &route.next_actions {
            visible_text.push_str(action);
        }

        assert!(!visible_text.contains("currentCore"));
        assert!(!visible_text.contains("latestStats"));
        assert!(!visible_text.contains("sourceStats"));
        assert!(!visible_text.contains("candidateCount"));
        assert!(!route.route_overview.contains("currentCore"));
        assert!(!route.route_overview.contains("latestStats"));
        assert!(!route.route_overview.contains("sourceStats"));
        assert_eq!(
            route.response_format,
            Some(AiResponseFormatKind::JsonSchema)
        );
        assert!(route.route_overview.contains("阅读"));
    }

    #[test]
    fn normalize_single_book_route_rejects_generic_guidance_without_concrete_output() {
        let error = normalize_reading_route_output(
            json!({
                "routeOverview": "建立稳定长读习惯并完成整书复盘沉淀。",
                "books": [{
                    "bookId": "book_deep_work",
                    "title": "深度工作",
                    "author": "卡尔·纽波特",
                    "order": 1,
                    "role": "当前书",
                    "readingPurpose": "建立稳定长读习惯并完成整书复盘沉淀。",
                    "estimatedEffort": "持续推进",
                    "localStatus": "reviewing",
                    "basis": "来自当前输入。"
                }],
                "dependencies": [],
                "reviewCheckpoints": [{
                    "timing": "读完后",
                    "question": "如何复盘这本书？",
                    "suggestedOutput": "整理一份复盘。"
                }],
                "nextActions": ["继续阅读并复盘"]
            }),
            HashSet::from(["book_deep_work".to_string()]),
            ReadingRouteSourceStats {
                current_book_count: 1,
                candidate_count: 0,
                summary_count: 0,
                stats_signal_count: 1,
                local_status_count: 1,
            },
            None,
            "100".to_string(),
            READING_ROUTE_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect_err("generic single-book guidance should fail");

        assert_eq!(
            error.user_message(),
            "AI 返回的单书阅读指南缺少具体阅读范围、复盘输出或验收标准，请重新生成。"
        );
    }

    #[test]
    fn normalize_reading_route_output_falls_back_to_current_book_stage_when_missing() {
        let route = normalize_reading_route_output(
            json!({
                "routeOverview": "围绕《深度工作》先完成关键阅读，再输出 1 页复盘。",
                "books": [{
                    "bookId": "book_deep_work",
                    "title": "深度工作",
                    "author": "卡尔·纽波特",
                    "order": 1,
                    "role": "当前书",
                    "readingPurpose": "今天先读当前进度后的下一段，确认专注工作最难坚持的 1 个场景。",
                    "estimatedEffort": "1 个 45 分钟阅读时段",
                    "localStatus": "reading",
                    "basis": "当前进度 55%，已进入深入推进阶段。"
                }],
                "dependencies": [],
                "reviewCheckpoints": [{
                    "timing": "读完这一段后",
                    "question": "哪条专注规则最值得本周先试一次？",
                    "suggestedOutput": "写 3 条观察，并选 1 条作为本周实验，完成标准：能落实到具体场景。"
                }],
                "nextActions": ["今天读 45 分钟并写 3 条专注观察，完成标准：选出 1 条本周实验。"]
            }),
            HashSet::from(["book_deep_work".to_string()]),
            ReadingRouteSourceStats {
                current_book_count: 1,
                candidate_count: 0,
                summary_count: 0,
                stats_signal_count: 0,
                local_status_count: 1,
            },
            Some(ReadingStageSignal {
                stage: "deepening".to_string(),
                label: "深入推进".to_string(),
                progress_percent: 55,
                refresh_reason: None,
            }),
            "100".to_string(),
            READING_ROUTE_PROMPT_VERSION,
            Some(AiResponseFormatKind::JsonObject),
        )
        .expect("route should normalize with fallback stage");

        assert_eq!(
            route.reading_stage,
            Some(ReadingStageSignal {
                stage: "deepening".to_string(),
                label: "深入推进".to_string(),
                progress_percent: 55,
                refresh_reason: None,
            })
        );
        assert_eq!(
            route.response_format,
            Some(AiResponseFormatKind::JsonObject)
        );
    }

    #[test]
    fn build_reading_stats_review_input_excludes_raw_response() {
        let stats = map_reading_stats_response(
            "monthly",
            &json!({
                "baseTime": 100,
                "readDays": 3,
                "totalReadTime": 3600,
                "dayAverageReadTime": 1200,
                "readTimes": { "100": 1200, "200": 2400 },
                "readLongest": [{
                    "book": { "bookId": "book_1", "title": "深度工作", "author": "作者" },
                    "readTime": 1800,
                    "tags": ["效率"]
                }],
                "preferCategory": [{
                    "categoryTitle": "效率",
                    "parentCategoryTitle": "非虚构",
                    "readingTime": 3600,
                    "readingCount": 1
                }],
                "privateField": "should-not-be-sent"
            }),
            None,
        );
        let input = build_reading_stats_review_input(&stats).expect("input should build");

        assert_eq!(input.source_stats.mode, "monthly");
        assert_eq!(input.source_stats.bucket_count, 2);
        assert!(input.payload.get("raw").is_none());
        assert!(input.payload.to_string().find("privateField").is_none());
        assert_eq!(input.payload["longestItems"][0]["title"], "深度工作");
        assert_eq!(input.payload["personaStatus"], "insufficient");
        assert_eq!(
            input.payload["personaBasisNotice"],
            super::reading_persona_basis_notice()
        );
    }

    #[test]
    fn reading_persona_shared_fixtures_match_rust_payload_contract() {
        for fixture in load_reading_persona_fixture_cases() {
            let stats = reading_stats_record_from_fixture(&fixture.stats);
            let input = build_reading_stats_review_input(&stats)
                .unwrap_or_else(|_| panic!("fixture {} should build", fixture.id));

            assert_eq!(input.payload["personaStatus"], fixture.expected.status);

            match fixture.expected.code.as_deref() {
                Some(code) => assert_eq!(input.payload["personaCode"], code),
                None => assert!(input.payload.get("personaCode").is_none()),
            }
            match fixture.expected.label.as_deref() {
                Some(label) => assert_eq!(input.payload["personaLabel"], label),
                None => assert!(input.payload.get("personaLabel").is_none()),
            }
            match fixture.expected.display_title.as_deref() {
                Some(title) => assert_eq!(input.payload["personaDisplayTitle"], title),
                None => assert!(input.payload.get("personaDisplayTitle").is_none()),
            }
            match fixture.expected.palette_group.as_deref() {
                Some(group) => assert_eq!(input.payload["personaPaletteGroup"], group),
                None => assert!(input.payload.get("personaPaletteGroup").is_none()),
            }
            match fixture.expected.accent_tone.as_deref() {
                Some(tone) => assert_eq!(input.payload["personaAccentTone"], tone),
                None => assert!(input.payload.get("personaAccentTone").is_none()),
            }

            let dimension_keys = input.payload["personaDimensions"]
                .as_array()
                .expect("personaDimensions should be an array")
                .iter()
                .map(|item| {
                    item["key"]
                        .as_str()
                        .expect("dimension key should be a string")
                        .to_string()
                })
                .collect::<Vec<_>>();
            assert_eq!(dimension_keys, fixture.expected.dimension_keys);
            assert_eq!(
                input.payload["personaEvidence"]
                    .as_array()
                    .expect("personaEvidence should be an array")
                    .len(),
                fixture.expected.evidence_count
            );

            match fixture.expected.confidence {
                Some(confidence) => {
                    let actual = input.payload["personaConfidence"]
                        .as_f64()
                        .expect("personaConfidence should be a float");
                    assert!((actual - confidence).abs() < 0.0001);
                }
                None => assert!(input.payload.get("personaConfidence").is_none()),
            }
        }
    }

    #[test]
    fn build_reading_stats_review_input_includes_local_persona_context() {
        let stats = map_reading_stats_response(
            "monthly",
            &json!({
                "baseTime": 1725955200i64,
                "readDays": 12,
                "totalReadTime": 18900,
                "dayAverageReadTime": 1575,
                "compare": 0.18,
                "readTimes": {
                    "1725696000": 1800,
                    "1725782400": 3600,
                    "1725868800": 2400
                },
                "readLongest": [{
                    "book": { "bookId": "book-deep-work", "title": "深度工作", "author": "卡尔·纽波特" },
                    "readTime": 7200,
                    "tags": ["效率", "专注"]
                }],
                "preferCategory": [{
                    "categoryId": "efficiency",
                    "categoryTitle": "效率",
                    "parentCategoryTitle": "非虚构",
                    "readingTime": 9000,
                    "readingCount": 3
                }, {
                    "categoryId": "sci-fi",
                    "categoryTitle": "科幻",
                    "parentCategoryTitle": "文学",
                    "readingTime": 5400,
                    "readingCount": 2
                }]
            }),
            None,
        );
        let input = build_reading_stats_review_input(&stats).expect("input should build");

        assert_eq!(input.payload["personaStatus"], "complete");
        assert_eq!(input.payload["personaCode"], "ISTJ");
        assert_eq!(input.payload["personaLabel"], "秩序型读者");
        assert_eq!(
            input.payload["personaDisplayTitle"],
            "ISTJ 型读者 · 秩序型读者"
        );
        assert_eq!(input.payload["personaPaletteGroup"], "SJ");
        assert_eq!(input.payload["personaAccentTone"], "moss");
        assert_eq!(input.payload["personaDimensions"][0]["axis"], "energy");
        assert_eq!(input.payload["personaDimensions"][3]["key"], "J");
        assert!(
            input.payload["personaEvidence"]
                .as_array()
                .expect("evidence should be an array")
                .len()
                >= 2
        );
    }

    #[test]
    fn resolve_reading_persona_prefers_ai_copy_without_overriding_local_identity() {
        let fixture = load_reading_persona_fixture_cases()
            .into_iter()
            .find(|case| case.id == "stable-istj")
            .expect("stable-istj fixture should exist");
        let stats = reading_stats_record_from_fixture(&fixture.stats);
        let persona = resolve_reading_persona(
            &stats,
            Some(&ReadingPersonaPatch {
                summary: Some("AI 改写后的主线总结。".to_string()),
                suggestion: Some("AI 改写后的温和建议。".to_string()),
            }),
        );

        assert_eq!(persona.status, "complete");
        assert_eq!(persona.code.as_deref(), Some("ISTJ"));
        assert_eq!(persona.label.as_deref(), Some("秩序型读者"));
        assert_eq!(persona.summary.as_deref(), Some("AI 改写后的主线总结。"));
        assert_eq!(persona.suggestion.as_deref(), Some("AI 改写后的温和建议。"));
    }

    #[test]
    fn resolve_reading_persona_keeps_insufficient_state_when_ai_patch_exists() {
        let fixture = load_reading_persona_fixture_cases()
            .into_iter()
            .find(|case| case.id == "insufficient-sample")
            .expect("insufficient-sample fixture should exist");
        let stats = reading_stats_record_from_fixture(&fixture.stats);
        let persona = resolve_reading_persona(
            &stats,
            Some(&ReadingPersonaPatch {
                summary: Some("依据还不多，先继续读。".to_string()),
                suggestion: Some("不要升级成完整人格。".to_string()),
            }),
        );

        assert_eq!(persona.status, "insufficient");
        assert!(persona.code.is_none());
        assert_eq!(persona.summary.as_deref(), Some("依据还不多，先继续读。"));
        assert!(persona.suggestion.is_none());
    }

    #[test]
    fn normalize_reading_stats_review_output_adds_local_metadata() {
        let review = normalize_reading_stats_review_output(
            json!({
                "overview": "本月阅读稳定。",
                "rhythmInsights": ["集中在周末"],
                "preferenceInsights": ["偏好效率类"],
                "focusItems": ["深度工作"],
                "nextActions": ["保持固定阅读时段"],
                "readingPersona": {
                    "summary": "这一周期更像围绕主线持续推进。",
                    "suggestion": "下个周期补一本文学短书。"
                }
            }),
            ReadingStatsAiReviewSourceStats {
                mode: "monthly".to_string(),
                base_time: 100,
                read_days: Some(3),
                total_read_time_seconds: Some(3600),
                day_average_read_time_seconds: Some(1200),
                bucket_count: 2,
                longest_item_count: 1,
                category_count: 1,
            },
            "200".to_string(),
            "reading-stats-review-v2",
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("review should normalize");

        assert_eq!(review.overview, "本月阅读稳定。");
        assert_eq!(review.rhythm_insights, vec!["集中在周末".to_string()]);
        assert_eq!(review.preference_insights, vec!["偏好效率类".to_string()]);
        assert_eq!(review.focus_items, vec!["深度工作".to_string()]);
        assert_eq!(review.next_actions, vec!["保持固定阅读时段".to_string()]);
        assert_eq!(review.prompt_version, "reading-stats-review-v2");
        assert_eq!(
            review.reading_persona,
            Some(ReadingPersonaPatch {
                summary: Some("这一周期更像围绕主线持续推进。".to_string()),
                suggestion: Some("下个周期补一本文学短书。".to_string()),
            })
        );
        assert_eq!(
            review.response_format,
            Some(AiResponseFormatKind::JsonSchema)
        );
    }

    #[test]
    fn normalize_reading_stats_review_output_ignores_invalid_reading_persona_patch() {
        let review = normalize_reading_stats_review_output(
            json!({
                "overview": "本月阅读稳定。",
                "rhythmInsights": ["集中在周末"],
                "preferenceInsights": ["偏好效率类"],
                "focusItems": ["深度工作"],
                "nextActions": ["保持固定阅读时段"],
                "readingPersona": {
                    "summary": 42,
                    "suggestion": ["bad"]
                }
            }),
            ReadingStatsAiReviewSourceStats {
                mode: "monthly".to_string(),
                base_time: 100,
                read_days: Some(3),
                total_read_time_seconds: Some(3600),
                day_average_read_time_seconds: Some(1200),
                bucket_count: 2,
                longest_item_count: 1,
                category_count: 1,
            },
            "200".to_string(),
            "reading-stats-review-v2",
            Some(AiResponseFormatKind::JsonSchema),
        )
        .expect("review should still normalize");

        assert_eq!(review.overview, "本月阅读稳定。");
        assert!(review.reading_persona.is_none());
    }

    #[test]
    fn empty_reading_stats_detection_requires_no_signal() {
        let empty = map_reading_stats_response("monthly", &json!({ "baseTime": 100 }), None);
        let active = map_reading_stats_response(
            "monthly",
            &json!({ "baseTime": 100, "totalReadTime": 60 }),
            None,
        );

        assert!(is_empty_reading_stats(&empty));
        assert!(!is_empty_reading_stats(&active));
    }

    fn insert_book_decision_fixture(connection: &Connection) {
        connection
            .execute(
                "
                INSERT INTO reading_item_states (
                    item_id, item_type, status, title, author, cover, category, note,
                    created_at, updated_at, item_kind, is_candidate, candidate_source,
                    life_status, organize_status, user_note
                ) VALUES
                    (
                        'candidate_moon', 'candidate', 'toRead', '月亮与六便士', '毛姆',
                        NULL, '文学', '本地候选', '100', '120', 'book', 1, 'manual',
                        'want', 'none', NULL
                    ),
                    (
                        'candidate_focus', 'candidate', 'toRead', '专注力', '作者',
                        NULL, '效率', '本地候选', '100', '120', 'book', 1, 'manual',
                        'reading', 'to_organize', NULL
                    )
                ",
                [],
            )
            .expect("candidate states should insert");
        connection
            .execute(
                "
                INSERT INTO shelf_entries (
                    id, type, title, author, cover, category, raw_json, updated_at
                ) VALUES (
                    'secret_shelf_book', 'book', '不应进入输入的书', '作者', NULL, '隐私',
                    '{\"apiKey\":\"sk-should-not-appear\",\"databasePath\":\"C:/tmp/app.db\"}',
                    '100'
                )
                ",
                [],
            )
            .expect("shelf fixture should insert");
        connection
            .execute(
                "
                INSERT INTO highlights (
                    bookmark_id, book_id, chapter_uid, chapter_title, mark_text,
                    create_time, range_text, raw_json, updated_at
                ) VALUES (
                    'raw_highlight_1', 'candidate_moon', 1, '第一章',
                    '原始划线正文不应进入选书决策', 100, NULL, '{}', '100'
                )
                ",
                [],
            )
            .expect("highlight fixture should insert");
        upsert_ai_output(
            connection,
            &AiOutputUpsert {
                feature: BOOK_NOTES_SUMMARY_FEATURE.to_string(),
                scope_id: "candidate_moon".to_string(),
                prompt_version: BOOK_NOTES_SUMMARY_PROMPT_VERSION.to_string(),
                input_hash: "summary_hash".to_string(),
                output: json!({
                    "overview": "复盘概览",
                    "keyIdeas": ["选择与代价"],
                    "myFocus": ["个人选择"],
                    "actionItems": ["写一段选择复盘"],
                    "themeTags": ["文学", "选择"],
                    "representativeQuotes": [],
                    "reflectionQuestions": [],
                    "sourceStats": {
                        "highlightCount": 1,
                        "thoughtCount": 0,
                        "bookmarkCount": 0,
                        "chapterCount": 1,
                        "includedHighlightCount": 1,
                        "includedThoughtCount": 0
                    },
                    "generatedAt": "100",
                    "promptVersion": BOOK_NOTES_SUMMARY_PROMPT_VERSION,
                    "basisNotice": "基于本地笔记生成，不代表整本书全文内容。"
                }),
                source_count: Some(1),
                provider_model: Some("gpt-4o-mini".to_string()),
            },
            "120",
        )
        .expect("summary output should insert");
        connection
            .execute(
                "
                INSERT INTO reading_stats (
                    mode, base_time, total_read_time_seconds, read_days, raw_json, updated_at
                ) VALUES (
                    'monthly', 100, 3600, 3,
                    '{\"baseTime\":100,\"preferCategory\":[{\"categoryTitle\":\"文学\",\"readingTime\":3600,\"readingCount\":2}]}',
                    '130'
                )
                ",
                [],
            )
            .expect("stats fixture should insert");
    }

    fn insert_book_notes_fixture(connection: &Connection, book_id: &str) {
        connection
            .execute(
                "
                INSERT INTO notebook_books (
                    book_id, title, author, cover, review_count, note_count,
                    bookmark_count, total_note_count, sort, raw_json, updated_at
                ) VALUES (?1, '深度工作', '卡尔', NULL, 1, 1, 0, 1, 0, '{}', '100')
                ",
                rusqlite::params![book_id],
            )
            .expect("book should insert");
        connection
            .execute(
                "
                INSERT INTO highlights (
                    bookmark_id, book_id, chapter_uid, chapter_title, mark_text,
                    create_time, range_text, raw_json, updated_at
                ) VALUES ('mark_1', ?1, 1, '第一章', '深度工作需要无干扰时间。', 100, NULL, '{}', '100')
                ",
                rusqlite::params![book_id],
            )
            .expect("highlight should insert");
    }
}
