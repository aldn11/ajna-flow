use crate::tablet::{
    merge_tablet_profiles, parse_libwacom_datafile, parse_libwacom_yaml, TabletError,
    TabletInspector, TabletProfile,
};
use std::io::ErrorKind;
use std::process::Command;

const LIBWACOM_BINARY: &str = "libwacom-list-local-devices";

/// Linux `TabletInspector` adapter backed by `libwacom-list-local-devices`.
#[derive(Debug, Clone)]
pub struct LibwacomInspector {
    binary: String,
}

impl Default for LibwacomInspector {
    fn default() -> Self {
        Self {
            binary: LIBWACOM_BINARY.to_string(),
        }
    }
}

impl LibwacomInspector {
    pub fn with_binary(binary: impl Into<String>) -> Self {
        Self {
            binary: binary.into(),
        }
    }

    fn run_format(&self, format: &str) -> Result<Option<String>, TabletError> {
        let output = match Command::new(&self.binary)
            .arg(format!("--format={format}"))
            .output()
        {
            Ok(output) => output,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                // Gracefully degrade when libwacom CLI tools are not installed.
                return Ok(None);
            }
            Err(error) => {
                return Err(TabletError::CommandFailed(error.to_string()));
            }
        };

        let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
        let stderr = String::from_utf8_lossy(&output.stderr).into_owned();

        // `libwacom-list-local-devices` prints "Failed to find any devices known to libwacom."
        // when no supported tablet is connected. Treat this as an empty list, never an error.
        if stdout.contains("Failed to find any devices")
            || stderr.contains("Failed to find any devices")
        {
            return Ok(Some(String::new()));
        }

        if !output.status.success() && stdout.trim().is_empty() {
            return Ok(Some(String::new()));
        }

        Ok(Some(stdout))
    }
}

impl TabletInspector for LibwacomInspector {
    fn detect_tablets(&self) -> Result<Vec<TabletProfile>, TabletError> {
        let Some(yaml_output) = self.run_format("yaml")? else {
            return Ok(Vec::new());
        };
        let yaml_profiles = parse_libwacom_yaml(&yaml_output);

        // Only query the datafile format when YAML detected at least one device (or if YAML was empty
        // on older libwacom builds that only support datafile).
        let datafile_output = self.run_format("datafile")?.unwrap_or_default();
        let datafile_profiles = parse_libwacom_datafile(&datafile_output);

        Ok(merge_tablet_profiles(yaml_profiles, datafile_profiles))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_binary_returns_empty_list_gracefully() {
        let inspector = LibwacomInspector::with_binary("nonexistent-libwacom-binary-ajna-flow");
        let detected = inspector
            .detect_tablets()
            .expect("missing binary should not error");
        assert!(detected.is_empty());
    }
}
