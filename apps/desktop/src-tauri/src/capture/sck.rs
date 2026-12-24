//! macOS system audio ("what you hear") through ScreenCaptureKit (macOS 13+).
//!
//! An `SCStream` on the main display with `capturesAudio` on and Lumi's own sound excluded
//! (`excludesCurrentProcessAudio`, so Lumi's spoken answers are not transcribed). Video is reduced
//! to a 2×2 pixel frame per second and not read. Audio arrives as 48 kHz float sample buffers on a
//! dispatch queue and is converted to 16 kHz mono into the source FIFO.
//!
//! The first use needs the "Screen & System Audio Recording" permission. Without it the source
//! fails with [`PERMISSION_ERROR`]; the companion then explains why and offers the System
//! Settings pane (`open_system_settings("screen")`).

#![cfg(target_os = "macos")]

use super::sources::{Converter, Fifo, SourceHandle};
use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2::{define_class, msg_send, AnyThread, DefinedClass};
use objc2_core_audio_types::{AudioBuffer, AudioBufferList, AudioStreamBasicDescription, kAudioFormatFlagIsFloat, kAudioFormatFlagIsNonInterleaved};
use objc2_core_foundation::CFRetained;
use objc2_core_media::{CMAudioFormatDescriptionGetStreamBasicDescription, CMBlockBuffer, CMSampleBuffer, CMTime, CMTimeFlags};
use objc2_foundation::{NSArray, NSError, NSObject, NSObjectProtocol};
use objc2_screen_capture_kit::{
    SCContentFilter, SCShareableContent, SCStream, SCStreamConfiguration, SCStreamOutput, SCStreamOutputType,
};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

/// Error text when the permission is missing (the companion matches on it).
pub const PERMISSION_ERROR: &str = super::sources::SCREEN_PERMISSION_ERROR;
const RATE: i64 = 48_000;
const CHANNELS: i64 = 2;

/// Does the app have the "Screen & System Audio Recording" permission? (No prompt.)
pub fn has_permission() -> bool {
    objc2_core_graphics::CGPreflightScreenCaptureAccess()
}

/// Ask for the permission: the first time macOS shows its prompt (and adds Lumi to the list in
/// System Settings); after that it returns the current answer without asking again.
pub fn request_permission() -> bool {
    objc2_core_graphics::CGRequestScreenCaptureAccess()
}

struct Ivars {
    fifo: Fifo,
    conv: Mutex<Option<(u32, usize, Converter)>>,
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements; AudioOutput does not implement Drop.
    #[unsafe(super(NSObject))]
    #[name = "LumiSystemAudioOutput"]
    #[ivars = Ivars]
    struct AudioOutput;

    unsafe impl NSObjectProtocol for AudioOutput {}

    unsafe impl SCStreamOutput for AudioOutput {
        #[unsafe(method(stream:didOutputSampleBuffer:ofType:))]
        unsafe fn on_sample_buffer(&self, _stream: &SCStream, sample_buffer: &CMSampleBuffer, kind: SCStreamOutputType) {
            if kind != SCStreamOutputType::Audio {
                return;
            }
            // SAFETY: a valid sample buffer handed to us by ScreenCaptureKit for this call.
            unsafe { self.on_audio(sample_buffer) };
        }
    }
);

impl AudioOutput {
    fn new(fifo: Fifo) -> Retained<Self> {
        let this = Self::alloc().set_ivars(Ivars { fifo, conv: Mutex::new(None) });
        // SAFETY: NSObject's init.
        unsafe { msg_send![super(this), init] }
    }

    unsafe fn on_audio(&self, sb: &CMSampleBuffer) {
        let Some(fmt) = (unsafe { sb.format_description() }) else { return };
        let asbd: *const AudioStreamBasicDescription = unsafe { CMAudioFormatDescriptionGetStreamBasicDescription(&fmt) };
        let Some(asbd) = (unsafe { asbd.as_ref() }) else { return };
        if asbd.mFormatFlags & kAudioFormatFlagIsFloat == 0 || asbd.mBitsPerChannel != 32 {
            log::warn!("system audio: unexpected sample format (flags {:#x}, {} bits)", asbd.mFormatFlags, asbd.mBitsPerChannel);
            return;
        }
        let planar = asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0;
        let channels = asbd.mChannelsPerFrame.max(1) as usize;
        let rate = asbd.mSampleRate.round() as u32;

        // AudioBufferList with room for up to 8 buffers (one per channel when planar)
        #[repr(C)]
        struct List {
            n: u32,
            bufs: [AudioBuffer; 8],
        }
        let mut list = List { n: 0, bufs: [AudioBuffer { mNumberChannels: 0, mDataByteSize: 0, mData: std::ptr::null_mut() }; 8] };
        let mut block: *mut CMBlockBuffer = std::ptr::null_mut();
        let status = unsafe {
            sb.audio_buffer_list_with_retained_block_buffer(
                std::ptr::null_mut(),
                (&mut list as *mut List).cast::<AudioBufferList>(),
                std::mem::size_of::<List>(),
                None,
                None,
                0,
                &mut block,
            )
        };
        // keeps the audio data alive until the end of this function, then releases it
        let _block = NonNull::new(block).map(|b| unsafe { CFRetained::from_raw(b) });
        if status != 0 || list.n == 0 {
            return;
        }
        let n = (list.n as usize).min(8);
        let bufs = &list.bufs[..n];
        let mut interleaved: Vec<f32>;
        let ch;
        if planar && n > 1 {
            // average the planes into one interleaved-as-mono stream
            let frames = bufs.iter().map(|b| b.mDataByteSize as usize / 4).min().unwrap_or(0);
            interleaved = vec![0.0; frames];
            for b in bufs {
                if b.mData.is_null() {
                    continue;
                }
                let s = unsafe { std::slice::from_raw_parts(b.mData as *const f32, frames) };
                for (o, x) in interleaved.iter_mut().zip(s) {
                    *o += *x / n as f32;
                }
            }
            ch = 1;
        } else {
            let b = &bufs[0];
            if b.mData.is_null() {
                return;
            }
            let count = b.mDataByteSize as usize / 4;
            interleaved = unsafe { std::slice::from_raw_parts(b.mData as *const f32, count) }.to_vec();
            ch = if planar { 1 } else { (b.mNumberChannels as usize).max(1).min(channels.max(1)) };
        }
        let iv = self.ivars();
        let mut conv = iv.conv.lock().unwrap();
        if conv.as_ref().map(|(r, c, _)| (*r, *c) != (rate, ch)).unwrap_or(true) {
            *conv = Some((rate, ch, Converter::new(rate, ch)));
        }
        if let Some((_, _, c)) = conv.as_mut() {
            c.push_f32(&interleaved, &iv.fifo);
        }
    }
}

