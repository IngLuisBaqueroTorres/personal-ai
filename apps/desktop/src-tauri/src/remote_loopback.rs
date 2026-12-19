use std::collections::VecDeque;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use tauri::{AppHandle, Emitter};
use wasapi::{
    initialize_mta, Direction, DeviceEnumerator, SampleType,
    StreamMode,
};

use crate::transcription::MicrophoneWorker;

const SAMPLE_RATE: u32 = 16000;

#[derive(Default)]
pub struct RemoteLoopbackCapture {
    running: Arc<AtomicBool>,
    thread: Arc<Mutex<Option<JoinHandle<()>>>>,
    owners: Arc<Mutex<HashSet<String>>>,
}

impl RemoteLoopbackCapture {
    pub fn start(
        &self,
        app: AppHandle,
        worker: &MicrophoneWorker,
        owner: &str,
    ) -> Result<(), String> {
        if self.running.load(Ordering::SeqCst) {
            if let Ok(mut owners) = self.owners.lock() {
                owners.insert(owner.to_string());
            }
            let _ = app.emit(
                "remote-audio-transcription",
                serde_json::json!({
                    "type": "status",
                    "state": "ready",
                    "channel": "remote"
                }),
            );
            return Ok(());
        }

        if let Ok(mut owners) = self.owners.lock() {
            owners.insert(owner.to_string());
        }

        self.running.store(true, Ordering::SeqCst);
        let running = Arc::clone(&self.running);
        let worker = worker.clone_worker();
        let app_for_thread = app.clone();

        let handle = thread::Builder::new()
            .name("personal-ai-wasapi-loopback".into())
            .spawn(move || {
                loopback_supervisor(app_for_thread, worker, running);
            })
            .map_err(|error| format!("No se pudo iniciar WASAPI Loopback: {error}"))?;

        if let Ok(mut thread_guard) = self.thread.lock() {
            *thread_guard = Some(handle);
        }
        Ok(())
    }

    pub fn stop(&self, owner: &str) -> Result<(), String> {
        let should_stop = if let Ok(mut owners) = self.owners.lock() {
            owners.remove(owner);
            owners.is_empty()
        } else {
            true
        };
        if should_stop {
            self.running.store(false, Ordering::SeqCst);
            if let Ok(mut thread_guard) = self.thread.lock() {
                *thread_guard = None;
            }
        }
        Ok(())
    }
}

fn emit_remote(app: &AppHandle, payload: serde_json::Value) {
    let _ = app.emit("remote-audio-transcription", payload);
}

fn loopback_supervisor(
    app: AppHandle,
    worker: Arc<MicrophoneWorker>,
    running: Arc<AtomicBool>,
) {
    let mut failure_count = 0u32;

    while running.load(Ordering::SeqCst) {
        emit_remote(
            &app,
            serde_json::json!({
                "type": "status",
                "state": "starting",
                "channel": "remote"
            }),
        );

        match capture_loopback_session(&app, &worker, &running) {
            Ok(reason) => {
                failure_count = 0;
                emit_remote(
                    &app,
                    serde_json::json!({
                        "type": "status",
                        "state": "stopped",
                        "channel": "remote",
                        "reason": reason
                    }),
                );
            }
            Err(error) => {
                failure_count = failure_count.saturating_add(1);
                emit_remote(
                    &app,
                    serde_json::json!({
                        "type": "error",
                        "channel": "remote",
                        "error": error,
                        "critical": false
                    }),
                );
            }
        }

        if !running.load(Ordering::SeqCst) {
            break;
        }
        let delay_ms = if failure_count > 0 { 1000 } else { 250 };
        thread::sleep(Duration::from_millis(delay_ms));
    }
}

