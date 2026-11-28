/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, showToast } from "@webpack/common";

import { claimQuestReward, getAllQuests, getQuestExpiresAt, getQuestName, getQuestReward, getTaskInfo, getUnenrolledQuests } from "../../api/questApi";
import { AppState, getRemainingRateLimitSec, isCurrentlyRateLimited } from "../../core/state";
import { getVpnScannerState, resetScannerLock, scanRegionsNow } from "../../core/vpnScanner";
import { enrollAll, enrollQuest, initQueue, pauseWorker, removeFromQueue, resumeWorker, runWorker, swapQueueItems } from "../../core/worker";
import { settings } from "../../settings";
import { Quest } from "../../types";
import { ButtonCompat } from "../ButtonCompat";
import { Icon } from "../icons";
import { QuestListItem } from "../QuestListItem";
import { openRegionPickerModal } from "../RegionPickerModal";

export type QuestFilter = "all" | "video" | "activity" | "expiring" | "orbs";

const FILTERS: { id: QuestFilter; label: string; }[] = [
    { id: "all", label: "All" },
    { id: "video", label: "Video" },
    { id: "activity", label: "Games / Stream" },
    { id: "expiring", label: "Expiring" },
    { id: "orbs", label: "Orbs" }
];

const EXPIRING_SOON_MS = 48 * 60 * 60 * 1000;

