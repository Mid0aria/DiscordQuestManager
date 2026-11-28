/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Alerts, React, showToast } from "@webpack/common";

import { formatETA } from "../../api/questApi";
import { clearUserHistory, importHistoryEntries, QuestHistoryEntry, UserStats } from "../../core/db";
import { ORB_ICON_URL } from "../../types";
import { parseExportedStats } from "../../utils/historyImport";
import { ButtonCompat } from "../ButtonCompat";
import { Icon } from "../icons";

// Rough per-type durations used for the "time saved" estimate.
const VIDEO_SECONDS = 600;
const GAME_SECONDS = 900;

export type Analytics = NonNullable<ReturnType<typeof computeAnalytics>>;

// History stores the Nitro-boosted orb amount; the reward name ("700 Orbs") still holds the base amount.
function getNitroBonus(entry: QuestHistoryEntry): number {
    const base = Number(entry.rewardName.match(/([\d.,]+)\s*orbs?/i)?.[1]?.replace(/[.,]/g, ""));
    return base > 0 && entry.orbs > base ? entry.orbs - base : 0;
}

export function computeAnalytics(userStats: UserStats | null) {
    if (!userStats?.history) return null;

    const daysMap: Record<string, { label: string; orbs: number; quests: number; }> = {};
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        daysMap[d.toISOString().slice(0, 10)] = { label: d.toLocaleDateString(undefined, { weekday: "short" }), orbs: 0, quests: 0 };
    }

    let totalTimeSavedSec = 0;
    let videoCount = 0;
    let gameCount = 0;
    let streamCount = 0;
    let activityCount = 0;
    let promoCodeCount = 0;
    let nitroBonusOrbs = 0;

    for (const h of userStats.history) {
        if (h.code) promoCodeCount++;
        nitroBonusOrbs += getNitroBonus(h);
        const day = daysMap[h.date.slice(0, 10)];
        if (day) {
            day.orbs += h.orbs || 0;
            day.quests += 1;
        }

        const t = (h.taskType || "").toUpperCase();
        if (t.includes("VIDEO")) {
            videoCount++;
            totalTimeSavedSec += VIDEO_SECONDS;
        } else if (t.includes("PLAY_ON_DESKTOP") || t.includes("GAME")) {
            gameCount++;
            totalTimeSavedSec += GAME_SECONDS;
        } else if (t.includes("STREAM")) {
            streamCount++;
            totalTimeSavedSec += GAME_SECONDS;
        } else {
            activityCount++;
            totalTimeSavedSec += VIDEO_SECONDS;
        }
    }

    const totalCategoryQuests = Math.max(1, videoCount + gameCount + streamCount + activityCount);
    const pct = (n: number) => Math.round((n / totalCategoryQuests) * 100);

    return {
        days: Object.values(daysMap),
        maxDailyOrbs: Math.max(1, ...Object.values(daysMap).map(d => d.orbs)),
        promoCodeCount,
        nitroBonusOrbs,
        totalTimeSaved: formatETA(totalTimeSavedSec),
        breakdown: {
            videoPct: pct(videoCount),
            gamePct: pct(gameCount),
            streamPct: pct(streamCount),
            activityPct: pct(activityCount)
        }
    };
}

interface StatsTabProps {
    userStats: UserStats | null;
    analytics: Analytics | null;
    reloadStats: () => Promise<void>;
}

