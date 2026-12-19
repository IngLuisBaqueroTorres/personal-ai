use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::io::{BufRead, BufReader, Write};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tauri::Manager;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionSegment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionResult {
    pub text: String,
    pub language: String,
    pub language_probability: f64,
    pub segments: Vec<TranscriptionSegment>,
}

#[derive(Default)]
pub struct MicrophoneWorker {
    child: Arc<Mutex<Option<Child>>>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    pending: Arc<AtomicU32>,
    remote_pending: Arc<AtomicU32>,
    total_pending: Arc<AtomicU32>,
    generation: Arc<AtomicU64>,
}

impl MicrophoneWorker {
    pub fn clone_worker(&self) -> Arc<Self> {
        Arc::new(Self {
            child: Arc::clone(&self.child),
            stdin: Arc::clone(&self.stdin),
            pending: Arc::clone(&self.pending),
            remote_pending: Arc::clone(&self.remote_pending),
            total_pending: Arc::clone(&self.total_pending),
            generation: Arc::clone(&self.generation),
        })
    }

    pub fn start(
        &self,
        app: AppHandle,
        model: Option<String>,
        device: Option<String>,
        language: Option<String>,
    ) -> Result<(), String> {
        let mut guard = self.child.lock().map_err(|_| "Estado del trabajador bloqueado".to_string())?;
        if guard.is_some() {
            let _ = app.emit(
                "microphone-transcription",
                serde_json::json!({"type":"ready","channel":"microphone"}),
            );
            return Ok(());
        }
        self.pending.store(0, Ordering::SeqCst);
        self.remote_pending.store(0, Ordering::SeqCst);
        self.total_pending.store(0, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);
        let _ = app.emit(
            "microphone-transcription",
            serde_json::json!({"type":"status","state":"preparing_model"}),
        );

        let script = find_python_service_file(&app, "services/python/whisper_worker.py")?;
        let python = find_project_python(&app);
        eprintln!("[Whisper] Python iniciado con: {}", python.display());
        let mut command = Command::new(python);
        if let Some(script_dir) = script.parent() {
            command.current_dir(script_dir);
        }
        command.arg(script).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        if let Some(model) = model.filter(|value| !value.trim().is_empty()) {
            command.arg("--model").arg(model);
        }
        if let Some(device) = device.filter(|value| !value.trim().is_empty()) {
            command.arg("--device").arg(device);
        }
        if let Some(language) = language.filter(|value| !value.trim().is_empty()) {
            command.arg("--language").arg(language);
        }

        let mut child = command.spawn().map_err(|error| {
            format!("No se pudo iniciar el trabajador Whisper: {error}")
        })?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        *guard = Some(child);

        if let Ok(mut stdin_guard) = self.stdin.lock() {
            *stdin_guard = stdin;
        }

        if let Some(stdout) = stdout {
            let app_for_output = app.clone();
            let pending_for_output = Arc::clone(&self.pending);
            let remote_pending_for_output = Arc::clone(&self.remote_pending);
            let total_pending_for_output = Arc::clone(&self.total_pending);
            let child_for_output = Arc::clone(&self.child);
            std::thread::spawn(move || {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(payload) = serde_json::from_str::<serde_json::Value>(&line) {
                        let payload_type = payload.get("type").and_then(|value| value.as_str());
                        if matches!(payload_type, Some("result") | Some("error")) {
                            let channel = payload.get("channel").and_then(|value| value.as_str()).unwrap_or("microphone");
                            total_pending_for_output.try_update(
                                Ordering::SeqCst,
                                Ordering::SeqCst,
                                |value| Some(value.saturating_sub(1)),
                            ).ok();
                            if channel == "remote" {
                                remote_pending_for_output.try_update(
                                    Ordering::SeqCst,
                                    Ordering::SeqCst,
                                    |value| Some(value.saturating_sub(1)),
                                ).ok();
                            } else {
                                pending_for_output.try_update(
                                    Ordering::SeqCst,
                                    Ordering::SeqCst,
                                    |value| Some(value.saturating_sub(1)),
                                ).ok();
                            }
                        }
                        if payload_type == Some("error")
                            && payload.get("critical").and_then(|value| value.as_bool()) == Some(true)
                        {
                            if let Ok(mut child_guard) = child_for_output.lock() {
                                if let Some(mut child) = child_guard.take() {
                                    let _ = child.kill();
                                    let _ = child.wait();
                                }
                            }
                        }
                        let channel = payload
                            .get("channel")
                            .and_then(|value| value.as_str())
                            .unwrap_or("microphone");
                        if channel == "remote" {
                            let _ = app_for_output.emit(
                                "remote-audio-transcription",
                                payload,
                            );
                        } else {
                            let _ = app_for_output.emit(
                                "microphone-transcription",
                                payload,
                            );
                        }
                    }
                }
            });
        }

