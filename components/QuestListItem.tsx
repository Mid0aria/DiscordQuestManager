/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, useState } from "@webpack/common";

import { calculateQuestETA, formatETA, getManualTaskInfo, getQuestExpiresAt, getQuestName, getQuestReward, getTaskInfo, getTaskLabel } from "../api/questApi";
import { ORB_ICON_URL, Quest } from "../types";

const URGENT_EXPIRY_MS = 24 * 60 * 60 * 1000;

export interface QuestListItemAction {
    label: string;
    busyLabel?: string;
    onClick: () => Promise<unknown> | void;
    primary?: boolean;
}

interface QuestListItemProps {
    quest: Quest;
    isActive: boolean;
    action?: QuestListItemAction;
    onRemove?: () => void;
    onMoveUp?: () => void;
    onMoveDown?: () => void;
    canMoveUp?: boolean;
    canMoveDown?: boolean;
}

function formatTimeLeft(ms: number): string {
    const hours = Math.floor(ms / (60 * 60 * 1000));
    if (hours >= 48) return `${Math.floor(hours / 24)}d left`;
    if (hours >= 1) return `${hours}h left`;
    return `${Math.max(1, Math.floor(ms / 60000))}m left`;
}

export function QuestListItem({ quest, isActive, action, onRemove, onMoveUp, onMoveDown, canMoveUp, canMoveDown }: QuestListItemProps) {
    const [busy, setBusy] = useState(false);
    const manual = getManualTaskInfo(quest);
    const info = manual ?? getTaskInfo(quest);
    const taskLabel = manual ? "Manual · play in Discord" : getTaskLabel(getTaskInfo(quest).name);
    const reward = getQuestReward(quest);
    const etaSec = manual ? 0 : calculateQuestETA(quest);
    const showControls = onRemove || onMoveUp || onMoveDown;

    const expiresAt = new Date(getQuestExpiresAt(quest)).getTime();
    const timeLeft = isNaN(expiresAt) ? null : expiresAt - Date.now();
    const pct = info.target > 0 ? Math.min(100, Math.round((info.progress / info.target) * 100)) : 0;

    const runAction = async () => {
        if (!action || busy) return;
        setBusy(true);
        try {
            await action.onClick();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={`vc-quest-list-item ${isActive ? "active" : ""}`}>
            <div className="vc-quest-list-item-main">
                <span className="vc-quest-list-item-name vc-quest-truncate">{getQuestName(quest)}</span>
                <div className="vc-quest-list-item-meta">
                    <span className="vc-quest-list-item-type" title={manual?.title}>{taskLabel}</span>
                    <span className="vc-quest-list-item-reward">
                        <video src={ORB_ICON_URL} autoPlay loop muted playsInline width="14" height="14" style={{ pointerEvents: "none" }} />
                        {reward.orbs > 0 ? `${reward.orbs} Orbs` : reward.name}
                    </span>
                    {etaSec > 0 && <span>~{formatETA(etaSec)}</span>}
                    {timeLeft != null && timeLeft > 0 && (
                        <span className={`vc-quest-expiry-tag ${timeLeft <= URGENT_EXPIRY_MS ? "urgent" : ""}`}>
                            {formatTimeLeft(timeLeft)}
                        </span>
                    )}
                </div>
                {pct > 0 && pct < 100 && (
                    <div className="vc-quest-row-progress" title={`${pct}%`}>
                        <div style={{ width: `${pct}%` }} />
                    </div>
                )}
            </div>
            <div className="vc-quest-list-item-side">
                {action && (
                    <button
                        className={`vc-quest-row-action ${action.primary ? "primary" : ""}`}
                        disabled={busy}
                        onClick={runAction}
                    >
                        {busy ? (action.busyLabel ?? "…") : action.label}
                    </button>
                )}
                {showControls && (
                    <div className="vc-quest-item-controls">
                        {onMoveUp && (
                            <button
                                className="vc-quest-item-control-btn"
                                disabled={!canMoveUp}
                                title="Move up"
                                onClick={onMoveUp}
                            >▲</button>
                        )}
                        {onMoveDown && (
                            <button
                                className="vc-quest-item-control-btn"
                                disabled={!canMoveDown}
                                title="Move down"
                                onClick={onMoveDown}
                            >▼</button>
                        )}
                        {onRemove && (
                            <button
                                className="vc-quest-item-control-btn vc-quest-item-remove"
                                title="Remove from queue"
                                onClick={onRemove}
                            >✕</button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
