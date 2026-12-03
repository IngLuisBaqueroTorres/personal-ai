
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

fn open_database(app: &AppHandle) -> Result<Connection, String> {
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