fn capture_loopback_session(
    app: &AppHandle,
    worker: &Arc<MicrophoneWorker>,
    running: &Arc<AtomicBool>,
) -> Result<String, String> {
    let _ = initialize_mta();

    let enumerator = DeviceEnumerator::new()
        .map_err(|error| format!("No se pudo crear el enumerador WASAPI: {error}"))?;
    let device = enumerator
        .get_default_device(Direction::Render)
        .map_err(|error| format!("No se encontró el dispositivo de salida predeterminado: {error}"))?;
    let device_name = device
        .get_friendlyname()
        .unwrap_or_else(|_| "Dispositivo de salida".into());

    let mut client = device
        .get_iaudioclient()
        .map_err(|error| format!("No se pudo abrir el dispositivo de salida: {error}"))?;
    let mix_format = client
        .get_mixformat()
        .map_err(|error| format!("No se pudo obtener el formato de salida: {error}"))?;
    let source_rate = mix_format.get_samplespersec();
    let channels = mix_format.get_nchannels();
    let block_align = mix_format.get_blockalign();
    let sample_type = mix_format
        .get_subformat()
        .map_err(|error| format!("Formato WASAPI no compatible: {error}"))?;
    let bits = mix_format.get_bitspersample();

    let mode = StreamMode::PollingShared {
        autoconvert: true,
        buffer_duration_hns: 100_000,
    };
    client
        .initialize_client(&mix_format, Direction::Capture, mode, None)
        .map_err(|error| format!("No se pudo iniciar Loopback WASAPI: {error}"))?;
    client
        .start_stream()
        .map_err(|error| format!("No se pudo iniciar el stream Loopback: {error}"))?;
    let capture = client
        .get_audiocaptureclient()
        .map_err(|error| format!("No se pudo obtener el cliente de captura: {error}"))?;

    emit_remote(
        app,
        serde_json::json!({
            "type": "ready",
            "channel": "remote",
            "device": device_name
        }),
    );

    let mut bytes = VecDeque::<u8>::with_capacity(block_align as usize * 4096);
    let mut resample_buffer = VecDeque::<f32>::new();
    let mut pre_roll = VecDeque::<f32>::with_capacity(SAMPLE_RATE as usize * 1);
    let mut voice = Vec::<f32>::new();
    let mut active = false;
    let mut silence_seconds = 0.0f32;
    let mut segment_seconds = 0.0f32;
    let mut elapsed_seconds = 0.0f32;
    let mut recent_rms_samples = VecDeque::<f32>::with_capacity(512);
    let mut sequence = 0u64;
    let mut last_device_check = Instant::now();
    let last_default_name = device_name;

    while running.load(Ordering::SeqCst) {
        if let Err(error) = capture.read_from_device_to_deque(&mut bytes) {
            if active && segment_seconds >= 0.15 {
                send_remote_segment(
                    app,
                    worker,
                    &mut voice,
                    segment_seconds,
                    elapsed_seconds,
                    &mut sequence,
                );
            }
            let _ = client.stop_stream();
            return Err(format!("Se perdió la captura Loopback: {error}"));
        }

        while bytes.len() >= block_align as usize {
            let mut frame = vec![0u8; block_align as usize];
            for value in &mut frame {
                *value = bytes.pop_front().unwrap_or(0);
            }
            if let Some(mono) = frame_to_mono(&frame, channels, sample_type, bits) {
                resample_buffer.push_back(mono);
            }
        }

        if !resample_buffer.is_empty() {
            let input: Vec<f32> = resample_buffer.drain(..).collect();
            let mono16k = linear_resample(&input, source_rate, SAMPLE_RATE);
            process_remote_samples(
                app,
                worker,
                mono16k,
                &mut pre_roll,
                &mut voice,
                &mut active,
                &mut silence_seconds,
                &mut segment_seconds,
                &mut elapsed_seconds,
                &mut sequence,
                &mut recent_rms_samples,
            );
        }

        if last_device_check.elapsed() >= Duration::from_secs(1) {
            last_device_check = Instant::now();
            if let Ok(enumerator) = DeviceEnumerator::new() {
                if let Ok(device) = enumerator.get_default_device(Direction::Render) {
                    if let Ok(name) = device.get_friendlyname() {
                        if name != last_default_name {
                            emit_remote(
                                app,
                                serde_json::json!({
                                    "type": "status",
                                    "state": "device_changed",
                                    "channel": "remote",
                                    "device": name
                                }),
                            );
                            if active && segment_seconds >= 0.15 {
                                send_remote_segment(
                                    app,
                                    worker,
                                    &mut voice,
                                    segment_seconds,
                                    elapsed_seconds,
                                    &mut sequence,
                                );
                            }
                            let _ = client.stop_stream();
                            return Ok("El dispositivo de salida cambió".into());
                        }
                    }
                }
            }
        }

        thread::sleep(Duration::from_millis(10));
    }

    if active && segment_seconds >= 0.15 {
        send_remote_segment(
            app,
            worker,
            &mut voice,
            segment_seconds,
            elapsed_seconds,
            &mut sequence,
        );
    }
    let _ = client.stop_stream();
    Ok("Detenido por el usuario".into())
}