fn wait<T>(rx: &mpsc::Receiver<T>, what: &str) -> Result<T, String> {
    rx.recv_timeout(Duration::from_secs(10)).map_err(|_| format!("system audio: {what} did not answer in time"))
}

fn ns_error(e: *mut NSError) -> Option<String> {
    let e = unsafe { e.as_ref() }?;
    let code = e.code();
    // SCStreamErrorUserDeclined (-3801): the permission is missing
    if code == -3801 {
        return Some(PERMISSION_ERROR.into());
    }
    Some(format!("system audio: {} ({code})", e.localizedDescription()))
}

/// Start capturing system audio into `fifo` until `stop` is set.
pub fn start(fifo: Fifo, stop: Arc<AtomicBool>) -> Result<SourceHandle, String> {
    if !has_permission() {
        // shows macOS's own prompt the first time; Lumi explains it in the orb
        request_permission();
        return Err(PERMISSION_ERROR.into());
    }
    // 1. what can be captured
    let (tx, rx) = mpsc::channel::<Result<Retained<SCShareableContent>, String>>();
    let tx = Mutex::new(Some(tx));
    let done = RcBlock::new(move |content: *mut SCShareableContent, err: *mut NSError| {
        let res = match (unsafe { Retained::retain(content) }, ns_error(err)) {
            (_, Some(e)) => Err(e),
            (Some(c), None) => Ok(c),
            (None, None) => Err("system audio: nothing to capture".into()),
        };
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(res);
        }
    });
    unsafe { SCShareableContent::getShareableContentWithCompletionHandler(&done) };
    let content = wait(&rx, "the screen list")??;
    let display = unsafe { content.displays() }.firstObject().ok_or("system audio: no display found")?;

    // 2. the stream: the whole display, audio only in practice
    let filter = unsafe { SCContentFilter::initWithDisplay_excludingWindows(SCContentFilter::alloc(), &display, &NSArray::new()) };
    let config = unsafe { SCStreamConfiguration::new() };
    unsafe {
        config.setCapturesAudio(true);
        config.setSampleRate(RATE as _);
        config.setChannelCount(CHANNELS as _);
        config.setExcludesCurrentProcessAudio(true);
        config.setWidth(2);
        config.setHeight(2);
        config.setQueueDepth(3);
        config.setMinimumFrameInterval(CMTime { value: 1, timescale: 1, flags: CMTimeFlags::Valid, epoch: 0 });
    }
    let stream = unsafe { SCStream::initWithFilter_configuration_delegate(SCStream::alloc(), &filter, &config, None) };
    let output = AudioOutput::new(fifo);
    let queue = DispatchQueue::new("ai.lumi.desktop.system-audio", None);
    unsafe { stream.addStreamOutput_type_sampleHandlerQueue_error(ProtocolObject::from_ref(&*output), SCStreamOutputType::Audio, Some(&queue)) }
        .map_err(|e| ns_error(Retained::as_ptr(&e) as *mut NSError).unwrap_or_else(|| "system audio: could not add the output".into()))?;

    // 3. start
    let (tx, rx) = mpsc::channel::<Option<String>>();
    let tx = Mutex::new(Some(tx));
    let started = RcBlock::new(move |err: *mut NSError| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(ns_error(err));
        }
    });
    unsafe { stream.startCaptureWithCompletionHandler(Some(&started)) };
    if let Some(e) = wait(&rx, "the recording")? {
        return Err(e);
    }

    // The stream, its output and the queue live on this thread until stop.
    #[allow(dead_code)] // the fields only keep the objects alive
    struct Keep(Retained<SCStream>, Retained<AudioOutput>, dispatch2::DispatchRetained<DispatchQueue>);
    // SAFETY: SCStream and the output are thread-safe Objective-C objects (AnyThread); we only
    // stop the stream from the owning thread.
    unsafe impl Send for Keep {}
    let keep = Keep(stream, output, queue);
    let thread = std::thread::Builder::new()
        .name("lumi-src-system-audio".into())
        .spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(50));
            }
            let (tx, rx) = mpsc::channel::<()>();
            let tx = Mutex::new(Some(tx));
            let stopped = RcBlock::new(move |_err: *mut NSError| {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
            });
            unsafe { keep.0.stopCaptureWithCompletionHandler(Some(&stopped)) };
            let _ = rx.recv_timeout(Duration::from_secs(3));
            drop(keep);
        })
        .map_err(|e| e.to_string())?;
    Ok(SourceHandle { label: format!("system audio: ScreenCaptureKit ({RATE} Hz, {CHANNELS} ch)"), thread })
}
