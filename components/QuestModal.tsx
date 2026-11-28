/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ModalContent, ModalRoot, ModalSize, openModal } from "@utils/modal";
import { React, showToast, ThemeStore, useEffect, useMemo, useState } from "@webpack/common";

import { calculateQuestETA, calculateTotalQueueETA, claimQuestReward, formatETA, getAllQuests, getQuestExpiresAt, getQuestName, getQuestReward, getTaskInfo, getTaskLabel, getUnenrolledQuests } from "../api/questApi";
import { clearUserHistory, getUserStats, markRewardCodeUsed, QuestHistoryEntry, UserStats } from "../core/db";
import { AppState, getRemainingRateLimitSec, isCurrentlyRateLimited, isRunning } from "../core/state";
import { QuestsStore } from "../core/stores";
import { getVpnScannerState, resetScannerLock, scanRegionsNow } from "../core/vpnScanner";
import { clearLastFailure, enrollAll, enrollQuest, getAutoPauseReason, initQueue, moveQueueItem, pauseWorker, removeFromQueue, resumeWorker, runWorker, skipCurrentQuest } from "../core/worker";
import { settings } from "../settings";
import { ORB_ICON_URL, Quest } from "../types";
import { getRedeemInfo } from "../utils/redeem";
import { ButtonCompat } from "./ButtonCompat";
import { DebugView } from "./DebugView";
import { Icon, IconName } from "./icons";
import { ProgressBar } from "./ProgressBar";
import { QuestListItem } from "./QuestListItem";
import { openRegionPickerModal } from "./RegionPickerModal";
import { SettingsView } from "./SettingsView";
import { StatusIcon } from "./StatusIcon";

type TabId = "quests" | "vault" | "stats" | "settings" | "debug";

const TABS: { id: TabId; label: string; icon?: IconName; }[] = [
    { id: "quests", label: "Quests" },
    { id: "vault", label: "Reward Vault", icon: "gift" },
    { id: "stats", label: "Analytics", icon: "chart" },
    { id: "settings", label: "Settings", icon: "sliders" },
    { id: "debug", label: "Debug", icon: "terminal" }
];

function getVaultPlatform(entry: QuestHistoryEntry): string | null {
    if (!entry.code) return null;
    const platform = getRedeemInfo(entry.code, entry.name, entry.rewardName)?.platform;
    return !platform || platform === "External" ? "Other" : platform;
}

// History stores the Nitro-boosted orb amount; the reward name ("700 Orbs") still holds the base amount.
function getNitroBonus(entry: QuestHistoryEntry): number {
    const base = Number(entry.rewardName.match(/([\d.,]+)\s*orbs?/i)?.[1]?.replace(/[.,]/g, ""));
    return base > 0 && entry.orbs > base ? entry.orbs - base : 0;
}

