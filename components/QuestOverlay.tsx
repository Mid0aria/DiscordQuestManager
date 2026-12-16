/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import ErrorBoundary from "@components/ErrorBoundary";
import { createRoot, React, useEffect, useRef, useState } from "@webpack/common";

import { calculateTotalQueueETA, formatETA, getQuestName, getTaskInfo } from "../api/questApi";
import { AppState, isRunning } from "../core/state";
import { QuestsStore } from "../core/stores";
import { useQuestState } from "../core/useQuestState";
import { getAutoPauseReason, pauseWorker, resumeWorker, runWorker, skipCurrentQuest } from "../core/worker";
import { settings } from "../settings";
import { Quest } from "../types";
import { Icon } from "./icons";
import { ProgressBar } from "./ProgressBar";
import { openQuestManagerModal } from "./QuestModal";
import { StatusIcon } from "./StatusIcon";

// Discord's renderer does not expose `window.localStorage`, so overlay position
// is persisted through Vencord's IndexedDB-backed DataStore instead.
const POSITION_STORAGE_KEY = "QuestManager_overlayPosition";

interface OverlayPosition { x: number; y: number; }

const SNAP_THRESHOLD = 24;

function clampPosition(pos: OverlayPosition, el: HTMLElement): OverlayPosition {
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(0, window.innerWidth - rect.width);
    const maxY = Math.max(0, window.innerHeight - rect.height);
    return {
        x: Math.min(Math.max(0, pos.x), maxX),
        y: Math.min(Math.max(0, pos.y), maxY)
    };
}

/** Snaps a clamped position to the nearest screen edge once it's within SNAP_THRESHOLD of it. */
function snapToEdges(pos: OverlayPosition, el: HTMLElement): OverlayPosition {
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(0, window.innerWidth - rect.width);
    const maxY = Math.max(0, window.innerHeight - rect.height);

    let { x, y } = pos;
    if (x <= SNAP_THRESHOLD) x = 0;
    else if (maxX - x <= SNAP_THRESHOLD) x = maxX;

    if (y <= SNAP_THRESHOLD) y = 0;
    else if (maxY - y <= SNAP_THRESHOLD) y = maxY;

    return { x, y };
}

function ProgressRing({ pct }: { pct: number; }) {
    const radius = 7;
    const circumference = 2 * Math.PI * radius;
    return (
        <svg className="vc-quest-pill-ring" width="18" height="18" viewBox="0 0 18 18" aria-label={`${pct}%`}>
            <circle cx="9" cy="9" r={radius} className="vc-quest-pill-ring-track" />
            <circle
                cx="9"
                cy="9"
                r={radius}
                className="vc-quest-pill-ring-fill"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - pct / 100)}
            />
        </svg>
    );
}

function GripIcon() {
    return (
        <svg className="vc-quest-overlay-grip" width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
            <circle cx="2" cy="2" r="1.4" />
            <circle cx="8" cy="2" r="1.4" />
            <circle cx="2" cy="7" r="1.4" />
            <circle cx="8" cy="7" r="1.4" />
            <circle cx="2" cy="12" r="1.4" />
            <circle cx="8" cy="12" r="1.4" />
        </svg>
    );
}

