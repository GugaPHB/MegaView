//! Ligação mínima com a API C da libmpv, carregada sob demanda.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const EVENT_NONE: c_int = 0;
pub const EVENT_SHUTDOWN: c_int = 1;
pub const EVENT_START_FILE: c_int = 6;
pub const EVENT_END_FILE: c_int = 7;
pub const EVENT_FILE_LOADED: c_int = 8;
pub const EVENT_SEEK: c_int = 20;
pub const EVENT_PLAYBACK_RESTART: c_int = 21;
pub const EVENT_PROPERTY_CHANGE: c_int = 22;
pub const END_FILE_REASON_ERROR: c_int = 4;
const ERROR_LOADING_FAILED: c_int = -13;
const ERROR_NOTHING_TO_PLAY: c_int = -16;
const ERROR_UNKNOWN_FORMAT: c_int = -17;
const FORMAT_STRING: c_int = 1;

#[repr(C)]
pub struct Event {
    pub event_id: c_int,
    pub error: c_int,
    pub reply_userdata: u64,
    pub data: *mut c_void,
}

#[repr(C)]
struct EventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct EventEndFile {
    reason: c_int,
    error: c_int,
}

type Raw = *mut c_void;

struct Api {
    create: unsafe extern "C" fn() -> Raw,
    initialize: unsafe extern "C" fn(Raw) -> c_int,
    set_option_string: unsafe extern "C" fn(Raw, *const c_char, *const c_char) -> c_int,
    set_property_string: unsafe extern "C" fn(Raw, *const c_char, *const c_char) -> c_int,
    get_property_string: unsafe extern "C" fn(Raw, *const c_char) -> *mut c_char,
    observe_property: unsafe extern "C" fn(Raw, u64, *const c_char, c_int) -> c_int,
    command: unsafe extern "C" fn(Raw, *const *const c_char) -> c_int,
    wait_event: unsafe extern "C" fn(Raw, f64) -> *mut Event,
    error_string: unsafe extern "C" fn(c_int) -> *const c_char,
    free: unsafe extern "C" fn(*mut c_void),
    _lib: libloading::Library,
}

fn load(path: &Path) -> Result<Api, String> {
    unsafe {
        let lib = libloading::Library::new(path)
            .map_err(|e| format!("Falha ao carregar o motor de vídeo ({}): {e}", path.display()))?;
        macro_rules! sym {
            ($name:literal) => {
                *lib.get(concat!($name, "\0").as_bytes())
                    .map_err(|e| format!("libmpv incompatível: {e}"))?
            };
        }
        Ok(Api {
            create: sym!("mpv_create"),
            initialize: sym!("mpv_initialize"),
            set_option_string: sym!("mpv_set_option_string"),
            set_property_string: sym!("mpv_set_property_string"),
            get_property_string: sym!("mpv_get_property_string"),
            observe_property: sym!("mpv_observe_property"),
            command: sym!("mpv_command"),
            wait_event: sym!("mpv_wait_event"),
            error_string: sym!("mpv_error_string"),
            free: sym!("mpv_free"),
            _lib: lib,
        })
    }
}

fn api() -> Result<&'static Api, String> {
    static API: OnceLock<Result<Api, String>> = OnceLock::new();
    API.get_or_init(|| {
        // Sempre caminho absoluto ao lado do executável: nunca deixa o Windows procurar a DLL.
        let dll: PathBuf = std::env::current_exe()
            .ok()
            .and_then(|e| e.parent().map(|d| d.join("libmpv-2.dll")))
            .ok_or("Pasta do aplicativo não encontrada.")?;
        if !dll.is_file() {
            return Err(format!("Motor de vídeo ausente: {}", dll.display()));
        }
        load(&dll)
    })
    .as_ref()
    .map_err(Clone::clone)
}

fn c(s: &str) -> Result<CString, String> {
    CString::new(s).map_err(|_| "Texto inválido (contém caractere nulo).".to_string())
}

/// Instância do mpv. A API cliente é thread-safe; só `wait_event` exige uma única thread leitora.
#[derive(Clone, Copy)]
pub struct Mpv {
    raw: Raw,
    api: &'static Api,
}
unsafe impl Send for Mpv {}
unsafe impl Sync for Mpv {}

