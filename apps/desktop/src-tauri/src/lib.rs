mod settings;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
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
            set_always_on_top,
            set_exclude_from_capture,
            get_settings,
            save_setting
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
