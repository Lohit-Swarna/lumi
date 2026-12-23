//! Titles of visible top-level windows (for meetings in a browser tab).
//!
//! - Linux: X11 (and XWayland) through the X protocol: `_NET_CLIENT_LIST` when a window manager
//!   publishes it, otherwise the top-level windows of the root window. Native Wayland windows
//!   cannot be listed by other apps; there the Chrome extension and the process + microphone
//!   signals still work.
//! - Windows: `EnumWindows` + `GetWindowTextW` (no permission needed).
//! - macOS: `CGWindowListCopyWindowInfo`. Window *names* are only returned once the user allowed
//!   Lumi to record the screen (System Settings > Privacy & Security > Screen & System Audio
//!   Recording); without it the list has owners but no titles.

use super::WindowInfo;

/// Visible windows with a non-empty title. `owner` is filled in later from the process list.
pub fn list_windows() -> Vec<WindowInfo> {
    imp::list_windows().into_iter().filter(|w| !w.title.trim().is_empty()).collect()
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use std::cell::RefCell;
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{AtomEnum, ConnectionExt, MapState, Window};
    use x11rb::rust_connection::RustConnection;

    struct X {
        conn: RustConnection,
        root: Window,
        net_client_list: u32,
        net_wm_name: u32,
        net_wm_pid: u32,
        utf8: u32,
    }

    thread_local! {
        static CONN: RefCell<Option<X>> = const { RefCell::new(None) };
    }

    fn intern(conn: &RustConnection, name: &str) -> Option<u32> {
        conn.intern_atom(false, name.as_bytes()).ok()?.reply().ok().map(|r| r.atom)
    }

    fn connect() -> Option<X> {
        std::env::var_os("DISPLAY")?;
        let (conn, screen) = x11rb::connect(None).ok()?;
        let root = conn.setup().roots.get(screen)?.root;
        Some(X {
            net_client_list: intern(&conn, "_NET_CLIENT_LIST")?,
            net_wm_name: intern(&conn, "_NET_WM_NAME")?,
            net_wm_pid: intern(&conn, "_NET_WM_PID")?,
            utf8: intern(&conn, "UTF8_STRING")?,
            conn,
            root,
        })
    }

    fn title(x: &X, w: Window) -> Option<String> {
        let r = x.conn.get_property(false, w, x.net_wm_name, x.utf8, 0, 1024).ok()?.reply().ok()?;
        if !r.value.is_empty() {
            return Some(String::from_utf8_lossy(&r.value).into_owned());
        }
        let r = x.conn.get_property(false, w, AtomEnum::WM_NAME, AtomEnum::ANY, 0, 1024).ok()?.reply().ok()?;
        (!r.value.is_empty()).then(|| String::from_utf8_lossy(&r.value).into_owned())
    }

    fn pid(x: &X, w: Window) -> Option<u32> {
        let r = x.conn.get_property(false, w, x.net_wm_pid, AtomEnum::CARDINAL, 0, 1).ok()?.reply().ok()?;
        let v = r.value32()?.next();
        v
    }

    fn viewable(x: &X, w: Window) -> bool {
        x.conn
            .get_window_attributes(w)
            .ok()
            .and_then(|c| c.reply().ok())
            .map(|a| a.map_state == MapState::VIEWABLE)
            .unwrap_or(false)
    }

    fn collect(x: &X) -> Option<Vec<WindowInfo>> {
        let mut out = Vec::new();
        let list = x.conn.get_property(false, x.root, x.net_client_list, AtomEnum::WINDOW, 0, 4096).ok()?.reply().ok()?;
        let managed: Vec<u32> = list.value32().map(|v| v.collect()).unwrap_or_default();
        if !managed.is_empty() {
            for w in managed {
                if let Some(t) = title(x, w) {
                    out.push(WindowInfo { title: t, pid: pid(x, w), owner: String::new() });
                }
            }
            return Some(out);
        }
        // No window manager list: walk the root's mapped children (and one level below, for
        // reparenting window managers).
        let tree = x.conn.query_tree(x.root).ok()?.reply().ok()?;
        for w in tree.children {
            if !viewable(x, w) {
                continue;
            }
            if let Some(t) = title(x, w) {
                out.push(WindowInfo { title: t, pid: pid(x, w), owner: String::new() });
                continue;
            }
            if let Some(sub) = x.conn.query_tree(w).ok().and_then(|c| c.reply().ok()) {
                for c in sub.children {
                    if let Some(t) = title(x, c) {
                        out.push(WindowInfo { title: t, pid: pid(x, c), owner: String::new() });
                    }
                }
            }
        }
        Some(out)
    }

    pub fn list_windows() -> Vec<WindowInfo> {
        CONN.with(|cell| {
            let mut slot = cell.borrow_mut();
            if slot.is_none() {
                *slot = connect();
            }
            let res = slot.as_ref().and_then(collect);
            match res {
                Some(v) => v,
                None => {
                    // the connection broke (X server restarted): reconnect next time
                    *slot = None;
                    Vec::new()
                }
            }
        })
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;

    type Hwnd = *mut c_void;
    type Bool = i32;
    type EnumProc = unsafe extern "system" fn(Hwnd, isize) -> Bool;

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(cb: EnumProc, lparam: isize) -> Bool;
        fn IsWindowVisible(h: Hwnd) -> Bool;
        fn GetWindowTextW(h: Hwnd, buf: *mut u16, max: i32) -> i32;
        fn GetWindowTextLengthW(h: Hwnd) -> i32;
        fn GetWindowThreadProcessId(h: Hwnd, pid: *mut u32) -> u32;
    }

    unsafe extern "system" fn on_window(h: Hwnd, lparam: isize) -> Bool {
        // SAFETY: lparam is the &mut Vec passed to EnumWindows below, alive for the whole call
        let out = &mut *(lparam as *mut Vec<WindowInfo>);
        if IsWindowVisible(h) == 0 {
            return 1;
        }
        let len = GetWindowTextLengthW(h);
        if len <= 0 {
            return 1;
        }
        let mut buf = vec![0u16; len as usize + 1];
        let n = GetWindowTextW(h, buf.as_mut_ptr(), buf.len() as i32);
        if n <= 0 {
            return 1;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, &mut pid);
        out.push(WindowInfo { title: String::from_utf16_lossy(&buf[..n as usize]), pid: Some(pid), owner: String::new() });
        1
    }

    pub fn list_windows() -> Vec<WindowInfo> {
        let mut out: Vec<WindowInfo> = Vec::new();
        // SAFETY: the callback only touches `out` through lparam during this call
        unsafe {
            EnumWindows(on_window, &mut out as *mut Vec<WindowInfo> as isize);
        }
        out
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use std::ffi::{c_char, c_void, CStr};

    type CFTypeRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFIndex = isize;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CF_NUMBER_SINT32_TYPE: CFIndex = 3;
    // kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements
    const LIST_OPTIONS: u32 = (1 << 0) | (1 << 4);

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFArrayGetCount(a: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(a: CFArrayRef, i: CFIndex) -> *const c_void;
        fn CFDictionaryGetValue(d: CFDictionaryRef, key: *const c_void) -> *const c_void;
        fn CFStringCreateWithCString(alloc: *const c_void, s: *const c_char, enc: u32) -> CFStringRef;
        fn CFStringGetCString(s: CFStringRef, buf: *mut c_char, size: CFIndex, enc: u32) -> u8;
        fn CFNumberGetValue(n: *const c_void, kind: CFIndex, out: *mut c_void) -> u8;
        fn CFGetTypeID(cf: CFTypeRef) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to: u32) -> CFArrayRef;
    }

    struct Owned(CFTypeRef);
    impl Drop for Owned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: created by a Create/Copy function
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn key(s: &CStr) -> Owned {
        // SAFETY: valid C string
        Owned(unsafe { CFStringCreateWithCString(std::ptr::null(), s.as_ptr(), K_CF_STRING_ENCODING_UTF8) })
    }

    fn string(v: *const c_void) -> Option<String> {
        if v.is_null() {
            return None;
        }
        // SAFETY: checking the type before reading as a string
        unsafe {
            if CFGetTypeID(v) != CFStringGetTypeID() {
                return None;
            }
            let mut buf = vec![0 as c_char; 2048];
            if CFStringGetCString(v, buf.as_mut_ptr(), buf.len() as CFIndex, K_CF_STRING_ENCODING_UTF8) == 0 {
                return None;
            }
            Some(CStr::from_ptr(buf.as_ptr()).to_string_lossy().into_owned())
        }
    }

    pub fn list_windows() -> Vec<WindowInfo> {
        let mut out = Vec::new();
        // SAFETY: CoreGraphics call; the returned array is released by `Owned`
        let arr = Owned(unsafe { CGWindowListCopyWindowInfo(LIST_OPTIONS, 0) });
        if arr.0.is_null() {
            return out;
        }
        let k_name = key(c"kCGWindowName");
        let k_owner = key(c"kCGWindowOwnerName");
        let k_pid = key(c"kCGWindowOwnerPID");
        let k_layer = key(c"kCGWindowLayer");
        // SAFETY: arr is a CFArray of CFDictionary
        let n = unsafe { CFArrayGetCount(arr.0) };
        for i in 0..n {
            unsafe {
                let d = CFArrayGetValueAtIndex(arr.0, i);
                let mut layer: i32 = 0;
                let l = CFDictionaryGetValue(d, k_layer.0);
                if !l.is_null() {
                    CFNumberGetValue(l, K_CF_NUMBER_SINT32_TYPE, &mut layer as *mut i32 as *mut c_void);
                }
                if layer != 0 {
                    continue; // menu bar, dock, overlays
                }
                let Some(title) = string(CFDictionaryGetValue(d, k_name.0)) else { continue };
                let owner = string(CFDictionaryGetValue(d, k_owner.0)).unwrap_or_default();
                let mut pid: i32 = 0;
                let p = CFDictionaryGetValue(d, k_pid.0);
                if !p.is_null() {
                    CFNumberGetValue(p, K_CF_NUMBER_SINT32_TYPE, &mut pid as *mut i32 as *mut c_void);
                }
                out.push(WindowInfo {
                    title,
                    pid: (pid > 0).then_some(pid as u32),
                    owner: crate::detect::norm_name(&owner),
                });
            }
        }
        out
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
mod imp {
    use super::*;
    pub fn list_windows() -> Vec<WindowInfo> {
        Vec::new()
    }
}