pub enum MpvEvent {
    None,
    Shutdown,
    StartFile,
    FileLoaded,
    Seek,
    PlaybackRestart,
    EndFile { error: Option<String> },
    Property { name: String, value: Option<String> },
    Other,
}

impl Mpv {
    pub fn create(options: &[(&str, String)]) -> Result<Self, String> {
        let api = api()?;
        let raw = unsafe { (api.create)() };
        if raw.is_null() {
            return Err("Não foi possível criar o motor de vídeo.".into());
        }
        let mpv = Self { raw, api };
        for (k, v) in options {
            let (ck, cv) = (c(k)?, c(v)?);
            mpv.check(unsafe { (api.set_option_string)(raw, ck.as_ptr(), cv.as_ptr()) })
                .map_err(|e| format!("Opção de vídeo {k}={v}: {e}"))?;
        }
        mpv.check(unsafe { (api.initialize)(raw) })?;
        Ok(mpv)
    }

    fn error_text(&self, code: c_int) -> String {
        unsafe { CStr::from_ptr((self.api.error_string)(code)) }
            .to_string_lossy()
            .into_owned()
    }

    fn playback_error(&self, code: c_int) -> String {
        match code {
            ERROR_LOADING_FAILED => "o arquivo não pôde ser lido".into(),
            ERROR_NOTHING_TO_PLAY => "não há vídeo nem áudio no arquivo".into(),
            ERROR_UNKNOWN_FORMAT => "formato não reconhecido ou arquivo danificado".into(),
            _ => self.error_text(code),
        }
    }

    fn check(&self, code: c_int) -> Result<(), String> {
        if code < 0 {
            Err(self.error_text(code))
        } else {
            Ok(())
        }
    }

    pub fn command(&self, args: &[&str]) -> Result<(), String> {
        let owned = args.iter().map(|a| c(a)).collect::<Result<Vec<_>, _>>()?;
        let mut ptrs: Vec<*const c_char> = owned.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());
        self.check(unsafe { (self.api.command)(self.raw, ptrs.as_ptr()) })
    }

    pub fn set(&self, name: &str, value: &str) -> Result<(), String> {
        let (n, v) = (c(name)?, c(value)?);
        self.check(unsafe { (self.api.set_property_string)(self.raw, n.as_ptr(), v.as_ptr()) })
    }

    pub fn get(&self, name: &str) -> Option<String> {
        let n = c(name).ok()?;
        unsafe {
            let p = (self.api.get_property_string)(self.raw, n.as_ptr());
            if p.is_null() {
                return None;
            }
            let out = CStr::from_ptr(p).to_string_lossy().into_owned();
            (self.api.free)(p.cast());
            Some(out)
        }
    }

    pub fn observe(&self, name: &str) -> Result<(), String> {
        let n = c(name)?;
        self.check(unsafe { (self.api.observe_property)(self.raw, 0, n.as_ptr(), FORMAT_STRING) })
    }

    /// Chamar de uma única thread.
    pub fn wait_event(&self, timeout: f64) -> MpvEvent {
        unsafe {
            let ev = &*(self.api.wait_event)(self.raw, timeout);
            match ev.event_id {
                EVENT_NONE => MpvEvent::None,
                EVENT_SHUTDOWN => MpvEvent::Shutdown,
                EVENT_START_FILE => MpvEvent::StartFile,
                EVENT_FILE_LOADED => MpvEvent::FileLoaded,
                EVENT_SEEK => MpvEvent::Seek,
                EVENT_PLAYBACK_RESTART => MpvEvent::PlaybackRestart,
                EVENT_END_FILE if !ev.data.is_null() => {
                    let d = &*ev.data.cast::<EventEndFile>();
                    MpvEvent::EndFile {
                        error: (d.reason == END_FILE_REASON_ERROR).then(|| self.playback_error(d.error)),
                    }
                }
                EVENT_PROPERTY_CHANGE if !ev.data.is_null() => {
                    let p = &*ev.data.cast::<EventProperty>();
                    let value = (p.format == FORMAT_STRING && !p.data.is_null()).then(|| {
                        CStr::from_ptr(*p.data.cast::<*const c_char>())
                            .to_string_lossy()
                            .into_owned()
                    });
                    MpvEvent::Property {
                        name: CStr::from_ptr(p.name).to_string_lossy().into_owned(),
                        value,
                    }
                }
                _ => MpvEvent::Other,
            }
        }
    }
}