        if let Some(stderr) = stderr {
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    if !line.trim().is_empty() {
                        eprintln!("[Whisper worker] {line}");
                    }
                }
            });
        }

        Ok(())
    }

    pub fn send_chunk(
        &self,
        pcm_base64: String,
        chunk_id: String,
        chunk_start: f64,
        session_id: String,
        sample_rate: u32,
        channels: u32,
        channel: &str,
        capture_ready_ms: Option<i64>,
    ) -> Result<(), String> {
        if self.total_pending.load(Ordering::SeqCst) >= 3 {
            return Err("Máximo de tres transcripciones pendientes".into());
        }
        let sent_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0);
        let prefix = format!("{session_id}:");
        if !chunk_id.starts_with(&prefix) {
            return Err("El fragmento pertenece a una sesión obsoleta".into());
        }
        let mut stdin_guard = self.stdin.lock().map_err(|_| "Entrada del trabajador bloqueada".to_string())?;
        let stdin = stdin_guard.as_mut().ok_or_else(|| "El trabajador Whisper no está iniciado".to_string())?;
        let request = serde_json::json!({
            "chunkId": chunk_id,
            "chunkStart": chunk_start,
            "sessionId": session_id,
            "sampleRate": sample_rate,
            "channels": channels,
            "sampleType": "Float32",
            "pcmBase64": pcm_base64,
            "channel": channel,
            "captureReadyMs": capture_ready_ms,
            "sentMs": sent_ms,
        });
        writeln!(stdin, "{request}")
            .map_err(|error| format!("No se pudo enviar audio al trabajador Whisper: {error}"))?;
        if channel == "remote" {
            self.remote_pending.fetch_add(1, Ordering::SeqCst);
        } else {
            self.pending.fetch_add(1, Ordering::SeqCst);
        }
        self.total_pending.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    pub fn stop(&self) -> Result<(), String> {
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.pending.store(0, Ordering::SeqCst);
        self.remote_pending.store(0, Ordering::SeqCst);
        self.total_pending.store(0, Ordering::SeqCst);
        if let Ok(mut stdin_guard) = self.stdin.lock() {
            if let Some(stdin) = stdin_guard.as_mut() {
                let _ = writeln!(stdin, "{{\"command\":\"stop\"}}");
            }
            *stdin_guard = None;
        }
        if let Ok(mut child_guard) = self.child.lock() {
            if let Some(mut child) = child_guard.take() {
                let _ = child.wait();
            }
        }
        Ok(())
    }

    pub fn reset_microphone_session(&self) -> Result<(), String> {
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.pending.store(0, Ordering::SeqCst);
        if self.remote_pending.load(Ordering::SeqCst) == 0 {
            self.total_pending.store(0, Ordering::SeqCst);
        } else {
            let total = self.remote_pending.load(Ordering::SeqCst);
            self.total_pending.store(total, Ordering::SeqCst);
        }
        Ok(())
    }
}

fn add_candidate(candidates: &mut Vec<PathBuf>, candidate: PathBuf) {
    if !candidates.iter().any(|existing| existing == &candidate) {
        candidates.push(candidate);
    }
}

fn find_python_service_file(app: &AppHandle, relative_path: &str) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let relative = Path::new(relative_path);

    if let Ok(configured_dir) = std::env::var("PERSONAL_AI_PYTHON_SERVICE_DIR") {
        if !configured_dir.trim().is_empty() {
            let configured = PathBuf::from(configured_dir);
            add_candidate(&mut candidates, configured.join(relative));
            add_candidate(&mut candidates, configured.join("python").join(relative.file_name().unwrap_or_default()));
            add_candidate(&mut candidates, configured.join(relative.file_name().unwrap_or_default()));
        }
    }

    if let Ok(resource_dir) = app.path().resource_dir() {
        add_candidate(&mut candidates, resource_dir.join(relative));
        add_candidate(&mut candidates, resource_dir.join("resources").join(relative));
    }

    if let Ok(executable) = std::env::current_exe() {
        if let Some(executable_dir) = executable.parent() {
            let mut executable_ancestor = Some(executable_dir);
            while let Some(directory) = executable_ancestor {
                add_candidate(&mut candidates, directory.join(relative));
                add_candidate(&mut candidates, directory.join("resources").join(relative));
                executable_ancestor = directory.parent();
            }
        }
    }

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mut manifest_ancestor = Some(manifest_dir.as_path());
    while let Some(directory) = manifest_ancestor {
        add_candidate(&mut candidates, directory.join(relative));
        manifest_ancestor = directory.parent();
    }

    if let Ok(current_dir) = std::env::current_dir() {
        let mut cwd_ancestor = Some(current_dir.as_path());
        while let Some(directory) = cwd_ancestor {
            add_candidate(&mut candidates, directory.join(relative));
            cwd_ancestor = directory.parent();
        }
    }

    for candidate in &candidates {
        if candidate.is_file() {
            eprintln!(
                "[Whisper] Servicio encontrado: {}",
                candidate.canonicalize().unwrap_or_else(|_| candidate.clone()).display()
            );
            return Ok(candidate.canonicalize().unwrap_or_else(|_| candidate.clone()));
        }
    }

    let searched = candidates
        .iter()
        .map(|candidate| candidate.display().to_string())
        .collect::<Vec<_>>()
        .join("\n  - ");
    let error = format!(
        "No se encontró {relative_path}. Motivo: no existe ningún candidato accesible.\n\
         Directorio de trabajo actual: {}\n\
         Ubicación del ejecutable: {}\n\
         Directorio de recursos Tauri: {}\n\
         Rutas buscadas:\n  - {searched}",
        std::env::current_dir()
            .map(|path| path.display().to_string())
            .unwrap_or_else(|_| "<no disponible>".into()),
        std::env::current_exe()
            .map(|path| path.display().to_string())
            .unwrap_or_else(|_| "<no disponible>".into()),
        app.path().resource_dir()
            .map(|path| path.display().to_string())
            .unwrap_or_else(|_| "<no disponible>".into()),
    );
    eprintln!("[Whisper] {error}");
    Err(error)
}

