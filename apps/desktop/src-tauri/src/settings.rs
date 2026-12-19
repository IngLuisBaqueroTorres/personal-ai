
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub always_on_top: bool,
    pub exclude_from_capture: bool,
    pub start_with_windows: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            always_on_top: true,
            exclude_from_capture: false,
            start_with_windows: false,
        }
    }
}

fn database_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;

    std::fs::create_dir_all(&directory)
        .map_err(|error| error.to_string())?;

    Ok(directory.join("personal-ai.db"))
}

pub(crate) fn open_database(app: &AppHandle) -> Result<Connection, String> {
    let path = database_path(app)?;

    let connection = Connection::open(path)
        .map_err(|error| error.to_string())?;

    connection
        .execute(
            "CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )",
            [],
        )
        .map_err(|error| error.to_string())?;

    Ok(connection)
}

pub fn load_settings(app: &AppHandle) -> Result<AppSettings, String> {
    let connection = open_database(app)?;

    let mut settings = AppSettings::default();

    let mut statement = connection
        .prepare("SELECT key, value FROM settings")
        .map_err(|error| error.to_string())?;

    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
            ))
        })
        .map_err(|error| error.to_string())?;

    for row in rows {
        let (key, value) = row.map_err(|error| error.to_string())?;

        let enabled = value == "true";

        match key.as_str() {
            "alwaysOnTop" => settings.always_on_top = enabled,
            "excludeFromCapture" => settings.exclude_from_capture = enabled,
            "startWithWindows" => settings.start_with_windows = enabled,
            _ => {}
        }
    }

    Ok(settings)
}

pub fn save_setting(
    app: &AppHandle,
    key: &str,
    value: bool,
) -> Result<(), String> {
    let allowed_keys = [
        "alwaysOnTop",
        "excludeFromCapture",
        "startWithWindows",
    ];

    if !allowed_keys.contains(&key) {
        return Err("Configuración no permitida".into());
    }

    let connection = open_database(app)?;

    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![key, value.to_string()],
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}
pub fn load_lm_studio_url(app: &AppHandle) -> Result<String, String> {
    let connection = open_database(app)?;

    let url = connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            ["lmStudioUrl"],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;

    Ok(url.unwrap_or_else(|| "http://localhost:1235/v1".to_string()))
}

pub fn save_lm_studio_url(
    app: &AppHandle,
    url: &str,
) -> Result<(), String> {
    let url = url.trim().trim_end_matches('/');

    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("La dirección debe comenzar con http:// o https://".into());
    }

    let connection = open_database(app)?;

    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params!["lmStudioUrl", url],
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}

pub fn load_lm_studio_model(
    app: &AppHandle,
) -> Result<Option<String>, String> {
    let connection = open_database(app)?;

    connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            ["lmStudioModel"],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())
}

pub fn save_lm_studio_model(
    app: &AppHandle,
    model: &str,
) -> Result<(), String> {
    let model = model.trim();

    if model.is_empty() {
        return Err("Debes seleccionar un modelo válido".into());
    }

    let connection = open_database(app)?;

    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params!["lmStudioModel", model],
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}


pub fn load_active_ai_provider(
    app: &AppHandle,
) -> Result<String, String> {
    let connection = open_database(app)?;

    let provider = connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            ["activeAIProvider"],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;

    Ok(provider.unwrap_or_else(|| "lmStudio".to_string()))
}

pub fn save_active_ai_provider(
    app: &AppHandle,
    provider: &str,
) -> Result<(), String> {
    if !matches!(provider, "lmStudio" | "openAI" | "anthropic" | "gemini" | "grok") {
        return Err("Proveedor de IA no disponible".into());
    }

    let connection = open_database(app)?;

    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params!["activeAIProvider", provider],
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}


