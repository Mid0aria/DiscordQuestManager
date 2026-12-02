/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@webpack/common";

import { addQuestToHistory } from "../core/db";
import { withRetry } from "../core/http";
import { AppState, debugLog, formatRateLimitRemaining, isCurrentlyRateLimited, log, markRateLimited, sleep } from "../core/state";
import { QuestActions, QuestsStore } from "../core/stores";
import { settings } from "../settings";
import { NormalizedQuest, Quest, QuestTaskInfo, SUPPORTED_TASKS, SupportedTask } from "../types";

export const failedEnrollmentQuestIds = new Set<string>();

export function clearFailedEnrollmentCache(): void {
    failedEnrollmentQuestIds.clear();
}

export function getQuestName(quest: Quest): string {
    return quest.config?.messages?.questName ||
        quest.config?.messages?.quest_name ||
        quest.config?.messages?.gameTitle ||
        quest.config?.messages?.game_title ||
        "Unknown Quest";
}

export function getQuestExpiresAt(quest: Quest): string {
    return quest.config?.expiresAt ||
        quest.config?.expires_at ||
        (quest as any)?.expiresAt ||
        (quest as any)?.expires_at ||
        "";
}

export function getQuestStartsAt(quest: Quest): string {
    return (quest.config as any)?.startsAt ||
        (quest.config as any)?.starts_at ||
        (quest as any)?.startsAt ||
        (quest as any)?.starts_at ||
        "";
}

export function isQuestExpired(quest: Quest): boolean {
    const expiresAt = getQuestExpiresAt(quest);
    if (!expiresAt) return false;
    const time = new Date(expiresAt).getTime();
    return !isNaN(time) && time <= Date.now();
}

export function isQuestStarted(quest: Quest): boolean {
    const startsAt = getQuestStartsAt(quest);
    if (!startsAt) return true;
    const time = new Date(startsAt).getTime();
    return isNaN(time) || time <= Date.now();
}

export function getQuestEnrolledAt(quest: Quest): string | null {
    const status = quest.userStatus ?? quest.user_status;
    const storeStatus = QuestsStore?.quests?.get(quest.id)?.userStatus ?? (QuestsStore?.quests?.get(quest.id) as any)?.user_status;
    return status?.enrolledAt ?? status?.enrolled_at ?? storeStatus?.enrolledAt ?? storeStatus?.enrolled_at ?? null;
}

export function isQuestEnrolled(quest: Quest): boolean {
    return !!getQuestEnrolledAt(quest);
}

export function getQuestCompletedAt(quest: Quest): string | null {
    const status = quest.userStatus ?? quest.user_status;
    const storeStatus = QuestsStore?.quests?.get(quest.id)?.userStatus ?? (QuestsStore?.quests?.get(quest.id) as any)?.user_status;
    return status?.completedAt ?? status?.completed_at ?? storeStatus?.completedAt ?? storeStatus?.completed_at ?? null;
}

export function isQuestCompleted(quest: Quest): boolean {
    if (getQuestCompletedAt(quest)) return true;
    const info = getTaskInfo(quest);
    return info.target > 0 && info.progress >= info.target;
}

export function getQuestClaimedAt(quest: Quest): string | null {
    const status = quest.userStatus ?? quest.user_status;
    const storeStatus = QuestsStore?.quests?.get(quest.id)?.userStatus ?? (QuestsStore?.quests?.get(quest.id) as any)?.user_status;
    return status?.claimedAt ?? status?.claimed_at ?? storeStatus?.claimedAt ?? storeStatus?.claimed_at ?? null;
}

export function isQuestClaimed(quest: Quest): boolean {
    return !!getQuestClaimedAt(quest);
}

