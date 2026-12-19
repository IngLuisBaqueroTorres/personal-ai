use crate::settings;
use rusqlite::OptionalExtension;
use serde::Serialize;
use tauri::AppHandle;

const DEFAULT_VIEW: &str = "main";
const DEFAULT_OPACITY: f64 = 0.9;
const MIN_OPACITY: f64 = 0.35;
const DEFAULT_MOLECULAR_COLOR: &str = "#36c8e8";
const DEFAULT_MOLECULAR_ELECTRON_DENSITY: u8 = 20;
const DEFAULT_MOLECULAR_VIEW_SIZE: u8 = 30;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiPreferences {
    active_view: String,
    opacity: f64,
    molecular_color: String,
    molecular_electron_density: u8,
    molecular_view_size: u8,
}

#[tauri::command]
pub fn get_ui_preferences(app: AppHandle) -> Result<UiPreferences, String> {
    let connection = settings::open_database(&app)?;
    let active_view = connection
        .query_row(
            "SELECT value FROM settings WHERE key = 'activeView'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .unwrap_or_else(|| DEFAULT_VIEW.to_string());

    if active_view != "main" && active_view != "molecular" && active_view != "chat" {
        return Err("La vista guardada no es válida".into());
    }

    let opacity_value = connection
        .query_row(
            "SELECT value FROM settings WHERE key = 'windowOpacity'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let opacity = match opacity_value {
        Some(value) => value.parse::<f64>().map_err(|error| error.to_string())?,
        None => DEFAULT_OPACITY,
    };

    validate_opacity(opacity)?;
    let molecular_color = connection
        .query_row(
            "SELECT value FROM settings WHERE key = 'molecularColor'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .unwrap_or_else(|| DEFAULT_MOLECULAR_COLOR.to_string());
    validate_molecular_color(&molecular_color)?;
    let molecular_electron_density = connection
        .query_row(
            "SELECT value FROM settings WHERE key = 'molecularElectronDensity'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .map(|value| value.parse::<u8>().map_err(|error| error.to_string()))
        .transpose()?
        .unwrap_or(DEFAULT_MOLECULAR_ELECTRON_DENSITY);
    validate_molecular_electron_density(molecular_electron_density)?;
    let molecular_view_size = connection
        .query_row(
            "SELECT value FROM settings WHERE key = 'molecularViewSize'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .map(|value| value.parse::<u8>().map_err(|error| error.to_string()))
        .transpose()?
        .unwrap_or(DEFAULT_MOLECULAR_VIEW_SIZE);
    validate_molecular_view_size(molecular_view_size)?;

    Ok(UiPreferences {
        active_view,
        opacity,
        molecular_color,
        molecular_electron_density,
        molecular_view_size,
    })
}

#[tauri::command]
pub fn save_ui_preference(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let stored_value = match key.as_str() {
        "activeView" if value == "main" || value == "molecular" || value == "chat" => value,
        "windowOpacity" => {
            let opacity = value.parse::<f64>().map_err(|error| error.to_string())?;
            validate_opacity(opacity)?;
            opacity.to_string()
        }
        "molecularColor" => {
            validate_molecular_color(&value)?;
            value
        }
        "molecularElectronDensity" => {
            let density = value.parse::<u8>().map_err(|error| error.to_string())?;
            validate_molecular_electron_density(density)?;
            density.to_string()
        }
        "molecularViewSize" => {
            let size = value.parse::<u8>().map_err(|error| error.to_string())?;
            validate_molecular_view_size(size)?;
            size.to_string()
        }
        _ => return Err("Preferencia de interfaz no válida".into()),
    };

    let connection = settings::open_database(&app)?;
    connection
        .execute(
            "INSERT INTO settings (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![key, stored_value],
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}

fn validate_opacity(opacity: f64) -> Result<(), String> {
    if !opacity.is_finite() || !(MIN_OPACITY..=1.0).contains(&opacity) {
        return Err("La transparencia debe estar entre 35 % y 100 %".into());
    }

    Ok(())
}

fn validate_molecular_color(color: &str) -> Result<(), String> {
    if color.len() != 7
        || !color.starts_with('#')
        || !color[1..]
            .chars()
            .all(|character| character.is_ascii_hexdigit())
    {
        return Err("El color molecular debe ser un hexadecimal válido".into());
    }

    Ok(())
}

fn validate_molecular_electron_density(density: u8) -> Result<(), String> {
    if density > 100 {
        return Err("La densidad de electrones debe estar entre 0 % y 100 %".into());
    }

    Ok(())
}

fn validate_molecular_view_size(size: u8) -> Result<(), String> {
    if size > 100 {
        return Err("El tamaño molecular debe estar entre 0 % y 100 %".into());
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        validate_molecular_color, validate_molecular_electron_density,
        validate_molecular_view_size, validate_opacity,
    };

    #[test]
    fn opacity_accepts_supported_limits() {
        assert!(validate_opacity(0.35).is_ok());
        assert!(validate_opacity(1.0).is_ok());
    }

    #[test]
    fn opacity_rejects_out_of_range_and_non_finite_values() {
        assert!(validate_opacity(0.34).is_err());
        assert!(validate_opacity(1.01).is_err());
        assert!(validate_opacity(f64::NAN).is_err());
    }

    #[test]
    fn molecular_color_accepts_hex_and_rejects_invalid_values() {
        assert!(validate_molecular_color("#36c8e8").is_ok());
        assert!(validate_molecular_color("#ABCDEF").is_ok());
        assert!(validate_molecular_color("36c8e8").is_err());
        assert!(validate_molecular_color("#xyzxyz").is_err());
    }

    #[test]
    fn electron_density_accepts_supported_limits() {
        assert!(validate_molecular_electron_density(0).is_ok());
        assert!(validate_molecular_electron_density(20).is_ok());
        assert!(validate_molecular_electron_density(100).is_ok());
        assert!(validate_molecular_electron_density(101).is_err());
    }

    #[test]
    fn molecular_view_size_accepts_supported_limits() {
        assert!(validate_molecular_view_size(0).is_ok());
        assert!(validate_molecular_view_size(30).is_ok());
        assert!(validate_molecular_view_size(100).is_ok());
        assert!(validate_molecular_view_size(101).is_err());
    }
}
