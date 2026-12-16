/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Flux, RestAPI } from "@webpack/common";

import { calculateQuestETA, calculateTotalQueueETA, failedEnrollmentQuestIds, getAllQuests, normalizeQuest } from "../api/questApi";
import { settings } from "../settings";
import { Quest } from "../types";
import { Native } from "../utils/native";
import { getUserStats } from "./db";
import { AppState, debugLogs, getRemainingRateLimitSec, isCurrentlyRateLimited, isRunning, log } from "./state";
import { QuestsStore } from "./stores";
import { cancelScan, getVpnScannerState, isScanCancelRequested, scanRegionsNow } from "./vpnScanner";
import { enrollQuest, findBlockingGate, getAutoPauseReason, initQueue, pauseWorker, resumeWorker, runWorker, skipCurrentQuest } from "./worker";

export interface DevBridgeRequest {
    method: string;
    path: string;
    query: Record<string, string>;
    body: any;
}

export interface DevBridgeResponse {
    status: number;
    body: unknown;
}

export interface DevBridgeStatus {
    running: boolean;
    port?: number;
    error?: string;
}

let status: DevBridgeStatus = { running: false };

export const getDevBridgeStatus = () => status;

function generateToken() {
    return crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
}

/** Starts or stops the native bridge so it matches the current plugin and Debug Mode state. */
export async function syncDevBridge(): Promise<void> {
    if (!Native) return;

    if (!isRunning || !settings.store.debugMode) {
        if (status.running) log("🧪 Developer bridge stopped.", "info");
        await Native.questManagerStopDevBridge();
        status = { running: false };
        return;
    }

    if (!settings.store.devBridgeToken) settings.store.devBridgeToken = generateToken();

    const port = settings.store.devBridgePort;
    const res = await Native.questManagerStartDevBridge(port, settings.store.devBridgeToken);
    status = res.ok ? { running: true, port } : { running: false, port, error: res.error };
    if (res.ok) log(`🧪 Developer bridge listening on http://127.0.0.1:${port}`, "info");
    else log(`🧪 Developer bridge failed to start: ${res.error}`, "error", true);
}

export function stopDevBridge(): Promise<void> | undefined {
    status = { running: false };
    return Native?.questManagerStopDevBridge();
}

export function regenerateDevBridgeToken(): Promise<void> {
    settings.store.devBridgeToken = generateToken();
    return syncDevBridge();
}

// Store records can hold BigInts and other values that can't cross the IPC boundary as-is.
function toPlain(value: unknown) {
    return JSON.parse(JSON.stringify(value, (_key, v) => typeof v === "bigint" ? v.toString() : v) ?? "null");
}

function summarizeQuest(quest: Quest, includeRaw = false) {
    const { raw, ...normalized } = normalizeQuest(quest);
    return { ...normalized, etaSec: calculateQuestETA(quest), ...(includeRaw ? { raw } : {}) };
}

function findQuest(id: string): Quest | undefined {
    return (QuestsStore?.quests?.get(id) as Quest | undefined)
        ?? AppState.queue.find(q => q.id === id);
}

function redactedSettings() {
    const { devBridgeToken, ...rest } = settings.plain;
    if (typeof rest.vpnMcpUrl === "string") rest.vpnMcpUrl = rest.vpnMcpUrl.replace(/token=[^&]*/i, "token=***");
    return rest;
}

function getState() {
    const { currentQuest, pauseManager, queue, activeWorker, nextHeartbeatTime, skipRequested } = AppState;
    return {
        plugin: { running: isRunning },
        worker: {
            active: activeWorker,
            paused: pauseManager.isPaused,
            autoPauseReason: getAutoPauseReason(),
            blockingGate: findBlockingGate(),
            skipRequested,
            nextHeartbeatInSec: nextHeartbeatTime ? Math.max(0, Math.ceil((nextHeartbeatTime - Date.now()) / 1000)) : null,
            currentQuest: currentQuest ? summarizeQuest(currentQuest) : null
        },
        queue: queue.map(q => summarizeQuest(q)),
        queueEtaSec: calculateTotalQueueETA(queue, currentQuest),
        rateLimit: { active: isCurrentlyRateLimited(), remainingSec: getRemainingRateLimitSec() },
        scanner: getVpnScannerState(),
        failedEnrollmentQuestIds: [...failedEnrollmentQuestIds]
    };
}

const ROUTES = [
    "GET  /state",
    "GET  /quests?raw=1",
    "GET  /quests/:id",
    "GET  /logs?since=<id>&limit=<n>",
    "GET  /settings",
    "GET  /history",
    "GET  /theme?vars=text-default,background-primary",
    "POST /actions/scan            body: { vpnOnly?: boolean }  ?wait=1 to await the result",
    "POST /actions/run",
    "POST /actions/pause",
    "POST /actions/resume",
    "POST /actions/skip",
    "POST /actions/enroll/:id"
];

const ok = (body: unknown): DevBridgeResponse => ({ status: 200, body });

