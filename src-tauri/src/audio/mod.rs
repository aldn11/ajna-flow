use crate::vault::VaultError;
use rodio::{Decoder, OutputStream, Sink, Source};
use serde::Serialize;
use std::fs::File;
use std::io::BufReader;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AudioError {
    #[error("audio playback thread unavailable")]
    WorkerUnavailable,
    #[error("failed to open audio output device: {0}")]
    OutputUnavailable(String),
    #[error("failed to open audio file '{path}': {source}")]
    OpenFile {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("unsupported or corrupt audio file '{path}': {reason}")]
    DecodeFailed { path: String, reason: String },
    #[error("failed to seek audio: {0}")]
    SeekFailed(String),
    #[error("audio lock poisoned")]
    LockPoisoned,
    #[error(transparent)]
    Vault(#[from] VaultError),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedAudioError {
    code: &'static str,
    message: String,
}

impl Serialize for AudioError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        if let Self::Vault(err) = self {
            return err.serialize(serializer);
        }
        let code = match self {
            Self::WorkerUnavailable => "AUDIO_WORKER_UNAVAILABLE",
            Self::OutputUnavailable(_) => "AUDIO_OUTPUT_UNAVAILABLE",
            Self::OpenFile { .. } => "AUDIO_OPEN_FAILED",
            Self::DecodeFailed { .. } => "AUDIO_DECODE_FAILED",
            Self::SeekFailed(_) => "AUDIO_SEEK_FAILED",
            Self::LockPoisoned => "LOCK_POISONED",
            Self::Vault(_) => unreachable!("handled above"),
        };
        SerializedAudioError {
            code,
            message: self.to_string(),
        }
        .serialize(serializer)
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlaybackStatus {
    pub is_playing: bool,
    pub current_time: f64,
    pub duration: f64,
    pub playback_rate: f32,
    pub ended: bool,
}

enum AudioCommand {
    Play {
        path: PathBuf,
        rate: f32,
        reply: Sender<Result<AudioPlaybackStatus, AudioError>>,
    },
    Pause {
        reply: Sender<Result<AudioPlaybackStatus, AudioError>>,
    },
    Resume {
        reply: Sender<Result<AudioPlaybackStatus, AudioError>>,
    },
    Seek {
        seconds: f64,
        reply: Sender<Result<AudioPlaybackStatus, AudioError>>,
    },
    SetRate {
        rate: f32,
        reply: Sender<Result<AudioPlaybackStatus, AudioError>>,
    },
    Stop {
        reply: Sender<Result<(), AudioError>>,
    },
    Status {
        reply: Sender<AudioPlaybackStatus>,
    },
}

fn sanitize_rate(rate: f32) -> f32 {
    if rate.is_finite() {
        rate.clamp(0.5, 3.0)
    } else {
        1.0
    }
}

fn sanitize_seek_duration(seconds: f64) -> Result<Duration, AudioError> {
    if !seconds.is_finite() || seconds < 0.0 {
        return Err(AudioError::SeekFailed(
            "seek position must be a finite non-negative number".to_string(),
        ));
    }
    Duration::try_from_secs_f64(seconds).map_err(|err| AudioError::SeekFailed(err.to_string()))
}

struct WorkerState {
    _stream: Option<OutputStream>,
    stream_handle: Option<rodio::OutputStreamHandle>,
    sink: Option<Sink>,
    duration: f64,
    playback_rate: f32,
    has_track: bool,
}

impl WorkerState {
    fn new() -> Self {
        Self {
            _stream: None,
            stream_handle: None,
            sink: None,
            duration: 0.0,
            playback_rate: 1.0,
            has_track: false,
        }
    }

    fn ensure_output(&mut self) -> Result<&rodio::OutputStreamHandle, AudioError> {
        if self.stream_handle.is_none() {
            let (stream, handle) = OutputStream::try_default()
                .map_err(|err| AudioError::OutputUnavailable(err.to_string()))?;
            self._stream = Some(stream);
            self.stream_handle = Some(handle);
        }
        self.stream_handle
            .as_ref()
            .ok_or_else(|| AudioError::OutputUnavailable("output stream missing".to_string()))
    }

    fn snapshot(&self) -> AudioPlaybackStatus {
        if !self.has_track {
            return AudioPlaybackStatus {
                is_playing: false,
                current_time: 0.0,
                duration: 0.0,
                playback_rate: self.playback_rate,
                ended: false,
            };
        }
        let Some(sink) = &self.sink else {
            return AudioPlaybackStatus {
                is_playing: false,
                current_time: 0.0,
                duration: self.duration,
                playback_rate: self.playback_rate,
                ended: true,
            };
        };

        let ended = sink.empty();
        let is_playing = !ended && !sink.is_paused();
        let pos = sink.get_pos().as_secs_f64();
        let current_time = if ended {
            0.0
        } else if self.duration > 0.0 {
            pos.min(self.duration)
        } else {
            pos
        };

        AudioPlaybackStatus {
            is_playing,
            current_time,
            duration: self.duration,
            playback_rate: self.playback_rate,
            ended,
        }
    }

    fn handle_play(&mut self, path: PathBuf, rate: f32) -> Result<AudioPlaybackStatus, AudioError> {
        if let Some(old_sink) = self.sink.take() {
            old_sink.stop();
        }
        self.has_track = false;
        self.duration = 0.0;

        let file = File::open(&path).map_err(|source| AudioError::OpenFile {
            path: path.display().to_string(),
            source,
        })?;
        let decoder =
            Decoder::new(BufReader::new(file)).map_err(|err| AudioError::DecodeFailed {
                path: path.display().to_string(),
                reason: err.to_string(),
            })?;

        let duration = decoder
            .total_duration()
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0);

        let handle = self.ensure_output()?;
        let sink =
            Sink::try_new(handle).map_err(|err| AudioError::OutputUnavailable(err.to_string()))?;

        let clamped_rate = sanitize_rate(rate);
        sink.set_speed(clamped_rate);
        sink.append(decoder);
        sink.play();

        self.sink = Some(sink);
        self.duration = duration;
        self.playback_rate = clamped_rate;
        self.has_track = true;

        Ok(self.snapshot())
    }
}

