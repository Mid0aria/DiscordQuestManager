/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { SelectedChannelStore, UserStore } from "@webpack/common";

import { buildQueue, claimQuestReward, enroll, getQuestName, getTaskInfo, getUnenrolledQuests, isQuestClaimed, isQuestCompleted, isQuestEnrolled, sortQuests } from "../api/questApi";
import { playActivity, playDesktop, streamDesktop, watchVideo } from "../api/taskHandlers";
import { settings } from "../settings";
import { Quest } from "../types";
import { playQuestCompleteSound } from "../utils/sound";
import { AppState, formatRateLimitRemaining, isCurrentlyRateLimited, isRunning, log, notifyStateChange, setRunning } from "./state";
import { IdleStore, QuestsStore, RunningGameStore, StatusStore, StreamingStore } from "./stores";

const GATE_CHECK_INTERVAL_MS = 5000;

const isStreamQuest = (quest: Quest | null | undefined) => !!quest && getTaskInfo(quest).name === "STREAM_ON_DESKTOP";

function hasGameOrStreamConflict(): boolean {
    if (!settings.store.pauseOnGameConflict) return false;

    // While a game quest is spoofing, the store only reports the fake game; ask Discord's original getter instead.
    const getRunningGames = AppState.spoofers.getRealRunningGames ?? RunningGameStore?.getRunningGames?.bind(RunningGameStore);
    const realGames = getRunningGames?.() || [];
    const hasRealGame = realGames.some((g: any) => g.pid !== 1337 && g.id !== AppState.currentQuest?.config?.application?.id);
    if (hasRealGame) return true;

    // Stream quests need the user's own stream, so it only conflicts when no stream quest is running or up next.
    const streamQuestActive = isStreamQuest(AppState.currentQuest) || (!AppState.currentQuest && isStreamQuest(AppState.queue[0]));
    return !streamQuestActive && StreamingStore?.getCurrentUserActiveStream?.() != null;
}

function isUserActiveWhenIdleOnly(): boolean {
    if (!settings.store.runOnlyWhenIdle) return false;
    if (typeof IdleStore?.isIdle === "function") {
        return !IdleStore.isIdle();
    }
    return false;
}

export function isOutsideScheduledHours(): boolean {
    if (!settings.store.enableScheduler) return false;
    const start = settings.store.scheduleStartHour ?? 10;
    const end = settings.store.scheduleEndHour ?? 23;
    const currentHour = new Date().getHours();

    const isActive = start <= end
        ? (currentHour >= start && currentHour < end)
        : (currentHour >= start || currentHour < end);

    return !isActive;
}

export function isUserStatusDisallowed(): boolean {
    if (!settings.store.runOnlyWhenOnline) return false;
    try {
        const userId = UserStore?.getCurrentUser?.()?.id;
        if (!userId || !StatusStore) return false;
        const status = StatusStore?.getStatus?.(userId);
        return status === "invisible" || status === "offline";
    } catch {
        return false;
    }
}

/** Returns why quest processing should currently be held back, or null when nothing blocks it. */
export function findBlockingGate(): string | null {
    if (settings.store.pauseWhileInVoice && SelectedChannelStore?.getVoiceChannelId()) return "you are in a voice channel";
    if (hasGameOrStreamConflict()) return "a real game or stream is active";
    if (isUserActiveWhenIdleOnly()) return "waiting for Discord to become idle / AFK";
    if (isOutsideScheduledHours()) {
        const start = settings.store.scheduleStartHour ?? 10;
        const end = settings.store.scheduleEndHour ?? 23;
        return `outside scheduled active hours (${start}:00 - ${end}:00)`;
    }
    if (isUserStatusDisallowed()) return "Discord status is Offline / Invisible";
    return null;
}

// Set while the worker is paused by a gate rather than by the user, so only gate pauses auto-resume.
let autoPauseReason: string | null = null;
let gateMonitor: ReturnType<typeof setInterval> | null = null;

export const getAutoPauseReason = () => autoPauseReason;

// Last failed quest, shown as an error badge until the next success or until the user opens the dashboard.
let lastFailure: { questName: string; message: string; } | null = null;

export const getLastFailure = () => lastFailure;
export function clearLastFailure() {
    lastFailure = null;
    notifyStateChange();
}

