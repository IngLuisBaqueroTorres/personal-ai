use tauri::{Emitter, Manager};

const MIN_MOLECULAR_WINDOW_SIZE: f64 = 220.0;
const DEFAULT_MAIN_MIN_WIDTH: f64 = 220.0;
const DEFAULT_MAIN_MIN_HEIGHT: f64 = 200.0;

#[tauri::command]
pub fn minimize_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn toggle_maximize_window(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.is_maximized().map_err(|error| error.to_string())? {
        window.unmaximize().map_err(|error| error.to_string())
    } else {
        window.maximize().map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub fn close_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_runtime_platform() -> &'static str {
    std::env::consts::OS
}

#[tauri::command]
pub fn start_window_dragging(window: tauri::WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn open_molecular_settings_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("molecular-settings") {
        window
            .set_always_on_top(true)
            .map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
        return Ok(());
    }

    tauri::WebviewWindowBuilder::new(
        &app,
        "molecular-settings",
        tauri::WebviewUrl::App("index.html?window=molecular-settings".into()),
    )
    .title("Configuración molecular")
    .inner_size(460.0, 700.0)
    .min_inner_size(400.0, 600.0)
    .resizable(true)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .center()
    .build()
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_workspace_window_size(
    window: tauri::WebviewWindow,
    view: String,
    molecular_view_size: u8,
) -> Result<(), String> {
    if view == "molecular" {
        return set_molecular_window_layout(&window, molecular_view_size);
    }

    let size = match view.as_str() {
        "main" => tauri::Size::Logical(tauri::LogicalSize::new(800.0, 660.0)),
        "chat" => tauri::Size::Logical(tauri::LogicalSize::new(460.0, 700.0)),
        _ => return Err("Vista no válida para redimensionar la ventana".into()),
    };

    window
        .set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
            DEFAULT_MAIN_MIN_WIDTH,
            DEFAULT_MAIN_MIN_HEIGHT,
        ))))
        .map_err(|error| error.to_string())?;
    window.set_size(size).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_molecular_window_size(
    app: tauri::AppHandle,
    percentage: u8,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "No se encontró la ventana principal".to_string())?;
    set_molecular_window_layout(&window, percentage)
}

fn set_molecular_window_layout(
    window: &tauri::WebviewWindow,
    percentage: u8,
) -> Result<(), String> {
    if percentage > 100 {
        return Err("El tamaño molecular debe estar entre 0 % y 100 %".into());
    }

    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "No se pudo determinar la pantalla de la ventana molecular".to_string())?;
    let work_area = monitor.work_area();
    let available_size = work_area.size.width.min(work_area.size.height);
    let minimum_size = (MIN_MOLECULAR_WINDOW_SIZE * monitor.scale_factor()).round() as u32;
    let window_size = ((available_size as f64 * f64::from(percentage) / 100.0).round() as u32)
        .max(minimum_size)
        .min(available_size);
    let left = work_area.position.x + ((work_area.size.width - window_size) / 2) as i32;
    let top = work_area.position.y + ((work_area.size.height - window_size) / 2) as i32;

    window
        .set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
            MIN_MOLECULAR_WINDOW_SIZE,
            MIN_MOLECULAR_WINDOW_SIZE,
        ))))
        .map_err(|error| error.to_string())?;
    window
        .set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
            window_size,
            window_size,
        )))
        .map_err(|error| error.to_string())?;
    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
            left,
            top,
        )))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_all_windows_opacity(
    app: tauri::AppHandle,
    opacity: f64,
) -> Result<(), String> {
    if !opacity.is_finite() || !(0.35..=1.0).contains(&opacity) {
        return Err("La transparencia debe estar entre 35 % y 100 %".into());
    }

    #[cfg(target_os = "windows")]
    {
        let mut errors = Vec::new();
        for (label, window) in app.webview_windows() {
            if let Err(error) = set_windows_opacity(&window, opacity) {
                errors.push(format!("{label}: {error}"));
            }
        }
        if !errors.is_empty() {
            return Err(format!(
                "No se pudo aplicar la opacidad a todas las ventanas: {}",
                errors.join("; ")
            ));
        }
    }

    app.emit("window-opacity-updated", opacity)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_molecular_window_transparency(
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        set_windows_opacity(&window, 1.0)
    }

    #[cfg(not(target_os = "windows"))]
    {
        window
            .set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub fn set_window_shadow(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    window
        .set_shadow(enabled)
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "windows")]
fn set_windows_opacity(window: &tauri::WebviewWindow, opacity: f64) -> Result<(), String> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, LWA_ALPHA, SetLayeredWindowAttributes, SetWindowLongPtrW,
        WS_EX_LAYERED,
    };

    let handle = window.window_handle().map_err(|error| error.to_string())?;
    let hwnd = match handle.as_raw() {
        RawWindowHandle::Win32(handle) => handle.hwnd.get() as *mut std::ffi::c_void,
        _ => return Err("Tipo de ventana Windows no compatible".into()),
    };

    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED as isize);

        if GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_LAYERED as isize == 0 {
            return Err("Windows no pudo habilitar la transparencia".into());
        }

        let alpha = (opacity * 255.0).round() as u8;
        if SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA) == 0 {
            return Err("Windows no pudo cambiar la transparencia".into());
        }
    }

    Ok(())
}
