/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { QuestHistoryEntry, UserStats } from "../core/db";

export interface ImportResult {
    added: number;
    updated: number;
    skipped: number;
}

const isOptional = (value: unknown, type: "string" | "boolean") => value === undefined || typeof value === type;

// Optional fields are checked too: the stats view calls string methods on them and would crash on bad data.
function isHistoryEntry(value: any): value is QuestHistoryEntry {
    return value != null
        && typeof value.id === "string"
        && typeof value.name === "string"
        && typeof value.date === "string"
        && typeof value.rewardName === "string"
        && typeof value.orbs === "number"
        && isOptional(value.code, "string")
        && isOptional(value.taskType, "string")
        && isOptional(value.expiresAt, "string")
        && isOptional(value.codeUsed, "boolean");
}

/** Returns the history entries of an exported stats file, or null when the file isn't one. */
export function parseExportedStats(data: unknown): { userId?: string; entries: unknown[]; } | null {
    if (data == null || typeof data !== "object" || !Array.isArray((data as any).history)) return null;
    const { userId, history } = data as { userId?: unknown; history: unknown[]; };
    return { userId: typeof userId === "string" ? userId : undefined, entries: history };
}

/**
 * Merges imported entries into stats in place. Unknown quests are added and counted towards the totals;
 * known quests keep their local data and only gain a missing code or a used flag.
 */
export function mergeImportedHistory(stats: UserStats, entries: unknown[]): ImportResult {
    const result: ImportResult = { added: 0, updated: 0, skipped: 0 };
    const byId = new Map(stats.history.map(h => [h.id, h]));

    for (const entry of entries) {
        if (!isHistoryEntry(entry)) {
            result.skipped++;
            continue;
        }

        const existing = byId.get(entry.id);
        if (!existing) {
            const added: QuestHistoryEntry = { ...entry, codeUsed: !!entry.codeUsed };
            stats.history.push(added);
            byId.set(added.id, added);
            stats.totalQuests += 1;
            stats.totalOrbs += entry.orbs;
            result.added++;
            continue;
        }

        let changed = false;
        if (entry.code && !existing.code) {
            existing.code = entry.code;
            changed = true;
        }
        if (entry.codeUsed && !existing.codeUsed) {
            existing.codeUsed = true;
            changed = true;
        }
        if (changed) result.updated++;
    }

    stats.history.sort((a, b) => b.date.localeCompare(a.date));
    return result;
}