function formatCountdown(sec: number): string {
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function formatAgo(timestamp: number): string {
    const minutes = Math.floor((Date.now() - timestamp) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    return `${Math.floor(minutes / 60)}h ago`;
}

interface QuestManagerModalProps {
    props: any;
}

export function QuestManagerModal({ props }: QuestManagerModalProps) {
    const [now, setNow] = useState(Date.now());
    const [activeTab, setActiveTab] = useState<TabId>("quests");
    const [userStats, setUserStats] = useState<UserStats | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [filterCategory, setFilterCategory] = useState<"all" | "video" | "activity" | "expiring" | "orbs">("all");
    const [vaultFilter, setVaultFilter] = useState<"all" | "unused" | "used">("all");
    const [platformFilter, setPlatformFilter] = useState<string | null>(null);
    const [vpnScanning, setVpnScanning] = useState(false);
    const [vpnScanRegion, setVpnScanRegion] = useState<string | null>(null);

    useEffect(() => {
        if (AppState.queue.length === 0) {
            initQueue();
        }
        const id = setInterval(() => {
            setNow(Date.now());
            const vpn = getVpnScannerState();
            setVpnScanning(vpn.isScanning);
            setVpnScanRegion(vpn.currentRegion);
        }, 1000);
        return () => clearInterval(id);
    }, []);

    useEffect(() => {
        if (activeTab === "stats" || activeTab === "vault") {
            getUserStats().then(s => setUserStats(s));
        }
    }, [activeTab]);

    const { currentQuest, pauseManager, queue, activeWorker } = AppState;
    const { isPaused } = pauseManager;

    const workerStatus: "running" | "paused" | "idle" =
        !isRunning ? "idle"
            : isPaused ? "paused"
                : activeWorker ? "running"
                    : "idle";

    const statusLabel = {
        running: "Running",
        paused: "Paused",
        idle: "Idle"
    }[workerStatus];

    const currentInfo = currentQuest
        ? getTaskInfo((QuestsStore?.quests?.get(currentQuest.id) as Quest) ?? currentQuest)
        : null;

    const allQuests = getAllQuests();
    const completedQuests = allQuests.filter(q => q.userStatus?.completedAt);
    const unclaimedQuests = completedQuests.filter(q => !q.userStatus?.claimedAt);
    const unenrolledQuests = getUnenrolledQuests();

    const totalETA = calculateTotalQueueETA(queue, currentQuest);
    const autoPauseReason = getAutoPauseReason();
    const rateLimited = isCurrentlyRateLimited();

    const renderEnrollButton = (primary: boolean) => (
        <ButtonCompat
            color={primary && !rateLimited ? ButtonCompat.Colors.BRAND : ButtonCompat.Colors.PRIMARY}
            onClick={() => enrollAll().then(refresh)}
            className={primary ? "vc-quest-btn-glow" : undefined}
            disabled={unenrolledQuests.length === 0 || rateLimited}
            title={rateLimited ? "Discord enrollment rate limit is active." : undefined}
        >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 5v14M5 12h14" />
            </svg>
            {rateLimited ? `Rate limited · ${formatCountdown(getRemainingRateLimitSec())}` : `Enroll all (${unenrolledQuests.length})`}
        </ButtonCompat>
    );

    // One primary action at a time: control the running worker, otherwise start the queue, otherwise enroll.
    const renderPrimaryAction = () => {
        if (activeWorker) {
            return isPaused
                ? <ButtonCompat color={ButtonCompat.Colors.GREEN} onClick={resumeWorker}><Icon name="play" /> Resume</ButtonCompat>
                : <ButtonCompat color={ButtonCompat.Colors.PRIMARY} onClick={pauseWorker}><Icon name="pause" /> Pause</ButtonCompat>;
        }
        if (queue.length > 0) {
            return (
                <ButtonCompat color={ButtonCompat.Colors.BRAND} className="vc-quest-btn-glow" onClick={() => runWorker()}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polygon points="5 3 19 12 5 21 5 3" />
                    </svg>
                    Start ({queue.length})
                </ButtonCompat>
            );
        }
        if (unenrolledQuests.length > 0) return renderEnrollButton(true);
        return null;
    };
    const showSecondaryEnroll = (activeWorker || queue.length > 0) && unenrolledQuests.length > 0;
    const hero = getHeroText();

    function getHeroText(): { title: string; subtitle: string; } {
        if (currentQuest && currentInfo) {
            const reward = getQuestReward(currentQuest);
            const eta = calculateQuestETA(currentQuest);
            return {
                title: getQuestName(currentQuest),
                subtitle: [getTaskLabel(currentInfo.name), reward.name, eta > 0 ? `~${formatETA(eta)} left` : null].filter(Boolean).join(" · ")
            };
        }
        if (queue.length > 0) {
            return {
                title: `${queue.length} quest${queue.length === 1 ? "" : "s"} queued`,
                subtitle: `About ${formatETA(totalETA)} in total. Press Start to begin.`
            };
        }
        if (unenrolledQuests.length > 0) {
            return {
                title: `${unenrolledQuests.length} quest${unenrolledQuests.length === 1 ? "" : "s"} available`,
                subtitle: "Enroll to add them to the queue."
            };
        }
        if (allQuests.length === 0) {
            return {
                title: "No quests loaded",
                subtitle: "Discord may not offer quests in your region. Connect a VPN and reload Discord (Ctrl+R)."
            };
        }
        const { lastScanTime } = getVpnScannerState();
        return {
            title: "All caught up",
            subtitle: lastScanTime ? `No new quests. Last scan ${formatAgo(lastScanTime)}.` : "No new quests right now."
        };
    }

    const refresh = () => {
        setNow(Date.now());
        if (activeTab === "stats" || activeTab === "vault") {
            getUserStats().then(s => setUserStats(s));
        }
    };

    const handleVpnScan = async () => {
        if (vpnScanning) {
            resetScannerLock();
            setVpnScanning(false);
            setVpnScanRegion(null);
            showToast({ text: "Scan reset / cancelled", variant: "default" });
            return;
        }
        setVpnScanning(true);
        try {
            await scanRegionsNow({ manual: true });
        } finally {
            refresh();
            const vpn = getVpnScannerState();
            setVpnScanning(vpn.isScanning);
            setVpnScanRegion(vpn.currentRegion);
        }
    };

    // Filter quests based on search query and category
    const filterQuest = (q: Quest) => {
        if (searchQuery.trim()) {
            const name = getQuestName(q).toLowerCase();
            if (!name.includes(searchQuery.toLowerCase().trim())) return false;
        }

        if (filterCategory === "video") {
            const info = getTaskInfo(q);
            return info.name?.includes("VIDEO") ?? false;
        } else if (filterCategory === "activity") {
            const info = getTaskInfo(q);
            return (info.name?.includes("PLAY") || info.name?.includes("STREAM") || info.name?.includes("ACTIVITY")) ?? false;
        } else if (filterCategory === "expiring") {
            const expiresAt = getQuestExpiresAt(q);
            const remaining = expiresAt ? new Date(expiresAt).getTime() - Date.now() : 0;
            return remaining > 0 && remaining <= 48 * 60 * 60 * 1000;
        } else if (filterCategory === "orbs") {
            const r = getQuestReward(q);
            return r.orbs > 0;
        }

        return true;
    };

    const filteredUnenrolled = unenrolledQuests.filter(filterQuest);
    const filteredQueue = queue.filter(filterQuest);
    const filteredUnclaimed = unclaimedQuests.filter(filterQuest);

    const exportHistory = () => {
        if (!userStats) return;
        const blob = new Blob([JSON.stringify(userStats, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `quest-manager-history-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const exportCodesTxt = () => {
        if (!userStats || !userStats.history) return;
        const codes = userStats.history.filter(h => h.code);
        if (codes.length === 0) {
            showToast({ text: "No promo codes found to export." });
            return;
        }

        const lines = codes.map(c => `Quest: ${c.name}\nReward: ${c.rewardName}\nCode: ${c.code}\nStatus: ${c.codeUsed ? "USED" : "AVAILABLE"}${c.expiresAt ? `\nExpires: ${new Date(c.expiresAt).toLocaleString()}` : ""}\nDate: ${new Date(c.date).toLocaleString()}\n-------------------------`);
        const blob = new Blob([lines.join("\n\n")], { type: "text/plain" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `quest-manager-promo-codes-${new Date().toISOString().slice(0, 10)}.txt`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const clearHistory = async () => {
        if (!confirm("Are you sure you want to clear quest history? This action cannot be undone.")) return;
        await clearUserHistory();
        setUserStats(await getUserStats());
    };

    const copyCode = (code: string) => {
        navigator.clipboard.writeText(code).then(() => {
            showToast({ text: "Code copied to clipboard! 📋", variant: "success" });
        }).catch(() => {
            showToast({ text: "Failed to copy code.", variant: "critical" });
        });
    };

    const handleQuickRedeem = (code: string, questName: string, rewardName: string) => {
        const info = getRedeemInfo(code, questName, rewardName);
        if (!info) return;

        navigator.clipboard.writeText(code).then(() => {
            showToast({ text: `Code copied! Opening ${info.platform}... 🚀`, variant: "success" });
        }).catch(() => {
            showToast({ text: `Opening ${info.platform}... 🚀` });
        });

        window.open(info.url, "_blank");
    };

    const toggleCodeUsed = async (questId: string, currentUsed: boolean) => {
        await markRewardCodeUsed(questId, !currentUsed);
        setUserStats(await getUserStats());
    };

    // Analytics calculations
    const analytics = useMemo(() => {
        if (!userStats || !userStats.history) return null;
        const { history } = userStats;

        // Last 7 days distribution
        const daysMap: Record<string, { label: string; orbs: number; quests: number; }> = {};
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const dateStr = d.toISOString().slice(0, 10);
            const label = d.toLocaleDateString(undefined, { weekday: "short" });
            daysMap[dateStr] = { label, orbs: 0, quests: 0 };
        }

        let totalTimeSavedSec = 0;
        let videoCount = 0;
        let gameCount = 0;
        let streamCount = 0;
        let activityCount = 0;
        let promoCodeCount = 0;
        let nitroBonusOrbs = 0;

        for (const h of history) {
            if (h.code) promoCodeCount++;
            nitroBonusOrbs += getNitroBonus(h);
            const dateStr = h.date.slice(0, 10);
            if (daysMap[dateStr]) {
                daysMap[dateStr].orbs += h.orbs || 0;
                daysMap[dateStr].quests += 1;
            }

            const t = (h.taskType || "").toUpperCase();
            if (t.includes("VIDEO")) {
                videoCount++;
                totalTimeSavedSec += 600;
            } else if (t.includes("PLAY_ON_DESKTOP") || t.includes("GAME")) {
                gameCount++;
                totalTimeSavedSec += 900;
            } else if (t.includes("STREAM")) {
                streamCount++;
                totalTimeSavedSec += 900;
            } else {
                activityCount++;
                totalTimeSavedSec += 600;
            }
        }

        const maxDailyOrbs = Math.max(1, ...Object.values(daysMap).map(d => d.orbs));
        const totalCategoryQuests = Math.max(1, videoCount + gameCount + streamCount + activityCount);

        return {
            days: Object.values(daysMap),
            maxDailyOrbs,
            promoCodeCount,
            nitroBonusOrbs,
            totalTimeSaved: formatETA(totalTimeSavedSec),
            breakdown: {
                videoPct: Math.round((videoCount / totalCategoryQuests) * 100),
                gamePct: Math.round((gameCount / totalCategoryQuests) * 100),
                streamPct: Math.round((streamCount / totalCategoryQuests) * 100),
                activityPct: Math.round((activityCount / totalCategoryQuests) * 100)
            }
        };
    }, [userStats]);

    const ModalRootCmp = ModalRoot as any;
    const ModalContentCmp = ModalContent as any;
    const theme = ThemeStore?.theme || "dark";

    const platformCounts: Record<string, number> = {};
    for (const h of userStats?.history || []) {
        const platform = getVaultPlatform(h);
        if (platform) platformCounts[platform] = (platformCounts[platform] ?? 0) + 1;
    }

    const vaultList = (userStats?.history || []).filter(h => {
        if (!h.code && h.rewardName === "Unknown Reward") return false;
        if (platformFilter && getVaultPlatform(h) !== platformFilter) return false;
        if (vaultFilter === "unused") return h.code && !h.codeUsed;
        if (vaultFilter === "used") return h.code && h.codeUsed;
        return true;
    });

    return (
        <ModalRootCmp
            {...props}
            size={ModalSize.DYNAMIC}
            className={`vc-quest-modal-root theme-${theme}`}
        >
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
                    {/* Hero Header */}
                    <div className="vc-quest-hero">
                        <div className="vc-quest-hero-header">
                            <div>
                                <div
                                    className="vc-quest-hero-badge"
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: "8px",
                                    }}
                                >
                                    <StatusIcon status={workerStatus} />
                                    <span>{statusLabel}</span>
                                    {AppState.nextHeartbeatTime &&
                                        AppState.nextHeartbeatTime > now &&
                                        workerStatus === "running" && (
                                            <span className="vc-quest-hero-ping">
                                                (Ping in {Math.ceil((AppState.nextHeartbeatTime - now) / 1000)}s)
                                            </span>
                                        )}
                                    {totalETA > 0 && (
                                        <span className="vc-quest-hero-eta-pill">
                                            <Icon name="clock" size={12} /> Queue ETA: ~{formatETA(totalETA)}
                                        </span>
                                    )}
                                </div>
                                <h2 className="vc-quest-hero-title">{hero.title}</h2>
                                <p className="vc-quest-hero-subtitle">{hero.subtitle}</p>
                                {isPaused && autoPauseReason && (
                                    <p className="vc-quest-hero-notice">
                                        Waiting: {autoPauseReason}. Resumes automatically.
                                    </p>
                                )}
                            </div>
                            <div className="vc-quest-hero-controls">
                                {activeWorker && currentQuest && (
                                    <ButtonCompat
                                        color={ButtonCompat.Colors.RED}
                                        onClick={() => {
                                            skipCurrentQuest();
                                            refresh();
                                        }}
                                    >
                                        <Icon name="skip" /> Skip
                                    </ButtonCompat>
                                )}
                            </div>
                        </div>

                        {currentQuest && currentInfo && (
                            <div
                                className="vc-quest-hero-progress"
                                style={{
                                    background: "transparent",
                                    border: "none",
                                    padding: 0,
                                }}
                            >
                                <ProgressBar
                                    progress={currentInfo.progress}
                                    target={currentInfo.target}
                                />
                            </div>
                        )}
                    </div>

                    {/* Navigation Tabs */}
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
                            </button>
                        ))}
                    </div>

                    {/* Dynamic Scrollable Tab Body */}
                    <div className="vc-quest-tab-body">
                        {/* Quests View */}
                        {activeTab === "quests" && (
                        <>
                            {/* Action Bar */}
                            <div className="vc-quest-action-bar">
                                {renderPrimaryAction()}
                                {showSecondaryEnroll && renderEnrollButton(false)}
                                <ButtonCompat
                                    color={ButtonCompat.Colors.PRIMARY}
                                    look={ButtonCompat.Looks.LINK}
                                    onClick={() => initQueue()}
                                >
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path d="M21 2v6h-6M3 12a9 9 0 0 1 15-6.7L21 8M3 22v-6h6M21 12a9 9 0 0 1-15 6.7L3 16" />
                                    </svg>
                                    Refresh
                                </ButtonCompat>
                                <ButtonCompat
                                    color={vpnScanning ? ButtonCompat.Colors.RED : ButtonCompat.Colors.PRIMARY}
                                    look={ButtonCompat.Looks.LINK}
                                    onClick={handleVpnScan}
                                    title={vpnScanning ? (vpnScanRegion ? `Scanning '${vpnScanRegion}' (Click to cancel/reset)` : "Scanning... (Click to cancel/reset)") : (settings.store.enableVpnScanner ? "Scan local connection and configured ExpressVPN regions for quests" : "Scan Discord for newly available quests")}
                                >
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <circle cx="12" cy="12" r="10" />
                                        <line x1="2" y1="12" x2="22" y2="12" />
                                        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                                    </svg>
                                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "140px" }}>
                                        {vpnScanning ? (vpnScanRegion ? `Stop: ${vpnScanRegion}` : "Stop Scan") : (settings.store.enableVpnScanner ? "Scan (VPN)" : "Scan Quests")}
                                    </span>
                                </ButtonCompat>
                                {settings.store.enableVpnScanner && (
                                    <ButtonCompat
                                        color={ButtonCompat.Colors.PRIMARY}
                                        look={ButtonCompat.Looks.LINK}
                                        onClick={openRegionPickerModal}
                                        title="Select ExpressVPN target countries/regions to scan"
                                    >
                                        <Icon name="map" size={18} /> Regions
                                    </ButtonCompat>
                                )}
                            </div>

                            {/* Search and Category Filter Toolbar */}
                            <div className="vc-quest-filter-toolbar">
                                <div className="vc-quest-search-box">
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <circle cx="11" cy="11" r="8" />
                                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                                    </svg>
                                    <input
                                        type="text"
                                        placeholder="Search quests by title..."
                                        value={searchQuery}
                                        onChange={e => setSearchQuery(e.target.value)}
                                        className="vc-quest-search-input"
                                    />
                                    {searchQuery && (
                                        <button className="vc-quest-search-clear" onClick={() => setSearchQuery("")}>✕</button>
                                    )}
                                </div>
                                <div className="vc-quest-filter-chips">
                                    <button
                                        className={`vc-quest-chip ${filterCategory === "all" ? "active" : ""}`}
                                        onClick={() => setFilterCategory("all")}
                                    >
                                        All
                                    </button>
                                    <button
                                        className={`vc-quest-chip ${filterCategory === "video" ? "active" : ""}`}
                                        onClick={() => setFilterCategory("video")}
                                    >
                                        Video
                                    </button>
                                    <button
                                        className={`vc-quest-chip ${filterCategory === "activity" ? "active" : ""}`}
                                        onClick={() => setFilterCategory("activity")}
                                    >
                                        Games / Stream
                                    </button>
                                    <button
                                        className={`vc-quest-chip ${filterCategory === "expiring" ? "active" : ""}`}
                                        onClick={() => setFilterCategory("expiring")}
                                    >
                                        Expiring
                                    </button>
                                    <button
                                        className={`vc-quest-chip ${filterCategory === "orbs" ? "active" : ""}`}
                                        onClick={() => setFilterCategory("orbs")}
                                    >
                                        Orbs
                                    </button>
                                </div>
                            </div>

                            <div className="vc-quest-grid" style={{ gridTemplateColumns: "1fr" }}>
                                {/* Not Enrolled */}
                                <div className="vc-quest-panel">
                                    <h3 className="vc-quest-panel-title">
                                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM20 8v6M23 11h-6" />
                                        </svg>
                                        Not Enrolled <span className="vc-quest-count">{filteredUnenrolled.length}</span>
                                    </h3>
                                    <div className="vc-quest-list">
                                        {filteredUnenrolled.length === 0 ? (
                                            <div className="vc-quest-empty-state">
                                                <span>
                                                    {allQuests.length === 0
                                                        ? "Discord hasn't loaded any quests. In regions where Discord is restricted, connect a VPN and reload with Ctrl+R."
                                                        : "No unenrolled quests found."}
                                                </span>
                                            </div>
                                        ) : (
                                            filteredUnenrolled.map(q => (
                                                <QuestListItem
                                                    key={q.id}
                                                    quest={q}
                                                    isActive={false}
                                                    action={{
                                                        label: "Enroll",
                                                        busyLabel: "Enrolling…",
                                                        primary: true,
                                                        onClick: () => enrollQuest(q).then(refresh)
                                                    }}
                                                />
                                            ))
                                        )}
                                    </div>
                                </div>

                                {/* Up Next Queue */}
                                <div className="vc-quest-panel">
                                    <h3 className="vc-quest-panel-title">
                                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <path d="M12 8v4l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />
                                        </svg>
                                        Up Next <span className="vc-quest-count">{filteredQueue.length}</span>
                                    </h3>
                                    <div className="vc-quest-list">
                                        {filteredQueue.length === 0 ? (
                                            <div className="vc-quest-empty-state">
                                                <span>No quests in queue.</span>
                                            </div>
                                        ) : (
                                            filteredQueue.map((q, i) => (
                                                <QuestListItem
                                                    key={q.id}
                                                    quest={q}
                                                    isActive={q.id === currentQuest?.id}
                                                    onRemove={() => {
                                                        removeFromQueue(q.id);
                                                        refresh();
                                                    }}
                                                    onMoveUp={() => {
                                                        moveQueueItem(q.id, "up");
                                                        refresh();
                                                    }}
                                                    onMoveDown={() => {
                                                        moveQueueItem(q.id, "down");
                                                        refresh();
                                                    }}
                                                    canMoveUp={i > 0}
                                                    canMoveDown={i < queue.length - 1}
                                                />
                                            ))
                                        )}
                                    </div>
                                </div>

                                {/* Claimable */}
                                <div className="vc-quest-panel">
                                    <h3 className="vc-quest-panel-title">
                                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <path d="M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />
                                        </svg>
                                        Claimable <span className="vc-quest-count">{filteredUnclaimed.length}</span>
                                    </h3>
                                    <div className="vc-quest-list">
                                        {filteredUnclaimed.length === 0 ? (
                                            <div className="vc-quest-empty-state">
                                                <span>No claimable rewards.</span>
                                            </div>
                                        ) : (
                                            filteredUnclaimed.map(q => (
                                                <QuestListItem
                                                    key={q.id}
                                                    quest={q}
                                                    isActive={false}
                                                    action={{
                                                        label: "Claim reward",
                                                        busyLabel: "Claiming…",
                                                        primary: true,
                                                        onClick: () => claimQuestReward(q).then(refresh)
                                                    }}
                                                />
                                            ))
                                        )}
                                    </div>
                                </div>
                            </div>
                        </>
                    )}

                    {/* Reward Vault View */}
                    {activeTab === "vault" && (
                        <div className="vc-quest-vault-container">
                            <div className="vc-quest-vault-header">
                                <div className="vc-quest-filter-chips">
                                    <button
                                        className={`vc-quest-chip ${vaultFilter === "all" ? "active" : ""}`}
                                        onClick={() => setVaultFilter("all")}
                                    >
                                        All Rewards ({userStats?.history?.length || 0})
                                    </button>
                                    <button
                                        className={`vc-quest-chip ${vaultFilter === "unused" ? "active" : ""}`}
                                        onClick={() => setVaultFilter("unused")}
                                    >
                                        Available Codes
                                    </button>
                                    <button
                                        className={`vc-quest-chip ${vaultFilter === "used" ? "active" : ""}`}
                                        onClick={() => setVaultFilter("used")}
                                    >
                                        Used Codes
                                    </button>
                                    {Object.keys(platformCounts).length > 0 && <span className="vc-quest-chip-divider" />}
                                    {Object.entries(platformCounts).map(([platform, count]) => (
                                        <button
                                            key={platform}
                                            className={`vc-quest-chip ${platformFilter === platform ? "active" : ""}`}
                                            onClick={() => setPlatformFilter(f => f === platform ? null : platform)}
                                        >
                                            {platform} ({count})
                                        </button>
                                    ))}
                                </div>
                                <div style={{ display: "flex", gap: "8px" }}>
                                    <ButtonCompat
                                        color={ButtonCompat.Colors.PRIMARY}
                                        look={ButtonCompat.Looks.FILLED}
                                        size={ButtonCompat.Sizes.SMALL}
                                        onClick={exportCodesTxt}
                                    >
                                        Export TXT
                                    </ButtonCompat>
                                </div>
                            </div>

                            <div className="vc-quest-vault-list">
                                {vaultList.length === 0 ? (
                                    <div className="vc-quest-empty-state" style={{ padding: "40px 0" }}>
                                        <span>No claimed promo codes or rewards found.</span>
                                    </div>
                                ) : (
                                    vaultList.map(h => (
                                        <div key={h.id} className={`vc-quest-vault-card ${h.codeUsed ? "used" : ""}`}>
                                            <div className="vc-quest-vault-card-main">
                                                <div className="vc-quest-vault-card-title">
                                                    <span>{h.name}</span>
                                                    {h.expiresAt && (() => {
                                                        const remainingMs = new Date(h.expiresAt).getTime() - Date.now();
                                                        if (remainingMs <= 0) {
                                                            return <span className="vc-quest-badge danger">Expired</span>;
                                                        }
                                                        const days = Math.floor(remainingMs / (1000 * 60 * 60 * 24));
                                                        const hours = Math.floor((remainingMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
                                                        const label = days > 0 ? `${days}d left` : `${hours}h left`;
                                                        return (
                                                            <span
                                                                className={`vc-quest-badge ${days <= 3 ? "danger" : "warning"}`}
                                                                title={`Expires: ${new Date(h.expiresAt).toLocaleString()}`}
                                                            >
                                                                {label}
                                                            </span>
                                                        );
                                                    })()}
                                                    {h.codeUsed && <span className="vc-quest-badge-used">USED</span>}
                                                </div>
                                                <div className="vc-quest-vault-card-reward">
                                                    {h.orbs > 0 ? (
                                                        <span style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                                                            <video src={ORB_ICON_URL} autoPlay loop muted playsInline width="14" height="14" style={{ pointerEvents: "none" }} />
                                                            {h.orbs} Orbs
                                                        </span>
                                                    ) : (
                                                        <span className="vc-quest-inline-icon"><Icon name="gift" size={14} /> {h.rewardName}</span>
                                                    )}
                                                    <span style={{ opacity: 0.6 }}>• {new Date(h.date).toLocaleDateString()}</span>
                                                </div>
                                                {h.code && (
                                                    <div className="vc-quest-code-box">
                                                        <code>{h.code}</code>
                                                    </div>
                                                )}
                                            </div>
                                            <div className="vc-quest-vault-card-actions">
                                                {h.code && (
                                                    <ButtonCompat
                                                        color={ButtonCompat.Colors.BRAND}
                                                        size={ButtonCompat.Sizes.SMALL}
                                                        onClick={() => copyCode(h.code!)}
                                                    >
                                                        <Icon name="copy" size={14} /> Copy
                                                    </ButtonCompat>
                                                )}
                                                {h.code && (() => {
                                                    const redeem = getRedeemInfo(h.code, h.name, h.rewardName);
                                                    if (!redeem) return null;
                                                    return (
                                                        <ButtonCompat
                                                            color={ButtonCompat.Colors.GREEN}
                                                            size={ButtonCompat.Sizes.SMALL}
                                                            onClick={() => handleQuickRedeem(h.code!, h.name, h.rewardName)}
                                                            title={`Copy code & open ${redeem.platform} redemption page`}
                                                        >
                                                            <Icon name="external" size={14} /> {redeem.label}
                                                        </ButtonCompat>
                                                    );
                                                })()}
                                                {h.code && (
                                                    <ButtonCompat
                                                        color={h.codeUsed ? ButtonCompat.Colors.PRIMARY : ButtonCompat.Colors.GREEN}
                                                        look={ButtonCompat.Looks.LINK}
                                                        size={ButtonCompat.Sizes.SMALL}
                                                        onClick={() => toggleCodeUsed(h.id, !!h.codeUsed)}
                                                    >
                                                        {h.codeUsed ? "Mark Unused" : "Mark Used"}
                                                    </ButtonCompat>
                                                )}
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    )}

                    {/* Analytics & Stats View */}
                    {activeTab === "stats" && (
                        <div className="vc-quest-grid" style={{ gridTemplateColumns: "1fr", padding: "4px 2px 16px 2px" }}>
                            {userStats && analytics ? (
                                <>
                                    {/* 4 Metrics Cards */}
                                    <div className="vc-quest-stats-grid">
                                        <div className="vc-quest-stat-card">
                                            <span className="vc-quest-stat-label">Total Earned Orbs</span>
                                            <div className="vc-quest-stat-val">
                                                <video src={ORB_ICON_URL} autoPlay loop muted playsInline width="30" height="30" style={{ pointerEvents: "none" }} />
                                                {userStats.totalOrbs.toLocaleString()}
                                            </div>
                                            {analytics.nitroBonusOrbs > 0 && (
                                                <span className="vc-quest-stat-sub">
                                                    incl. {analytics.nitroBonusOrbs.toLocaleString()} Nitro bonus
                                                </span>
                                            )}
                                        </div>
                                        <div className="vc-quest-stat-card">
                                            <span className="vc-quest-stat-label">Completed Quests</span>
                                            <div className="vc-quest-stat-val positive">
                                                <Icon name="check" size={24} /> {userStats.totalQuests.toLocaleString()}
                                            </div>
                                        </div>
                                        <div className="vc-quest-stat-card">
                                            <span className="vc-quest-stat-label">Claimed Codes</span>
                                            <div className="vc-quest-stat-val brand">
                                                <Icon name="gift" size={24} /> {analytics.promoCodeCount}
                                            </div>
                                        </div>
                                        <div className="vc-quest-stat-card">
                                            <span className="vc-quest-stat-label">Est. Time Saved</span>
                                            <div className="vc-quest-stat-val warning">
                                                <Icon name="clock" size={24} /> {analytics.totalTimeSaved}
                                            </div>
                                        </div>
                                    </div>

                                    {/* 7-Day Chart */}
                                    <div className="vc-quest-panel" style={{ padding: "16px" }}>
                                        <h4 className="vc-quest-chart-title">Weekly Orbs Activity (Last 7 Days)</h4>
                                        <div className="vc-quest-bar-chart">
                                            {analytics.days.map((d, idx) => {
                                                const heightPct = Math.max(8, Math.round((d.orbs / analytics.maxDailyOrbs) * 100));
                                                return (
                                                    <div key={idx} className="vc-quest-chart-col">
                                                        <div className="vc-quest-chart-bar-wrapper">
                                                            <div
                                                                className="vc-quest-chart-bar"
                                                                style={{ height: `${heightPct}%` }}
                                                                title={`${d.label}: ${d.orbs} Orbs (${d.quests} quests)`}
                                                            />
                                                        </div>
                                                        <span className="vc-quest-chart-label">{d.label}</span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {/* Quest Types Breakdown */}
                                    <div className="vc-quest-panel" style={{ padding: "16px" }}>
                                        <h4 className="vc-quest-chart-title">Completed Quests Breakdown</h4>
                                        <div className="vc-quest-breakdown-bar">
                                            <div className="vc-quest-cat-video" style={{ width: `${analytics.breakdown.videoPct}%` }} title={`Video: ${analytics.breakdown.videoPct}%`} />
                                            <div className="vc-quest-cat-game" style={{ width: `${analytics.breakdown.gamePct}%` }} title={`Desktop Game: ${analytics.breakdown.gamePct}%`} />
                                            <div className="vc-quest-cat-stream" style={{ width: `${analytics.breakdown.streamPct}%` }} title={`Stream: ${analytics.breakdown.streamPct}%`} />
                                            <div className="vc-quest-cat-activity" style={{ width: `${analytics.breakdown.activityPct}%` }} title={`Activity: ${analytics.breakdown.activityPct}%`} />
                                        </div>
                                        <div className="vc-quest-breakdown-legend">
                                            <span><span className="dot vc-quest-cat-video" /> Video ({analytics.breakdown.videoPct}%)</span>
                                            <span><span className="dot vc-quest-cat-game" /> Games ({analytics.breakdown.gamePct}%)</span>
                                            <span><span className="dot vc-quest-cat-stream" /> Stream ({analytics.breakdown.streamPct}%)</span>
                                            <span><span className="dot vc-quest-cat-activity" /> Activity ({analytics.breakdown.activityPct}%)</span>
                                        </div>
                                    </div>

                                    {/* History Table */}
                                    <div className="vc-quest-panel">
                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px", flexWrap: "wrap", gap: "8px" }}>
                                            <h3 className="vc-quest-panel-title" style={{ margin: 0 }}>
                                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                    <path d="M12 8v4l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />
                                                </svg>
                                                Quest History <span className="vc-quest-count">{userStats.history.length}</span>
                                            </h3>
                                            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                                                <ButtonCompat
                                                    color={ButtonCompat.Colors.PRIMARY}
                                                    look={ButtonCompat.Looks.LINK}
                                                    onClick={exportHistory}
                                                    disabled={userStats.history.length === 0}
                                                >
                                                    Export JSON
                                                </ButtonCompat>
                                                <ButtonCompat
                                                    color={ButtonCompat.Colors.RED}
                                                    look={ButtonCompat.Looks.LINK}
                                                    onClick={clearHistory}
                                                    disabled={userStats.history.length === 0}
                                                >
                                                    Clear
                                                </ButtonCompat>
                                            </div>
                                        </div>
                                        <div className="vc-quest-list" style={{ maxHeight: "250px", overflowY: "auto" }}>
                                            {userStats.history.length === 0 ? (
                                                <div className="vc-quest-empty-state">
                                                    <span>No quests claimed yet.</span>
                                                </div>
                                            ) : (
                                                userStats.history.map(h => (
                                                    <div key={h.id} className="vc-quest-list-item completed">
                                                        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                                                            <span className="vc-quest-list-item-name">{h.name}</span>
                                                            <span style={{ fontSize: "12px", color: "var(--text-muted)", display: "flex", gap: "6px", alignItems: "center" }}>
                                                                <video src={ORB_ICON_URL} autoPlay loop muted playsInline width="16" height="16" style={{ pointerEvents: "none" }} />
                                                                {h.orbs > 0 ? `+${h.orbs} Orbs` : h.rewardName}
                                                            </span>
                                                        </div>
                                                        <span className="vc-quest-list-item-type">
                                                            {new Date(h.date).toLocaleDateString()}
                                                        </span>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </div>
                                </>
                            ) : (
                                <div style={{ display: "flex", justifyContent: "center", padding: "40px" }}>
                                    Loading analytics & stats...
                                </div>
                            )}
                        </div>
                    )}

                    {/* In-Modal Settings View */}
                    {activeTab === "settings" && (
                        <SettingsView />
                    )}

                    {/* Developer Debug View */}
                    {activeTab === "debug" && (
                        <DebugView />
                    )}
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
