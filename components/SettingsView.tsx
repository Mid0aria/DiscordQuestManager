/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { OptionType } from "@utils/types";
import { React, showToast, useEffect, useState } from "@webpack/common";

import { applyUpdate, checkForUpdates, isOutdated } from "../api/updater";
import { settings } from "../settings";
import { playQuestCompleteSound, SOUND_THEMES } from "../utils/sound";
import { ButtonCompat } from "./ButtonCompat";
import { Icon } from "./icons";
import { openRegionPickerModal } from "./RegionPickerModal";
import { CustomRow, CustomRowId, RESET_PRESERVED_KEYS, SettingKey, SettingRow, SETTINGS_LAYOUT } from "./settingsLayout";

const getDef = (key: SettingKey): any => (settings.def as Record<string, any>)[key];
const setSetting = (key: SettingKey, value: unknown) => { (settings.store as any)[key] = value; };

function RowShell({ label, hint, vertical, children }: { label: string; hint?: React.ReactNode; vertical?: boolean; children: React.ReactNode; }) {
    return (
        <div className={`vc-quest-settings-row${vertical ? " vertical" : ""}`}>
            <div className="vc-quest-settings-info">
                <span className="vc-quest-settings-label">{label}</span>
                {hint && <span className="vc-quest-settings-hint">{hint}</span>}
            </div>
            {children}
        </div>
    );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void; }) {
    return (
        <label className="vc-quest-settings-toggle">
            <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
            <span className="vc-quest-settings-toggle-track" />
        </label>
    );
}

// Commits on release so onChange handlers (e.g. scanner restarts) don't fire for every step of a drag.
function Slider({ row, value }: { row: SettingRow; value: number; }) {
    const markers: number[] = getDef(row.key).markers ?? [];
    const min = row.min ?? markers[0] ?? 0;
    const max = row.max ?? markers[markers.length - 1] ?? 100;
    const [draft, setDraft] = useState(value);
    useEffect(() => setDraft(value), [value]);

    const commit = () => {
        if (draft !== value) setSetting(row.key, draft);
    };

    return (
        <div className="vc-quest-settings-control">
            <span className={`vc-quest-settings-badge-val${row.accent ? " brand" : ""}`}>
                {row.format ? row.format(draft) : draft}
            </span>
            <input
                type="range"
                min={min}
                max={max}
                step={row.step ?? 1}
                value={draft}
                onChange={e => setDraft(Number(e.target.value))}
                onPointerUp={commit}
                onKeyUp={commit}
                onBlur={commit}
                className="vc-quest-settings-slider"
            />
        </div>
    );
}

function NumberInput({ settingKey, value }: { settingKey: SettingKey; value: number; }) {
    const [draft, setDraft] = useState(String(value));
    useEffect(() => setDraft(String(value)), [value]);

    const commit = () => {
        const parsed = Number(draft);
        // Writing an unchanged value would still fire onChange (e.g. restarting the dev bridge).
        if (parsed === value) return;
        if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) setSetting(settingKey, parsed);
        else setDraft(String(value));
    };

    return (
        <input
            type="number"
            className="vc-quest-settings-text-input"
            style={{ width: "100px" }}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={e => e.key === "Enter" && commit()}
        />
    );
}