fn frame_to_mono(
    frame: &[u8],
    channels: u16,
    sample_type: SampleType,
    bits: u16,
) -> Option<f32> {
    let channels = channels as usize;
    if channels == 0 {
        return None;
    }

    let mut sum = 0.0f64;
    for channel in 0..channels {
        let value = match sample_type {
            SampleType::Float => {
                let offset = channel * 4;
                if frame.len() < offset + 4 {
                    return None;
                }
                f32::from_le_bytes([
                    frame[offset],
                    frame[offset + 1],
                    frame[offset + 2],
                    frame[offset + 3],
                ]) as f64
            }
            SampleType::Int if bits <= 16 => {
                let offset = channel * 2;
                if frame.len() < offset + 2 {
                    return None;
                }
                i16::from_le_bytes([frame[offset], frame[offset + 1]]) as f64 / 32768.0
            }
            SampleType::Int if bits <= 24 => {
                let offset = channel * 3;
                if frame.len() < offset + 3 {
                    return None;
                }
                let raw = frame[offset] as i32
                    | ((frame[offset + 1] as i32) << 8)
                    | ((frame[offset + 2] as i32) << 16);
                let raw = if raw & 0x800000 != 0 { raw - 0x1000000 } else { raw };
                raw as f64 / 8388608.0
            }
            SampleType::Int => {
                let offset = channel * 4;
                if frame.len() < offset + 4 {
                    return None;
                }
                i32::from_le_bytes([
                    frame[offset],
                    frame[offset + 1],
                    frame[offset + 2],
                    frame[offset + 3],
                ]) as f64 / 2147483648.0
            }
        };
        sum += value.clamp(-1.0, 1.0);
    }
    Some((sum / channels as f64) as f32)
}

fn linear_resample(input: &[f32], input_rate: u32, output_rate: u32) -> Vec<f32> {
    if input.is_empty() || input_rate == 0 {
        return Vec::new();
    }
    let output_len = ((input.len() as u64 * output_rate as u64 + input_rate as u64 - 1)
        / input_rate as u64) as usize;
    let mut output = Vec::with_capacity(output_len);
    for output_index in 0..output_len {
        let position = output_index as f64 * input_rate as f64 / output_rate as f64;
        let left = position.floor() as usize;
        if left >= input.len() {
            output.push(0.0);
            continue;
        }
        let right = (left + 1).min(input.len() - 1);
        let fraction = position - left as f64;
        output.push(
            input[left] * (1.0 - fraction as f32)
                + input[right] * fraction as f32,
        );
    }
    output
}