fn run_audio_worker(rx: Receiver<AudioCommand>) {
    let mut state = WorkerState::new();
    while let Ok(cmd) = rx.recv() {
        match cmd {
            AudioCommand::Play { path, rate, reply } => {
                let res = state.handle_play(path, rate);
                let _ = reply.send(res);
            }
            AudioCommand::Pause { reply } => {
                if let Some(sink) = &state.sink {
                    sink.pause();
                }
                let _ = reply.send(Ok(state.snapshot()));
            }
            AudioCommand::Resume { reply } => {
                if let Some(sink) = &state.sink {
                    sink.play();
                }
                let _ = reply.send(Ok(state.snapshot()));
            }
            AudioCommand::Seek { seconds, reply } => {
                let res = match sanitize_seek_duration(seconds) {
                    Ok(target) => {
                        if let Some(sink) = &state.sink {
                            sink.try_seek(target)
                                .map(|()| state.snapshot())
                                .map_err(|err| AudioError::SeekFailed(format!("{err:?}")))
                        } else {
                            Ok(state.snapshot())
                        }
                    }
                    Err(err) => Err(err),
                };
                let _ = reply.send(res);
            }
            AudioCommand::SetRate { rate, reply } => {
                let clamped = sanitize_rate(rate);
                state.playback_rate = clamped;
                if let Some(sink) = &state.sink {
                    sink.set_speed(clamped);
                }
                let _ = reply.send(Ok(state.snapshot()));
            }
            AudioCommand::Stop { reply } => {
                if let Some(sink) = state.sink.take() {
                    sink.stop();
                }
                state.has_track = false;
                state.duration = 0.0;
                let _ = reply.send(Ok(()));
            }
            AudioCommand::Status { reply } => {
                let _ = reply.send(state.snapshot());
            }
        }
    }
}

/// Thread-safe handle to a background native Rust audio worker (rodio + symphonia).
/// Keeps audio playback completely outside WebKitGTK/GStreamer so Linux systems without
/// GStreamer plugin packs never crash `WebKitWebProcess`.
pub struct NativeAudioPlayer {
    sender: Mutex<Sender<AudioCommand>>,
}