function checkGates() {
    const reason = findBlockingGate();
    if (reason && !autoPauseReason && !AppState.pauseManager.isPaused) {
        autoPauseReason = reason;
        pauseWithMessage(`Quest paused: ${reason}...`);
    } else if (!reason && autoPauseReason) {
        resumeWithMessage("Conditions cleared, resuming quests... ▶️");
    }
}

async function processQuest(quest: Quest): Promise<boolean> {
    const questName = getQuestName(quest);
    const taskInfo = getTaskInfo(quest);

    const enrolled = isQuestEnrolled(quest) || await enroll(quest);
    if (!enrolled) {
        log(`Skipping "${questName}": Quest is not enrolled yet and Discord enrollment rate limit is active.`, "warn", true);
        return false;
    }

    if (isQuestCompleted(quest)) {
        log(`Quest "${questName}" is already completed! Claiming reward if needed...`, "info", true);
        if (settings.store.autoClaimRewards && !isQuestClaimed(quest)) {
            await claimQuestReward(quest);
        }
        return false;
    }

    if (!taskInfo.name) {
        log(`Skipping "${questName}": No supported task found.`, "warn", true);
        return false;
    }

    switch (taskInfo.name) {
        case "WATCH_VIDEO":
        case "WATCH_VIDEO_ON_MOBILE":
            await watchVideo(quest, taskInfo);
            break;
        case "PLAY_ON_DESKTOP":
        case "PLAY_ON_XBOX":
        case "PLAY_ON_PLAYSTATION":
        case "PLAY_ON_MOBILE":
            await playDesktop(quest, taskInfo);
            break;
        case "STREAM_ON_DESKTOP":
            await streamDesktop(quest, taskInfo);
            break;
        case "PLAY_ACTIVITY":
            await playActivity(quest, taskInfo);
            break;
    }
    return true;
}

export async function runWorker(): Promise<void> {
    if (AppState.activeWorker) return;
    if (AppState.queue.length === 0) {
        log("No quests in queue to process.", "warn", true);
        return;
    }
    AppState.activeWorker = true;
    setRunning(true); // also notifies subscribers
    autoPauseReason = null;
    AppState.pauseManager.resume();
    gateMonitor = setInterval(checkGates, GATE_CHECK_INTERVAL_MS);

    let processedCount = 0;
    try {
        while (AppState.queue.length > 0 && isRunning) {
            checkGates();
            if (AppState.pauseManager.isPaused) {
                await AppState.pauseManager.waitIfPaused();
                continue;
            }

            const rawQuest = AppState.queue.shift()!;
            const quest = (QuestsStore?.quests?.get(rawQuest.id) as Quest) ?? rawQuest;
            AppState.currentQuest = quest;
            AppState.skipRequested = false;
            notifyStateChange();

            try {
                if (!await processQuest(quest)) continue;
                processedCount++;

                // skipCurrentQuest() already logged the skip; nothing left to do for this quest.
                if (!isRunning || AppState.skipRequested) continue;

                lastFailure = null;
                log(`Congratulations! ${getQuestName(quest)} completed! 🎉`, "success", true);
                playQuestCompleteSound();
                if (settings.store.autoClaimRewards) {
                    await claimQuestReward(quest);
                }

                const delay = settings.store.delayBetweenQuests ?? 0;
                if (AppState.queue.length > 0 && delay > 0) {
                    const actualDelay = settings.store.randomizeProgress
                        ? Math.max(1, Math.round(delay * (0.8 + Math.random() * 0.4)))
                        : delay;
                    log(`Waiting ${actualDelay} seconds before starting the next quest...`, "info");
                    await new Promise(r => setTimeout(r, actualDelay * 1000));
                }
            } catch (e) {
                console.error("[QuestManager]", e);
                const questName = getQuestName(quest);
                lastFailure = { questName, message: e instanceof Error ? e.message : String(e) };
                log(`Error: ${questName} failed${e instanceof Error ? ` (${e.message})` : ""}.`, "error", true);

                if (settings.store.autoRequeueFailed && isRunning) {
                    quest._retryCount = (quest._retryCount || 0) + 1;
                    if (quest._retryCount <= 2) {
                        log(`Requeueing "${questName}" to retry later (Attempt ${quest._retryCount}/2)...`, "warn", true);
                        AppState.queue.push(quest);
                    } else {
                        log(`Max retries reached for "${questName}". Skipping.`, "error", true);
                    }
                }
            } finally {
                AppState.currentQuest = null;
                AppState.skipRequested = false;
                notifyStateChange();
            }
        }
    } finally {
        if (gateMonitor) clearInterval(gateMonitor);
        gateMonitor = null;
        autoPauseReason = null;
        AppState.activeWorker = false;
        notifyStateChange();
    }

    if (isRunning && processedCount > 0) log("All queued quests have been processed successfully! 🎉", "success", true);
}

