//! Geometry of the companion window: it is snapped to the left or right edge of a monitor, and
//! grows away from that edge when it shows the "can I join?" bubble, a toast or the panel. The
//! orb keeps its place on screen across modes. All values are logical pixels.

use crate::settings::{EdgePos, Side};
use serde::{Deserialize, Serialize};

pub const MARGIN: f64 = 6.0;
pub const ORB: f64 = 96.0;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// just the orb
    #[default]
    Idle,
    /// orb + speech bubble "Hey, can I join in?"
    Prompt,
    /// orb + one-line notice ("Lumi joined - Leave")
    Toast,
    /// the expanded panel
    Panel,
}

impl Mode {
    pub fn size(self) -> (f64, f64) {
        match self {
            Mode::Idle => (ORB, ORB),
            // bubble card (about 310 x 160, up to 210 with the consent line or a web-search
            // question) + orb + room for the soft shadow
            Mode::Prompt => (456.0, 264.0),
            Mode::Toast => (440.0, 124.0),
            // 320 x 420 card + room for its shadow
            Mode::Panel => (356.0, 468.0),
        }
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub fn right(&self) -> f64 {
        self.x + self.w
    }
    pub fn bottom(&self) -> f64 {
        self.y + self.h
    }
    pub fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if hi < lo {
        lo
    } else {
        v.max(lo).min(hi)
    }
}

/// Window rectangle for `mode` with the orb centre at `pos` on the work `area`.
pub fn window_rect(mode: Mode, pos: EdgePos, area: Rect) -> Rect {
    let (w, h) = mode.size();
    let orb_cy = area.y + pos.y.clamp(0.0, 1.0) * area.h;
    let x = match pos.side {
        Side::Right => area.right() - w - MARGIN,
        Side::Left => area.x + MARGIN,
    };
    let y = match mode {
        // the panel opens downwards from the orb (upwards when there is no room)
        Mode::Panel => orb_cy - ORB / 2.0,
        // bubble and toast are centred on the orb
        _ => orb_cy - h / 2.0,
    };
    let y = clamp(y, area.y + MARGIN, area.bottom() - h - MARGIN);
    Rect { x, y, w, h }
}

/// Where a dropped orb snaps to: the nearer vertical edge, at the same height.
pub fn snap(window: Rect, area: Rect) -> EdgePos {
    let cx = window.x + window.w / 2.0;
    let cy = window.y + window.h / 2.0;
    let side = if cx < area.x + area.w / 2.0 { Side::Left } else { Side::Right };
    let y = if area.h > 0.0 { ((cy - area.y) / area.h).clamp(0.0, 1.0) } else { 0.5 };
    // keep the orb fully on screen
    let min = (ORB / 2.0 + MARGIN) / area.h.max(1.0);
    EdgePos { side, y: clamp(y, min, 1.0 - min) }
}

/// Key under which a monitor's position is remembered.
pub fn monitor_key(name: Option<&str>, width: u32, height: u32) -> String {
    format!("{}@{width}x{height}", name.unwrap_or("display"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: Rect = Rect { x: 0.0, y: 25.0, w: 1440.0, h: 875.0 };

    #[test]
    fn idle_orb_hugs_the_edge() {
        let r = window_rect(Mode::Idle, EdgePos { side: Side::Right, y: 0.5 }, AREA);
        assert!(Mode::Toast.size().1 >= ORB);
        assert_eq!(r, Rect { x: 1440.0 - 96.0 - MARGIN, y: 25.0 + 437.5 - 48.0, w: 96.0, h: 96.0 });
        let l = window_rect(Mode::Idle, EdgePos { side: Side::Left, y: 0.5 }, AREA);
        assert_eq!(l.x, MARGIN);
    }

    #[test]
    fn orb_stays_in_place_when_the_bubble_opens() {
        for side in [Side::Left, Side::Right] {
            let pos = EdgePos { side, y: 0.5 };
            let idle = window_rect(Mode::Idle, pos, AREA);
            let prompt = window_rect(Mode::Prompt, pos, AREA);
            // same vertical centre
            assert!((idle.y + idle.h / 2.0 - (prompt.y + prompt.h / 2.0)).abs() < 1e-9);
            // the orb's edge stays on the same screen edge
            match side {
                Side::Right => assert_eq!(idle.right(), prompt.right()),
                Side::Left => assert_eq!(idle.x, prompt.x),
            }
        }
    }

    #[test]
    fn windows_stay_inside_the_work_area() {
        for mode in [Mode::Idle, Mode::Prompt, Mode::Toast, Mode::Panel] {
            for y in [0.0, 0.02, 0.5, 0.98, 1.0] {
                let r = window_rect(mode, EdgePos { side: Side::Right, y }, AREA);
                assert!(r.y >= AREA.y + MARGIN - 1e-9, "{mode:?} {y}: {r:?}");
                assert!(r.bottom() <= AREA.bottom() - MARGIN + 1e-9, "{mode:?} {y}: {r:?}");
                assert!(r.x >= AREA.x && r.right() <= AREA.right());
            }
        }
    }

    #[test]
    fn panel_opens_from_the_orb() {
        let pos = EdgePos { side: Side::Right, y: 0.3 };
        let idle = window_rect(Mode::Idle, pos, AREA);
        let panel = window_rect(Mode::Panel, pos, AREA);
        assert_eq!(panel.y, idle.y);
        assert_eq!(panel.right(), idle.right());
    }

    #[test]
    fn dropping_snaps_to_the_nearest_edge() {
        let p = snap(Rect { x: 300.0, y: 400.0, w: 96.0, h: 96.0 }, AREA);
        assert_eq!(p.side, Side::Left);
        assert!((p.y - (448.0 - 25.0) / 875.0).abs() < 1e-9);
        let p = snap(Rect { x: 1000.0, y: -50.0, w: 96.0, h: 96.0 }, AREA);
        assert_eq!(p.side, Side::Right);
        assert!(p.y > 0.0, "clamped so the orb stays visible");
        // a second monitor to the right
        let second = Rect { x: 1440.0, y: 0.0, w: 1920.0, h: 1080.0 };
        assert_eq!(snap(Rect { x: 3200.0, y: 500.0, w: 96.0, h: 96.0 }, second).side, Side::Right);
        assert_eq!(snap(Rect { x: 1500.0, y: 500.0, w: 96.0, h: 96.0 }, second).side, Side::Left);
    }

    #[test]
    fn monitor_keys() {
        assert_eq!(monitor_key(Some("DP-1"), 2560, 1440), "DP-1@2560x1440");
        assert_eq!(monitor_key(None, 1920, 1080), "display@1920x1080");
    }
}