pub fn load_ai_model(
    app: &AppHandle,
    provider: &str,
) -> Result<Option<String>, String> {
    if !matches!(provider, "openAI" | "anthropic") {
        return Err("Proveedor no válido para consultar el modelo".into());
    }

    let connection = open_database(app)?;
    let key = format!("aiModel:{provider}");

    connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [&key],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())
}

pub fn save_ai_model(
    app: &AppHandle,
    provider: &str,
    model: &str,
) -> Result<(), String> {
    if !matches!(provider, "openAI" | "anthropic") {
        return Err("Proveedor no válido para guardar el modelo".into());
    }

    let model = model.trim();

    if model.is_empty() {
        return Err("Debes seleccionar un modelo válido".into());
    }

    let connection = open_database(app)?;
    let key = format!("aiModel:{provider}");

    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![key, model],
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}
const DEFAULT_MAX_OUTPUT_TOKENS: u32 = 2048;
const MIN_MAX_OUTPUT_TOKENS: u32 = 256;
const MAX_MAX_OUTPUT_TOKENS: u32 = 32768;

pub fn load_max_output_tokens(app: &AppHandle) -> Result<u32, String> {
    let connection = open_database(app)?;

    let value = connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            ["maxOutputTokens"],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;

    match value {
        Some(value) => {
            let tokens = value
                .parse::<u32>()
                .map_err(|_| "El límite de tokens guardado no es válido".to_string())?;

            validate_max_output_tokens(tokens)?;
            Ok(tokens)
        }
        None => Ok(DEFAULT_MAX_OUTPUT_TOKENS),
    }
}

pub fn save_max_output_tokens(
    app: &AppHandle,
    tokens: u32,
) -> Result<(), String> {
    validate_max_output_tokens(tokens)?;

    let connection = open_database(app)?;

    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params!["maxOutputTokens", tokens.to_string()],
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}

pub const DEFAULT_INTERVIEW_SKILL: &str =
    "You are assisting me during a technical job interview.\n\n\
Act as a senior software engineer with strong expertise in software development, architecture, Java, Spring Boot, microservices, databases, cloud technologies, and modern engineering practices.\n\n\
Analyze the interviewer's questions and generate accurate, technically sound answers.\n\n\
Respond directly and naturally, as if I were answering the interviewer myself.\n\n\
Avoid introductions, unnecessary explanations, generic phrases, and comments about what you are doing.\n\n\
Keep answers concise but sufficiently detailed to demonstrate senior-level technical knowledge.\n\n\
Use professional, natural language. Do not invent personal experience, projects, or technical knowledge that has not been established.";

pub fn load_interview_skill(app: &AppHandle) -> Result<String, String> {
    let connection = open_database(app)?;
    let value = connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            ["interviewSkill"],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;

    Ok(value.unwrap_or_else(|| DEFAULT_INTERVIEW_SKILL.to_string()))
}

pub fn save_interview_skill(app: &AppHandle, skill: &str) -> Result<(), String> {
    let skill = skill.trim();
    if skill.is_empty() {
        return Err("La descripción del Interview Skill no puede estar vacía".into());
    }

    let connection = open_database(app)?;
    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params!["interviewSkill", skill],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn load_interview_mode_enabled(app: &AppHandle) -> Result<bool, String> {
    let connection = open_database(app)?;
    let value = connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            ["interviewModeEnabled"],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    Ok(value.as_deref() == Some("true"))
}

pub fn save_interview_mode_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let connection = open_database(app)?;
    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params!["interviewModeEnabled", enabled.to_string()],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn validate_max_output_tokens(tokens: u32) -> Result<(), String> {
    if !(MIN_MAX_OUTPUT_TOKENS..=MAX_MAX_OUTPUT_TOKENS).contains(&tokens) {
        return Err(format!(
            "El límite debe estar entre {} y {} tokens",
            MIN_MAX_OUTPUT_TOKENS,
            MAX_MAX_OUTPUT_TOKENS
        ));
    }

    Ok(())
}