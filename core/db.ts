/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { UserStore } from "@webpack/common";

import { ImportResult, mergeImportedHistory } from "../utils/historyImport";
import { bumpHistoryVersion } from "./state";

export interface QuestHistoryEntry {
    id: string;
    name: string;
    date: string;
    rewardName: string;
    orbs: number;
    code?: string;
    codeUsed?: boolean;
    taskType?: string;
    expiresAt?: string;
}

export interface UserStats {
    userId: string;
    totalQuests: number;
    totalOrbs: number;
    history: QuestHistoryEntry[];
}

const DB_NAME = "QuestManagerDB";
const DB_VERSION = 1;
const STORE_NAME = "stats";

let dbPromise: Promise<IDBDatabase> | null = null;

function getDB(): Promise<IDBDatabase> {
    dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: "userId" });
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onclose = () => { dbPromise = null; };
            db.onversionchange = () => {
                db.close();
                dbPromise = null;
            };
            resolve(db);
        };
        req.onerror = () => {
            dbPromise = null;
            reject(req.error);
        };
    });
    return dbPromise;
}

function getUserId() {
    return UserStore?.getCurrentUser()?.id || "unknown";
}

function emptyStats(userId: string): UserStats {
    return { userId, totalQuests: 0, totalOrbs: 0, history: [] };
}

export async function getUserStats(): Promise<UserStats> {
    const userId = getUserId();
    const db = await getDB();
    return new Promise((resolve, reject) => {
        const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(userId);
        req.onsuccess = () => resolve(req.result ?? emptyStats(userId));
        req.onerror = () => reject(req.error);
    });
}

// Reads and writes inside a single transaction so concurrent updates can't overwrite each other.
// The mutator returns false when nothing changed to skip the write.
async function updateUserStats(mutate: (stats: UserStats) => boolean | void): Promise<void> {
    const userId = getUserId();
    const db = await getDB();
    return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(userId);
        req.onsuccess = () => {
            const stats: UserStats = req.result ?? emptyStats(userId);
            if (mutate(stats) !== false) store.put(stats);
        };
        tx.oncomplete = () => {
            bumpHistoryVersion();
            resolve();
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

export function addQuestToHistory(
    questId: string,
    questName: string,
    rewardName: string,
    orbs: number,
    code?: string,
    taskType?: string,
    expiresAt?: string
): Promise<void> {
    return updateUserStats(stats => {
        const existing = stats.history.find(x => x.id === questId);
        if (existing) {
            if (!code || existing.code) return false;
            existing.code = code;
            if (expiresAt && !existing.expiresAt) existing.expiresAt = expiresAt;
            return;
        }

        stats.totalQuests += 1;
        stats.totalOrbs += orbs;
        stats.history.unshift({
            id: questId,
            name: questName,
            date: new Date().toISOString(),
            rewardName,
            orbs,
            code,
            codeUsed: false,
            taskType,
            expiresAt
        });
    });
}

export function markRewardCodeUsed(questId: string, used: boolean): Promise<void> {
    return updateUserStats(stats => {
        const item = stats.history.find(x => x.id === questId);
        if (!item) return false;
        item.codeUsed = used;
    });
}

/** Merges entries from an exported history file into the current user's history. */
export async function importHistoryEntries(entries: unknown[]): Promise<ImportResult> {
    let result: ImportResult = { added: 0, updated: 0, skipped: 0 };
    await updateUserStats(stats => {
        result = mergeImportedHistory(stats, entries);
        return result.added + result.updated > 0;
    });
    return result;
}

export async function clearUserHistory(): Promise<void> {
    const userId = getUserId();
    const db = await getDB();
    return new Promise<void>((resolve, reject) => {
        const req = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).delete(userId);
        req.onsuccess = () => {
            bumpHistoryVersion();
            resolve();
        };
        req.onerror = () => reject(req.error);
    });
}