impl NativeAudioPlayer {
    pub fn spawn() -> Arc<Self> {
        let (tx, rx) = mpsc::channel();
        let _ = thread::Builder::new()
            .name("ajna-audio-worker".to_string())
            .spawn(move || run_audio_worker(rx));
        Arc::new(Self {
            sender: Mutex::new(tx),
        })
    }

    fn send(&self, cmd: AudioCommand) -> Result<(), AudioError> {
        let guard = self.sender.lock().map_err(|_| AudioError::LockPoisoned)?;
        guard.send(cmd).map_err(|_| AudioError::WorkerUnavailable)
    }

    pub fn play(&self, path: PathBuf, rate: f32) -> Result<AudioPlaybackStatus, AudioError> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.send(AudioCommand::Play {
            path,
            rate,
            reply: reply_tx,
        })?;
        reply_rx.recv().map_err(|_| AudioError::WorkerUnavailable)?
    }

    pub fn pause(&self) -> Result<AudioPlaybackStatus, AudioError> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.send(AudioCommand::Pause { reply: reply_tx })?;
        reply_rx.recv().map_err(|_| AudioError::WorkerUnavailable)?
    }

    pub fn resume(&self) -> Result<AudioPlaybackStatus, AudioError> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.send(AudioCommand::Resume { reply: reply_tx })?;
        reply_rx.recv().map_err(|_| AudioError::WorkerUnavailable)?
    }

    pub fn seek(&self, seconds: f64) -> Result<AudioPlaybackStatus, AudioError> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.send(AudioCommand::Seek {
            seconds,
            reply: reply_tx,
        })?;
        reply_rx.recv().map_err(|_| AudioError::WorkerUnavailable)?
    }

    pub fn set_rate(&self, rate: f32) -> Result<AudioPlaybackStatus, AudioError> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.send(AudioCommand::SetRate {
            rate,
            reply: reply_tx,
        })?;
        reply_rx.recv().map_err(|_| AudioError::WorkerUnavailable)?
    }

    pub fn stop(&self) -> Result<(), AudioError> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.send(AudioCommand::Stop { reply: reply_tx })?;
        reply_rx.recv().map_err(|_| AudioError::WorkerUnavailable)?
    }

    pub fn status(&self) -> Result<AudioPlaybackStatus, AudioError> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.send(AudioCommand::Status { reply: reply_tx })?;
        reply_rx.recv().map_err(|_| AudioError::WorkerUnavailable)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_status_is_idle_and_stop_is_idempotent() {
        let player = NativeAudioPlayer::spawn();
        let status = player.status().expect("status");
        assert!(!status.is_playing);
        assert_eq!(status.duration, 0.0);
        player.stop().expect("idempotent stop");
    }

    #[test]
    fn playing_missing_file_returns_structured_open_error() {
        let player = NativeAudioPlayer::spawn();
        let err = player
            .play(PathBuf::from("/nonexistent/ajna-missing-audio.mp3"), 1.0)
            .expect_err("missing file must error cleanly");
        assert!(matches!(err, AudioError::OpenFile { .. }));
    }

    #[test]
    fn seek_rejects_non_finite_and_negative_values_without_killing_worker() {
        let player = NativeAudioPlayer::spawn();
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -1.0, 1e25] {
            let err = player
                .seek(bad)
                .expect_err("invalid seek must return structured error");
            assert!(matches!(err, AudioError::SeekFailed(_)));
        }
        // Worker thread must still be alive and responsive
        let status = player.status().expect("worker stays alive after bad seeks");
        assert!(!status.is_playing);
    }

    #[test]
    fn set_rate_sanitizes_non_finite_values() {
        let player = NativeAudioPlayer::spawn();
        let status = player.set_rate(f32::NAN).expect("nan rate falls back");
        assert_eq!(status.playback_rate, 1.0);
        let status2 = player.set_rate(f32::INFINITY).expect("inf rate falls back");
        assert_eq!(status2.playback_rate, 1.0);
    }

    #[test]
    fn vault_error_preserves_original_error_code_when_serialized() {
        let err = AudioError::from(VaultError::NoActiveVault);
        let serialized = serde_json::to_value(&err).expect("serialize vault error");
        assert_eq!(serialized["code"], "NO_ACTIVE_VAULT");
    }
}
