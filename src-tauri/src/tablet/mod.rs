pub mod event_bridge;
pub mod libwacom;
pub mod stub;

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use thiserror::Error;

pub use libwacom::LibwacomInspector;
pub use stub::StubTabletInspector;

#[derive(Debug, Error)]
pub enum TabletError {
    #[error("failed to execute libwacom command: {0}")]
    CommandFailed(String),
    #[error("tablet detection task failed: {0}")]
    TaskFailed(String),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedTabletError {
    code: &'static str,
    message: String,
}

impl Serialize for TabletError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let code = match self {
            Self::CommandFailed(_) => "COMMAND_FAILED",
            Self::TaskFailed(_) => "TASK_FAILED",
        };
        let payload = SerializedTabletError {
            code,
            message: self.to_string(),
        };
        payload.serialize(serializer)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabletProfile {
    pub device_id: String,
    pub name: String,
    pub vendor: String,
    pub stylus_name: Option<String>,
    pub stylus_button_count: u8,
    pub pad_button_count: u8,
    pub supports_pressure: bool,
    pub supports_tilt: bool,
    pub detected_via: String,
}

pub trait TabletInspector: Send + Sync {
    fn detect_tablets(&self) -> Result<Vec<TabletProfile>, TabletError>;
}

pub fn vendor_from_vid(vid_hex: &str, fallback_name: &str) -> String {
    let normalized = vid_hex.trim().trim_start_matches("0x").to_ascii_lowercase();
    match normalized.as_str() {
        "056a" => "Wacom".to_string(),
        "256c" => "Huion".to_string(),
        "28bd" => "XP-Pen".to_string(),
        "2179" => "Gaomon".to_string(),
        "172f" => "Waltop".to_string(),
        "5543" => "UC-Logic".to_string(),
        "08f2" => "Gotop".to_string(),
        "1b96" => "N-Trig".to_string(),
        "04f3" => "Elan".to_string(),
        "0b57" => "Hanvon".to_string(),
        _ => {
            let trimmed = fallback_name.trim();
            if trimmed.to_ascii_lowercase().contains("wacom") {
                "Wacom".to_string()
            } else {
                trimmed
                    .split_whitespace()
                    .next()
                    .filter(|token| !token.is_empty())
                    .unwrap_or("Unknown")
                    .to_string()
            }
        }
    }
}

fn format_hex_u16(raw: &str) -> Option<String> {
    let cleaned = raw
        .trim()
        .trim_matches('\'')
        .trim_matches('"')
        .trim_start_matches("0x")
        .trim_start_matches("0X");
    if cleaned.is_empty() {
        return None;
    }
    let value = u16::from_str_radix(cleaned, 16).ok()?;
    Some(format!("{value:04x}"))
}

fn strip_yaml_quotes(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('\'') && trimmed.ends_with('\''))
            || (trimmed.starts_with('"') && trimmed.ends_with('"')))
    {
        trimmed[1..trimmed.len() - 1].to_string()
    } else {
        trimmed.to_string()
    }
}

#[derive(Default)]
struct YamlStylusAcc {
    name: Option<String>,
    buttons: u8,
    is_eraser: bool,
    supports_pressure: bool,
    supports_tilt: bool,
}

#[derive(Default)]
struct YamlDeviceAcc {
    name: Option<String>,
    vid: Option<String>,
    pid: Option<String>,
    styli: Vec<YamlStylusAcc>,
}

impl YamlDeviceAcc {
    fn into_profile(self) -> Option<TabletProfile> {
        let name = self.name?.trim().to_string();
        if name.is_empty() {
            return None;
        }
        let vid = self.vid.unwrap_or_else(|| "0000".to_string());
        let pid = self.pid.unwrap_or_else(|| "0000".to_string());
        let device_id = format!("{vid}:{pid}");
        let vendor = vendor_from_vid(&vid, &name);

        // Prefer the first non-eraser stylus for primary stylus name and button count;
        // fall back to the first stylus entry if all are marked as erasers.
        let primary_stylus = self
            .styli
            .iter()
            .find(|s| !s.is_eraser)
            .or_else(|| self.styli.first());

        let stylus_name = primary_stylus.and_then(|s| s.name.clone());
        let stylus_button_count = primary_stylus
            .map(|s| s.buttons)
            .unwrap_or_else(|| self.styli.iter().map(|s| s.buttons).max().unwrap_or(0));
        let supports_pressure = if self.styli.is_empty() {
            true
        } else {
            self.styli.iter().any(|s| s.supports_pressure)
        };
        let supports_tilt = self.styli.iter().any(|s| s.supports_tilt);

        Some(TabletProfile {
            device_id,
            name,
            vendor,
            stylus_name,
            stylus_button_count,
            pad_button_count: 0,
            supports_pressure,
            supports_tilt,
            detected_via: "libwacom".to_string(),
        })
    }
}

