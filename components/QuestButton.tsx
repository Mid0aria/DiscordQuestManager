/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, Tooltip, useEffect, useState } from "@webpack/common";

import { getQuestName } from "../api/questApi";
import { AppState } from "../core/state";
import { getAutoPauseReason, getLastFailure } from "../core/worker";
import { openQuestManagerModal } from "./QuestModal";

export function QuestIcon({ size = 20 }: { size?: number; }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 1000 1000"
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            xmlnsXlink="http://www.w3.org/1999/xlink"
            aria-hidden="true"
            role="img"
        >
            <g>
                <g transform="translate(0.000000,511.000000) scale(0.100000,-0.100000)">
                    <path fill="currentColor" d="M4881.4,4998.7c-170-55.4-298.5-164.1-377.6-318.3c-85-166.1-51.4-413.2,75.1-557.6c27.7-31.6,25.7-41.5-31.6-104.8c-33.6-39.5-85-116.6-116.7-174l-53.4-102.8l-5.9-943.1l-5.9-945.1l-725.6,2h-725.6l-59.3,81.1c-219.5,300.5-529.9,306.5-763.2,13.8c-158.2-195.7-110.7-446.8,122.6-632.7c201.7-162.1,462.6-106.8,640.6,136.4l59.3,81.1h648.5l646.5,2V690.6v-846.2l-142.4-45.5c-209.6-65.2-514-217.5-727.6-359.8c-219.5-146.3-551.6-460.7-707.8-670.2c-61.3-81.1-533.8-844.2-1049.8-1696.4L642.5-4473.7H448.7H254.9v-158.2V-4790H5000h4745.1v158.2v158.2h-193.8h-193.8l-939.1,1546.1c-516,848.2-986.6,1613.3-1049.9,1694.4c-154.2,207.6-486.3,523.9-707.8,672.2c-213.5,142.4-518,294.6-725.6,359.8l-144.3,45.5v846.2v846.2l648.5-2h646.5l59.3-81.1c219.5-300.5,529.9-306.4,763.1-13.8c158.2,195.7,110.7,446.8-122.6,632.7c-201.7,162.1-462.7,106.8-640.6-136.4l-59.3-81.1h-725.6l-725.6-2l-5.9,945.1l-5.9,943.1l-53.4,102.8c-31.6,57.3-83,134.4-116.6,174c-57.3,63.3-59.3,73.2-31.6,104.8c130.5,150.3,160.1,391.5,69.2,567.4c-61.3,118.6-152.2,207.6-270.9,266.9C5124.6,5004.6,4960.5,5024.4,4881.4,4998.7z M5170,4632.9c59.3-59.3,67.2-79.1,67.2-170c0-90.9-7.9-110.7-67.2-170c-59.3-59.3-79.1-67.2-170-67.2c-91,0-110.7,7.9-170,67.2s-67.2,79.1-67.2,170c0,91,7.9,110.7,67.2,170c59.3,59.3,79.1,67.2,170,67.2C5090.9,4700.1,5110.7,4692.2,5170,4632.9z M5193.7,3857.9c122.6-91,122.6-85,122.6-1089.4v-915.4H5000h-318.3l5.9,937.2c5.9,913.4,7.9,939.1,47.4,994.5c21.7,29.7,71.2,71.2,108.7,90.9C4932.8,3923.1,5116.7,3913.2,5193.7,3857.9z M2587.9,1813.5c25.7-25.7,39.5-65.2,39.5-118.6c0-104.8-53.4-158.2-158.2-158.2c-104.8,0-158.2,53.4-158.2,158.2c0,104.8,53.4,158.2,158.2,158.2C2522.7,1853.1,2562.2,1839.2,2587.9,1813.5z M7649.3,1813.5c25.7-25.7,39.6-65.2,39.6-118.6c0-53.4-13.8-92.9-39.6-118.6c-25.7-25.7-65.2-39.5-118.6-39.5c-53.4,0-92.9,13.8-118.6,39.5c-25.7,25.7-39.6,65.2-39.6,118.6c0,53.4,13.8,92.9,39.6,118.6c25.7,25.7,65.2,39.5,118.6,39.5C7584.1,1853.1,7623.6,1839.2,7649.3,1813.5z M5474.5,429.6V-677.6h-158.2h-158.1v790.8v790.8H5000h-158.2V113.2v-790.8h-158.2h-158.2V429.6v1107.2H5000h474.5V429.6z M4209.2-578.8v-98.9H4051h-158.2v-158.2v-158.2H5000h1107.2v158.2v158.2H5949h-158.2v98.9v98.9l144.3-51.4c423.1-154.2,850.2-462.6,1142.8-832.4c57.3-69.2,508.1-796.8,1004.4-1613.3l903.5-1486.8l-1992.9-5.9c-1095.3-2-2890.5-2-3985.8,0l-1992.9,5.9L1890-3020.5c482.4,794.8,913.4,1496.7,958.9,1561.9c197.7,282.7,555.6,599.1,875.9,773c104.8,57.3,436.9,199.7,480.4,205.6C4207.2-479.9,4209.2-523.4,4209.2-578.8z" />
                    <path fill="currentColor" d="M4768.7-1175.8c-108.7-53.4-98.9-225.4,15.8-272.8c176-73.2,298.5,195.7,124.6,274.8C4849.7-1148.1,4826-1148.1,4768.7-1175.8z" />
                    <path fill="currentColor" d="M5713.7-1336c-106.8-53.4-94.9-225.4,19.8-270.9c176-73.2,298.6,195.7,124.6,274.8C5796.8-1304.4,5773-1304.4,5713.7-1336z" />
                    <path fill="currentColor" d="M3345.2-1492.2c-106.8-51.4-102.8-215.5,5.9-266.9c130.5-63.3,261,59.3,205.6,193.8C3521.1-1480.3,3434.1-1448.7,3345.2-1492.2z" />
                    <path fill="currentColor" d="M4132.1-2443.2c-106.8-53.4-94.9-225.4,19.8-270.9c176-73.2,298.5,195.7,124.6,274.8C4215.1-2411.5,4191.4-2411.5,4132.1-2443.2z" />
                    <path fill="currentColor" d="M7299.4-2599.4c-108.7-53.4-98.8-225.4,15.8-272.8c176-73.2,298.6,195.7,124.6,274.8C7380.4-2571.7,7356.7-2571.7,7299.4-2599.4z" />
                    <path fill="currentColor" d="M2554.3-3073.9c-106.8-51.4-102.8-215.5,5.9-266.9c130.5-63.3,261,59.3,205.6,193.8C2730.3-3062,2643.3-3030.4,2554.3-3073.9z" />
                    <path fill="currentColor" d="M4926.8-3073.9c-106.8-51.4-102.8-215.5,5.9-266.9c130.5-63.3,261,59.3,205.6,193.8C5102.8-3062,5015.8-3030.4,4926.8-3073.9z" />
                    <path fill="currentColor" d="M3815.7-3550.3c-106.8-53.4-94.9-225.4,19.8-270.9c176-73.2,298.5,195.7,124.6,274.8C3898.7-3518.7,3875-3518.7,3815.7-3550.3z" />
                    <path fill="currentColor" d="M7615.7-3548.4c-106.8-51.4-102.8-215.5,5.9-266.9c130.5-63.3,261,59.3,205.6,193.8C7791.7-3536.5,7704.7-3504.9,7615.7-3548.4z" />
                    <path fill="currentColor" d="M1605.3-4022.9c-106.8-51.4-102.8-215.5,5.9-266.9c130.5-63.3,261,59.3,205.6,193.8C1781.3-4011,1694.3-3979.4,1605.3-4022.9z" />
                    <path fill="currentColor" d="M6504.6-4024.9c-106.8-53.4-94.9-225.4,19.8-270.9c176-73.2,298.6,195.7,124.6,274.8C6587.6-3993.2,6563.9-3993.2,6504.6-4024.9z" />
                </g>
            </g>
        </svg>
    );
}

