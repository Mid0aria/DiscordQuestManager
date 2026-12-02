/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React } from "@webpack/common";

import { calculateQuestETA, calculateTotalQueueETA, formatETA, getAllQuests, getQuestName, getQuestReward, getTaskInfo, getTaskLabel, getUnenrolledQuests } from "../../api/questApi";
import { AppState, isRunning } from "../../core/state";
import { getVpnScannerState } from "../../core/vpnScanner";
import { getAutoPauseReason, skipCurrentQuest } from "../../core/worker";
import { ButtonCompat } from "../ButtonCompat";
import { Icon } from "../icons";
import { ProgressBar } from "../ProgressBar";
import { StatusIcon } from "../StatusIcon";

const STATUS_LABELS = { running: "Running", paused: "Paused", idle: "Idle" } as const;

function formatAgo(timestamp: number): string {
    const minutes = Math.floor((Date.now() - timestamp) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    return `${Math.floor(minutes / 60)}h ago`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function getHeroText(): { title: string; subtitle: string; } {
    const { currentQuest, queue } = AppState;
    if (currentQuest) {
        const info = getTaskInfo(currentQuest);
        const reward = getQuestReward(currentQuest);
        const eta = calculateQuestETA(currentQuest);
        return {
            title: getQuestName(currentQuest),
            subtitle: [getTaskLabel(info.name), reward.name, eta > 0 ? `~${formatETA(eta)} left` : null].filter(Boolean).join(" · ")
        };
    }
    if (queue.length > 0) {
        return {
            title: `${plural(queue.length, "quest")} queued`,
            subtitle: `About ${formatETA(calculateTotalQueueETA(queue, null))} in total. Press Start to begin.`
        };
    }
    const unenrolled = getUnenrolledQuests().length;
    if (unenrolled > 0) {
        return { title: `${plural(unenrolled, "quest")} available`, subtitle: "Enroll to add them to the queue." };
    }
    if (getAllQuests().length === 0) {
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

export function HeroHeader() {
    const { currentQuest, pauseManager, queue, activeWorker, nextHeartbeatTime } = AppState;
    const now = Date.now();

    const workerStatus: keyof typeof STATUS_LABELS =
        !isRunning ? "idle"
            : pauseManager.isPaused ? "paused"
                : activeWorker ? "running"
                    : "idle";

    const currentInfo = currentQuest ? getTaskInfo(currentQuest) : null;
    const totalETA = calculateTotalQueueETA(queue, currentQuest);
    const autoPauseReason = getAutoPauseReason();
    const hero = getHeroText();
    const scan = getVpnScannerState();

    return (
        <div className="vc-quest-hero">
            <div className="vc-quest-hero-header">
                <div>
                    <div className="vc-quest-hero-badge" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <StatusIcon status={workerStatus} />
                        <span>{STATUS_LABELS[workerStatus]}</span>
                        {nextHeartbeatTime && nextHeartbeatTime > now && workerStatus === "running" && (
                            <span className="vc-quest-hero-ping">
                                (Ping in {Math.ceil((nextHeartbeatTime - now) / 1000)}s)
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
                    {pauseManager.isPaused && autoPauseReason && (
                        <p className="vc-quest-hero-notice">Waiting: {autoPauseReason}. Resumes automatically.</p>
                    )}
                    {scan.isScanning && (
                        <p className="vc-quest-hero-subtitle">
                            <Icon name="globe" size={12} /> {scan.regionTotal > 0
                                ? `VPN scan: country ${scan.regionIndex} of ${scan.regionTotal} · ${scan.currentRegion} · ${scan.regionTotal - scan.regionIndex} left`
                                : `Scan: ${scan.currentRegion ?? "starting"}…`}
                        </p>
                    )}
                </div>
                <div className="vc-quest-hero-controls">
                    {activeWorker && currentQuest && (
                        <ButtonCompat color={ButtonCompat.Colors.RED} onClick={skipCurrentQuest}>
                            <Icon name="skip" /> Skip
                        </ButtonCompat>
                    )}
                </div>
            </div>

            {currentQuest && currentInfo && (
                <div className="vc-quest-hero-progress" style={{ background: "transparent", border: "none", padding: 0 }}>
                    <ProgressBar progress={currentInfo.progress} target={currentInfo.target} />
                </div>
            )}
        </div>
    );
}
