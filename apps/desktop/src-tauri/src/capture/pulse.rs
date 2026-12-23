//! Minimal PulseAudio "simple" API, loaded at run time (Linux). Works with PulseAudio and with
//! PipeWire's pulse server (the default on current distributions). Loading at run time means the
//! app still starts on a system without libpulse; capture then falls back to the microphone
//! through ALSA (cpal).

#![cfg(target_os = "linux")]

use libloading::Library;
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::sync::OnceLock;

#[repr(C)]
struct SampleSpec {
    format: c_int,
    rate: u32,
    channels: u8,
}

#[repr(C)]
struct BufferAttr {
    maxlength: u32,
    tlength: u32,
    prebuf: u32,
    minreq: u32,
    fragsize: u32,
}

const PA_SAMPLE_S16LE: c_int = 3;
const PA_STREAM_RECORD: c_int = 2;
const PA_STREAM_PLAYBACK: c_int = 1;

type NewFn = unsafe extern "C" fn(
    server: *const c_char,
    name: *const c_char,
    dir: c_int,
    dev: *const c_char,
    stream_name: *const c_char,
    ss: *const SampleSpec,
    map: *const c_void,
    attr: *const BufferAttr,
    error: *mut c_int,
) -> *mut c_void;
type ReadFn = unsafe extern "C" fn(s: *mut c_void, data: *mut c_void, bytes: usize, error: *mut c_int) -> c_int;
type WriteFn = unsafe extern "C" fn(s: *mut c_void, data: *const c_void, bytes: usize, error: *mut c_int) -> c_int;
type DrainFn = unsafe extern "C" fn(s: *mut c_void, error: *mut c_int) -> c_int;
type FreeFn = unsafe extern "C" fn(s: *mut c_void);
type StrErrFn = unsafe extern "C" fn(error: c_int) -> *const c_char;

struct Api {
    _simple: Library,
    _pulse: Library,
    new: NewFn,
    read: ReadFn,
    write: WriteFn,
    drain: DrainFn,
    free: FreeFn,
    strerror: StrErrFn,
}

fn api() -> Result<&'static Api, String> {
    static API: OnceLock<Result<Api, String>> = OnceLock::new();
    API.get_or_init(|| {
        // SAFETY: loading well-known system libraries and resolving documented symbols with
        // their C signatures.
        unsafe {
            let pulse = Library::new("libpulse.so.0").map_err(|e| format!("libpulse not available: {e}"))?;
            let simple = Library::new("libpulse-simple.so.0").map_err(|e| format!("libpulse-simple not available: {e}"))?;
            let new = *simple.get::<NewFn>(b"pa_simple_new\0").map_err(|e| e.to_string())?;
            let read = *simple.get::<ReadFn>(b"pa_simple_read\0").map_err(|e| e.to_string())?;
            let write = *simple.get::<WriteFn>(b"pa_simple_write\0").map_err(|e| e.to_string())?;
            let drain = *simple.get::<DrainFn>(b"pa_simple_drain\0").map_err(|e| e.to_string())?;
            let free = *simple.get::<FreeFn>(b"pa_simple_free\0").map_err(|e| e.to_string())?;
            let strerror = *pulse.get::<StrErrFn>(b"pa_strerror\0").map_err(|e| e.to_string())?;
            Ok(Api { _simple: simple, _pulse: pulse, new, read, write, drain, free, strerror })
        }
    })
    .as_ref()
    .map_err(|e| e.clone())
}

pub fn available() -> bool {
    api().is_ok()
}

fn err_text(a: &Api, code: c_int) -> String {
    // SAFETY: pa_strerror returns a static string
    unsafe {
        let p = (a.strerror)(code);
        if p.is_null() {
            format!("error {code}")
        } else {
            CStr::from_ptr(p).to_string_lossy().into_owned()
        }
    }
}

/// A blocking PulseAudio stream (record or playback) of interleaved signed 16-bit samples.
pub struct Simple {
    s: *mut c_void,
    pub rate: u32,
    pub channels: u8,
}

// The pa_simple object is used from one thread at a time (it is moved into its reader thread).
unsafe impl Send for Simple {}

impl Simple {
    fn open(dir: c_int, device: Option<&str>, stream: &str, rate: u32, channels: u8, frag_ms: u32) -> Result<Self, String> {
        let a = api()?;
        let name = CString::new("Lumi").unwrap();
        let stream_name = CString::new(stream).map_err(|e| e.to_string())?;
        let dev = device.map(|d| CString::new(d).map_err(|e| e.to_string())).transpose()?;
        let ss = SampleSpec { format: PA_SAMPLE_S16LE, rate, channels };
        let bytes = rate * channels as u32 * 2 * frag_ms / 1000;
        let attr = BufferAttr {
            maxlength: u32::MAX,
            tlength: if dir == PA_STREAM_PLAYBACK { bytes * 4 } else { u32::MAX },
            prebuf: u32::MAX,
            minreq: u32::MAX,
            fragsize: bytes,
        };
        let mut err: c_int = 0;
        // SAFETY: all pointers are valid for the call; NULL map = default channel map
        let s = unsafe {
            (a.new)(
                std::ptr::null(),
                name.as_ptr(),
                dir,
                dev.as_ref().map(|d| d.as_ptr()).unwrap_or(std::ptr::null()),
                stream_name.as_ptr(),
                &ss,
                std::ptr::null(),
                &attr,
                &mut err,
            )
        };
        if s.is_null() {
            return Err(format!("could not open {}: {}", device.unwrap_or("the default device"), err_text(a, err)));
        }
        Ok(Self { s, rate, channels })
    }

    /// Record from `device` (a source name such as `@DEFAULT_MONITOR@`; `None` = default mic).
    pub fn record(device: Option<&str>, stream: &str, rate: u32, channels: u8) -> Result<Self, String> {
        Self::open(PA_STREAM_RECORD, device, stream, rate, channels, 50)
    }

    pub fn playback(stream: &str, rate: u32, channels: u8) -> Result<Self, String> {
        Self::open(PA_STREAM_PLAYBACK, None, stream, rate, channels, 50)
    }

    /// Read exactly `buf.len()` samples (blocks).
    pub fn read(&mut self, buf: &mut [i16]) -> Result<(), String> {
        let a = api()?;
        let mut err: c_int = 0;
        // SAFETY: buffer valid for its byte length
        let r = unsafe { (a.read)(self.s, buf.as_mut_ptr() as *mut c_void, std::mem::size_of_val(buf), &mut err) };
        if r < 0 {
            return Err(err_text(a, err));
        }
        Ok(())
    }

    pub fn write(&mut self, buf: &[i16]) -> Result<(), String> {
        let a = api()?;
        let mut err: c_int = 0;
        // SAFETY: buffer valid for its byte length
        let r = unsafe { (a.write)(self.s, buf.as_ptr() as *const c_void, std::mem::size_of_val(buf), &mut err) };
        if r < 0 {
            return Err(err_text(a, err));
        }
        Ok(())
    }

    pub fn drain(&mut self) {
        if let Ok(a) = api() {
            let mut err: c_int = 0;
            // SAFETY: valid stream
            unsafe { (a.drain)(self.s, &mut err) };
        }
    }
}

impl Drop for Simple {
    fn drop(&mut self) {
        if let Ok(a) = api() {
            // SAFETY: created by pa_simple_new, freed once
            unsafe { (a.free)(self.s) };
        }
    }
}