export function normalizeQuest(quest: Quest): NormalizedQuest {
    const reward = getQuestReward(quest);
    const expiresAt = getQuestExpiresAt(quest) || null;
    const enrolledAt = getQuestEnrolledAt(quest);
    const completedAt = getQuestCompletedAt(quest);
    const claimedAt = getQuestClaimedAt(quest);
    const taskInfo = getTaskInfo(quest);
    const isTargeted = !!(quest.isTargeted ?? quest.is_targeted);
    const trafficMetadata = quest.trafficMetadata ?? quest.traffic_metadata_sealed ?? null;
    const configVersion = quest.config?.configVersion ?? quest.config?.config_version ?? (quest.config as any)?.configVersion ?? 2;

    return {
        id: quest.id,
        name: getQuestName(quest),
        gameTitle: quest.config?.messages?.gameTitle || quest.config?.messages?.game_title,
        gamePublisher: quest.config?.messages?.gamePublisher || quest.config?.messages?.game_publisher,
        rewardName: reward.name,
        orbs: reward.orbs,
        expiresAt,
        isExpired: isQuestExpired(quest),
        enrolledAt,
        isEnrolled: !!enrolledAt,
        completedAt,
        isCompleted: isQuestCompleted(quest),
        claimedAt,
        isClaimed: !!claimedAt,
        taskInfo,
        configVersion,
        isTargeted,
        trafficMetadata,
        raw: quest
    };
}

export function isQuestValidForEnrollment(quest: Quest): boolean {
    if (!quest || !quest.id) return false;
    if (failedEnrollmentQuestIds.has(quest.id)) return false;
    if (isQuestCompleted(quest)) return false;
    if (isQuestEnrolled(quest)) return false;
    if (isQuestExpired(quest)) return false;
    if (!isQuestStarted(quest)) return false;

    return isTaskTypeEnabled(getTaskInfo(quest).name);
}

function isTaskTypeEnabled(taskName: SupportedTask | undefined): boolean {
    if (!taskName) return false;
    const { store } = settings;
    if (taskName.includes("VIDEO")) return store.enableVideoQuests;
    return store.enableActivityQuests;
}

// Discord rejects video progress that runs ahead of the time elapsed since enrollment by more than this.
export const VIDEO_PROGRESS_LEEWAY_SEC = 10;

export function getMaxAllowedVideoProgress(quest: Quest): number {
    const enrolledAt = new Date(getQuestEnrolledAt(quest) ?? Date.now()).getTime();
    const elapsedSec = Math.floor((Date.now() - (isNaN(enrolledAt) ? Date.now() : enrolledAt)) / 1000);
    return Math.max(0, elapsedSec) + VIDEO_PROGRESS_LEEWAY_SEC;
}

function getTaskConfig(quest: Quest): any {
    const rawConfig = quest.config as any;
    return rawConfig?.taskConfig ?? rawConfig?.taskConfigV2 ?? rawConfig?.task_config_v2 ?? rawConfig?.task_config;
}

// The store replaces quest objects on every update, so references held elsewhere go stale.
function getFreshUserStatus(quest: Quest): any {
    const storeQuest = QuestsStore?.quests?.get(quest.id);
    return storeQuest?.userStatus ?? quest.userStatus ?? quest.user_status;
}

export function getTaskInfo(quest: Quest): QuestTaskInfo {
    const config = getTaskConfig(quest);
    const rawStatus = getFreshUserStatus(quest);
    const taskName = SUPPORTED_TASKS.find(t => config?.tasks?.[t] != null);
    return {
        name: taskName,
        target: (taskName && config?.tasks?.[taskName]?.target) || 0,
        progress: (taskName && rawStatus?.progress?.[taskName]?.value) || 0
    };
}

// Tasks whose progress is reported by the game itself, so the user has to play them in Discord.
const MANUAL_TASKS = ["ACHIEVEMENT_IN_ACTIVITY"];

export interface ManualTaskInfo {
    name: string;
    title?: string;
    target: number;
    progress: number;
}

/** Returns task info for quests that can only be completed by hand, or null for automatable or unknown quests. */
export function getManualTaskInfo(quest: Quest): ManualTaskInfo | null {
    if (getTaskInfo(quest).name) return null;
    const config = getTaskConfig(quest);
    const name = MANUAL_TASKS.find(t => config?.tasks?.[t] != null);
    if (!name) return null;
    const task = config.tasks[name];
    return {
        name,
        title: task.messages?.taskDescription,
        target: task.target || 0,
        progress: getFreshUserStatus(quest)?.progress?.[name]?.value || 0
    };
}