fn process_remote_samples(
    app: &AppHandle,
    worker: &Arc<MicrophoneWorker>,
    samples: Vec<f32>,
    pre_roll: &mut VecDeque<f32>,
    voice: &mut Vec<f32>,
    active: &mut bool,
    silence_seconds: &mut f32,
    segment_seconds: &mut f32,
    elapsed_seconds: &mut f32,
    sequence: &mut u64,
    recent_rms_samples: &mut VecDeque<f32>,
) {
    for sample in samples {
        pre_roll.push_back(sample);
        if pre_roll.len() > (SAMPLE_RATE as f32 * 0.3) as usize {
            pre_roll.pop_front();
        }

        recent_rms_samples.push_back(sample * sample);
        if recent_rms_samples.len() > 512 {
            recent_rms_samples.pop_front();
        }
        let mean_square = recent_rms_samples.iter().copied().sum::<f32>()
            / recent_rms_samples.len().max(1) as f32;
        let is_voice = mean_square.sqrt() >= 0.012;

        if is_voice {
            if !*active {
                voice.extend(pre_roll.iter().copied());
                *active = true;
                *silence_seconds = 0.0;
                *segment_seconds = voice.len() as f32 / SAMPLE_RATE as f32;
                emit_remote(
                    app,
                    serde_json::json!({
                        "type": "status",
                        "state": "listening",
                        "channel": "remote"
                    }),
                );
            }
            voice.push(sample);
            *segment_seconds = voice.len() as f32 / SAMPLE_RATE as f32;
            *silence_seconds = 0.0;

            if *segment_seconds >= 2.5 {
                if send_remote_segment(
                    app,
                    worker,
                    voice,
                    *segment_seconds,
                    *elapsed_seconds,
                    sequence,
                ) {
                    let tail_len = ((0.6 * SAMPLE_RATE as f32) as usize).min(voice.len());
                    let tail = voice[voice.len() - tail_len..].to_vec();
                    voice.clear();
                    voice.extend(tail);
                    *segment_seconds = voice.len() as f32 / SAMPLE_RATE as f32;
                }
            }
        } else if *active {
            *silence_seconds += 1.0 / SAMPLE_RATE as f32;
            voice.push(sample);
            *segment_seconds = voice.len() as f32 / SAMPLE_RATE as f32;

            if *silence_seconds >= 1.6 && *segment_seconds >= 0.15 {
                if send_remote_segment(
                    app,
                    worker,
                    voice,
                    *segment_seconds,
                    *elapsed_seconds,
                    sequence,
                ) {
                    voice.clear();
                    *active = false;
                    *silence_seconds = 0.0;
                    *segment_seconds = 0.0;
                }
            }
        }

        if *active && *segment_seconds >= 120.0 {
            if send_remote_segment(
                app,
                worker,
                voice,
                *segment_seconds,
                *elapsed_seconds,
                sequence,
            ) {
                voice.clear();
                *active = false;
                *silence_seconds = 0.0;
                *segment_seconds = 0.0;
            }
        }

        *elapsed_seconds += 1.0 / SAMPLE_RATE as f32;
    }
}

fn send_remote_segment(
    app: &AppHandle,
    worker: &Arc<MicrophoneWorker>,
    voice: &mut Vec<f32>,
    segment_seconds: f32,
    elapsed_seconds: f32,
    sequence: &mut u64,
) -> bool {
    if segment_seconds < 0.15 || segment_seconds > 120.0 {
        return false;
    }

    let mut bytes = Vec::with_capacity(voice.len() * 4);
    for sample in voice.iter() {
        bytes.extend_from_slice(&sample.clamp(-1.0, 1.0).to_le_bytes());
    }
    let pcm = STANDARD.encode(bytes);
    let chunk_id = format!("remote:{}:{sequence}", elapsed_seconds as u64);
    let session_id = "remote";

    if let Err(error) = worker.send_chunk(
        pcm,
        chunk_id,
        (elapsed_seconds - segment_seconds) as f64,
        session_id.into(),
        SAMPLE_RATE,
        1,
        "remote",
        Some(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_millis() as i64)
                .unwrap_or(0),
        ),
    ) {
        emit_remote(
            app,
            serde_json::json!({
                "type": "status",
                "state": "backpressure",
                "channel": "remote",
                "error": error
            }),
        );
        false
    } else {
        *sequence += 1;
        true
    }
}

#[tauri::command]
pub async fn start_remote_loopback(
    app: AppHandle,
    capture: tauri::State<'_, RemoteLoopbackCapture>,
    worker: tauri::State<'_, MicrophoneWorker>,
) -> Result<(), String> {
    worker.start(
        app.clone(),
        Some("large-v3-turbo".into()),
        Some("auto".into()),
        None,
    )?;
    capture.start(app, worker.inner(), "voice")
}