/// Parses the structured YAML output from `libwacom-list-local-devices --format=yaml`.
pub fn parse_libwacom_yaml(output: &str) -> Vec<TabletProfile> {
    let mut profiles = Vec::new();
    let mut current_device: Option<YamlDeviceAcc> = None;
    let mut in_styli = false;
    let mut current_stylus: Option<YamlStylusAcc> = None;

    let flush_stylus = |device: &mut YamlDeviceAcc, stylus: &mut Option<YamlStylusAcc>| {
        if let Some(st) = stylus.take() {
            device.styli.push(st);
        }
    };

    let flush_device = |profiles: &mut Vec<TabletProfile>,
                        device: &mut Option<YamlDeviceAcc>,
                        stylus: &mut Option<YamlStylusAcc>| {
        if let Some(mut dev) = device.take() {
            flush_stylus(&mut dev, stylus);
            if let Some(profile) = dev.into_profile() {
                profiles.push(profile);
            }
        }
    };

    for raw_line in output.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed == "devices:" {
            continue;
        }

        let indent = raw_line.len() - raw_line.trim_start_matches(' ').len();

        // Top-level device list entry: `  - name: 'Wacom Intuos S'`
        if indent <= 2 && trimmed.starts_with("- ") {
            flush_device(&mut profiles, &mut current_device, &mut current_stylus);
            in_styli = false;
            let mut dev = YamlDeviceAcc::default();
            if let Some(rest) = trimmed.strip_prefix("- name:") {
                dev.name = Some(strip_yaml_quotes(rest));
            }
            current_device = Some(dev);
            continue;
        }

        let Some(dev) = current_device.as_mut() else {
            continue;
        };

        // Device-level properties (indent around 4)
        if indent <= 4 {
            if let Some(rest) = trimmed.strip_prefix("name:") {
                in_styli = false;
                flush_stylus(dev, &mut current_stylus);
                dev.name = Some(strip_yaml_quotes(rest));
            } else if let Some(rest) = trimmed.strip_prefix("vid:") {
                in_styli = false;
                flush_stylus(dev, &mut current_stylus);
                dev.vid = format_hex_u16(rest);
            } else if let Some(rest) = trimmed.strip_prefix("pid:") {
                in_styli = false;
                flush_stylus(dev, &mut current_stylus);
                dev.pid = format_hex_u16(rest);
            } else if trimmed.starts_with("styli:") {
                flush_stylus(dev, &mut current_stylus);
                in_styli = true;
            } else if !trimmed.starts_with("- ") {
                // Another device section such as `nodes:` or `bus:`
                flush_stylus(dev, &mut current_stylus);
                in_styli = false;
            }
            continue;
        }

        if !in_styli {
            continue;
        }

        // Stylus entry start: `      - id: 0x8e2`
        if trimmed.starts_with("- ") {
            flush_stylus(dev, &mut current_stylus);
            let mut st = YamlStylusAcc::default();
            if let Some(rest) = trimmed.strip_prefix("- name:") {
                st.name = Some(strip_yaml_quotes(rest));
            }
            current_stylus = Some(st);
            continue;
        }

        let Some(st) = current_stylus.as_mut() else {
            continue;
        };

        if let Some(rest) = trimmed.strip_prefix("name:") {
            let parsed = strip_yaml_quotes(rest);
            if !parsed.is_empty() {
                st.name = Some(parsed);
            }
        } else if let Some(rest) = trimmed.strip_prefix("buttons:") {
            if let Ok(count) = rest.trim().parse::<u8>() {
                st.buttons = count;
            }
        } else if let Some(rest) = trimmed.strip_prefix("is_eraser:") {
            st.is_eraser = strip_yaml_quotes(rest).eq_ignore_ascii_case("true");
        } else if let Some(rest) = trimmed.strip_prefix("axes:") {
            let lower = rest.to_ascii_lowercase();
            if lower.contains("pressure") {
                st.supports_pressure = true;
            }
            if lower.contains("tilt") {
                st.supports_tilt = true;
            }
        }
    }

    flush_device(&mut profiles, &mut current_device, &mut current_stylus);
    profiles
}

