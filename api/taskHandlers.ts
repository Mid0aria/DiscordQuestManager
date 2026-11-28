/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { FluxDispatcher, RestAPI, SelectedChannelStore, UserStore } from "@webpack/common";

import { withRetry } from "../core/http";
import { AppState, isRunning, log, sleep } from "../core/state";
import { ChannelStore, GuildChannelStore, RunningGameStore, StreamingStore, VoiceStateStore } from "../core/stores";
import { settings } from "../settings";
import { Quest, QuestTaskInfo } from "../types";
import { getMaxAllowedVideoProgress, getQuestName, getTaskApplicationId } from "./questApi";

const STALL_CHECK_INTERVAL_MS = 10_000;

function getStallTimeoutMin() {
    return Math.max(1, settings.store.stallTimeoutMin ?? 5);
}

// Tracks when progress last moved forward; paused time is excluded by calling touch() while paused.
function createStallWatch(initialProgress: number) {
    let best = initialProgress;
    let lastChange = Date.now();
    return {
        touch() { lastChange = Date.now(); },
        report(progress: number) {
            if (progress > best) {
                best = progress;
                lastChange = Date.now();
            }
        },
        isStalled() { return Date.now() - lastChange > getStallTimeoutMin() * 60_000; }
    };
}

function stallError() {
    return new Error(`No progress for ${getStallTimeoutMin()} minutes`);
}

export async function watchVideo(quest: Quest, taskInfo: QuestTaskInfo): Promise<void> {
    const baseSpeed = Math.max(1, settings.store.videoSpeed);
    const randomize = settings.store.randomizeProgress;
    let current = taskInfo.progress;
    const questName = getQuestName(quest);
    log(`Started video task: ${questName}`, "info", true);

    while (current < taskInfo.target && isRunning && !AppState.skipRequested) {
        await AppState.pauseManager.waitIfPaused();

        let speed = baseSpeed;
        if (randomize) {
            // 8% chance to simulate a short 1-2.5s buffering/human pause
            if (Math.random() < 0.08) {
                await sleep(1000 + Math.random() * 1500);
                await AppState.pauseManager.waitIfPaused();
                if (AppState.skipRequested) break;
            }
            speed = Math.max(1, baseSpeed * (0.75 + Math.random() * 0.50));
        }

        const step = Math.min(speed, taskInfo.target - current);
        // At most one request per second; wait longer while the server cap hasn't caught up with the next step.
        const waitSec = Math.max(1, current + step - getMaxAllowedVideoProgress(quest));

        AppState.nextHeartbeatTime = Date.now() + waitSec * 1000;
        await sleep(waitSec * 1000);
        await AppState.pauseManager.waitIfPaused();
        if (AppState.skipRequested || !isRunning) break;

        current = Math.min(taskInfo.target, current + step);
        const timestamp = Math.min(taskInfo.target, current + (randomize ? Math.random() * 0.5 : 0));
        const res = await withRetry(() => RestAPI.post({
            url: `/quests/${quest.id}/video-progress`,
            body: { timestamp }
        }));

        if ((res.body as any)?.completed_at || (res.body as any)?.user_status?.completed_at) break;
    }

    if (isRunning && !AppState.skipRequested) {
        AppState.nextHeartbeatTime = null;
        await withRetry(() => RestAPI.post({
            url: `/quests/${quest.id}/video-progress`,
            body: { timestamp: taskInfo.target }
        }));
    }
}

