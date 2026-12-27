//! Motor de vídeo: uma instância do mpv, uma thread de eventos e um retrato do estado para a interface.

use super::ffi::{Mpv, MpvEvent};
use super::host_win;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const STATE_EVENT: &str = "video://state";

/// Propriedades espelhadas na interface.
const OBSERVED: &[&str] = &[
    "time-pos",
    "duration",
    "pause",
    "speed",
    "sub-delay",
    "sub-scale",
    "track-list",
    "chapter-list",
    "ab-loop-a",
    "ab-loop-b",
    "eof-reached",
    "hwdec-current",
    "width",
    "height",
    "container-fps",
];

/// Só estes vídeos pedem ao monitor o modo HDR.
const HDR_GAMMAS: &[&str] = &["pq", "hlg"];
const GAMMA: &str = "video-params/gamma";

/// `time-pos` muda a cada quadro; a interface só precisa de 10 atualizações por segundo.
const TIME_POS_INTERVAL: Duration = Duration::from_millis(100);

pub type Props = BTreeMap<String, Option<String>>;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// Arquivo ao qual este estado pertence; a interface descarta estados de um arquivo anterior.
    pub path: Option<String>,
    /// O primeiro quadro já está na tela.
    pub ready: bool,
    pub error: Option<String>,
    pub props: Props,
}

#[derive(Default)]
struct Shared {
    snap: Snapshot,
    /// Arquivos pedidos cujo "início" ainda não chegou: eventos do anterior são ignorados.
    pending_starts: u32,
    prewarmed: bool,
    load_started: Option<Instant>,
    first_frame_ms: Option<u64>,
    seek_started: Option<Instant>,
    last_seek_ms: Option<u64>,
    /// Ganho aplicado acima de 100% (0 = reforço nunca usado).
    boost: f64,
}

pub struct Player {
    pub mpv: Mpv,
    shared: Mutex<Shared>,
}

static PLAYER: OnceLock<Player> = OnceLock::new();
static CREATE: Mutex<()> = Mutex::new(());

pub fn get() -> Option<&'static Player> {
    PLAYER.get()
}

pub fn ensure(app: &AppHandle) -> Result<&'static Player, String> {
    if let Some(p) = PLAYER.get() {
        return Ok(p);
    }
    let _guard = CREATE.lock().map_err(|e| e.to_string())?;
    if let Some(p) = PLAYER.get() {
        return Ok(p);
    }
    let wid = host_win::ensure(app)?;
    let cache = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("megaview"))
        .join("video-shaders");
    let _ = std::fs::create_dir_all(&cache);

    let options: Vec<(&str, String)> = [
        ("wid", wid.to_string()),
        ("config", "no".into()),
        ("vo", "gpu-next".into()),
        ("hwdec", "auto-safe".into()),
        ("gpu-shader-cache-dir", cache.to_string_lossy().into_owned()),
        // Mantém a superfície de vídeo viva entre arquivos: a troca fica quase instantânea.
        ("force-window", "yes".into()),
        ("idle", "yes".into()),
        ("keep-open", "yes".into()),
        ("pause", "yes".into()),
        ("osc", "no".into()),
        ("osd-level", "0".into()),
        ("input-default-bindings", "no".into()),
        ("input-vo-keyboard", "no".into()),
        ("input-cursor", "no".into()),
        ("cursor-autohide", "no".into()),
        // Vídeo comum sai como nos outros programas mesmo com o monitor em HDR; ver HDR_GAMMAS.
        ("target-colorspace-hint", "no".into()),
        ("hr-seek", "yes".into()),
        ("sub-auto", "fuzzy".into()),
        ("slang", "pt-BR,pt,por".into()),
        ("screenshot-format", "png".into()),
        ("ytdl", "no".into()),
        ("load-scripts", "no".into()),
    ]
    .into_iter()
    .collect();
    let mpv = Mpv::create(&options)?;
    for name in OBSERVED {
        mpv.observe(name)?;
    }
    mpv.observe(GAMMA)?;
    let player = PLAYER.get_or_init(|| Player {
        mpv,
        shared: Mutex::new(Shared::default()),
    });
    let app = app.clone();
    std::thread::Builder::new()
        .name("video-events".into())
        .spawn(move || player.event_loop(app))
        .map_err(|e| e.to_string())?;
    Ok(player)
}