export function StatsTab({ userStats, analytics, reloadStats }: StatsTabProps) {
    if (!userStats || !analytics) {
        return (
            <div className="vc-quest-grid" style={{ gridTemplateColumns: "1fr", padding: "4px 2px 16px 2px" }}>
                <div style={{ display: "flex", justifyContent: "center", padding: "40px" }}>
                    Loading analytics & stats...
                </div>
            </div>
        );
    }

    const exportHistory = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(userStats, null, 2)], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `quest-manager-history-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const runImport = async (entries: unknown[]) => {
        const { added, updated, skipped } = await importHistoryEntries(entries);
        await reloadStats();
        showToast({
            text: `Imported ${added} new, updated ${updated}${skipped ? `, skipped ${skipped} invalid` : ""} entries.`,
            variant: added + updated > 0 ? "success" : "default"
        });
    };

    const importHistory = () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "application/json,.json";
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;

            let parsed: ReturnType<typeof parseExportedStats> = null;
            try {
                parsed = parseExportedStats(JSON.parse(await file.text()));
            } catch { }
            if (!parsed) {
                showToast({ text: "This file is not a QuestManager history export.", variant: "critical" });
                return;
            }

            const { userId, entries } = parsed;
            if (userId && userId !== userStats.userId) {
                Alerts.show({
                    title: "Different account",
                    body: "This history file belongs to another Discord account. Import it into the current account anyway?",
                    confirmText: "Import",
                    cancelText: "Cancel",
                    onConfirm: () => runImport(entries)
                });
                return;
            }
            await runImport(entries);
        };
        input.click();
    };

    const clearHistory = async () => {
        if (!confirm("Are you sure you want to clear quest history? This action cannot be undone.")) return;
        await clearUserHistory();
        await reloadStats();
    };

    const { breakdown } = analytics;

    return (
        <div className="vc-quest-grid" style={{ gridTemplateColumns: "1fr", padding: "4px 2px 16px 2px" }}>
            <div className="vc-quest-stats-grid">
                <div className="vc-quest-stat-card">
                    <span className="vc-quest-stat-label">Total Earned Orbs</span>
                    <div className="vc-quest-stat-val">
                        <video src={ORB_ICON_URL} autoPlay loop muted playsInline width="30" height="30" style={{ pointerEvents: "none" }} />
                        {userStats.totalOrbs.toLocaleString()}
                    </div>
                    {analytics.nitroBonusOrbs > 0 && (
                        <span className="vc-quest-stat-sub">incl. {analytics.nitroBonusOrbs.toLocaleString()} Nitro bonus</span>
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

            <div className="vc-quest-panel" style={{ padding: "16px" }}>
                <h4 className="vc-quest-chart-title">Weekly Orbs Activity (Last 7 Days)</h4>
                <div className="vc-quest-bar-chart">
                    {analytics.days.map((d, idx) => (
                        <div key={idx} className="vc-quest-chart-col">
                            <div className="vc-quest-chart-bar-wrapper">
                                <div
                                    className="vc-quest-chart-bar"
                                    style={{ height: `${Math.max(8, Math.round((d.orbs / analytics.maxDailyOrbs) * 100))}%` }}
                                    title={`${d.label}: ${d.orbs} Orbs (${d.quests} quests)`}
                                />
                            </div>
                            <span className="vc-quest-chart-label">{d.label}</span>
                        </div>
                    ))}
                </div>
            </div>

            <div className="vc-quest-panel" style={{ padding: "16px" }}>
                <h4 className="vc-quest-chart-title">Completed Quests Breakdown</h4>
                <div className="vc-quest-breakdown-bar">
                    <div className="vc-quest-cat-video" style={{ width: `${breakdown.videoPct}%` }} title={`Video: ${breakdown.videoPct}%`} />
                    <div className="vc-quest-cat-game" style={{ width: `${breakdown.gamePct}%` }} title={`Desktop Game: ${breakdown.gamePct}%`} />
                    <div className="vc-quest-cat-stream" style={{ width: `${breakdown.streamPct}%` }} title={`Stream: ${breakdown.streamPct}%`} />
                    <div className="vc-quest-cat-activity" style={{ width: `${breakdown.activityPct}%` }} title={`Activity: ${breakdown.activityPct}%`} />
                </div>
                <div className="vc-quest-breakdown-legend">
                    <span><span className="dot vc-quest-cat-video" /> Video ({breakdown.videoPct}%)</span>
                    <span><span className="dot vc-quest-cat-game" /> Games ({breakdown.gamePct}%)</span>
                    <span><span className="dot vc-quest-cat-stream" /> Stream ({breakdown.streamPct}%)</span>
                    <span><span className="dot vc-quest-cat-activity" /> Activity ({breakdown.activityPct}%)</span>
                </div>
            </div>

            <div className="vc-quest-panel">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px", flexWrap: "wrap", gap: "8px" }}>
                    <h3 className="vc-quest-panel-title" style={{ margin: 0 }}>
                        <Icon name="clock" size={18} />
                        Quest History <span className="vc-quest-count">{userStats.history.length}</span>
                    </h3>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <ButtonCompat color={ButtonCompat.Colors.PRIMARY} look={ButtonCompat.Looks.LINK} onClick={importHistory}>
                            Import JSON
                        </ButtonCompat>
                        <ButtonCompat color={ButtonCompat.Colors.PRIMARY} look={ButtonCompat.Looks.LINK} onClick={exportHistory} disabled={userStats.history.length === 0}>
                            Export JSON
                        </ButtonCompat>
                        <ButtonCompat color={ButtonCompat.Colors.RED} look={ButtonCompat.Looks.LINK} onClick={clearHistory} disabled={userStats.history.length === 0}>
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
                                <span className="vc-quest-list-item-type">{new Date(h.date).toLocaleDateString()}</span>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}