fn parse_device_match(raw: &str) -> Option<(String, String)> {
    for entry in raw.split(';') {
        let parts: Vec<&str> = entry
            .trim()
            .split(['|', ':'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if parts.len() >= 3 {
            if let (Some(vid), Some(pid)) = (format_hex_u16(parts[1]), format_hex_u16(parts[2])) {
                return Some((vid, pid));
            }
        }
    }
    None
}

fn count_semicolon_tokens(raw: &str) -> usize {
    raw.split(';')
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .count()
}

/// Parses the INI-like datafile output from `libwacom-list-local-devices --format=datafile`.
pub fn parse_libwacom_datafile(output: &str) -> Vec<TabletProfile> {
    let mut profiles = Vec::new();
    let mut current_block = String::new();

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.len() >= 10 && trimmed.chars().all(|c| c == '-') {
            if let Some(profile) = parse_datafile_block(&current_block) {
                profiles.push(profile);
            }
            current_block.clear();
        } else {
            current_block.push_str(line);
            current_block.push('\n');
        }
    }

    if let Some(profile) = parse_datafile_block(&current_block) {
        profiles.push(profile);
    }

    profiles
}

fn parse_datafile_block(block: &str) -> Option<TabletProfile> {
    let mut section = String::new();
    let mut name: Option<String> = None;
    let mut vid_pid: Option<(String, String)> = None;
    let mut supports_stylus = false;
    let mut pad_buttons_from_sides: usize = 0;
    let mut pad_buttons_from_evdev: usize = 0;

    for raw_line in block.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].trim().to_string();
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();

        match section.as_str() {
            "Device" => match key {
                "Name" => {
                    if !value.is_empty() {
                        name = Some(value.to_string());
                    }
                }
                "DeviceMatch" if vid_pid.is_none() => {
                    vid_pid = parse_device_match(value);
                }
                _ => {}
            },
            "Features" => {
                if key == "Stylus" && value.eq_ignore_ascii_case("true") {
                    supports_stylus = true;
                }
            }
            "Buttons" => match key {
                "Left" | "Right" | "Top" | "Bottom" => {
                    pad_buttons_from_sides += count_semicolon_tokens(value);
                }
                "EvdevCodes" => {
                    pad_buttons_from_evdev = count_semicolon_tokens(value);
                }
                _ => {}
            },
            _ => {}
        }
    }

    let name = name?;
    let (vid, pid) = vid_pid.unwrap_or_else(|| ("0000".to_string(), "0000".to_string()));
    let vendor = vendor_from_vid(&vid, &name);
    let pad_button_count = pad_buttons_from_sides
        .max(pad_buttons_from_evdev)
        .min(u8::MAX as usize) as u8;

    Some(TabletProfile {
        device_id: format!("{vid}:{pid}"),
        name,
        vendor,
        stylus_name: None,
        stylus_button_count: 0,
        pad_button_count,
        supports_pressure: supports_stylus,
        supports_tilt: false,
        detected_via: "libwacom".to_string(),
    })
}