#[tauri::command]
pub async fn stop_remote_loopback(
    capture: tauri::State<'_, RemoteLoopbackCapture>,
) -> Result<(), String> {
    capture.stop("voice")
}

#[tauri::command]
pub async fn start_interview_remote(
    app: AppHandle,
    capture: tauri::State<'_, RemoteLoopbackCapture>,
    worker: tauri::State<'_, MicrophoneWorker>,
) -> Result<(), String> {
    worker.start(
        app.clone(),
        Some("large-v3-turbo".into()),
        Some("auto".into()),
        None,
    )?;
    capture.start(app, worker.inner(), "interview")
}

#[tauri::command]
pub async fn stop_interview_remote(
    capture: tauri::State<'_, RemoteLoopbackCapture>,
) -> Result<(), String> {
    capture.stop("interview")
}

#[cfg(test)]
mod tests {
    use super::{frame_to_mono, linear_resample, RemoteLoopbackCapture};
    use std::collections::VecDeque;
    use std::thread;
    use std::time::Duration;
    use wasapi::{
        initialize_mta, DeviceEnumerator, Direction, SampleType, StreamMode,
    };
    use std::sync::atomic::AtomicBool;
    use std::sync::Mutex;
    use std::collections::HashSet;

    #[test]
    fn remote_capture_has_independent_voice_and_interview_owners() {
        let capture = RemoteLoopbackCapture {
            running: std::sync::Arc::new(AtomicBool::new(true)),
            thread: std::sync::Arc::new(Mutex::new(None)),
            owners: std::sync::Arc::new(Mutex::new(HashSet::from([
                "voice".to_string(),
                "interview".to_string(),
            ]))),
        };

        capture.stop("interview").unwrap();
        assert!(capture.running.load(std::sync::atomic::Ordering::SeqCst));

        capture.stop("voice").unwrap();
        assert!(!capture.running.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[test]
    fn resample_preserves_output_duration() {
        let input = vec![0.0f32; 48000];
        let output = linear_resample(&input, 48000, 16000);
        assert_eq!(output.len(), 16000);
    }

    #[test]
    fn float_stereo_frame_is_mixed_to_mono() {
        let frame = [
            0.5f32.to_le_bytes(),
            (-0.5f32).to_le_bytes(),
        ]
        .concat();
        let mono = frame_to_mono(&frame, 2, SampleType::Float, 32).unwrap();
        assert!((mono - 0.0).abs() < 0.0001);
    }

    #[test]
    fn pcm16_stereo_frame_is_mixed_to_mono() {
        let frame = [
            (16384i16).to_le_bytes(),
            (-16384i16).to_le_bytes(),
        ]
        .concat();
        let mono = frame_to_mono(&frame, 2, SampleType::Int, 16).unwrap();
        assert!((mono - 0.0).abs() < 0.0001);
    }

    #[test]
    fn default_output_loopback_can_start_and_read() {
        let _ = initialize_mta();
        let enumerator = DeviceEnumerator::new().expect("WASAPI enumerator unavailable");
        let device = match enumerator.get_default_device(Direction::Render) {
            Ok(device) => device,
            Err(error) => {
                eprintln!("Loopback hardware skipped: {error}");
                return;
            }
        };
        let mut client = device
            .get_iaudioclient()
            .expect("default render audio client unavailable");
        let format = match client.get_mixformat() {
            Ok(format) => format,
            Err(error) => {
                eprintln!("Loopback hardware skipped: {error}");
                return;
            }
        };
        let mode = StreamMode::PollingShared {
            autoconvert: true,
            buffer_duration_hns: 100_000,
        };
        client
            .initialize_client(&format, Direction::Capture, mode, None)
            .expect("loopback stream could not initialize");
        client.start_stream().expect("loopback stream could not start");
        let capture = client.get_audiocaptureclient().expect("capture client unavailable");
        let mut bytes = VecDeque::new();

        thread::sleep(Duration::from_millis(150));
        capture
            .read_from_device_to_deque(&mut bytes)
            .expect("loopback read failed");

        let _ = client.stop_stream();
        assert!(
            !bytes.is_empty(),
            "loopback stream started but returned no audio"
        );
    }
}
