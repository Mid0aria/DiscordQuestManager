/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { showToast } from "@webpack/common";

import { settings } from "../settings";
import { AppState as AppStateType } from "../types";

export const AppState: AppStateType = {
    activeWorker: false,
    currentQuest: null,
    queue: [],
    pauseManager: {
        promise: null,
        resolve: null,
        get isPaused() { return !!this.promise; },
        pause() {
            if (!this.promise) this.promise = new Promise(r => this.resolve = r);
        },
        resume() {
            if (this.resolve) {
                this.resolve();
                this.promise = null;
                this.resolve = null;
            }
        },
        async waitIfPaused() {
            if (this.promise) await this.promise;
        }
    },
    spoofers: { setupGame: null, restoreGame: null, getRealRunningGames: null, setupStream: null, restoreStream: null, cancelActiveTask: null },
    nextHeartbeatTime: null,
    skipRequested: false
};

const stateListeners = new Set<() => void>();

/** Subscribes to plugin state changes (queue, worker, rate limit, scanner, logs). Returns an unsubscribe function. */
export function subscribeState(listener: () => void): () => void {
    stateListeners.add(listener);
    return () => { stateListeners.delete(listener); };
}

/** Notifies UI subscribers that plugin state changed. Call after mutating AppState or other shared state. */
export function notifyStateChange() {
    for (const listener of stateListeners) {
        try { listener(); } catch (e) { console.error("[QuestManager] State listener failed:", e); }
    }
}

// Bumped after every reward history write so views holding a copy of the stats know to reload them.
let historyVersion = 0;
export const getHistoryVersion = () => historyVersion;
export function bumpHistoryVersion() {
    historyVersion++;
    notifyStateChange();
}

export let isRunning = false;
export const setRunning = (v: boolean) => {
    isRunning = v;
    notifyStateChange();
};

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const RATE_LIMIT_STORAGE_KEY = "QM_RateLimitUntil";
let rateLimitUntil = 0;

// Restore rate limit from persistent storage on startup
DataStore.get<number>(RATE_LIMIT_STORAGE_KEY).then(val => {
    if (typeof val === "number" && val > Date.now()) {
        rateLimitUntil = val;
        notifyStateChange();
        const sec = Math.ceil((val - Date.now()) / 1000);
        debugLog(`[QuestManager] Restored active Discord rate limit (~${Math.ceil(sec / 60)} min remaining).`);
    }
}).catch(() => {});

export function markRateLimited(retryAfterSec: number = 60) {
    const durationMs = Math.max(5, Math.ceil(retryAfterSec)) * 1000;
    rateLimitUntil = Math.max(rateLimitUntil, Date.now() + durationMs);
    DataStore.set(RATE_LIMIT_STORAGE_KEY, rateLimitUntil).catch(() => {});
    notifyStateChange();
}
export function isCurrentlyRateLimited(): boolean {
    return Date.now() < rateLimitUntil;
}
export function getRemainingRateLimitSec(): number {
    return Math.max(0, Math.ceil((rateLimitUntil - Date.now()) / 1000));
}
export function formatRateLimitRemaining(): string {
    const sec = getRemainingRateLimitSec();
    return sec > 60 ? `~${Math.ceil(sec / 60)} min (${sec}s)` : `${sec}s`;
}
export function clearRateLimit(): void {
    rateLimitUntil = 0;
    DataStore.del(RATE_LIMIT_STORAGE_KEY).catch(() => {});
    notifyStateChange();
}

export type LogType = "info" | "success" | "warn" | "error";

export interface DebugLogEntry {
    id: number;
    time: string;
    msg: string;
    type: LogType;
}

export interface NotificationEntry {
    id: string;
    time: number;
    msg: string;
    type: LogType;
    read: boolean;
}

const NOTIFICATIONS_STORAGE_KEY = "QM_Notifications";
const MAX_NOTIFICATIONS = 100;
// Newest first. Every log() with showNotification lands here, whether or not a toast was shown.
let notifications: NotificationEntry[] = [];

DataStore.get<NotificationEntry[]>(NOTIFICATIONS_STORAGE_KEY).then(saved => {
    if (!Array.isArray(saved)) return;
    const loadedIds = new Set(notifications.map(n => n.id));
    notifications = [...notifications, ...saved.filter(n => !loadedIds.has(n.id))].slice(0, MAX_NOTIFICATIONS);
    notifyStateChange();
}).catch(() => {});

function persistNotifications() {
    DataStore.set(NOTIFICATIONS_STORAGE_KEY, notifications).catch(() => {});
    notifyStateChange();
}

export const getNotifications = (): readonly NotificationEntry[] => notifications;
export const getUnreadNotificationCount = () => notifications.filter(n => !n.read).length;

export function markNotificationsRead() {
    if (!notifications.some(n => !n.read)) return;
    notifications = notifications.map(n => n.read ? n : { ...n, read: true });
    persistNotifications();
}

export function clearNotifications() {
    notifications = [];
    persistNotifications();
}

function addNotification(msg: string, type: LogType) {
    const entry: NotificationEntry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, time: Date.now(), msg, type, read: false };
    notifications = [entry, ...notifications].slice(0, MAX_NOTIFICATIONS);
    persistNotifications();
}

let nextLogId = 1;
export const debugLogs: DebugLogEntry[] = [];

export function clearDebugLogs() {
    debugLogs.length = 0;
    notifyStateChange();
}

function pushLog(entry: DebugLogEntry) {
    debugLogs.push(entry);
    if (debugLogs.length > 300) debugLogs.shift();
    notifyStateChange();
}

export function debugLog(msg: string, ...args: any[]) {
    if (!settings?.store?.debugMode) return;
    const formattedArgs = args.length > 0 ? " " + args.map(a => typeof a === "object" ? JSON.stringify(a) : String(a)).join(" ") : "";
    console.log(`%c[QuestManager:Debug]%c ${msg}${formattedArgs}`, "color: #f38ba8; font-weight: bold;", "");
    pushLog({
        id: nextLogId++,
        time: new Date().toLocaleTimeString(),
        msg: `[DEBUG] ${msg}${formattedArgs}`,
        type: "info"
    });
}

export function log(msg: string, type: LogType = "info", showNotification = false) {
    pushLog({
        id: nextLogId++,
        time: new Date().toLocaleTimeString(),
        msg,
        type
    });
    if (showNotification) addNotification(msg, type);

    const level = settings?.store?.logLevel ?? "completed_only";

    let shouldShow = true;
    if (level === "none") shouldShow = false;
    else if (level === "errors_only" && type !== "error") shouldShow = false;
    else if (level === "completed_only" && type !== "success" && type !== "error") shouldShow = false;

    const styles = {
        info: "color: #5865F2;",
        success: "color: #57F287;",
        warn: "color: #FEE75C;",
        error: "color: #ED4245;"
    };

    console.log(`%c[QuestManager]%c ${msg}`, `${styles[type]} font-weight: bold;`, "");

    if (showNotification && shouldShow) {
        try {
            const variants: Record<string, "default" | "success" | "critical"> = {
                info: "default",
                success: "success",
                error: "critical",
                warn: "default"
            };
            showToast({ text: msg, variant: variants[type] });
        } catch (e) {
            console.warn("[QuestManager] showToast failed:", e);
        }
    }
}