function formatCountdown(sec: number): string {
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function matchesFilter(quest: Quest, search: string, filter: QuestFilter): boolean {
    const query = search.toLowerCase().trim();
    if (query && !getQuestName(quest).toLowerCase().includes(query)) return false;

    const taskName = getTaskInfo(quest).name;
    switch (filter) {
        case "video":
            return taskName?.includes("VIDEO") ?? false;
        case "activity":
            return (taskName?.includes("PLAY") || taskName?.includes("STREAM") || taskName?.includes("ACTIVITY")) ?? false;
        case "expiring": {
            const expiresAt = getQuestExpiresAt(quest);
            const remaining = expiresAt ? new Date(expiresAt).getTime() - Date.now() : 0;
            return remaining > 0 && remaining <= EXPIRING_SOON_MS;
        }
        case "orbs":
            return getQuestReward(quest).orbs > 0;
        default:
            return true;
    }
}

interface QuestsTabProps {
    searchQuery: string;
    setSearchQuery: (value: string) => void;
    filter: QuestFilter;
    setFilter: (value: QuestFilter) => void;
    /** Called after actions that change reward history (claims, scans). */
    onHistoryChanged: () => void;
}

export function QuestsTab({ searchQuery, setSearchQuery, filter, setFilter, onHistoryChanged }: QuestsTabProps) {
    const { currentQuest, pauseManager, queue, activeWorker } = AppState;
    const { isScanning: vpnScanning, currentRegion: vpnScanRegion } = getVpnScannerState();
    const rateLimited = isCurrentlyRateLimited();

    const allQuests = getAllQuests();
    const unclaimedQuests = allQuests.filter(q => q.userStatus?.completedAt && !q.userStatus?.claimedAt);
    const unenrolledQuests = getUnenrolledQuests();

    const applyFilter = (q: Quest) => matchesFilter(q, searchQuery, filter);
    const filteredUnenrolled = unenrolledQuests.filter(applyFilter);
    const filteredQueue = queue.filter(applyFilter);
    const filteredUnclaimed = unclaimedQuests.filter(applyFilter);

    const handleVpnScan = async () => {
        if (vpnScanning) {
            resetScannerLock();
            showToast({ text: "Scan reset / cancelled", variant: "default" });
            return;
        }
        await scanRegionsNow({ manual: true });
        onHistoryChanged();
    };

    const renderEnrollButton = (primary: boolean) => (
        <ButtonCompat
            color={primary && !rateLimited ? ButtonCompat.Colors.BRAND : ButtonCompat.Colors.PRIMARY}
            onClick={() => enrollAll()}
            className={primary ? "vc-quest-btn-glow" : undefined}
            disabled={unenrolledQuests.length === 0 || rateLimited}
            title={rateLimited ? "Discord enrollment rate limit is active." : undefined}
        >
            <Icon name="plus" size={18} />
            {rateLimited ? `Rate limited · ${formatCountdown(getRemainingRateLimitSec())}` : `Enroll all (${unenrolledQuests.length})`}
        </ButtonCompat>
    );

    // One primary action at a time: control the running worker, otherwise start the queue, otherwise enroll.
    const renderPrimaryAction = () => {
        if (activeWorker) {
            return pauseManager.isPaused
                ? <ButtonCompat color={ButtonCompat.Colors.GREEN} onClick={resumeWorker}><Icon name="play" /> Resume</ButtonCompat>
                : <ButtonCompat color={ButtonCompat.Colors.PRIMARY} onClick={pauseWorker}><Icon name="pause" /> Pause</ButtonCompat>;
        }
        if (queue.length > 0) {
            return (
                <ButtonCompat color={ButtonCompat.Colors.BRAND} className="vc-quest-btn-glow" onClick={() => runWorker()}>
                    <Icon name="play" size={18} /> Start ({queue.length})
                </ButtonCompat>
            );
        }
        if (unenrolledQuests.length > 0) return renderEnrollButton(true);
        return null;
    };
    const showSecondaryEnroll = (activeWorker || queue.length > 0) && unenrolledQuests.length > 0;

    return (
        <>
            <div className="vc-quest-action-bar">
                {renderPrimaryAction()}
                {showSecondaryEnroll && renderEnrollButton(false)}
                <ButtonCompat color={ButtonCompat.Colors.PRIMARY} look={ButtonCompat.Looks.LINK} onClick={() => initQueue()}>
                    <Icon name="refresh" size={18} /> Refresh
                </ButtonCompat>
                <ButtonCompat
                    color={vpnScanning ? ButtonCompat.Colors.RED : ButtonCompat.Colors.PRIMARY}
                    look={ButtonCompat.Looks.LINK}
                    onClick={handleVpnScan}
                    title={vpnScanning
                        ? (vpnScanRegion ? `Scanning '${vpnScanRegion}' (Click to cancel/reset)` : "Scanning... (Click to cancel/reset)")
                        : (settings.store.enableVpnScanner ? "Scan local connection and configured ExpressVPN regions for quests" : "Scan Discord for newly available quests")}
                >
                    <Icon name="globe" size={18} />
                    <span className="vc-quest-truncate" style={{ maxWidth: "140px" }}>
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

            <div className="vc-quest-filter-toolbar">
                <div className="vc-quest-search-box">
                    <Icon name="search" />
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
                    {FILTERS.map(f => (
                        <button
                            key={f.id}
                            className={`vc-quest-chip ${filter === f.id ? "active" : ""}`}
                            onClick={() => setFilter(f.id)}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="vc-quest-grid" style={{ gridTemplateColumns: "1fr" }}>
                <div className="vc-quest-panel">
                    <h3 className="vc-quest-panel-title">
                        <Icon name="plus" size={18} />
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
                                    action={{ label: "Enroll", busyLabel: "Enrolling…", primary: true, onClick: () => enrollQuest(q) }}
                                />
                            ))
                        )}
                    </div>
                </div>

                <div className="vc-quest-panel">
                    <h3 className="vc-quest-panel-title">
                        <Icon name="clock" size={18} />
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
                                    onRemove={() => removeFromQueue(q.id)}
                                    onMoveUp={() => swapQueueItems(q.id, filteredQueue[i - 1].id)}
                                    onMoveDown={() => swapQueueItems(q.id, filteredQueue[i + 1].id)}
                                    canMoveUp={i > 0}
                                    canMoveDown={i < filteredQueue.length - 1}
                                />
                            ))
                        )}
                    </div>
                </div>

                <div className="vc-quest-panel">
                    <h3 className="vc-quest-panel-title">
                        <Icon name="gift" size={18} />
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
                                        onClick: () => claimQuestReward(q).then(onHistoryChanged)
                                    }}
                                />
                            ))
                        )}
                    </div>
                </div>
            </div>
        </>
    );
}
