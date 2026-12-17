use crate::tablet::{TabletError, TabletInspector, TabletProfile};
use std::sync::RwLock;

/// Deterministic `TabletInspector` test double.
pub struct StubTabletInspector {
    profiles: RwLock<Vec<TabletProfile>>,
}

impl StubTabletInspector {
    pub fn new(profiles: Vec<TabletProfile>) -> Self {
        Self {
            profiles: RwLock::new(profiles),
        }
    }

    pub fn empty() -> Self {
        Self::new(Vec::new())
    }

    pub fn with_wacom_intuos_s() -> Self {
        Self::new(vec![TabletProfile {
            device_id: "056a:0374".to_string(),
            name: "Wacom Intuos S".to_string(),
            vendor: "Wacom".to_string(),
            stylus_name: Some("Wacom Pen 4K".to_string()),
            stylus_button_count: 2,
            pad_button_count: 4,
            supports_pressure: true,
            supports_tilt: false,
            detected_via: "libwacom".to_string(),
        }])
    }

    pub fn set_profiles(&self, profiles: Vec<TabletProfile>) {
        if let Ok(mut guard) = self.profiles.write() {
            *guard = profiles;
        }
    }
}

impl TabletInspector for StubTabletInspector {
    fn detect_tablets(&self) -> Result<Vec<TabletProfile>, TabletError> {
        let guard = self
            .profiles
            .read()
            .map_err(|_| TabletError::TaskFailed("stub inspector lock poisoned".to_string()))?;
        Ok(guard.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stub_inspector_returns_configured_profiles() {
        let stub = StubTabletInspector::with_wacom_intuos_s();
        let detected = stub.detect_tablets().expect("detect");
        assert_eq!(detected.len(), 1);
        assert_eq!(detected[0].device_id, "056a:0374");
        assert_eq!(detected[0].stylus_button_count, 2);

        stub.set_profiles(Vec::new());
        assert!(stub.detect_tablets().expect("detect empty").is_empty());
    }
}
