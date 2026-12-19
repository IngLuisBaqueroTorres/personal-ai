mod ai;
mod settings;
mod remote_loopback;
mod transcription;
mod ui_preferences;
mod window_commands;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
    WindowEvent,
};

#[tauri::command]
fn set_always_on_top(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    window
        .set_always_on_top(enabled)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_exclude_from_capture(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowDisplayAffinity,
            WDA_EXCLUDEFROMCAPTURE,
            WDA_NONE,
        };

        let handle = window
            .window_handle()
            .map_err(|error| error.to_string())?;

        let hwnd = match handle.as_raw() {
            RawWindowHandle::Win32(handle) => {
                handle.hwnd.get() as *mut std::ffi::c_void
            }
            _ => return Err("Tipo de ventana Windows no compatible".into()),
        };

        let affinity = if enabled {
            WDA_EXCLUDEFROMCAPTURE
        } else {
            WDA_NONE
        };

        let result = unsafe {
            SetWindowDisplayAffinity(hwnd, affinity)
        };

        if result == 0 {
            return Err(
                "Windows no pudo cambiar la protección de captura".into()
            );
        }

        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, enabled);
        Err("Esta función todavía no está implementada para este sistema operativo".into())
    }
}

#[tauri::command]
fn get_settings(
    app: tauri::AppHandle,
) -> Result<settings::AppSettings, String> {
    settings::load_settings(&app)
}

#[tauri::command]
fn save_setting(
    app: tauri::AppHandle,
    key: String,
    value: bool,
) -> Result<(), String> {
    settings::save_setting(&app, &key, value)
}

#[tauri::command]
fn get_lm_studio_url(
    app: tauri::AppHandle,
) -> Result<String, String> {
    settings::load_lm_studio_url(&app)
}

#[tauri::command]
fn save_lm_studio_url(
    app: tauri::AppHandle,
    url: String,
) -> Result<(), String> {
    settings::save_lm_studio_url(&app, &url)
}

#[tauri::command]
fn get_lm_studio_model(
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    settings::load_lm_studio_model(&app)
}

#[tauri::command]
fn save_lm_studio_model(
    app: tauri::AppHandle,
    model: String,
) -> Result<(), String> {
    settings::save_lm_studio_model(&app, &model)
}

#[tauri::command]
fn save_provider_credential(
    provider: String,
    secret: String,
) -> Result<(), String> {
    if !matches!(
        provider.as_str(),
        "openAI" | "anthropic" | "gemini" | "grok"
    ) {
        return Err("Proveedor no válido para almacenar credenciales".into());
    }

    ai::credentials::save_credential(&provider, &secret)
}

#[tauri::command]
fn delete_provider_credential(
    provider: String,
) -> Result<(), String> {
    if !matches!(
        provider.as_str(),
        "openAI" | "anthropic" | "gemini" | "grok"
    ) {
        return Err("Proveedor no válido para eliminar credenciales".into());
    }

    ai::credentials::delete_credential(&provider)
}

#[tauri::command]
fn has_provider_credential(
    provider: String,
) -> Result<bool, String> {
    if !matches!(
        provider.as_str(),
        "openAI" | "anthropic" | "gemini" | "grok"
    ) {
        return Err("Proveedor no válido para consultar credenciales".into());
    }

    ai::credentials::has_credential(&provider)
}


#[tauri::command]
fn get_active_ai_provider(
    app: tauri::AppHandle,
) -> Result<String, String> {
    settings::load_active_ai_provider(&app)
}

#[tauri::command]
fn save_active_ai_provider(
    app: tauri::AppHandle,
    provider: String,
) -> Result<(), String> {
    settings::save_active_ai_provider(&app, &provider)
}

#[tauri::command]
fn get_ai_model(
    app: tauri::AppHandle,
    provider: String,
) -> Result<Option<String>, String> {
    settings::load_ai_model(&app, &provider)
}

#[tauri::command]
fn save_ai_model(
    app: tauri::AppHandle,
    provider: String,
    model: String,
) -> Result<(), String> {
    settings::save_ai_model(&app, &provider, &model)
}

#[tauri::command]
fn get_max_output_tokens(
    app: tauri::AppHandle,
) -> Result<u32, String> {
    settings::load_max_output_tokens(&app)
}

#[tauri::command]
fn save_max_output_tokens(
    app: tauri::AppHandle,
    tokens: u32,
) -> Result<(), String> {
    settings::save_max_output_tokens(&app, tokens)
}

#[tauri::command]
fn get_interview_skill(
    app: tauri::AppHandle,
) -> Result<String, String> {
    settings::load_interview_skill(&app)
}

#[tauri::command]
fn save_interview_skill(
    app: tauri::AppHandle,
    skill: String,
) -> Result<(), String> {
    settings::save_interview_skill(&app, &skill)
}

#[tauri::command]
fn get_interview_mode_enabled(
    app: tauri::AppHandle,
) -> Result<bool, String> {
    settings::load_interview_mode_enabled(&app)
}

#[tauri::command]
fn save_interview_mode_enabled(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<(), String> {
    settings::save_interview_mode_enabled(&app, enabled)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(transcription::MicrophoneWorker::default())
        .manage(remote_loopback::RemoteLoopbackCapture::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let show = MenuItem::with_id(app, "show", "Mostrar Personal AI", true, None::<&str>)?;
            let hide = MenuItem::with_id(app, "hide", "Ocultar", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;

            let menu = Menu::with_items(app, &[&show, &hide, &quit])?;

            TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| {
                    let window = app.get_webview_window("main");

                    match event.id().as_ref() {
                        "show" => {
                            if let Some(window) = window {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "hide" => {
                            if let Some(window) = window {
                                let _ = window.hide();
                            }
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();

                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            ai::commands::generate_ai_response,
            ai::commands::generate_ai_response_stream,
            ai::lm_studio::get_lm_studio_models,
            ai::anthropic::get_anthropic_models,
            transcription::transcribe_audio_file,
            transcription::start_microphone_transcription,
            transcription::send_microphone_audio_chunk,
            transcription::stop_microphone_transcription,
            transcription::stop_whisper_worker,
            remote_loopback::start_remote_loopback,
            remote_loopback::stop_remote_loopback,
            remote_loopback::start_interview_remote,
            remote_loopback::stop_interview_remote,
            set_always_on_top,
            set_exclude_from_capture,
            get_settings,
            save_setting,
            get_lm_studio_url,
            save_lm_studio_url,
            get_lm_studio_model,
            save_lm_studio_model,
            save_provider_credential,
            delete_provider_credential,
            has_provider_credential,
            get_active_ai_provider,
            save_active_ai_provider,
            get_ai_model,
            save_ai_model,
            get_max_output_tokens,
            save_max_output_tokens,
            get_interview_skill,
            save_interview_skill,
            get_interview_mode_enabled,
            save_interview_mode_enabled,
            ui_preferences::get_ui_preferences,
            ui_preferences::save_ui_preference,
            window_commands::minimize_window,
            window_commands::toggle_maximize_window,
            window_commands::close_window,
            window_commands::set_all_windows_opacity,
            window_commands::set_molecular_window_transparency,
            window_commands::set_window_shadow,
            window_commands::get_runtime_platform,
            window_commands::start_window_dragging,
            window_commands::open_molecular_settings_window,
            window_commands::set_workspace_window_size,
            window_commands::set_molecular_window_size
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