type BadgeState = "running" | "paused" | "error";

function getBadge(): { state: BadgeState | null; tooltip: string; } {
    const failure = getLastFailure();
    if (failure) return { state: "error", tooltip: `Quest Manager (Failed: ${failure.questName} · ${failure.message})` };
    if (!AppState.activeWorker) return { state: null, tooltip: "Quest Manager" };

    const questName = AppState.currentQuest ? getQuestName(AppState.currentQuest) : null;
    if (AppState.pauseManager.isPaused) {
        const reason = getAutoPauseReason();
        return { state: "paused", tooltip: `Quest Manager (Paused${reason ? `: ${reason}` : ""})` };
    }
    return { state: "running", tooltip: questName ? `Quest Manager (Active: ${questName})` : "Quest Manager (Running)" };
}

export function QuestHeaderButton() {
    const handleClick = () => openQuestManagerModal();

    const [badge, setBadge] = useState(getBadge);

    useEffect(() => {
        const timer = setInterval(() => {
            const next = getBadge();
            setBadge(prev => prev.state === next.state && prev.tooltip === next.tooltip ? prev : next);
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    const tooltipText = badge.tooltip;

    return (
        <Tooltip text={tooltipText}>
            {(tooltipProps: any) => (
                <div
                    {...tooltipProps}
                    role="button"
                    tabIndex={0}
                    className="vc-quest-header-btn"
                    onClick={handleClick}
                    onKeyDown={(e: React.KeyboardEvent) => {
                        if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleClick();
                        }
                    }}
                    aria-label={tooltipText}
                >
                    <QuestIcon size={20} />
                    {badge.state && <span className={`vc-quest-header-btn-badge ${badge.state}`} />}
                </div>
            )}
        </Tooltip>
    );
}