export function getManualQuests(): Quest[] {
    return getAllQuests().filter(q => getManualTaskInfo(q) && !isQuestCompleted(q) && !isQuestExpired(q) && isQuestStarted(q));
}

const TASK_LABELS: Record<SupportedTask, string> = {
    WATCH_VIDEO: "Watch video",
    WATCH_VIDEO_ON_MOBILE: "Watch video on mobile",
    PLAY_ON_DESKTOP: "Play on desktop",
    STREAM_ON_DESKTOP: "Stream on desktop",
    PLAY_ACTIVITY: "Play an activity",
    PLAY_ON_XBOX: "Play on Xbox",
    PLAY_ON_PLAYSTATION: "Play on PlayStation",
    PLAY_ON_MOBILE: "Play on mobile"
};

export function getTaskLabel(taskName: SupportedTask | undefined): string {
    return taskName ? TASK_LABELS[taskName] : "Unsupported task";
}

export function getTaskApplicationId(quest: Quest, taskName: SupportedTask): string | undefined {
    return getTaskConfig(quest)?.tasks?.[taskName]?.applications?.[0]?.id ?? quest.config?.application?.id;
}

export function getQuestReward(quest: Quest): { name: string, orbs: number; } {
    let name = "Unknown Reward";
    let orbs = 0;

    const rewards = quest.config?.rewards ||
        (quest.config as any)?.rewardsConfig?.rewards ||
        (quest.config as any)?.rewards_config?.rewards ||
        (quest as any)?.rewardsConfig?.rewards ||
        (quest as any)?.rewards_config?.rewards ||
        (quest as any)?.rewards;

    if (rewards && rewards.length > 0) {
        const first = rewards[0];
        name = first.messages?.nameWithArticle ||
            first.messages?.name_with_article ||
            first.messages?.name ||
            first.name ||
            name;
        if (first.premiumOrbQuantity || first.premium_orb_quantity || first.orbQuantity || first.orb_quantity) {
            orbs = first.premiumOrbQuantity || first.premium_orb_quantity || first.orbQuantity || first.orb_quantity || 0;
        }
    } else if ((quest.config as any)?.messages?.rewardName || (quest.config as any)?.messages?.reward_name) {
        name = (quest.config as any).messages.rewardName || (quest.config as any).messages.reward_name;
    }

    if (!orbs) {
        orbs = (quest.config as any)?.rewardsConfig?.orbQuantity ||
            (quest.config as any)?.rewards_config?.orb_quantity ||
            (quest.config as any)?.rewardsConfig?.premiumOrbQuantity ||
            (quest.config as any)?.rewards_config?.premium_orb_quantity ||
            (quest.config as any)?.orbQuantity ||
            (quest.config as any)?.orb_quantity ||
            (quest.userStatus as any)?.orbQuantityClaimed ||
            (quest.user_status as any)?.orb_quantity_claimed ||
            (quest as any)?.user_status?.orb_quantity_claimed ||
            0;
    }

    if (!orbs) {
        const orbMatch = name.match(/(\d+)\s*orb/i);
        if (orbMatch) orbs = parseInt(orbMatch[1], 10);
    }

    if (name === "Unknown Reward") {
        if (orbs > 0) {
            name = `${orbs} Discord Orbs`;
        } else {
            console.warn("[QuestManager] Could not determine reward for quest:", getQuestName(quest), quest);
        }
    }

    return { name, orbs };
}

export function sortQuests(quests: Quest[]): Quest[] {
    const isVideo = (q: Quest) => getTaskInfo(q).name?.includes("VIDEO") ? 1 : 0;
    const expiryTime = (q: Quest) => {
        const time = new Date(getQuestExpiresAt(q)).getTime();
        return isNaN(time) ? Infinity : time;
    };

    return quests.sort((a, b) => {
        switch (settings.store.questSortOrder) {
            case "video_first":
                return isVideo(b) - isVideo(a);
            case "activity_first":
                return isVideo(a) - isVideo(b);
            default: {
                const diff = expiryTime(a) - expiryTime(b);
                return isNaN(diff) ? 0 : diff;
            }
        }
    });
}