function GenericRow({ row, store }: { row: SettingRow; store: typeof settings.store; }) {
    const def = getDef(row.key);
    const value = (store as any)[row.key];

    let control: React.ReactNode;
    switch (def.type) {
        case OptionType.BOOLEAN:
            control = <Toggle checked={!!value} onChange={v => setSetting(row.key, v)} />;
            break;
        case OptionType.SLIDER:
            control = <Slider row={row} value={value ?? def.default} />;
            break;
        case OptionType.SELECT:
            control = (
                <select className="vc-quest-settings-select" value={value ?? def.default} onChange={e => setSetting(row.key, e.target.value)}>
                    {def.options.map((o: { label: string; value: string; }) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
            );
            break;
        case OptionType.NUMBER:
            control = <NumberInput settingKey={row.key} value={value ?? def.default} />;
            break;
        default:
            return null;
    }

    return <RowShell label={row.label} hint={def.description}>{control}</RowShell>;
}

function VpnUrlRow({ label }: { label: string; }) {
    const [draft, setDraft] = useState(() => settings.store.vpnMcpUrl || "");

    const save = () => {
        settings.store.vpnMcpUrl = draft.trim();
        showToast({ text: "ExpressVPN MCP URL saved successfully! 🌐", variant: "success" });
    };

    return (
        <RowShell label={label} hint={getDef("vpnMcpUrl").description} vertical>
            <div className="vc-quest-settings-input-group">
                <input
                    type="text"
                    className="vc-quest-settings-text-input"
                    placeholder="http://127.0.0.1:20096/mcp?token=..."
                    value={draft}
                    onChange={e => setDraft(e.target.value)}
                />
                <ButtonCompat size={ButtonCompat.Sizes.SMALL} color={ButtonCompat.Colors.BRAND} onClick={save}>
                    Save URL
                </ButtonCompat>
            </div>
        </RowShell>
    );
}

function UpdatesRow({ label }: { label: string; }) {
    const [, setChecked] = useState(0);

    const checkAndUpdate = async () => {
        if (isOutdated) return applyUpdate();
        const outdated = await checkForUpdates();
        setChecked(n => n + 1);
        if (!outdated) showToast({ text: "You are on the latest version!", variant: "success" });
    };

    return (
        <RowShell label={label} hint="Pull the latest QuestManager changes with git and rebuild Vencord.">
            <ButtonCompat size={ButtonCompat.Sizes.SMALL} color={isOutdated ? ButtonCompat.Colors.BRAND : ButtonCompat.Colors.PRIMARY} onClick={checkAndUpdate}>
                {isOutdated ? "Install update" : "Check for updates"}
            </ButtonCompat>
        </RowShell>
    );
}

function renderCustomRow(id: CustomRowId, label: string, store: typeof settings.store) {
    switch (id) {
        case "vpnUrl":
            return <VpnUrlRow label={label} />;
        case "regions": {
            const count = (store.vpnTargetRegions || "smart").split(",").map(s => s.trim()).filter(Boolean).length;
            return (
                <RowShell label={label} hint={<>{getDef("vpnTargetRegionsPicker").description} <strong>{count}</strong> selected.</>}>
                    <ButtonCompat size={ButtonCompat.Sizes.SMALL} color={ButtonCompat.Colors.PRIMARY} onClick={() => openRegionPickerModal()}>
                        <Icon name="map" /> Select Regions...
                    </ButtonCompat>
                </RowShell>
            );
        }
        case "soundTheme": {
            const theme = store.soundTheme || "retro";
            return (
                <RowShell label={label} hint={getDef("soundTheme").description}>
                    <div className="vc-quest-settings-control">
                        <select
                            className="vc-quest-settings-select"
                            value={theme}
                            onChange={e => {
                                setSetting("soundTheme", e.target.value);
                                playQuestCompleteSound(e.target.value, store.soundVolume ?? 80);
                            }}
                        >
                            {SOUND_THEMES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                        </select>
                        <ButtonCompat
                            size={ButtonCompat.Sizes.MIN}
                            color={ButtonCompat.Colors.PRIMARY}
                            onClick={() => playQuestCompleteSound(theme, store.soundVolume ?? 80)}
                            title="Test play the selected sound effect"
                        >
                            <Icon name="play" size={12} /> Test
                        </ButtonCompat>
                    </div>
                </RowShell>
            );
        }
        case "updates":
            return <UpdatesRow label={label} />;
    }
}

function resetToDefaults() {
    for (const [key, def] of Object.entries(settings.def as Record<string, any>)) {
        if (RESET_PRESERVED_KEYS.includes(key as SettingKey) || !("default" in def)) continue;
        setSetting(key as SettingKey, def.default);
    }
    showToast({ text: "Settings reset to defaults! 🔄", variant: "default" });
}

export function SettingsView() {
    // Subscribes to every QuestManager setting so the view follows changes made here or elsewhere.
    const store = settings.use();

    return (
        <div className="vc-quest-settings-container">
            <div className="vc-quest-settings-topbar">
                <div>
                    <h3 className="vc-quest-settings-main-title">QuestManager Settings</h3>
                    <p className="vc-quest-settings-main-desc">
                        Configure automation rules, enrollment delays, and task behavior directly from this panel.
                    </p>
                </div>
                <ButtonCompat
                    size={ButtonCompat.Sizes.SMALL}
                    color={ButtonCompat.Colors.PRIMARY}
                    look={ButtonCompat.Looks.OUTLINED}
                    onClick={resetToDefaults}
                    title="Reset all settings to their defaults (keeps VPN URL, regions and dev bridge setup)"
                >
                    <Icon name="refresh" size={14} /> Reset Defaults
                </ButtonCompat>
            </div>

            {SETTINGS_LAYOUT.map(section => (
                <div key={section.title} className="vc-quest-settings-section">
                    <div className="vc-quest-settings-section-header">
                        <span className="vc-quest-settings-section-icon"><Icon name={section.icon} size={18} /></span>
                        <div>
                            <h4 className="vc-quest-settings-section-title">{section.title}</h4>
                            <span className="vc-quest-settings-section-sub">{section.subtitle}</span>
                        </div>
                    </div>
                    <div className="vc-quest-settings-card">
                        {section.rows
                            .filter(row => !row.visibleIf || row.visibleIf(store))
                            .map(row => "custom" in row
                                ? <React.Fragment key={row.custom}>{renderCustomRow((row as CustomRow).custom, row.label, store)}</React.Fragment>
                                : <GenericRow key={row.key} row={row} store={store} />
                            )}
                    </div>
                </div>
            ))}
        </div>
    );
}