// Read-only views of what Discord itself has, to debug quests that never reach the plugin's store.
async function routeDiscordInspect(target: string | undefined, query: Record<string, string>): Promise<DevBridgeResponse> {
    switch (target) {
        case "quests": {
            const res = await RestAPI.get({ url: "/quests/@me" });
            return ok(res.body);
        }
        case "stores": {
            const pattern = new RegExp(query.match || "quest", "i");
            const stores = (Flux.Store.getAll?.() ?? []).filter((s: any) => pattern.test(s.getName?.() ?? ""));
            return ok(stores.map((s: any) => ({
                name: s.getName(),
                isPluginStore: s === QuestsStore,
                fields: Object.fromEntries(Object.keys(s)
                    .filter(k => typeof s[k] !== "function" && !k.startsWith("_dispatch"))
                    .map(k => [k, s[k] instanceof Map || s[k] instanceof Set ? `${s[k].constructor.name}(${s[k].size})` : typeof s[k]])),
                methods: Object.getOwnPropertyNames(Object.getPrototypeOf(s)).filter(k => k !== "constructor" && typeof s[k] === "function")
            })));
        }
    }
    return { status: 404, body: { error: "Use /discord/quests or /discord/stores?match=<regex>" } };
}
const notFound = (what: string): DevBridgeResponse => ({ status: 404, body: { error: `${what} not found` } });

async function route({ method, path, query, body }: DevBridgeRequest): Promise<DevBridgeResponse> {
    const parts = path.split("/").filter(Boolean);

    if (method === "GET") {
        switch (parts[0]) {
            case undefined:
                return ok({ routes: ROUTES });
            case "state":
                return ok(getState());
            case "quests": {
                if (parts[1]) {
                    const quest = findQuest(parts[1]);
                    return quest ? ok(summarizeQuest(quest, true)) : notFound("Quest");
                }
                return ok(getAllQuests().map(q => summarizeQuest(q, query.raw === "1")));
            }
            case "logs": {
                const since = Number(query.since) || 0;
                const limit = Math.max(1, Number(query.limit) || 300);
                return ok(debugLogs.filter(l => l.id > since).slice(-limit));
            }
            case "settings":
                return ok(redactedSettings());
            case "discord":
                return routeDiscordInspect(parts[1], query);
            case "theme": {
                // Resolves CSS variables where plugin UI renders, to check which Discord tokens exist.
                const names = (query.vars || "").split(",").map(v => v.trim()).filter(Boolean);
                const style = getComputedStyle(document.querySelector("#app-mount") ?? document.body);
                return ok({
                    htmlClass: document.documentElement.className,
                    vars: Object.fromEntries(names.map(n => [n, style.getPropertyValue(n.startsWith("--") ? n : `--${n}`).trim() || null]))
                });
            }
            case "history": {
                const stats = await getUserStats();
                // Reward codes are redeemable secrets; the bridge only needs to show that one exists.
                const history = stats.history.map(h => h.code ? { ...h, code: `${h.code.slice(0, 4)}…` } : h);
                return ok({ ...stats, history });
            }
        }
    }

    if (method === "POST" && parts[0] === "actions") {
        switch (parts[1]) {
            case "scan": {
                if (parts[2] === "cancel") {
                    cancelScan();
                    return ok({ scanning: getVpnScannerState().isScanning, cancelRequested: isScanCancelRequested() });
                }
                const scan = scanRegionsNow({ manual: true, vpnOnly: !!body?.vpnOnly });
                return ok(query.wait === "1" ? await scan : { started: true });
            }
            case "run":
                if (!AppState.queue.length) initQueue();
                runWorker();
                return ok({ started: AppState.activeWorker, queueLength: AppState.queue.length });
            case "pause":
                pauseWorker();
                return ok({ paused: AppState.pauseManager.isPaused });
            case "resume":
                resumeWorker();
                return ok({ paused: AppState.pauseManager.isPaused });
            case "skip":
                skipCurrentQuest();
                return ok({ skipped: AppState.skipRequested });
            case "enroll": {
                const quest = parts[2] && findQuest(parts[2]);
                if (!quest) return notFound("Quest");
                return ok({ enrolled: await enrollQuest(quest) });
            }
        }
    }

    return notFound(`${method} ${path}`);
}

export async function handleDevBridgeRequest(req: DevBridgeRequest): Promise<DevBridgeResponse> {
    // The native server can outlive a disabled plugin across renderer reloads, so refuse unless the plugin is running.
    if (!isRunning) return { status: 403, body: { error: "QuestManager is not running." } };
    if (!settings.store.debugMode) return { status: 403, body: { error: "Debug Mode is disabled." } };
    try {
        const res = await route(req);
        return { status: res.status, body: toPlain(res.body) };
    } catch (e: any) {
        console.error("[QuestManager] Dev bridge request failed:", e);
        return { status: 500, body: { error: e?.message || String(e) } };
    }
}
