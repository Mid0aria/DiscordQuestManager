/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, useEffect } from "@webpack/common";

import { clearNotifications, getNotifications, LogType, markNotificationsRead } from "../../core/state";
import { settings } from "../../settings";
import { ButtonCompat } from "../ButtonCompat";
import { Icon, IconName } from "../icons";

const TYPE_ICONS: Record<LogType, IconName> = {
    info: "bell",
    success: "check",
    warn: "clock",
    error: "x"
};

function formatTime(time: number): string {
    const date = new Date(time);
    const sameDay = date.toDateString() === new Date().toDateString();
    return sameDay
        ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
        : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function ActivityTab() {
    const notifications = getNotifications();

    // Viewing the tab marks everything as read, including entries that arrive while it is open.
    useEffect(() => {
        markNotificationsRead();
    }, [notifications[0]?.id]);

    const toastLevel = settings.def.logLevel.options.find(o => o.value === settings.store.logLevel)?.label ?? settings.store.logLevel;

    return (
        <div className="vc-quest-panel">
            <div className="vc-quest-activity-header">
                <h3 className="vc-quest-panel-title" style={{ margin: 0 }}>
                    <Icon name="bell" size={18} />
                    Activity <span className="vc-quest-count">{notifications.length}</span>
                </h3>
                <ButtonCompat
                    color={ButtonCompat.Colors.RED}
                    look={ButtonCompat.Looks.LINK}
                    onClick={clearNotifications}
                    disabled={notifications.length === 0}
                >
                    Clear
                </ButtonCompat>
            </div>
            <p className="vc-quest-activity-hint">Toasts: {toastLevel}. Change it under Settings → Notification Level.</p>

            <div className="vc-quest-list">
                {notifications.length === 0 ? (
                    <div className="vc-quest-empty-state">
                        <span>No notifications yet.</span>
                    </div>
                ) : (
                    notifications.map(n => (
                        <div key={n.id} className={`vc-quest-activity-item ${n.type}${n.read ? "" : " unread"}`}>
                            <Icon name={TYPE_ICONS[n.type]} size={14} className="vc-quest-activity-icon" />
                            <span className="vc-quest-activity-msg">{n.msg}</span>
                            <span className="vc-quest-activity-time">{formatTime(n.time)}</span>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
