/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ModalContent, ModalRoot, ModalSize, openModal } from "@utils/modal";
import { React, ThemeStore, useEffect, useMemo, useState } from "@webpack/common";

import { getUserStats, UserStats } from "../core/db";
import { AppState, getHistoryVersion, getUnreadNotificationCount } from "../core/state";
import { useQuestState } from "../core/useQuestState";
import { clearLastFailure, initQueue } from "../core/worker";
import { settings } from "../settings";
import { DebugView } from "./DebugView";
import { Icon, IconName } from "./icons";
import { ActivityTab } from "./modal/ActivityTab";
import { HeroHeader } from "./modal/HeroHeader";
import { QuestFilter, QuestsTab } from "./modal/QuestsTab";
import { computeAnalytics, StatsTab } from "./modal/StatsTab";
import { VaultFilter, VaultTab } from "./modal/VaultTab";
import { SettingsView } from "./SettingsView";

type TabId = "quests" | "activity" | "vault" | "stats" | "settings" | "debug";

const TABS: { id: TabId; label: string; icon?: IconName; }[] = [
    { id: "quests", label: "Quests" },
    { id: "activity", label: "Activity", icon: "bell" },
    { id: "vault", label: "Reward Vault", icon: "gift" },
    { id: "stats", label: "Analytics", icon: "chart" },
    { id: "settings", label: "Settings", icon: "sliders" },
    { id: "debug", label: "Debug", icon: "terminal" }
];

interface QuestManagerModalProps {
    props: any;
}

export function QuestManagerModal({ props }: QuestManagerModalProps) {
    const [activeTab, setActiveTab] = useState<TabId>("quests");
    const [userStats, setUserStats] = useState<UserStats | null>(null);
    // Filters live here so they survive switching tabs.
    const [searchQuery, setSearchQuery] = useState("");
    const [questFilter, setQuestFilter] = useState<QuestFilter>("all");
    const [vaultFilter, setVaultFilter] = useState<VaultFilter>("all");
    const [platformFilter, setPlatformFilter] = useState<string | null>(null);

    useQuestState();
    settings.use(["debugMode"]);

    useEffect(() => {
        if (AppState.queue.length === 0) initQueue();
    }, []);

    const reloadStats = () => getUserStats().then(setUserStats);

    useEffect(() => {
        if (activeTab === "stats" || activeTab === "vault") reloadStats();
    }, [activeTab]);

    // Plugin state re-renders through useQuestState; only the IndexedDB-backed stats need reloading.
    // Any history write (manual or auto claim, import, mark used) bumps the version; reload if stats were loaded.
    const historyVersion = getHistoryVersion();
    useEffect(() => {
        if (userStats) reloadStats();
    }, [historyVersion]);

    const analytics = useMemo(() => computeAnalytics(userStats), [userStats]);
    const unreadCount = getUnreadNotificationCount();

    const ModalRootCmp = ModalRoot as any;
    const ModalContentCmp = ModalContent as any;
    const theme = ThemeStore?.theme || "dark";

    return (
        <ModalRootCmp {...props} size={ModalSize.DYNAMIC} className={`vc-quest-modal-root theme-${theme}`}>
            <ModalContentCmp
                className={`vc-quest-modal-content theme-${theme}`}
                style={{ padding: 0, overflow: "hidden", maxHeight: "88vh", display: "flex", flexDirection: "column" }}
            >
                <div
                    className={`vc-quest-dashboard theme-${theme}`}
                    style={{
                        width: "600px",
                        margin: "0 auto",
                        border: "none",
                        borderRadius: 0,
                        maxHeight: "88vh",
                        display: "flex",
                        flexDirection: "column",
                        overflow: "hidden",
                    }}
                >
                    <HeroHeader />

                    <div className="vc-quest-tab-container" role="tablist">
                        {TABS.filter(t => t.id !== "debug" || settings.store.debugMode).map(t => (
                            <button
                                key={t.id}
                                role="tab"
                                aria-selected={activeTab === t.id}
                                className={`vc-quest-tab ${activeTab === t.id ? "active" : ""}`}
                                onClick={() => setActiveTab(t.id)}
                            >
                                {t.icon && <Icon name={t.icon} size={15} />}
                                {t.label}
                                {t.id === "vault" && analytics && analytics.promoCodeCount > 0 && (
                                    <span className="vc-quest-tab-badge">{analytics.promoCodeCount}</span>
                                )}
                                {t.id === "activity" && activeTab !== "activity" && unreadCount > 0 && (
                                    <span className="vc-quest-tab-badge">{unreadCount}</span>
                                )}
                            </button>
                        ))}
                    </div>

                    <div className="vc-quest-tab-body">
                        {activeTab === "quests" && (
                            <QuestsTab
                                searchQuery={searchQuery}
                                setSearchQuery={setSearchQuery}
                                filter={questFilter}
                                setFilter={setQuestFilter}
                            />
                        )}
                        {activeTab === "activity" && <ActivityTab />}
                        {activeTab === "vault" && (
                            <VaultTab
                                userStats={userStats}
                                reloadStats={reloadStats}
                                vaultFilter={vaultFilter}
                                setVaultFilter={setVaultFilter}
                                platformFilter={platformFilter}
                                setPlatformFilter={setPlatformFilter}
                            />
                        )}
                        {activeTab === "stats" && <StatsTab userStats={userStats} analytics={analytics} reloadStats={reloadStats} />}
                        {activeTab === "settings" && <SettingsView />}
                        {activeTab === "debug" && <DebugView />}
                    </div>
                </div>
            </ModalContentCmp>
        </ModalRootCmp>
    );
}

export function openQuestManagerModal() {
    clearLastFailure();
    openModal(modalProps => <QuestManagerModal props={modalProps} />);
}
