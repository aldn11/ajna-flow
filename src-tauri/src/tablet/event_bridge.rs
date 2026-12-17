use serde::Serialize;

pub const STYLUS_BUTTON_EVENT_NAME: &str = "tablet:stylus-button";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StylusButtonEvent {
    pub button: u32,
    pub pressed: bool,
}

/// Maps a GDK/X11/Wayland mouse/stylus button number to its W3C PointerEvent `button` code.
/// Returns `None` for primary tip contact (GDK button 1) and scroll wheel buttons (GDK 4..=7).
pub fn map_gdk_stylus_button(gdk_button: u32) -> Option<u32> {
    match gdk_button {
        // Primary tip contact
        1 => None,
        // Middle button (Linux BTN_STYLUS) -> W3C button 1
        2 => Some(1),
        // Right button (Linux BTN_STYLUS2) -> W3C button 2
        3 => Some(2),
        // GDK/X11 scroll wheel up/down/left/right must pass through untouched
        4..=7 => None,
        // Back / Forward auxiliary buttons
        8 => Some(3),
        9 => Some(4),
        other if other >= 10 => Some(other),
        _ => None,
    }
}

/// Heuristic fallback for matching a Linux input device name when GDK does not report a dedicated
/// Pen/Eraser/TabletPad InputSource. Avoids matching touch/finger devices or unrelated words
/// containing "pen" (e.g. "OpenRazer", "OpenTabletDriver Virtual Mouse").
pub fn is_stylus_device_name(raw_name: &str) -> bool {
    let lower = raw_name.to_ascii_lowercase();
    if lower.contains("finger") || lower.contains("touch") || lower.contains("trackpad") {
        return false;
    }

    let has_word = |needle: &str| {
        lower
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|token| token == needle)
    };

    if has_word("pen") || has_word("stylus") || has_word("eraser") {
        return true;
    }
    if (has_word("wacom") || has_word("tablet")) && !has_word("mouse") {
        return true;
    }
    false
}

#[cfg(target_os = "linux")]
pub fn install_linux_stylus_bridge(app: &tauri::App) {
    use gdk::prelude::DeviceExt;
    use gtk::prelude::WidgetExt;
    use tauri::{Emitter, Manager};

    fn is_stylus_device_info(source: gdk::InputSource, name: Option<&str>) -> bool {
        if matches!(
            source,
            gdk::InputSource::Pen | gdk::InputSource::Eraser | gdk::InputSource::TabletPad
        ) {
            return true;
        }
        if matches!(
            source,
            gdk::InputSource::Touchscreen | gdk::InputSource::Touchpad | gdk::InputSource::Keyboard
        ) {
            return false;
        }
        name.is_some_and(is_stylus_device_name)
    }

    fn is_stylus_button_event(event: &gdk::EventButton) -> bool {
        if let Some(src_dev) = event.source_device() {
            if is_stylus_device_info(src_dev.source(), src_dev.name().as_deref()) {
                return true;
            }
        }
        if let Some(dev) = event.device() {
            if is_stylus_device_info(dev.source(), dev.name().as_deref()) {
                return true;
            }
        }
        false
    }

    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    let press_handle = app.handle().clone();
    let release_handle = app.handle().clone();

    if let Err(err) = window.with_webview(move |webview| {
        let wk = webview.inner();

        wk.connect_button_press_event(move |_widget, event| {
            if !is_stylus_button_event(event) {
                return glib::Propagation::Proceed;
            }
            let Some(w3c_button) = map_gdk_stylus_button(event.button()) else {
                return glib::Propagation::Proceed;
            };
            let _ = press_handle.emit(
                STYLUS_BUTTON_EVENT_NAME,
                StylusButtonEvent {
                    button: w3c_button,
                    pressed: true,
                },
            );
            glib::Propagation::Stop
        });

        wk.connect_button_release_event(move |_widget, event| {
            if !is_stylus_button_event(event) {
                return glib::Propagation::Proceed;
            }
            let Some(w3c_button) = map_gdk_stylus_button(event.button()) else {
                return glib::Propagation::Proceed;
            };
            let _ = release_handle.emit(
                STYLUS_BUTTON_EVENT_NAME,
                StylusButtonEvent {
                    button: w3c_button,
                    pressed: false,
                },
            );
            glib::Propagation::Stop
        });
    }) {
        eprintln!("warning: failed to attach Linux stylus bridge: {err}");
    }
}

#[cfg(not(target_os = "linux"))]
pub fn install_linux_stylus_bridge(_app: &tauri::App) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_gdk_stylus_buttons_to_w3c_codes_and_passes_tip_and_scroll_through() {
        assert_eq!(map_gdk_stylus_button(1), None);
        assert_eq!(map_gdk_stylus_button(2), Some(1));
        assert_eq!(map_gdk_stylus_button(3), Some(2));
        for scroll_btn in 4..=7 {
            assert_eq!(map_gdk_stylus_button(scroll_btn), None);
        }
        assert_eq!(map_gdk_stylus_button(8), Some(3));
        assert_eq!(map_gdk_stylus_button(9), Some(4));
        assert_eq!(map_gdk_stylus_button(10), Some(10));
    }

    #[test]
    fn stylus_device_name_heuristic_avoids_open_and_touch_false_positives() {
        assert!(is_stylus_device_name("Wacom Intuos S Pen"));
        assert!(is_stylus_device_name("Wacom One Stylus"));
        assert!(is_stylus_device_name("Wacom Intuos S Eraser"));
        assert!(is_stylus_device_name("HUION Tablet"));

        assert!(!is_stylus_device_name("OpenRazer Razer DeathAdder"));
        assert!(!is_stylus_device_name("OpenTabletDriver Virtual Mouse"));
        assert!(!is_stylus_device_name("Wacom Intuos Pro Finger"));
        assert!(!is_stylus_device_name("Wacom Touchpad"));
        assert!(!is_stylus_device_name("Logitech MX Master Mouse"));
    }
}