export async function spoofDispatcherEvent(
    quest: Quest,
    taskInfo: QuestTaskInfo,
    spooferSetup: () => () => void,
    onHeartbeatTick?: () => void
): Promise<void> {
    const questName = getQuestName(quest);
    if (typeof (window as any).DiscordNative === "undefined") {
        log(`This task cannot be done in browser: ${questName}`, "error", true);
        throw new Error("Requires desktop app.");
    }

    const cleanup = spooferSetup();
    const remaining = Math.ceil((taskInfo.target - taskInfo.progress) / 60);
    log(`Detected ${questName}. Estimated time: ${remaining} minutes...`, "warn", true);

    AppState.nextHeartbeatTime = Date.now() + 60000;

    return new Promise<void>((resolve, reject) => {
        let finished = false;
        const stall = createStallWatch(taskInfo.progress);

        const stallTimer = setInterval(() => {
            if (AppState.pauseManager.isPaused) stall.touch();
            else if (stall.isStalled()) finish(stallError());
        }, STALL_CHECK_INTERVAL_MS);

        const listener = (data: any) => {
            if (finished) return;

            if (!isRunning) {
                finish();
                return;
            }
            if (data?.questId && data.questId !== quest.id) return;
            if (AppState.pauseManager.isPaused) return;

            AppState.nextHeartbeatTime = Date.now() + 60000;

            if (settings.store.stealthMode) {
                try {
                    onHeartbeatTick?.();
                } catch { }
            }

            const configVersion = quest.config.configVersion ?? quest.config.config_version ?? 2;
            const status = data?.userStatus ?? data?.user_status;
            const progress = configVersion === 1
                ? (status?.streamProgressSeconds ?? status?.stream_progress_seconds ?? 0)
                : Math.floor(status?.progress?.[taskInfo.name!]?.value ?? 0);

            stall.report(progress);
            if (progress >= taskInfo.target) finish();
        };

        function finish(error?: Error) {
            if (finished) return;
            finished = true;
            clearInterval(stallTimer);
            cleanup();
            AppState.nextHeartbeatTime = null;
            AppState.spoofers.cancelActiveTask = null;
            // Without this, resuming between quests would re-install this quest's spoof.
            AppState.spoofers.setupGame = null;
            AppState.spoofers.setupStream = null;
            FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", listener);
            if (error) reject(error);
            else resolve();
        }

        // Lets the worker force this task to end immediately (e.g. on plugin stop)
        // instead of waiting for a heartbeat event that may never arrive once the spoof is torn down.
        AppState.spoofers.cancelActiveTask = () => finish();
        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", listener);
    });
}

export async function playDesktop(quest: Quest, taskInfo: QuestTaskInfo): Promise<void> {
    const questName = getQuestName(quest);
    const appId = getTaskApplicationId(quest, taskInfo.name!);
    if (!appId) {
        log(`Could not determine application ID for: ${questName}`, "error", true);
        throw new Error("Missing application ID.");
    }
    const res = await withRetry(() => RestAPI.get({ url: `/applications/public?application_ids=${appId}` }));
    const appData = (res.body as any[])?.[0];
    if (!appData) {
        log(`Application data not found for: ${questName} (App ID: ${appId})`, "error", true);
        throw new Error(`Application data not found for ID: ${appId}`);
    }
    const platform = (window as any).DiscordNative?.process?.platform ?? "win32";
    const exeName = appData.executables?.find((x: any) => x.os === platform)?.name?.replace(">", "")
        ?? appData.executables?.find((x: any) => x.os === "win32")?.name?.replace(">", "")
        ?? appData.name.replace(/[/\\:*?"<>|]/g, "");

    const isWindows = platform !== "darwin" && platform !== "linux";
    const fakeGame = {
        cmdLine: isWindows
            ? `C:\\Program Files\\${appData.name}\\${exeName}`
            : `/Applications/${appData.name}.app/Contents/MacOS/${exeName}`,
        exeName,
        exePath: isWindows
            ? `c:/program files/${appData.name.toLowerCase()}/${exeName}`
            : `/applications/${appData.name.toLowerCase()}.app/contents/macos/${exeName}`,
        hidden: false,
        isLauncher: false,
        id: appId,
        name: appData.name,
        pid: 1337,
        pidPath: [1337],
        processName: appData.name,
        start: Date.now(),
        lastFocused: Date.now()
    };
    const realGames = RunningGameStore.getRunningGames();

    return spoofDispatcherEvent(quest, taskInfo, () => {
        const setupGame = () => {
            const originalGetGames = RunningGameStore.getRunningGames;
            const originalGetGameForPID = RunningGameStore.getGameForPID;

            RunningGameStore.getRunningGames = () => [fakeGame];
            RunningGameStore.getGameForPID = () => fakeGame;
            AppState.spoofers.getRealRunningGames = () => originalGetGames.call(RunningGameStore);
            FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: realGames, added: [fakeGame], games: [fakeGame] });

            AppState.spoofers.restoreGame = () => {
                RunningGameStore.getRunningGames = originalGetGames;
                RunningGameStore.getGameForPID = originalGetGameForPID;
                AppState.spoofers.getRealRunningGames = null;
                FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: [fakeGame], added: [], games: [] });
                AppState.spoofers.restoreGame = null;
            };

            return AppState.spoofers.restoreGame!;
        };
        AppState.spoofers.setupGame = setupGame;
        return setupGame();
    }, () => {
        fakeGame.lastFocused = Date.now();
    });
}

