/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { useEffect, useReducer } from "@webpack/common";

import { AppState, isCurrentlyRateLimited, subscribeState } from "./state";
import { QuestsStore } from "./stores";
import { getVpnScannerState } from "./vpnScanner";

/**
 * Re-renders the calling component whenever plugin state or Discord's quest store changes.
 * While something is counting down (running worker, rate limit, scan) it also ticks once per second.
 */
export function useQuestState(): void {
    const [, forceUpdate] = useReducer((n: number) => n + 1, 0);

    useEffect(() => {
        const unsubscribe = subscribeState(forceUpdate);
        QuestsStore?.addChangeListener?.(forceUpdate);
        return () => {
            unsubscribe();
            QuestsStore?.removeChangeListener?.(forceUpdate);
        };
    }, []);

    const ticking = AppState.activeWorker || isCurrentlyRateLimited() || getVpnScannerState().isScanning;
    useEffect(() => {
        if (!ticking) return;
        const id = setInterval(forceUpdate, 1000);
        return () => clearInterval(id);
    }, [ticking]);
}
