/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { settings } from "../settings";
import type { IconName } from "./icons";

type Store = typeof settings.store;
export type SettingKey = keyof Store;

// Rows that need more than a generic control; SettingsView renders these by id.
export type CustomRowId = "vpnUrl" | "regions" | "soundTheme" | "updates";

export interface SettingRow {
    key: SettingKey;
    label: string;
    /** Slider range; defaults to the first and last marker of the setting definition. */
    min?: number;
    max?: number;
    step?: number;
    format?: (value: number) => string;
    accent?: boolean;
    visibleIf?: (store: Store) => boolean;
}

export interface CustomRow {
    custom: CustomRowId;
    label: string;
    visibleIf?: (store: Store) => boolean;
}

export interface SettingsSection {
    title: string;
    subtitle: string;
    icon: IconName;
    rows: (SettingRow | CustomRow)[];
}

const seconds = (v: number) => `${v}s`;
const percent = (v: number) => `${v}%`;
const hour = (v: number) => `${String(v).padStart(2, "0")}:00`;

// Settings kept when resetting to defaults, since they hold user-specific setup rather than preferences.
export const RESET_PRESERVED_KEYS: SettingKey[] = ["vpnMcpUrl", "vpnTargetRegions", "devBridgeToken", "devBridgePort"];

export const SETTINGS_LAYOUT: SettingsSection[] = [
    {
        title: "Automation & Enrollment",
        subtitle: "Background quest detection and 429 rate-limit prevention",
        icon: "zap",
        rows: [
            { key: "enrollThrottleSec", label: "Enrollment Throttle", min: 1, max: 30, format: seconds },
            { key: "autoEnrollNewQuests", label: "Auto-Enroll New Quests" },
            { key: "autoScanNewQuests", label: "Background Quest Scanner" },
            { key: "scanIntervalHours", label: "Scan Frequency", min: 1, max: 24, format: v => `Every ${v}h`, visibleIf: s => s.autoScanNewQuests },
            { key: "initialScanDelaySec", label: "Startup Scan Delay", min: 5, max: 60, step: 5, format: seconds, visibleIf: s => s.autoScanNewQuests },
            { key: "autoStartOnNewQuests", label: "Auto-Start On New Quests" },
            { key: "autoStart", label: "Auto-Start On Launch" }
        ]
    },
    {
        title: "Task Execution",
        subtitle: "Video progress and game session controls",
        icon: "gamepad",
        rows: [
            { key: "videoPingIntervalSec", label: "Video Ping Interval", min: 5, max: 60, format: v => `Every ${v}s`, accent: true },
            { key: "activityInterval", label: "Activity Heartbeat Interval", min: 10, max: 60, step: 5, format: seconds },
            { key: "stallTimeoutMin", label: "Stall Timeout", min: 2, max: 30, format: v => `${v} min` },
            { key: "delayBetweenQuests", label: "Delay Between Quests", min: 0, max: 30, format: seconds },
            { key: "questSortOrder", label: "Queue Priority" },
            { key: "randomizeProgress", label: "Progress Jitter" },
            { key: "enableVideoQuests", label: "Process Video Quests" },
            { key: "enableActivityQuests", label: "Process Game & Stream Quests" }
        ]
    },
    {
        title: "Safety & Conflict Prevention",
        subtitle: "Pause rules while gaming, streaming or in voice channels",
        icon: "shield",
        rows: [
            { key: "pauseOnGameConflict", label: "Pause On Real Game or Stream" },
            { key: "pauseWhileInVoice", label: "Pause While In Voice" },
            { key: "runOnlyWhenIdle", label: "Run Only When Idle" },
            { key: "runOnlyWhenOnline", label: "Pause When Offline / Invisible" },
            { key: "stealthMode", label: "Keep Spoofed Game Focused" },
            { key: "enableScheduler", label: "Active Hours Schedule" },
            { key: "scheduleStartHour", label: "Schedule Start", min: 0, max: 23, format: hour, accent: true, visibleIf: s => s.enableScheduler },
            { key: "scheduleEndHour", label: "Schedule End", min: 0, max: 23, format: hour, accent: true, visibleIf: s => s.enableScheduler },
            { key: "autoRequeueFailed", label: "Auto-Requeue Failed Quests" }
        ]
    },
    {
        title: "ExpressVPN Geo-Scanner",
        subtitle: "Scan selected countries for region-locked quests",
        icon: "globe",
        rows: [
            { key: "enableVpnScanner", label: "Enable ExpressVPN Scanner" },
            { custom: "vpnUrl", label: "MCP Endpoint URL" },
            { custom: "regions", label: "Target Regions" },
            { key: "vpnCooldownSec", label: "IP Propagation Cooldown", min: 3, max: 30, format: seconds },
            { key: "vpnConnectTimeoutSec", label: "Connection Timeout", min: 10, max: 45, step: 5, format: seconds },
            { key: "vpnDisconnectAfterScan", label: "Disconnect / Restore After Scan" }
        ]
    },
    {
        title: "Rewards & Notifications",
        subtitle: "Reward collection, alerts and sounds",
        icon: "gift",
        rows: [
            { key: "autoClaimRewards", label: "Auto-Claim Rewards" },
            { key: "notifyOnNew", label: "Notify On New Quests" },
            { key: "enableExpiryWarnings", label: "Expiry Warnings" },
            { key: "expiryWarningHours", label: "Warn Before Expiry", min: 1, max: 48, format: v => `${v}h`, visibleIf: s => s.enableExpiryWarnings },
            { key: "logLevel", label: "Notification Level" },
            { key: "playCompletionSound", label: "Completion Sound" },
            { custom: "soundTheme", label: "Sound Theme", visibleIf: s => s.playCompletionSound },
            { key: "soundVolume", label: "Sound Volume", min: 10, max: 100, step: 5, format: percent, visibleIf: s => s.playCompletionSound }
        ]
    },
    {
        title: "Interface & Developer",
        subtitle: "Overlay appearance, updates and debugging tools",
        icon: "palette",
        rows: [
            { key: "showOverlay", label: "Floating Status Overlay" },
            { key: "overlayStyle", label: "Overlay Style", visibleIf: s => s.showOverlay },
            { key: "overlayOpacity", label: "Overlay Opacity", min: 20, max: 100, step: 5, format: percent, visibleIf: s => s.showOverlay },
            { key: "overlayAutoHide", label: "Auto-Hide When Inactive", visibleIf: s => s.showOverlay },
            { key: "autoCheckUpdates", label: "Check For Updates On Startup" },
            { custom: "updates", label: "Plugin Updates" },
            { key: "debugMode", label: "Developer Debug Mode" },
            { key: "devBridgePort", label: "Dev Bridge Port", visibleIf: s => s.debugMode }
        ]
    }
];
