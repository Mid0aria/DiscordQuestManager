/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";
import { relaunch } from "@utils/native";
import { Alerts, showToast } from "@webpack/common";

import { log } from "../core/state";
import { Native } from "../utils/native";

export let newCommits: any[] = [];
export let isOutdated = false;

async function unwrap(promise: Promise<any>) {
    const res = await promise;
    if (res.ok) return res.value;
    console.error("[QuestManager Updater Error]", res.error || res.message);
    return null;
}

export async function checkForUpdates() {
    if (!Native) return false;

    const changes = await unwrap(Native.questManagerGetNewCommits());
    if (!changes || changes.length === 0) {
        isOutdated = false;
        return false;
    }

    newCommits = changes;
    isOutdated = true;
    return true;
}

export async function applyUpdate() {
    if (!Native) return;

    showToast({ text: "Downloading QuestManager update..." });

    const pullRes = await Native.questManagerUpdate();
    if (!pullRes.ok) {
        log(`Update failed: ${pullRes.message}`, "error", true);
        return;
    }

    const { VencordNative } = (window as any);
    if (VencordNative && VencordNative.updater) {
        showToast({ text: "Rebuilding Vencord..." });
        const buildRes = await VencordNative.updater.rebuild();
        if (!buildRes.ok) {
            log("Build failed. You may need to manually build Vencord.", "error", true);
            return;
        }

        log("Update successful! Restart Discord to apply changes.", "success", true);
        Alerts.show({
            title: "QuestManager updated",
            body: "Restart Discord now to apply the update?",
            confirmText: "Restart now",
            cancelText: "Later",
            onConfirm: relaunch
        });
    }
}

export async function checkForUpdatesAndNotify() {
    const outdated = await checkForUpdates();
    if (outdated && newCommits.length > 0) {
        log(`QuestManager Update Available! (${newCommits.length} new changes)`, "warn", false);

        if (showNotification) {
            showNotification({
                title: "QuestManager Update",
                body: `There are ${newCommits.length} new updates available. Click here to update now!`,
                onClick: () => applyUpdate()
            });
        }
    }
}