export function buildQueue(): Quest[] {
    return sortQuests(getAllQuests().filter(x =>
        x.id !== AppState.currentQuest?.id &&
        isQuestEnrolled(x) &&
        !isQuestCompleted(x) &&
        !isQuestExpired(x) &&
        isTaskTypeEnabled(getTaskInfo(x).name)
    ));
}

export function getUnenrolledQuests(): Quest[] {
    return getAllQuests().filter(isQuestValidForEnrollment);
}

export function getAllQuests(): Quest[] {
    if (!QuestsStore) return [];
    return [...QuestsStore.quests.values()] as Quest[];
}

let lastEnrollTimestamp = 0;
const ENROLL_TIMEOUT_ERROR = "RestAPI timeout";

export async function enroll(quest: Quest): Promise<boolean> {
    if (!quest?.id) return false;

    const status = quest.userStatus ?? quest.user_status ?? (quest as any)?.user_status;
    const isStoreEnrolled = !!(QuestsStore?.quests?.get(quest.id)?.userStatus?.enrolledAt || (QuestsStore?.quests?.get(quest.id) as any)?.user_status?.enrolled_at);
    if (status?.enrolledAt || status?.enrolled_at || isStoreEnrolled) return true;

    if (isCurrentlyRateLimited()) {
        debugLog(`[QuestManager] Skipping enroll for "${getQuestName(quest)}": Rate limit active (${formatRateLimitRemaining()} remaining)`);
        return false;
    }
    if (failedEnrollmentQuestIds.has(quest.id)) return false;

    const questName = getQuestName(quest);

    if (isQuestExpired(quest)) {
        failedEnrollmentQuestIds.add(quest.id);
        debugLog(`[QuestManager] Skipping expired quest: "${questName}"`);
        return false;
    }

    if (!isQuestStarted(quest)) {
        debugLog(`[QuestManager] Skipping quest not started yet: "${questName}"`);
        return false;
    }

    // Enforce configured delay between consecutive enrollments to prevent Discord 429 rate limits
    const throttleSec = Math.max(1, settings.store.enrollThrottleSec ?? 3);
    const now = Date.now();
    const elapsed = now - lastEnrollTimestamp;
    const requiredWaitMs = (throttleSec * 1000) - elapsed;
    if (requiredWaitMs > 0 && lastEnrollTimestamp > 0) {
        debugLog(`[QuestManager] Waiting ${Math.ceil(requiredWaitMs / 1000)}s delay before enrolling in "${questName}"...`);
        await sleep(requiredWaitMs);
    }
    lastEnrollTimestamp = Date.now();

    try {
        await Promise.race([
            RestAPI.post({
                url: `/quests/${quest.id}/enroll`,
                body: {
                    location: 11,
                    platform: 0,
                    is_targeted: quest.isTargeted ?? quest.is_targeted ?? false,
                    traffic_metadata_sealed: quest.trafficMetadata ?? quest.traffic_metadata_sealed ?? null
                }
            }),
            new Promise((_, reject) => setTimeout(() => reject(new Error(ENROLL_TIMEOUT_ERROR)), 8000))
        ]);

        if (QuestActions && typeof QuestActions.fetchQuests === "function") {
            try { QuestActions.fetchQuests(); } catch {}
        }

        log(`Enrolled: ${questName}`, "success", true);
        quest.userStatus = quest.userStatus || {};
        quest.userStatus.enrolledAt = new Date().toISOString();
        const storeQuest = QuestsStore?.quests?.get(quest.id);
        if (storeQuest) {
            storeQuest.userStatus = storeQuest.userStatus || {};
            storeQuest.userStatus.enrolledAt = storeQuest.userStatus.enrolledAt || quest.userStatus.enrolledAt;
        }
        await sleep(500);
        return true;
    } catch (e: any) {
        console.error("[QuestManager]", e);
        const is429 = e?.status === 429;
        if (is429) {
            const retryAfterSec = typeof e?.body?.retry_after === "number"
                ? e.body.retry_after
                : typeof e?.headers?.["retry-after"] === "string"
                    ? parseFloat(e.headers["retry-after"])
                    : 60;
            markRateLimited(retryAfterSec);
            log(`⚠️ Rate limited on enrollment: Discord requires waiting ${formatRateLimitRemaining()}.`, "warn", true);
        } else if (e?.message === ENROLL_TIMEOUT_ERROR) {
            // The request may still succeed server-side, so don't blacklist the quest; refresh the store instead.
            try { QuestActions?.fetchQuests?.(); } catch { }
            log(`Enrollment timed out: ${questName}. Will retry on the next attempt.`, "warn", true);
        } else {
            failedEnrollmentQuestIds.add(quest.id);
            log(`Enrollment failed: ${questName}`, "error", true);
        }
        return false;
    }
}