export function QuestOverlay() {
    useQuestState();
    // Settings don't emit plugin state events, so subscribe to the ones that change how the overlay renders.
    settings.use(["showOverlay", "overlayStyle", "overlayOpacity", "overlayAutoHide"]);
    const now = Date.now();
    const [minimized, setMinimized] = useState(false);
    const [position, setPosition] = useState<OverlayPosition | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const draggingRef = useRef(false);
    const draggedRef = useRef(false);
    const dragOffsetRef = useRef({ x: 0, y: 0 });

    useEffect(() => {
        DataStore.get<OverlayPosition>(POSITION_STORAGE_KEY)
            .then(saved => {
                if (saved && rootRef.current) setPosition(clampPosition(saved, rootRef.current));
                else if (saved) setPosition(saved);
            })
            .catch(() => { /* storage unavailable, fall back to the default corner */ });
    }, []);

    useEffect(() => {
        const onMouseMove = (e: MouseEvent) => {
            if (!draggingRef.current || !rootRef.current) return;
            draggedRef.current = true;
            const next ={ x: e.clientX - dragOffsetRef.current.x, y: e.clientY - dragOffsetRef.current.y };
            setPosition(clampPosition(next, rootRef.current));
        };
        const onMouseUp = () => {
            if (!draggingRef.current) return;
            draggingRef.current = false;
            // Reset after the click event of this same gesture has been dispatched.
            setTimeout(() => { draggedRef.current = false; }, 0);
            setIsDragging(false);
            setPosition(pos => {
                if (!pos || !rootRef.current) return pos;
                const snapped = snapToEdges(pos, rootRef.current);
                DataStore.set(POSITION_STORAGE_KEY, snapped).catch(() => { /* ignore persist failures */ });
                return snapped;
            });
        };
        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", onMouseUp);
        return () => {
            window.removeEventListener("mousemove", onMouseMove);
            window.removeEventListener("mouseup", onMouseUp);
        };
    }, []);

    if (!settings.store.showOverlay) return null;

    const { currentQuest, pauseManager, activeWorker, queue } = AppState;
    if (!currentQuest && queue.length === 0) return null;
    if (settings.store.overlayAutoHide && (!currentQuest || !activeWorker)) return null;

    const currentInfo = currentQuest
        ? getTaskInfo((QuestsStore?.quests?.get(currentQuest.id) as Quest) ?? currentQuest)
        : null;

    const workerStatus: "running" | "paused" | "idle" =
        !isRunning ? "idle"
            : pauseManager.isPaused ? "paused"
                : activeWorker ? "running"
                    : "idle";

    const totalETA = calculateTotalQueueETA(queue, currentQuest);
    const isPill = settings.store.overlayStyle === "pill";
    const baseOpacity = Math.max(0.2, Math.min(1, (settings.store.overlayOpacity ?? 85) / 100));

    const onHeaderMouseDown = (e: React.MouseEvent) => {
        if ((e.target as HTMLElement).closest("button") || !rootRef.current) return;
        const rect = rootRef.current.getBoundingClientRect();
        dragOffsetRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        draggingRef.current = true;
        draggedRef.current = false;
        setIsDragging(true);
        e.preventDefault();
    };

    // A drag ends with a click event too, so only open the dashboard when the widget didn't move.
    const onWidgetClick = (e: React.MouseEvent) => {
        if (draggedRef.current || (e.target as HTMLElement).closest("button")) return;
        openQuestManagerModal();
    };

    const autoPauseReason = getAutoPauseReason();
    const tooltip = pauseManager.isPaused && autoPauseReason
        ? `Paused: ${autoPauseReason}`
        : currentQuest ? `${getQuestName(currentQuest)} · click to open` : "Click to open Quest Manager";

    const resetPosition = () => {
        setPosition(null);
        DataStore.del(POSITION_STORAGE_KEY).catch(() => { /* ignore persist failures */ });
    };

    const positionStyle: React.CSSProperties = {
        opacity: isDragging ? 1 : baseOpacity,
        transition: isDragging ? "none" : "opacity 0.2s ease",
        ...(position ? { position: "fixed", left: position.x, top: position.y, right: "auto", bottom: "auto" } : {})
    };

    if (isPill) {
        const pct = currentInfo && currentInfo.target > 0
            ? Math.min(100, Math.round((currentInfo.progress / currentInfo.target) * 100))
            : 0;

        return (
            <div
                className={`vc-quest-overlay vc-quest-overlay-pill${isDragging ? " vc-quest-overlay-dragging" : ""}`}
                ref={rootRef}
                style={positionStyle}
                onMouseDown={onHeaderMouseDown}
                onClick={onWidgetClick}
                title={tooltip}
            >
                <GripIcon />
                {currentQuest ? <ProgressRing pct={pct} /> : <StatusIcon status={workerStatus} />}
                <span className="vc-quest-pill-title">
                    {currentQuest ? getQuestName(currentQuest) : "Idle"}
                </span>
                {totalETA > 0 && (
                    <span className="vc-quest-pill-eta">~{formatETA(totalETA)}</span>
                )}
                <div className="vc-quest-pill-actions">
                    {activeWorker && !pauseManager.isPaused && (
                        <button className="vc-quest-pill-btn" onClick={pauseWorker} title="Pause"><Icon name="pause" size={12} /></button>
                    )}
                    {activeWorker && pauseManager.isPaused && (
                        <button className="vc-quest-pill-btn green" onClick={resumeWorker} title="Resume"><Icon name="play" size={12} /></button>
                    )}
                    {!activeWorker && isRunning && queue.length > 0 && (
                        <button className="vc-quest-pill-btn brand" onClick={() => runWorker()} title="Start"><Icon name="play" size={12} /></button>
                    )}
                    {activeWorker && currentQuest && (
                        <button className="vc-quest-pill-btn" onClick={() => skipCurrentQuest()} title="Skip"><Icon name="skip" size={12} /></button>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div
            className={`vc-quest-overlay${isDragging ? " vc-quest-overlay-dragging" : ""}`}
            ref={rootRef}
            style={positionStyle}
        >
            <div className="vc-quest-overlay-header" onMouseDown={onHeaderMouseDown}>
                <div className="vc-quest-overlay-title">
                    <GripIcon />
                    <StatusIcon status={workerStatus} />
                    Quest Manager
                    {AppState.nextHeartbeatTime && AppState.nextHeartbeatTime > now && workerStatus === "running" && (
                        <span style={{ fontSize: "10px", opacity: 0.8, textTransform: "none", color: "var(--text-muted, #949ba4)", marginLeft: "4px" }}>
                            ({Math.ceil((AppState.nextHeartbeatTime - now) / 1000)}s)
                        </span>
                    )}
                </div>
                <div className="vc-quest-overlay-header-btns">
                    {totalETA > 0 && (
                        <span className="vc-quest-overlay-eta" title="Total Queue ETA">
                            <Icon name="clock" size={11} /> ~{formatETA(totalETA)}
                        </span>
                    )}
                    {position && (
                        <button
                            className="vc-quest-overlay-header-btn"
                            onClick={resetPosition}
                            title="Reset position"
                        >
                            <Icon name="refresh" size={12} />
                        </button>
                    )}
                    <button
                        className="vc-quest-overlay-header-btn"
                        onClick={() => setMinimized(m => !m)}
                        title={minimized ? "Expand" : "Minimize"}
                    >
                        <Icon name={minimized ? "plus" : "minus"} size={12} />
                    </button>
                </div>
            </div>

            {!minimized && (
                <>
                    {pauseManager.isPaused && autoPauseReason && (
                        <div className="vc-quest-overlay-notice">Paused: {autoPauseReason}</div>
                    )}
                    {currentQuest && currentInfo ? (
                        <div className="vc-quest-overlay-body vc-quest-clickable" onClick={onWidgetClick} title={tooltip}>
                            <div className="vc-quest-overlay-name">{getQuestName(currentQuest)}</div>
                            <ProgressBar progress={currentInfo.progress} target={currentInfo.target} compact={true} />
                        </div>
                    ) : (
                        <div className="vc-quest-overlay-body">
                            <div className="vc-quest-overlay-name" style={{ color: "var(--text-muted, #949ba4)" }}>Idle... {queue.length} quests in queue.</div>
                        </div>
                    )}

                    <div className="vc-quest-overlay-actions">
                        {activeWorker && !pauseManager.isPaused && (
                            <button className="vc-quest-overlay-btn" onClick={pauseWorker}>
                                <Icon name="pause" size={12} /> Pause
                            </button>
                        )}
                        {activeWorker && pauseManager.isPaused && (
                            <button className="vc-quest-overlay-btn vc-quest-btn-green" onClick={resumeWorker}>
                                <Icon name="play" size={12} /> Resume
                            </button>
                        )}
                        {!activeWorker && isRunning && queue.length > 0 && (
                            <button className="vc-quest-overlay-btn vc-quest-btn-brand" onClick={() => runWorker()}>
                                <Icon name="play" size={12} /> Start
                            </button>
                        )}
                        {activeWorker && currentQuest && (
                            <button className="vc-quest-overlay-btn" onClick={() => skipCurrentQuest()}>
                                <Icon name="skip" size={12} /> Skip
                            </button>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}

let container: HTMLDivElement | null = null;

export function mountOverlay() {
    if (container) return;
    container = document.createElement("div");
    container.id = "vc-quest-overlay-container";
    const appMount = document.getElementById("app-mount") || document.body;
    appMount.appendChild(container);

    const root = createRoot(container);
    root.render(<ErrorBoundary noop={true}><QuestOverlay /></ErrorBoundary>);
    (container as any)._root = root;
}

export function unmountOverlay() {
    if (container) {
        if ((container as any)._root) {
            (container as any)._root.unmount();
        }
        container.remove();
        container = null;
    }
}