function pauseWithMessage(message: string) {
    if (AppState.pauseManager.isPaused) return;
    AppState.pauseManager.pause();
    AppState.spoofers.restoreGame?.();
    AppState.spoofers.restoreStream?.();
    notifyStateChange();
    log(message, "warn", true);
}

function resumeWithMessage(message: string) {
    autoPauseReason = null;
    if (!AppState.pauseManager.isPaused) return;

    AppState.spoofers.setupGame?.();
    AppState.spoofers.setupStream?.();

    AppState.pauseManager.resume();
    notifyStateChange();
    log(message, "success", true);
}

export function pauseWorker() {
    pauseWithMessage("Quest process paused. ⏸️");
}

export function resumeWorker() {
    resumeWithMessage("Quest process resuming... ▶️");
}

export function skipCurrentQuest() {
    if (!AppState.currentQuest) return;
    AppState.skipRequested = true;
    AppState.spoofers.cancelActiveTask?.();
    log(`Skipped: ${getQuestName(AppState.currentQuest)}`, "warn", true);
}

export async function enrollQuest(quest: Quest): Promise<boolean> {
    const ok = await enroll(quest);
    if (ok && !AppState.queue.some(xq => xq.id === quest.id)) {
        AppState.queue.push(quest);
        AppState.queue = sortQuests(AppState.queue);
        notifyStateChange();
    }
    return ok;
}

export async function enrollAll(): Promise<void> {
    if (isCurrentlyRateLimited()) {
        log(`⚠️ Cannot enroll right now: Discord rate limit is active. Please wait ${formatRateLimitRemaining()}.`, "warn", true);
        return;
    }

    const unenrolled = getUnenrolledQuests();
    if (!unenrolled.length) {
        log("No new quests to enroll in.", "warn", true);
        return;
    }

    log(`Enrolling in ${unenrolled.length} new quests...`, "info", true);
    for (const q of unenrolled) {
        if (isCurrentlyRateLimited()) {
            log("⚠️ Enrollment paused: Discord rate limit active.", "warn", true);
            break;
        }
        // enroll() enforces the configured throttle between consecutive enrollments itself.
        await enrollQuest(q);
    }
}

export function removeFromQueue(questId: string): void {
    AppState.queue = AppState.queue.filter(q => q.id !== questId);
    notifyStateChange();
}

/** Swaps two queued quests; callers pass visible neighbours so reordering works while the list is filtered. */
export function swapQueueItems(firstId: string, secondId: string): void {
    const a = AppState.queue.findIndex(q => q.id === firstId);
    const b = AppState.queue.findIndex(q => q.id === secondId);
    if (a === -1 || b === -1 || a === b) return;

    const newQueue = [...AppState.queue];
    [newQueue[a], newQueue[b]] = [newQueue[b], newQueue[a]];
    AppState.queue = newQueue;
    notifyStateChange();
}

export function initQueue(autoRun: boolean = false): void {
    if (!QuestsStore) {
        log("QuestsStore not found. Quests might not be supported in this Discord version.", "error", true);
        return;
    }
    const queue = buildQueue();
    AppState.queue = queue;
    notifyStateChange();

    if (queue.length === 0) {
        log("No quests in queue.", "warn", true);
    } else {
        log(`${queue.length} quests added to queue.`, "success", true);
        if (autoRun) runWorker();
    }
}

export function stopAndCleanup(): void {
    setRunning(false);
    autoPauseReason = null;
    AppState.pauseManager.resume();
    AppState.spoofers.cancelActiveTask?.();
    AppState.spoofers.restoreGame?.();
    AppState.spoofers.restoreStream?.();
}