export function calculateQuestETA(quest: Quest): number {
    const info = getTaskInfo(quest);
    if (!info.name) return 0;
    const remaining = Math.max(0, info.target - info.progress);
    if (info.name.includes("VIDEO")) {
        // Progress is limited both by the speed multiplier and by the server cap, which grows 1s per second.
        const speed = Math.max(1, settings.store.videoSpeed || 7);
        const speedLimited = Math.ceil(remaining / speed);
        const capLimited = info.target - getMaxAllowedVideoProgress(quest);
        return Math.max(speedLimited, capLimited);
    }
    return remaining;
}

export function formatETA(seconds: number): string {
    if (seconds <= 0) return "0s";
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    if (m === 0) return `${s}s`;
    if (s === 0) return `${m}m`;
    return `${m}m ${s}s`;
}

export function calculateTotalQueueETA(queue: Quest[], currentQuest: Quest | null): number {
    let totalSec = 0;
    if (currentQuest) {
        totalSec += calculateQuestETA(currentQuest);
    }
    for (const q of queue) {
        totalSec += calculateQuestETA(q);
        totalSec += (settings.store.delayBetweenQuests ?? 0);
    }
    return totalSec;
}

export async function claimQuestReward(quest: Quest): Promise<{ success: boolean; code?: string; }> {
    try {
        let code: string | undefined;
        if (QuestActions && typeof QuestActions.claimQuestReward === "function") {
            const res = await QuestActions.claimQuestReward(quest.id, 11);
            code = res?.code ?? res?.claim_code ?? res?.redemption_code ?? res?.body?.code;
        } else {
            const res = await withRetry(() => RestAPI.post({
                url: `/quests/${quest.id}/claim-reward`,
                body: {
                    platform: 0,
                    location: 11,
                    is_targeted: quest.isTargeted ?? quest.is_targeted ?? false,
                    metadata_sealed: null,
                    traffic_metadata_sealed: quest.trafficMetadata ?? quest.traffic_metadata_sealed ?? null
                }
            }));
            code = res?.body?.code ?? res?.body?.claim_code ?? res?.body?.redemption_code ?? (quest.userStatus as any)?.claim_code;
            if (quest.userStatus) quest.userStatus.claimedAt = new Date().toISOString();
        }

        const reward = getQuestReward(quest);
        const taskInfo = getTaskInfo(quest);
        const questName = getQuestName(quest);
        const expiresAt = getQuestExpiresAt(quest) || undefined;
        await addQuestToHistory(
            quest.id,
            questName,
            reward.name,
            reward.orbs,
            code,
            taskInfo.name,
            expiresAt
        );

        if (code) {
            log(`Reward claimed! Promo code saved: ${code} 🎁`, "success", true);
        } else {
            log(`Claim triggered: ${questName}`, "success", true);
        }
        return { success: true, code };
    } catch (e) {
        console.error("[QuestManager]", e);
        log("Failed to claim reward.", "warn", true);
        return { success: false };
    }
}