/// Merges `TabletProfile` lists parsed from YAML (rich stylus metadata) and datafile (pad button counts).
pub fn merge_tablet_profiles(
    yaml_profiles: Vec<TabletProfile>,
    datafile_profiles: Vec<TabletProfile>,
) -> Vec<TabletProfile> {
    if yaml_profiles.is_empty() {
        return datafile_profiles;
    }
    if datafile_profiles.is_empty() {
        return yaml_profiles;
    }

    let mut datafile_by_id: BTreeMap<String, TabletProfile> = BTreeMap::new();
    for profile in datafile_profiles {
        datafile_by_id.insert(profile.device_id.clone(), profile);
    }

    let mut merged = Vec::with_capacity(yaml_profiles.len());
    for mut profile in yaml_profiles {
        if let Some(df) = datafile_by_id.remove(&profile.device_id) {
            profile.pad_button_count = profile.pad_button_count.max(df.pad_button_count);
            if profile.name.is_empty() {
                profile.name = df.name;
            }
        }
        merged.push(profile);
    }

    for (_, remaining) in datafile_by_id {
        merged.push(remaining);
    }

    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    const WACOM_INTUOS_S_YAML: &str = r#"devices:
  - name: 'Wacom Intuos S'
    bus: 'usb'
    vid: 0x056a
    pid: 0x0374
    nodes: 
    - /dev/input/event12: 'Wacom Intuos S Pen'
    styli:
      - id: 0x8e2
        vid: 0x056a
        name: 'Wacom Pen 4K'
        type: 'general'
        buttons: 2
        axes: ['x', 'y', 'pressure', 'distance']
"#;

    const WACOM_INTUOS_S_DATAFILE: &str = r#"# Wacom Intuos S
[Device]
Name=Wacom Intuos S
ModelName=CTL-4100
DeviceMatch=usb|056a|0374
Class=Bamboo
Styli=@intuospt3;

[Features]
Stylus=true
Reversible=false

[Buttons]
Top=A;B;C;D
EvdevCodes=BTN_0;BTN_1;BTN_2;BTN_3
---------------------------------------------------------------
"#;

    const ONE_BY_WACOM_DATAFILE: &str = r#"[Device]
Name=One by Wacom (medium)
ModelName=CTL-671
DeviceMatch=usb|056a|0301
Class=Bamboo

[Features]
Stylus=true
Reversible=true
Touch=false
"#;

    const MULTI_DEVICE_YAML: &str = r#"devices:
  - name: 'Wacom Intuos Pro M'
    bus: 'usb'
    vid: 0x056a
    pid: 0x0357
    styli:
      - id: 0x842
        vid: 0x056a
        name: 'Pro Pen 2'
        type: 'general'
        buttons: 2
        axes: ['x', 'y', 'pressure', 'distance', 'tilt']
      - id: 0x84a
        vid: 0x056a
        name: 'Pro Pen 2 Eraser'
        type: 'general'
        buttons: 0
        is_eraser: 'true'
        axes: ['x', 'y', 'pressure', 'distance', 'tilt']
  - name: 'One by Wacom (medium)'
    bus: 'usb'
    vid: 0x056a
    pid: 0x0301
    styli:
      - id: 0xffffd
        vid: 0x056a
        name: 'General Pen'
        type: 'general'
        buttons: 2
        axes: ['x', 'y', 'pressure', 'distance']
"#;

    #[test]
    fn parses_wacom_intuos_yaml_and_merges_datafile_pad_buttons() {
        let yaml = parse_libwacom_yaml(WACOM_INTUOS_S_YAML);
        let datafile = parse_libwacom_datafile(WACOM_INTUOS_S_DATAFILE);
        let merged = merge_tablet_profiles(yaml, datafile);

        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged[0],
            TabletProfile {
                device_id: "056a:0374".to_string(),
                name: "Wacom Intuos S".to_string(),
                vendor: "Wacom".to_string(),
                stylus_name: Some("Wacom Pen 4K".to_string()),
                stylus_button_count: 2,
                pad_button_count: 4,
                supports_pressure: true,
                supports_tilt: false,
                detected_via: "libwacom".to_string(),
            }
        );
    }

    #[test]
    fn parses_one_by_wacom_datafile_with_zero_pad_buttons() {
        let profiles = parse_libwacom_datafile(ONE_BY_WACOM_DATAFILE);
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].device_id, "056a:0301");
        assert_eq!(profiles[0].name, "One by Wacom (medium)");
        assert_eq!(profiles[0].vendor, "Wacom");
        assert_eq!(profiles[0].pad_button_count, 0);
        assert!(profiles[0].supports_pressure);
    }

    #[test]
    fn parses_multi_device_yaml_and_prefers_non_eraser_stylus() {
        let profiles = parse_libwacom_yaml(MULTI_DEVICE_YAML);
        assert_eq!(profiles.len(), 2);

        assert_eq!(profiles[0].device_id, "056a:0357");
        assert_eq!(profiles[0].name, "Wacom Intuos Pro M");
        assert_eq!(profiles[0].stylus_name.as_deref(), Some("Pro Pen 2"));
        assert_eq!(profiles[0].stylus_button_count, 2);
        assert!(profiles[0].supports_pressure);
        assert!(profiles[0].supports_tilt);

        assert_eq!(profiles[1].device_id, "056a:0301");
        assert_eq!(profiles[1].name, "One by Wacom (medium)");
        assert_eq!(profiles[1].stylus_name.as_deref(), Some("General Pen"));
        assert_eq!(profiles[1].stylus_button_count, 2);
        assert!(profiles[1].supports_pressure);
        assert!(!profiles[1].supports_tilt);
    }

    #[test]
    fn handles_empty_and_no_device_messages_gracefully() {
        assert!(parse_libwacom_yaml("").is_empty());
        assert!(parse_libwacom_yaml("Failed to find any devices known to libwacom.\n").is_empty());
        assert!(parse_libwacom_datafile("").is_empty());
        assert!(
            parse_libwacom_datafile("Failed to find any devices known to libwacom.\n").is_empty()
        );
    }

    #[test]
    fn handles_malformed_output_without_panicking() {
        let malformed =
            "devices:\n  - broken_entry\n    vid: not_hex\n    styli:\n      - buttons: abc\n";
        assert!(parse_libwacom_yaml(malformed).is_empty());

        let malformed_datafile = "[Device]\nName=\nDeviceMatch=bad\n[Buttons]\nTop=;;;\n";
        assert!(parse_libwacom_datafile(malformed_datafile).is_empty());
    }
}