fn find_project_python(app: &AppHandle) -> PathBuf {
    if let Ok(configured) = std::env::var("PERSONAL_AI_PYTHON") {
        let configured = PathBuf::from(configured);
        if configured.is_file() {
            eprintln!(
                "[Whisper] Usando Python configurado: {}",
                configured.display()
            );
            return configured;
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    let executable_relative = Path::new(".venv").join("Scripts").join("python.exe");

    if let Ok(resource_dir) = app.path().resource_dir() {
        add_candidate(&mut candidates, resource_dir.join(&executable_relative));
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(executable_dir) = executable.parent() {
            let mut ancestor = Some(executable_dir);
            while let Some(directory) = ancestor {
                add_candidate(&mut candidates, directory.join(&executable_relative));
                ancestor = directory.parent();
            }
        }
    }

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mut ancestor = Some(manifest_dir.as_path());
    while let Some(directory) = ancestor {
        add_candidate(&mut candidates, directory.join(&executable_relative));
        ancestor = directory.parent();
    }

    if let Ok(current_dir) = std::env::current_dir() {
        let mut ancestor = Some(current_dir.as_path());
        while let Some(directory) = ancestor {
            add_candidate(&mut candidates, directory.join(&executable_relative));
            ancestor = directory.parent();
        }
    }

    for candidate in candidates {
        if candidate.is_file() {
            eprintln!(
                "[Whisper] Usando entorno Python localizado: {}",
                candidate.display()
            );
            return candidate;
        }
    }

    eprintln!(
        "[Whisper] Entorno localizado no encontrado; usando python del PATH"
    );
    PathBuf::from("python")
}

fn run_python_transcription(
    app: &AppHandle,
    script: &Path,
    audio_path: &str,
    model: Option<String>,
    device: Option<String>,
    language: Option<String>,
) -> Result<TranscriptionResult, String> {
    let python = find_project_python(app);
    let mut command = Command::new(python);
    if let Some(script_dir) = script.parent() {
        command.current_dir(script_dir);
    }
    command
        .arg(script)
        .arg("--audio")
        .arg(audio_path);

    if let Some(model) = model.filter(|value| !value.trim().is_empty()) {
        command.arg("--model").arg(model);
    }
    if let Some(device) = device.filter(|value| !value.trim().is_empty()) {
        command.arg("--device").arg(device);
    }
    if let Some(language) = language.filter(|value| !value.trim().is_empty()) {
        command.arg("--language").arg(language);
    }

    let output = command.output().map_err(|error| {
        format!("No se pudo iniciar Python para Whisper: {error}")
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if let Ok(error) = serde_json::from_str::<serde_json::Value>(&stderr) {
            if let Some(message) = error.get("error").and_then(|value| value.as_str()) {
                return Err(message.to_string());
            }
        }
        return Err(if stderr.is_empty() {
            format!("Python terminó con el código {}", output.status)
        } else {
            stderr
        });
    }

    serde_json::from_slice::<TranscriptionResult>(&output.stdout).map_err(|error| {
        format!("La respuesta de Whisper no tuvo un formato válido: {error}")
    })
}

#[tauri::command]
pub async fn transcribe_audio_file(
    app: AppHandle,
    audio_path: String,
    model: Option<String>,
    device: Option<String>,
    language: Option<String>,
) -> Result<TranscriptionResult, String> {
    let script = find_python_service_file(&app, "services/python/whisper_cli.py")?;
    if audio_path.trim().is_empty() {
        return Err("Debes seleccionar un archivo de audio".into());
    }

    tauri::async_runtime::spawn_blocking(move || {
        run_python_transcription(&app, &script, &audio_path, model, device, language)
    })
    .await
    .map_err(|error| format!("Falló la tarea de transcripción: {error}"))?
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};
    use super::MicrophoneWorker;
    use std::sync::atomic::Ordering;

    #[test]
    fn manifest_ancestors_resolve_project_python_worker() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let relative = Path::new("services/python/whisper_worker.py");
        let mut ancestor = Some(manifest_dir.as_path());

        while let Some(directory) = ancestor {
            if directory.join(relative).is_file() {
                return;
            }
            ancestor = directory.parent();
        }

        panic!("No se encontró {relative:?} desde los ancestros de CARGO_MANIFEST_DIR");
    }

    #[test]
    fn pending_requests_are_capped_at_three() {
        let worker = MicrophoneWorker::default();
        worker.total_pending.store(3, Ordering::SeqCst);
        let error = worker.send_chunk(
            String::new(),
            "session:0".into(),
            0.0,
            "session".into(),
            16000,
            1,
            "microphone",
            None,
        );
        assert!(error.unwrap_err().contains("tres"));
    }

    #[test]
    fn remote_pending_requests_are_capped_independently() {
        let worker = MicrophoneWorker::default();
        worker.total_pending.store(3, Ordering::SeqCst);
        let error = worker.send_chunk(
            String::new(),
            "remote:0".into(),
            0.0,
            "remote".into(),
            16000,
            1,
            "remote",
            None,
        );
        assert!(error.unwrap_err().contains("tres"));
        assert_eq!(worker.pending.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn microphone_and_remote_share_global_pending_limit() {
        let worker = MicrophoneWorker::default();
        worker.total_pending.store(3, Ordering::SeqCst);
        worker.pending.store(1, Ordering::SeqCst);
        worker.remote_pending.store(1, Ordering::SeqCst);

        let blocked = worker.send_chunk(
            String::new(),
            "session:1".into(),
            0.0,
            "session".into(),
            16000,
            1,
            "microphone",
            None,
        );
        assert!(blocked.unwrap_err().contains("tres"));
    }

    #[test]
    fn stop_invalidates_pending_and_generation() {
        let worker = MicrophoneWorker::default();
        let generation = worker.generation.load(Ordering::SeqCst);
        worker.pending.store(2, Ordering::SeqCst);
        worker.remote_pending.store(1, Ordering::SeqCst);
        worker.total_pending.store(3, Ordering::SeqCst);
        worker.stop().unwrap();
        assert_eq!(worker.pending.load(Ordering::SeqCst), 0);
        assert_eq!(worker.remote_pending.load(Ordering::SeqCst), 0);
        assert_eq!(worker.total_pending.load(Ordering::SeqCst), 0);
        assert!(worker.generation.load(Ordering::SeqCst) > generation);
    }

    #[test]
    fn manifest_ancestors_find_project_virtualenv_python() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let relative = Path::new(".venv/Scripts/python.exe");
        let mut ancestor = Some(manifest_dir.as_path());

        while let Some(directory) = ancestor {
            if directory.join(relative).is_file() {
                return;
            }
            ancestor = directory.parent();
        }

        panic!("No se encontró el entorno Python localizado desde los ancestros de Tauri");
    }
}

#[tauri::command]
pub fn start_microphone_transcription(
    app: AppHandle,
    worker: tauri::State<'_, MicrophoneWorker>,
    model: Option<String>,
    device: Option<String>,
    language: Option<String>,
) -> Result<(), String> {
    worker.start(app, model, device, language)
}

#[tauri::command]
pub fn send_microphone_audio_chunk(
    worker: tauri::State<'_, MicrophoneWorker>,
    pcm_base64: String,
    chunk_id: String,
    chunk_start: f64,
    session_id: String,
    sample_rate: u32,
    channels: u32,
    capture_ready_ms: Option<i64>,
) -> Result<(), String> {
    worker.send_chunk(
        pcm_base64,
        chunk_id,
        chunk_start,
        session_id,
        sample_rate,
        channels,
        "microphone",
        capture_ready_ms,
    )
}

#[tauri::command]
pub fn stop_microphone_transcription(
    worker: tauri::State<'_, MicrophoneWorker>,
) -> Result<(), String> {
    worker.reset_microphone_session()
}

#[tauri::command]
pub fn stop_whisper_worker(
    worker: tauri::State<'_, MicrophoneWorker>,
) -> Result<(), String> {
    worker.stop()
}
