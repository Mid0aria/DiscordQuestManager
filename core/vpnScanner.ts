/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@webpack/common";

import { enroll, getQuestName, isQuestCompleted, isQuestEnrolled, isQuestExpired, isQuestValidForEnrollment, sortQuests } from "../api/questApi";
import { vpnClient } from "../api/vpnClient";
import { settings } from "../settings";
import { Quest } from "../types";
import { AppState, debugLog, formatRateLimitRemaining, isCurrentlyRateLimited, isRunning, log, notifyStateChange, sleep } from "./state";
import { QuestActions, QuestsStore } from "./stores";
import { findBlockingGate, runWorker } from "./worker";

export interface RegionScanSummary {
    region: string;
    found: number;
    enrolled: number;
    error?: string;
}

export interface VpnScannerState {
    isScanning: boolean;
    currentRegion: string | null;
    /** 1-based position of the region being scanned and the number of regions in this scan; 0 outside a VPN scan. */
    regionIndex: number;
    regionTotal: number;
    lastScanTime: number | null;
    lastResults: RegionScanSummary[];
}

let isScanning = false;
let currentRegion: string | null = null;
let regionIndex = 0;
let regionTotal = 0;
let lastScanTime: number | null = null;
let lastResults: RegionScanSummary[] = [];
let scanIntervalTimer: ReturnType<typeof setInterval> | null = null;
let initialScanTimer: ReturnType<typeof setTimeout> | null = null;

export function getVpnScannerState(): VpnScannerState {
    return {
        isScanning,
        currentRegion,
        regionIndex,
        regionTotal,
        lastScanTime,
        lastResults
    };
}

const enrolledQuestIds = new Set<string>();

// Set by cancelScan(); the region loop checks it between steps and during the cooldown, then restores the VPN.
let cancelRequested = false;

export const isScanCancelRequested = () => cancelRequested;

/** Stops a running scan after its current step; the VPN is still restored or disconnected per settings. */
export function cancelScan(): void {
    if (!isScanning || cancelRequested) return;
    cancelRequested = true;
    log("⏹️ [Quest Scanner] Stopping scan after the current step...", "info", true);
}

async function sleepUnlessCancelled(ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (cancelRequested) return false;
        await sleep(Math.min(1000, end - Date.now()));
    }
    return !cancelRequested;
}

/**
 * Processes newly fetched quests from Discord /quests/@me:
 * skips expired, completed and already known quests, then auto-enrolls the rest if enabled.
 */
async function processDiscoveredQuests(
    fetchedQuests: Quest[],
    sourceLabel: string,
    isVpn = false
): Promise<{ found: number; enrolled: number; }> {
    if (isCurrentlyRateLimited()) {
        log("⚠️ [Quest Scanner] Skipping enrollment: Discord REST rate limit is active.", "warn", true);
        return { found: 0, enrolled: 0 };
    }

    let found = 0;
    let enrolled = 0;

    for (const q of fetchedQuests) {
        if (isQuestExpired(q) || isQuestCompleted(q)) continue;

        const isAlreadyQueued = AppState.queue.some(queued => queued.id === q.id);
        if (isQuestEnrolled(q) || isAlreadyQueued || enrolledQuestIds.has(q.id)) continue;
        if (!isQuestValidForEnrollment(q)) continue;

        found++;

        if (!settings.store.autoEnrollNewQuests) continue;

        if (isCurrentlyRateLimited()) {
            log("⚠️ [Quest Scanner] Skipping enrollment: Discord REST rate limit is active.", "warn", true);
            break;
        }

        const prefix = isVpn ? "🌍 [VPN Scanner]" : "🎯 [Quest Scanner]";
        log(`${prefix} Discovered new quest: "${getQuestName(q)}" (${sourceLabel})! Enrolling...`, "info", true);

        // enroll() enforces the configured throttle between consecutive enrollments itself.
        const ok = await enroll(q);
        if (ok) {
            enrolled++;
            enrolledQuestIds.add(q.id);
            const questToQueue = QuestsStore?.quests?.get(q.id) ?? q;
            if (!AppState.queue.some(queued => queued.id === q.id)) {
                AppState.queue.push(questToQueue);
                notifyStateChange();
            }
        } else if (isCurrentlyRateLimited()) {
            log("⚠️ [Quest Scanner] Enrollment paused: Hit Discord rate limit (429).", "warn", true);
            break;
        }
    }

    return { found, enrolled };
}