export async function streamDesktop(quest: Quest, taskInfo: QuestTaskInfo): Promise<void> {
    const questName = getQuestName(quest);
    const appId = getTaskApplicationId(quest, taskInfo.name!);
    if (!appId) {
        log(`Could not determine application ID for: ${questName}`, "error", true);
        throw new Error("Missing application ID.");
    }

    // Check voice channel and viewer count
    try {
        const voiceChannelId = SelectedChannelStore?.getVoiceChannelId?.();
        if (voiceChannelId && VoiceStateStore?.getVoiceStatesForChannel) {
            const states = VoiceStateStore.getVoiceStatesForChannel(voiceChannelId);
            const myId = UserStore?.getCurrentUser?.()?.id;
            const otherUsers = Object.values(states || {}).filter((s: any) => s.userId !== myId);
            if (otherUsers.length === 0) {
                log(`Notice (${questName}): No other viewers detected in voice channel. Discord may require at least 1 viewer to progress stream quests.`, "warn", true);
            }
        }
    } catch { }

    const originalFunc = StreamingStore.getStreamerActiveStreamMetadata;

    return spoofDispatcherEvent(quest, taskInfo, () => {
        const setupStream = () => {
            StreamingStore.getStreamerActiveStreamMetadata = () => ({
                id: appId,
                pid: 1337,
                sourceName: null
            });
            AppState.spoofers.restoreStream = () => {
                StreamingStore.getStreamerActiveStreamMetadata = originalFunc;
                AppState.spoofers.restoreStream = null;
            };
            return AppState.spoofers.restoreStream!;
        };
        AppState.spoofers.setupStream = setupStream;
        return setupStream();
    });
}

export async function playActivity(quest: Quest, taskInfo: QuestTaskInfo): Promise<void> {
    const questName = getQuestName(quest);
    const channelId =
        ChannelStore.getSortedPrivateChannels()[0]?.id ??
        (Object.values(GuildChannelStore.getAllGuilds()) as any[]).find(x => x?.VOCAL?.length > 0)?.VOCAL?.[0]?.channel?.id;
    if (!channelId) {
        log(`No DM or voice channel available to send activity heartbeats for: ${questName}`, "error", true);
        throw new Error("No channel available for activity heartbeat.");
    }

    const streamKey = `call:${channelId}:1`;
    let current = taskInfo.progress;
    const stall = createStallWatch(current);

    const waitIfPaused = async () => {
        if (!AppState.pauseManager.isPaused) return;
        await AppState.pauseManager.waitIfPaused();
        stall.touch();
    };

    log(`Started activity task: ${questName}`, "info", true);

    while (current < taskInfo.target && isRunning && !AppState.skipRequested) {
        await waitIfPaused();
        if (AppState.skipRequested) break;

        const res = await withRetry(() => RestAPI.post({
            url: `/quests/${quest.id}/heartbeat`,
            body: { stream_key: streamKey, terminal: false }
        }));
        current = (res.body as any)?.progress?.PLAY_ACTIVITY?.value ?? current;
        stall.report(current);
        if (current >= taskInfo.target) break;
        if (stall.isStalled()) throw stallError();

        const baseInterval = settings.store.activityInterval;
        const interval = settings.store.randomizeProgress ? baseInterval * (0.85 + Math.random() * 0.3) : baseInterval;

        AppState.nextHeartbeatTime = Date.now() + (interval * 1000);
        await sleep(interval * 1000);
        await waitIfPaused();
    }

    if (isRunning && !AppState.skipRequested) {
        AppState.nextHeartbeatTime = null;
        await withRetry(() => RestAPI.post({
            url: `/quests/${quest.id}/heartbeat`,
            body: { stream_key: streamKey, terminal: true }
        }));
    }
}