pub fn prewarm(app: AppHandle, path: String) {
    std::thread::spawn(move || {
        // Erros aqui reaparecem, com mensagem, quando a interface chamar `open`.
        if let Ok(player) = ensure(&app) {
            if player.load(&path, 0.0).is_ok() {
                player.lock().prewarmed = true;
            }
        }
    });
}

impl Player {
    fn lock(&self) -> std::sync::MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn load(&self, path: &str, start: f64) -> Result<(), String> {
        {
            let mut s = self.lock();
            s.pending_starts += 1;
            s.snap.path = Some(path.to_string());
            s.snap.ready = false;
            s.snap.error = None;
            s.load_started = Some(Instant::now());
            s.first_frame_ms = None;
        }
        // Ajustes que pertencem a um arquivo não vazam para o próximo.
        for (name, value) in [
            ("pause", "yes"),
            ("ab-loop-a", "no"),
            ("ab-loop-b", "no"),
            ("sub-delay", "0"),
            ("speed", "1"),
            ("aid", "auto"),
            ("sid", "auto"),
        ] {
            let _ = self.mpv.set(name, value);
        }
        let boost = self.lock().boost;
        if boost > 0.0 {
            let _ = self.mpv.set("af", &boost_filter(boost));
        }
        let opts = format!("start={start:.3}");
        let res = self.mpv.command(&["loadfile", path, "replace", "-1", &opts]);
        if res.is_err() {
            let mut s = self.lock();
            s.pending_starts = s.pending_starts.saturating_sub(1);
        }
        res
    }

    /// Abre o arquivo e começa a tocar. Aproveita o pré-aquecimento quando é o mesmo arquivo.
    pub fn open(&self, app: &AppHandle, path: &str, start: f64) -> Result<Snapshot, String> {
        let reuse = {
            let mut s = self.lock();
            std::mem::take(&mut s.prewarmed)
                && s.snap.error.is_none()
                && s.snap.path.as_deref().is_some_and(|p| same_path(p, path))
        };
        if reuse {
            self.lock().snap.path = Some(path.to_string());
            if start > 0.0 {
                let _ = self.mpv.set("start", "none");
                let _ = self
                    .mpv
                    .command(&["seek", &format!("{start:.3}"), "absolute+exact"]);
            }
        } else {
            self.load(path, start)?;
        }
        host_win::set_visible(app, true)?;
        self.mpv.set("pause", "no")?;
        Ok(self.snapshot())
    }

    pub fn close(&self, app: &AppHandle) -> Result<(), String> {
        {
            let mut s = self.lock();
            s.prewarmed = false;
            s.snap.path = None;
            s.snap.ready = false;
        }
        let stop = self.mpv.command(&["stop"]);
        host_win::set_visible(app, false)?;
        stop
    }

    /// Volume em %, de 0 a 200. Até 100 é o volume normal; acima, um filtro reforça o som e um
    /// limitador segura os picos, para o áudio baixo subir sem as partes altas estourarem.
    pub fn set_volume(&self, percent: f64) -> Result<(), String> {
        let percent = percent.clamp(0.0, 200.0);
        self.mpv.set("volume", &percent.min(100.0).to_string())?;
        // Mesma curva cúbica do volume do mpv, para o controle subir por igual.
        let gain = (percent / 100.0).max(1.0).powi(3);
        let had_filter = {
            let mut s = self.lock();
            let had = s.boost > 0.0;
            if !had && gain <= 1.0 {
                return Ok(());
            }
            s.boost = gain;
            had
        };
        // Com o filtro ativo muda só o ganho, sem interromper o som.
        if had_filter
            && self
                .mpv
                .command(&["af-command", "boost", "volume", &format!("{gain:.4}"), "volume"])
                .is_ok()
        {
            return Ok(());
        }
        self.mpv.set("af", &boost_filter(gain))
    }