function refreshQuestStore() {
    try {
        QuestActions?.fetchQuests?.();
    } catch { }
}

async function fetchQuestsFromDiscord(): Promise<Quest[]> {
    const res = await Promise.race([
        RestAPI.get({ url: "/quests/@me" }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout querying /quests/@me (10s)")), 10000))
    ]);
    return res?.body?.quests || [];
}

/**
 * Scans Discord quests on the current active connection (100% independent of VPN).
 */
export async function scanLocalQuests(): Promise<{ found: number; enrolled: number; }> {
    debugLog("[Quest Scanner] Scanning local connection for new Discord quests...");
    try {
        const result = await processDiscoveredQuests(await fetchQuestsFromDiscord(), "Local Connection", false);
        refreshQuestStore();
        return result;
    } catch (e: any) {
        log(`❌ [Quest Scanner] Error querying /quests/@me: ${e?.message || String(e)}`, "error");
        return { found: 0, enrolled: 0 };
    }
}

async function scanVpnRegions(manual: boolean): Promise<{ found: number; enrolled: number; connected: boolean; }> {
    const totals = { found: 0, enrolled: 0, connected: false };

    if (isCurrentlyRateLimited()) {
        log(`⚠️ [VPN Scanner] Skipping VPN scan: Discord rate limit is active (${formatRateLimitRemaining()} remaining).`, "warn", true);
        return totals;
    }

    currentRegion = "ExpressVPN Check";
    const regions = (settings.store.vpnTargetRegions || "smart")
        .split(",")
        .map(r => r.trim())
        .filter(Boolean);
    if (!regions.length) return totals;

    log("🌍 [VPN Scanner] Checking ExpressVPN MCP connection...", "info", manual);
    const vpnTest = await vpnClient.testConnection();
    if (!vpnTest.ok) {
        log(`⚠️ [VPN Scanner] ExpressVPN MCP server unreachable (${vpnTest.error || "Connection failed"}). Skipping VPN scan.`, "warn", true);
        return totals;
    }

    log(`🌍 [VPN Scanner] ExpressVPN MCP active. Scanning across ${regions.length} selected region(s)...`, "info", manual);
    const initialVpnState = vpnTest.state || "Disconnected";
    const initialVpnRegion = vpnTest.region || "";

    regionTotal = regions.length;
    for (const [i, region] of regions.entries()) {
        regionIndex = i + 1;
        if (cancelRequested) break;
        if (isCurrentlyRateLimited()) {
            log(`⚠️ [VPN Scanner] Aborting scan across remaining regions: Discord rate limit is active (${formatRateLimitRemaining()} remaining).`, "warn", true);
            break;
        }

        currentRegion = region;
        notifyStateChange();
        log(`🌍 [VPN Scanner] Connecting to ExpressVPN region: '${region}'...`, "info");
        const regionSummary: RegionScanSummary = { region, found: 0, enrolled: 0 };

        try {
            const connectTimeout = Math.max(10, settings.store.vpnConnectTimeoutSec ?? 25);
            await vpnClient.connect(region, connectTimeout);
            totals.connected = true;

            const cooldownSec = Math.max(2, settings.store.vpnCooldownSec ?? 10);
            debugLog(`[VPN Scanner] Waiting ${cooldownSec}s cooldown for IP propagation...`);
            if (!await sleepUnlessCancelled(cooldownSec * 1000)) break;

            debugLog(`[VPN Scanner] Querying Discord /quests/@me from region '${region}'...`);
            const regRes = await processDiscoveredQuests(await fetchQuestsFromDiscord(), region, true);
            regionSummary.found = regRes.found;
            regionSummary.enrolled = regRes.enrolled;
            totals.found += regRes.found;
            totals.enrolled += regRes.enrolled;
            refreshQuestStore();
        } catch (err: any) {
            regionSummary.error = err?.message || String(err);
            log(`❌ [VPN Scanner] Error scanning region '${region}': ${regionSummary.error}`, "error");
        }

        lastResults.push(regionSummary);

        if (isCurrentlyRateLimited()) {
            log(`⚠️ [VPN Scanner] Discord rate limit triggered. Aborting remaining regions (${formatRateLimitRemaining()} remaining).`, "warn", true);
            break;
        }
    }

    currentRegion = "Restoring VPN";
    regionIndex = 0;
    regionTotal = 0;
    notifyStateChange();

    if (settings.store.vpnDisconnectAfterScan) {
        const restoreTimeout = Math.max(10, settings.store.vpnConnectTimeoutSec ?? 25);
        if (initialVpnState.toLowerCase() === "connected" && initialVpnRegion) {
            log(`🌍 [VPN Scanner] Restoring original ExpressVPN region: '${initialVpnRegion}'...`, "info");
            try {
                await vpnClient.connect(initialVpnRegion, restoreTimeout);
            } catch (e) {
                debugLog("[VPN Scanner] Failed to restore original VPN region:", e);
            }
        } else {
            log("🌍 [VPN Scanner] Disconnecting ExpressVPN tunnel...", "info");
            try {
                await vpnClient.disconnect(restoreTimeout);
            } catch (e) {
                debugLog("[VPN Scanner] Failed to disconnect VPN:", e);
            }
        }
        totals.connected = false;
    }

    return totals;
}

/**
 * Main scanner function:
 * runs the local scan, optionally cycles through the selected ExpressVPN regions,
 * then starts the worker for newly enrolled quests if autoStartOnNewQuests is enabled.
 */
export async function scanRegionsNow(options: { manual?: boolean; vpnOnly?: boolean; } = {}): Promise<{
    ok: boolean;
    totalEnrolled: number;
    totalFound: number;
    error?: string;
}> {
    const manual = !!options.manual;

    if (isScanning) {
        const msg = `Quest scanner is already actively running (${currentRegion || "switching"}).`;
        log(msg, "warn", manual);
        return { ok: false, totalEnrolled: 0, totalFound: 0, error: msg };
    }

    if (isCurrentlyRateLimited()) {
        const msg = `Quest scan skipped: Discord enrollment rate limit is active (${formatRateLimitRemaining()} remaining).`;
        log(msg, "warn", manual);
        return { ok: false, totalEnrolled: 0, totalFound: 0, error: msg };
    }

    if (!manual) {
        const gate = findBlockingGate();
        if (gate) {
            debugLog(`[Quest Scanner] Scan skipped due to conflict: ${gate}`);
            return { ok: false, totalEnrolled: 0, totalFound: 0, error: gate };
        }
    }

    isScanning = true;
    cancelRequested = false;
    lastResults = [];
    notifyStateChange();
    let totalEnrolled = 0;
    let totalFound = 0;
    let vpnConnectedDuringScan = false;

    try {
        if (!options.vpnOnly) {
            currentRegion = "Local Connection";
            log("🔍 [Quest Scanner] Checking for new quests on local connection...", "info", manual);
            const localRes = await scanLocalQuests();
            totalFound += localRes.found;
            totalEnrolled += localRes.enrolled;
            lastResults.push({ region: "Local Connection", found: localRes.found, enrolled: localRes.enrolled });
        }

        if ((settings.store.enableVpnScanner || options.vpnOnly) && !cancelRequested) {
            const vpnRes = await scanVpnRegions(manual);
            totalFound += vpnRes.found;
            totalEnrolled += vpnRes.enrolled;
            vpnConnectedDuringScan = vpnRes.connected;
        }

        if (AppState.queue.length > 0) {
            AppState.queue = sortQuests(AppState.queue);
        }

        lastScanTime = Date.now();

        if (cancelRequested) {
            log(`⏹️ [Quest Scanner] Scan stopped. Enrolled in ${totalEnrolled} new quest(s) before stopping.`, "info", true);
        } else if (totalEnrolled > 0) {
            log(`🎉 [Quest Scanner] Scan completed! Enrolled in ${totalEnrolled} new quest(s).`, "success", true);
            if (settings.store.autoStartOnNewQuests && !AppState.activeWorker && isRunning) {
                log("🚀 [Quest Scanner] Automatically starting quest worker to complete quests...", "info");
                runWorker();
            }
        } else {
            log("🔍 [Quest Scanner] Scan completed. No new quests discovered.", "info", manual);
        }

        return { ok: true, totalEnrolled, totalFound };
    } catch (fatalErr: any) {
        const msg = fatalErr?.message || String(fatalErr);
        log(`❌ [Quest Scanner] Fatal scan error: ${msg}`, "error", true);
        return { ok: false, totalEnrolled, totalFound, error: msg };
    } finally {
        if (vpnConnectedDuringScan && settings.store.vpnDisconnectAfterScan) {
            try {
                log("🛡️ [VPN Killswitch] Executing fail-safe disconnect...", "warn");
                await Promise.race([
                    vpnClient.disconnect(10),
                    new Promise(r => setTimeout(r, 12000))
                ]);
            } catch (killErr) {
                debugLog("[VPN Killswitch] Fail-safe disconnect error:", killErr);
            }
        }
        isScanning = false;
        cancelRequested = false;
        currentRegion = null;
        regionIndex = 0;
        regionTotal = 0;
        notifyStateChange();
    }
}

export function startVpnScanner(runInitialScan = true): void {
    // Only reschedule here; a scan that is already running must keep its lock.
    clearScannerTimers();

    if (!settings.store.autoScanNewQuests) {
        debugLog("[Quest Scanner] Auto-scanner is disabled in settings.");
        return;
    }

    const hours = Math.max(1, settings.store.scanIntervalHours || 4);
    debugLog(`[Quest Scanner] Scheduled background quest scan every ${hours} hours.`);

    const scanIfEnabled = () => {
        if (settings.store.autoScanNewQuests && isRunning) scanRegionsNow();
    };

    if (runInitialScan) {
        // Delay initial scan to let Discord and plugins settle (configurable)
        const initialDelaySec = Math.max(5, settings.store.initialScanDelaySec ?? 20);
        initialScanTimer = setTimeout(() => {
            initialScanTimer = null;
            scanIfEnabled();
        }, initialDelaySec * 1000);
    }

    scanIntervalTimer = setInterval(scanIfEnabled, hours * 60 * 60 * 1000);
}

/** Re-applies scanner settings while the plugin is running. */
export function restartQuestScanner(runInitialScan: boolean): void {
    if (!isRunning) return;
    startVpnScanner(runInitialScan);
    log(settings.store.autoScanNewQuests
        ? `🔍 Background quest scan scheduled every ${Math.max(1, settings.store.scanIntervalHours || 4)}h.`
        : "🔍 Background quest scan disabled.", "info", true);
}

export function resetScannerLock(): void {
    isScanning = false;
    currentRegion = null;
    log("🔄 Quest scanner state lock has been reset.", "info", true);
}

function clearScannerTimers(): void {
    if (scanIntervalTimer) {
        clearInterval(scanIntervalTimer);
        scanIntervalTimer = null;
    }
    if (initialScanTimer) {
        clearTimeout(initialScanTimer);
        initialScanTimer = null;
    }
}

export function stopVpnScanner(): void {
    clearScannerTimers();
    isScanning = false;
    currentRegion = null;
    notifyStateChange();
}

export const startQuestScanner = startVpnScanner;
export const stopQuestScanner = stopVpnScanner;
