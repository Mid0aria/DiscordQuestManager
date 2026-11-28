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
    spoofers: { setupGame: null, restoreGame: null, setupStream: null, restoreStream: null, cancelActiveTask: null },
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

export interface DebugLogEntry {
    id: number;
    time: string;
    msg: string;
    type: "info" | "success" | "warn" | "error";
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

export function log(msg: string, type: "info" | "success" | "warn" | "error" = "info", showNotification = false) {
    pushLog({
        id: nextLogId++,
        time: new Date().toLocaleTimeString(),
        msg,
        type
    });

    const level = settings?.store?.logLevel ?? "all";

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