    pub fn snapshot(&self) -> Snapshot {
        self.lock().snap.clone()
    }

    /// Tempos medidos pelo motor: (primeiro quadro, último salto), em milissegundos.
    pub fn timings(&self) -> [(&'static str, Option<u64>); 2] {
        let s = self.lock();
        [("first-frame-ms", s.first_frame_ms), ("last-seek-ms", s.last_seek_ms)]
    }

    fn event_loop(&self, app: AppHandle) {
        let mut patch = Props::new();
        let mut last_time_pos = Instant::now() - TIME_POS_INTERVAL;
        let mut held_time_pos: Option<Option<String>> = None;
        loop {
            let mut urgent = false;
            // Espera um evento e drena os seguintes, para mandar um pacote só.
            let mut timeout = if held_time_pos.is_some() { 0.05 } else { 1.0 };
            loop {
                let ev = self.mpv.wait_event(timeout);
                timeout = 0.0;
                match ev {
                    MpvEvent::None => break,
                    MpvEvent::Shutdown => return,
                    MpvEvent::Property { name, value } if name == "time-pos" => {
                        held_time_pos = Some(value);
                    }
                    MpvEvent::Property { name, value } if name == GAMMA => {
                        if let Some(gamma) = value {
                            let hdr = HDR_GAMMAS.contains(&gamma.as_str());
                            let hint = if hdr { "yes" } else { "no" };
                            let _ = self.mpv.set("target-colorspace-hint", hint);
                        }
                    }
                    MpvEvent::Property { name, value } => {
                        patch.insert(name, value);
                    }
                    MpvEvent::StartFile => {
                        let mut s = self.lock();
                        s.pending_starts = s.pending_starts.saturating_sub(1);
                    }
                    MpvEvent::Seek => self.lock().seek_started = Some(Instant::now()),
                    MpvEvent::PlaybackRestart => {
                        let mut s = self.lock();
                        if let Some(t) = s.seek_started.take() {
                            s.last_seek_ms = Some(t.elapsed().as_millis() as u64);
                        }
                        if s.pending_starts == 0 && !s.snap.ready && s.snap.path.is_some() {
                            s.snap.ready = true;
                            s.first_frame_ms =
                                s.load_started.map(|t| t.elapsed().as_millis() as u64);
                        }
                        urgent = true;
                    }
                    MpvEvent::EndFile { error: Some(e) } => {
                        let mut s = self.lock();
                        if s.pending_starts == 0 {
                            s.snap.error = Some(format!("Não foi possível reproduzir o vídeo: {e}"));
                            urgent = true;
                        }
                    }
                    MpvEvent::FileLoaded | MpvEvent::EndFile { .. } | MpvEvent::Other => {}
                }
            }
            if held_time_pos.is_some() && (urgent || last_time_pos.elapsed() >= TIME_POS_INTERVAL) {
                patch.insert("time-pos".into(), held_time_pos.take().flatten());
                last_time_pos = Instant::now();
            }
            if patch.is_empty() && !urgent {
                continue;
            }
            let out = {
                let mut s = self.lock();
                for (k, v) in &patch {
                    s.snap.props.insert(k.clone(), v.clone());
                }
                Snapshot {
                    path: s.snap.path.clone(),
                    ready: s.snap.ready,
                    error: s.snap.error.clone(),
                    props: std::mem::take(&mut patch),
                }
            };
            let _ = app.emit(STATE_EVENT, out);
        }
    }
}

fn boost_filter(gain: f64) -> String {
    format!("@boost:lavfi=[volume=volume={gain:.4},alimiter=limit=0.95:level=disabled]")
}

/// O caminho da linha de comando e o já normalizado podem diferir em barras, caixa ou forma relativa.
fn same_path(a: &str, b: &str) -> bool {
    let norm = |p: &str| std::fs::canonicalize(p).ok();
    a.eq_ignore_ascii_case(b) || matches!((norm(a), norm(b)), (Some(x), Some(y)) if x == y)
}
