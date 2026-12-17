import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertTriangle, PenTool, Radio, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { type SettingsClient, isTauriRuntime } from "../../adapters/tauri/settingsClient";
import { type TabletClient } from "../../adapters/tauri/tabletClient";
import {
  ACTION_REGISTRY,
  type ActionId,
  DEFAULT_TABLET_DEVICE_ID,
  type TabletButtonBinding,
  buildDefaultButtonSlots,
  extractStylusSideButtonsFromBitmask,
  findShortcutConflicts,
  formatButtonCodeLabel,
  formatKeyboardEventToChord,
  formatStylusButtonCode,
  getActionDefinition,
  normalizeChordString,
  resolveEffectiveShortcuts,
} from "../../domain";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabletStore } from "../stores/tabletStore";
import { useToastStore } from "../stores/toastStore";

export interface ShortcutsAndTabletTabProps {
  settingsClient: SettingsClient;
  tabletClient: TabletClient;
}

export function ShortcutsAndTabletTab({
  settingsClient,
  tabletClient,
}: ShortcutsAndTabletTabProps) {
  const settings = useSettingsStore((state) => state.settings);
  const updateSettings = useSettingsStore((state) => state.updateSettings);
  const profiles = useTabletStore((state) => state.profiles);
  const scanning = useTabletStore((state) => state.scanning);
  const rescanTablets = useTabletStore((state) => state.rescan);
  const pushToast = useToastStore((state) => state.pushToast);

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => profiles[0]?.deviceId ?? DEFAULT_TABLET_DEVICE_ID,
  );
  const [recordingActionId, setRecordingActionId] = useState<ActionId | null>(null);
  const [recordingButtonChordCode, setRecordingButtonChordCode] = useState<string | null>(null);
  const [capturingStylusButton, setCapturingStylusButton] = useState(false);
  const [lastCapturedButtonCode, setLastCapturedButtonCode] = useState<string | null>(null);
  const [extraCapturedCodes, setExtraCapturedCodes] = useState<string[]>([]);

  // Automatically switch to the first detected tablet if we were on "default" and a tablet appears.
  useEffect(() => {
    const first = profiles[0];
    if (first && selectedDeviceId === DEFAULT_TABLET_DEVICE_ID) {
      setSelectedDeviceId(first.deviceId);
    } else if (
      selectedDeviceId !== DEFAULT_TABLET_DEVICE_ID &&
      !profiles.some((p) => p.deviceId === selectedDeviceId) &&
      !(selectedDeviceId in settings.tabletBindings)
    ) {
      setSelectedDeviceId(first?.deviceId ?? DEFAULT_TABLET_DEVICE_ID);
    }
  }, [profiles, selectedDeviceId, settings.tabletBindings]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.deviceId === selectedDeviceId) ?? null,
    [profiles, selectedDeviceId],
  );

  const effectiveShortcuts = useMemo(
    () => resolveEffectiveShortcuts(settings.shortcuts),
    [settings.shortcuts],
  );

  const conflicts = useMemo(() => findShortcutConflicts(effectiveShortcuts), [effectiveShortcuts]);

  const activeDeviceBindings = useMemo(
    () => settings.tabletBindings[selectedDeviceId] ?? {},
    [settings.tabletBindings, selectedDeviceId],
  );

  const buttonSlots = useMemo(() => {
    // Only expose stylus button slots that Wayland/WebKitGTK delivers via PointerEvents.
    // Pad express-key buttons are not delivered as PointerEvents without a native bridge.
    const baseSlots = buildDefaultButtonSlots(
      activeProfile?.stylusButtonCount ?? 2,
      0,
      activeDeviceBindings,
    );
    const seen = new Set(baseSlots.map((slot) => slot.code));
    const extras = extraCapturedCodes
      .filter((code) => !seen.has(code))
      .map((code) => ({
        code,
        label: formatButtonCodeLabel(code),
        source: "custom" as const,
      }));
    return [...baseSlots, ...extras];
  }, [activeProfile, activeDeviceBindings, extraCapturedCodes]);

  const persistShortcuts = useCallback(
    async (nextShortcuts: Record<string, string>) => {
      try {
        await updateSettings({ shortcuts: nextShortcuts }, settingsClient);
      } catch {
        pushToast("error", "Failed to save keyboard shortcut.");
      }
    },
    [updateSettings, settingsClient, pushToast],
  );

  const persistDeviceBinding = useCallback(
    async (buttonCode: string, binding: TabletButtonBinding | null) => {
      const currentDeviceMap = { ...(settings.tabletBindings[selectedDeviceId] ?? {}) };
      if (binding === null) {
        delete currentDeviceMap[buttonCode];
      } else {
        currentDeviceMap[buttonCode] = binding;
      }

      const nextTabletBindings = {
        ...settings.tabletBindings,
        [selectedDeviceId]: currentDeviceMap,
      };
      if (Object.keys(currentDeviceMap).length === 0) {
        delete nextTabletBindings[selectedDeviceId];
      }

      try {
        await updateSettings({ tabletBindings: nextTabletBindings }, settingsClient);
      } catch {
        pushToast("error", "Failed to save Tablet Profile button binding.");
      }
    },
    [settings.tabletBindings, selectedDeviceId, updateSettings, settingsClient, pushToast],
  );

  // Interactive keyboard shortcut recording (for both Action rows and Stylus Button chord slots)
  useEffect(() => {
    if (!recordingActionId && !recordingButtonChordCode) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === "Escape") {
        setRecordingActionId(null);
        setRecordingButtonChordCode(null);
        return;
      }

      const chord = formatKeyboardEventToChord(event);
      if (chord.length === 0) {
        return;
      }

      if (recordingActionId) {
        const nextShortcuts = { ...settings.shortcuts, [recordingActionId]: chord };
        setRecordingActionId(null);
        void persistShortcuts(nextShortcuts);
        return;
      }

      if (recordingButtonChordCode) {
        const code = recordingButtonChordCode;
        setRecordingButtonChordCode(null);
        void persistDeviceBinding(code, { kind: "shortcut", chord });
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [
    recordingActionId,
    recordingButtonChordCode,
    settings.shortcuts,
    persistShortcuts,
    persistDeviceBinding,
  ]);

  // Interactive "Press stylus button to bind" capture listener
  useEffect(() => {
    if (!capturingStylusButton) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setCapturingStylusButton(false);
      }
    };

    const captureButton = (button: number, event?: Event) => {
      event?.preventDefault();
      event?.stopPropagation();

      const capturedCode = formatStylusButtonCode(button);
      setCapturingStylusButton(false);
      setLastCapturedButtonCode(capturedCode);
      setExtraCapturedCodes((prev) =>
        prev.includes(capturedCode) ? prev : [...prev, capturedCode],
      );
    };

    let lastPenHoverAt = 0;

    const handlePointerDown = (event: PointerEvent) => {
      const isRecentPen =
        event.pointerType === "pen" || (lastPenHoverAt > 0 && Date.now() - lastPenHoverAt <= 800);
      if (!isRecentPen) {
        return;
      }
      if (event.pointerType === "pen") {
        lastPenHoverAt = Date.now();
      }
      if (event.button > 0) {
        captureButton(event.button, event);
        return;
      }
      if (event.pointerType === "pen") {
        const sideButtons = extractStylusSideButtonsFromBitmask(event.buttons ?? 0);
        if (sideButtons[0] !== undefined) {
          captureButton(sideButtons[0], event);
        }
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "pen") {
        return;
      }
      lastPenHoverAt = Date.now();
      if (typeof event.buttons !== "number") {
        return;
      }
      const sideButtons = extractStylusSideButtonsFromBitmask(event.buttons);
      if (sideButtons[0] !== undefined) {
        captureButton(sideButtons[0], event);
      }
    };

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };

    let disposed = false;
    let unlistenNative: (() => void) | null = null;
    if (isTauriRuntime()) {
      void listen<{ button: number; pressed: boolean }>("tablet:stylus-button", (event) => {
        if (event.payload.pressed && event.payload.button > 0) {
          captureButton(event.payload.button);
        }
      }).then((unlisten) => {
        if (disposed) {
          unlisten();
        } else {
          unlistenNative = unlisten;
        }
      });
    }

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("pointerdown", handlePointerDown, { capture: true });
    window.addEventListener("pointermove", handlePointerMove, { capture: true });
    window.addEventListener("contextmenu", handleContextMenu, { capture: true });
    return () => {
      disposed = true;
      unlistenNative?.();
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("pointerdown", handlePointerDown, { capture: true });
      window.removeEventListener("pointermove", handlePointerMove, { capture: true });
      window.removeEventListener("contextmenu", handleContextMenu, { capture: true });
    };
  }, [capturingStylusButton]);

  const handleResetActionShortcut = (actionId: ActionId) => {
    const nextShortcuts = { ...settings.shortcuts };
    delete nextShortcuts[actionId];
    void persistShortcuts(nextShortcuts);
  };

  const handleResetAllShortcuts = () => {
    void persistShortcuts({});
  };

  return (
    <div className="shortcuts-tablet-tab">
      <h3>Shortcuts &amp; Tablet</h3>
      <p className="settings-description">
        Configure keyboard shortcuts and detected Tablet Profile button bindings.
      </p>

      {/* 1. Detected Tablet Profile Banner */}
      <div className="tablet-banner" role="region" aria-label="Detected Tablet Profile">
        <div className="tablet-banner-header">
          <div className="tablet-banner-title">
            <PenTool size={16} aria-hidden="true" />
            <span>
              {profiles.length > 0
                ? `Connected: ${profiles[0]?.name ?? "Drawing Tablet"}`
                : "No drawing tablet detected"}
            </span>
          </div>
          <button
            type="button"
            className="vault-mini-button"
            disabled={scanning}
            onClick={() => void rescanTablets(tabletClient)}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>{scanning ? "Scanning..." : "Rescan Devices"}</span>
          </button>
        </div>

        {profiles.length > 0 ? (
          <ul className="tablet-profile-list">
            {profiles.map((profile) => (
              <li key={profile.deviceId} className="tablet-profile-item">
                <strong>{profile.name}</strong> ({profile.deviceId}){" — "}
                {profile.stylusButtonCount} stylus{" "}
                {profile.stylusButtonCount === 1 ? "button" : "buttons"}
                {profile.padButtonCount > 0
                  ? `, ${profile.padButtonCount} pad ${
                      profile.padButtonCount === 1 ? "button" : "buttons"
                    }`
                  : ""}
                {profile.stylusName ? ` · Stylus: ${profile.stylusName}` : ""}
                {profile.supportsTilt ? " · Pressure & Tilt" : " · Pressure"}
              </li>
            ))}
          </ul>
        ) : (
          <p className="settings-description">
            Connect a drawing tablet and click Rescan Devices, or bind buttons manually below.
          </p>
        )}
      </div>

      {/* 2. Tablet & Stylus Button Bindings */}
      <section className="settings-subsection" aria-label="Tablet & Stylus Button Bindings">
        <div className="settings-subsection-header">
          <div>
            <h4>Stylus &amp; Tablet Buttons</h4>
            <p className="settings-subdescription">
              Assign any action or recorded keyboard shortcut (e.g., Ctrl+Z) to your stylus buttons.
            </p>
          </div>
          <button
            type="button"
            className="vault-mini-button"
            aria-pressed={capturingStylusButton}
            onClick={() => {
              setRecordingActionId(null);
              setRecordingButtonChordCode(null);
              setCapturingStylusButton((prev) => !prev);
            }}
          >
            <Radio size={13} aria-hidden="true" />
            <span>
              {capturingStylusButton
                ? "Listening… Press stylus button (Esc to cancel)"
                : "Press stylus button to bind"}
            </span>
          </button>
        </div>

        {profiles.length > 1 && (
          <label className="tablet-device-selector">
            <span>Tablet Profile</span>
            <select
              aria-label="Select Tablet Profile"
              value={selectedDeviceId}
              onChange={(event) => setSelectedDeviceId(event.target.value)}
            >
              {profiles.map((profile) => (
                <option key={profile.deviceId} value={profile.deviceId}>
                  {profile.name} ({profile.deviceId})
                </option>
              ))}
              <option value={DEFAULT_TABLET_DEVICE_ID}>Generic / Fallback Profile</option>
            </select>
          </label>
        )}

        {lastCapturedButtonCode && (
          <div className="tablet-capture-notice" role="status">
            Captured button signal: <strong>{formatButtonCodeLabel(lastCapturedButtonCode)}</strong>{" "}
            (<code>{lastCapturedButtonCode}</code>)
          </div>
        )}

        {activeProfile && activeProfile.padButtonCount > 0 && (
          <p className="settings-subdescription">
            Note: Tablet pad express-keys ({activeProfile.padButtonCount} detected) are not
            delivered as stylus PointerEvents under WebKitGTK; map them to any Ajna-Flow keyboard
            shortcut below in your compositor or tablet driver.
          </p>
        )}

        <div className="binding-table" role="list" aria-label="Tablet button slots">
          {buttonSlots.map((slot) => {
            const binding = activeDeviceBindings[slot.code] ?? null;
            const mode: "action" | "shortcut" = binding?.kind ?? "action";
            const isRecordingChord = recordingButtonChordCode === slot.code;
            const isHighlighted = lastCapturedButtonCode === slot.code;

            return (
              <div
                key={slot.code}
                className="binding-row"
                data-highlighted={isHighlighted ? "true" : "false"}
                role="listitem"
              >
                <div className="binding-slot-meta">
                  <span className="binding-slot-label">{slot.label}</span>
                  <code className="binding-slot-code">{slot.code}</code>
                </div>

                <div className="binding-controls">
                  <select
                    aria-label={`${slot.label} binding type`}
                    className="binding-mode-select"
                    value={mode}
                    onChange={(event) => {
                      const nextMode = event.target.value;
                      if (nextMode === "shortcut") {
                        void persistDeviceBinding(slot.code, {
                          kind: "shortcut",
                          chord: binding?.kind === "shortcut" ? binding.chord : "Ctrl+Z",
                        });
                      } else {
                        void persistDeviceBinding(slot.code, {
                          kind: "action",
                          actionId:
                            binding?.kind === "action" ? binding.actionId : "tool.eraser.hold",
                        });
                      }
                    }}
                  >
                    <option value="action">Action</option>
                    <option value="shortcut">Shortcut</option>
                  </select>

                  {mode === "action" ? (
                    <select
                      aria-label={`${slot.label} action`}
                      className="binding-action-select"
                      value={binding?.kind === "action" ? binding.actionId : ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === "") {
                          void persistDeviceBinding(slot.code, null);
                        } else {
                          void persistDeviceBinding(slot.code, {
                            kind: "action",
                            actionId: value,
                          });
                        }
                      }}
                    >
                      <option value="">Unassigned</option>
                      {ACTION_REGISTRY.map((action) => (
                        <option key={action.id} value={action.id}>
                          {action.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <button
                      type="button"
                      className="shortcut-recorder-button"
                      aria-label={`${slot.label} shortcut chord`}
                      data-recording={isRecordingChord ? "true" : "false"}
                      onClick={() => {
                        setCapturingStylusButton(false);
                        setRecordingActionId(null);
                        setRecordingButtonChordCode(isRecordingChord ? null : slot.code);
                      }}
                    >
                      {isRecordingChord
                        ? "Press keys..."
                        : binding?.kind === "shortcut" && binding.chord
                          ? normalizeChordString(binding.chord)
                          : "Record shortcut..."}
                    </button>
                  )}

                  {binding && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Clear ${slot.label} binding`}
                      title="Clear binding"
                      onClick={() => void persistDeviceBinding(slot.code, null)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Keyboard Shortcuts Table */}
      <section className="settings-subsection" aria-label="Keyboard Shortcuts">
        <div className="settings-subsection-header">
          <div>
            <h4>Keyboard Shortcuts</h4>
            <p className="settings-subdescription">
              Click any shortcut field and press a key chord (e.g., Ctrl+Z) to rebind it.
            </p>
          </div>
          <button type="button" className="vault-mini-button" onClick={handleResetAllShortcuts}>
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>
        </div>

        <div className="shortcut-list" role="list" aria-label="Action shortcuts">
          {ACTION_REGISTRY.map((action) => {
            const chord = effectiveShortcuts[action.id];
            const isRecording = recordingActionId === action.id;
            const conflictingIds = chord ? (conflicts[chord] ?? []) : [];
            const otherConflicts = conflictingIds.filter((id) => id !== action.id);
            const hasOverride = action.id in settings.shortcuts;

            return (
              <div key={action.id} className="shortcut-row" role="listitem">
                <div className="shortcut-action-info">
                  <span className="shortcut-action-label">{action.label}</span>
                  {otherConflicts.length > 0 && (
                    <span className="shortcut-conflict-badge" role="alert">
                      <AlertTriangle size={12} aria-hidden="true" />
                      <span>
                        Conflicts with{" "}
                        {otherConflicts.map((id) => getActionDefinition(id).label).join(", ")}
                      </span>
                    </span>
                  )}
                </div>

                <div className="shortcut-controls">
                  <button
                    type="button"
                    className="shortcut-recorder-button"
                    aria-label={`Shortcut for ${action.label}`}
                    data-recording={isRecording ? "true" : "false"}
                    onClick={() => {
                      setCapturingStylusButton(false);
                      setRecordingButtonChordCode(null);
                      setRecordingActionId(isRecording ? null : action.id);
                    }}
                  >
                    {isRecording ? "Press keys..." : chord || "Unbound"}
                  </button>

                  {hasOverride && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Reset shortcut for ${action.label}`}
                      title="Reset to default"
                      onClick={() => handleResetActionShortcut(action.id)}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
