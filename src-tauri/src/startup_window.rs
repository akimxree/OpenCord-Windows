// The configured initial/minimum sizes are logical pixels; monitor work areas
// exclude taskbars and use physical pixels. Fit once before the user resizes.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct StartupLayout {
    pub width: u32,
    pub height: u32,
    pub min_width: u32,
    pub min_height: u32,
    pub x: i32,
    pub y: i32,
}

pub(crate) fn fit(x: i32, y: i32, work_width: u32, work_height: u32, scale: f64) -> Option<StartupLayout> {
    if work_width == 0 || work_height == 0 || !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let physical = |logical: f64| (logical * scale).round().max(1.0) as u32;
    // Leave a small margin around the borderless window on constrained displays.
    let margin = physical(12.0).saturating_mul(2);
    let available_width = work_width.saturating_sub(margin).max(1);
    let available_height = work_height.saturating_sub(margin).max(1);
    let width = physical(1440.0).min(available_width);
    let height = physical(900.0).min(available_height);
    // Preserve the usual minimum where possible; smaller high-DPI work areas
    // must still fit, and the responsive desktop UI supports smaller layouts.
    let min_width = physical(960.0).min(width);
    let min_height = physical(640.0).min(height);
    let center = |origin: i32, work: u32, window: u32| {
        ((origin as i64) + ((work - window) / 2) as i64)
            .clamp(i32::MIN as i64, i32::MAX as i64) as i32
    };
    Some(StartupLayout { width, height, min_width, min_height,
        x: center(x, work_width, width), y: center(y, work_height, height) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_hd_uses_spacious_preferred_size() {
        assert_eq!(fit(0, 0, 1920, 1040, 1.0), Some(StartupLayout {
            width: 1440, height: 900, min_width: 960, min_height: 640,
            x: 240, y: 70,
        }));
    }

    #[test]
    fn laptop_and_high_dpi_work_areas_never_overflow() {
        for (w, h, dpi) in [(1366, 728, 1.0), (1920, 1040, 1.25), (1366, 728, 1.5),
                            (1280, 680, 2.0), (3840, 2080, 2.0), (800, 600, 1.0)] {
            let layout = fit(-2000, 40, w, h, dpi).unwrap();
            assert!(layout.x >= -2000 && layout.y >= 40);
            assert!(layout.x as i64 + layout.width as i64 <= -2000 + w as i64);
            assert!(layout.y as i64 + layout.height as i64 <= 40 + h as i64);
            assert!(layout.min_width <= layout.width && layout.min_height <= layout.height);
            assert_eq!(layout.min_width, ((960.0_f64 * dpi).round() as u32).min(layout.width));
            assert_eq!(layout.min_height, ((640.0_f64 * dpi).round() as u32).min(layout.height));
        }
    }

    #[test]
    fn invalid_monitor_information_does_not_change_window() {
        assert!(fit(0, 0, 0, 900, 1.0).is_none());
        assert!(fit(0, 0, 1920, 0, 1.0).is_none());
        for scale in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(fit(0, 0, 1920, 1080, scale).is_none());
        }
    }
}
