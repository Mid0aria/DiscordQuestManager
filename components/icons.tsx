/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React } from "@webpack/common";

// Functions instead of JSX values: Vencord's JSX factory needs webpack, which isn't ready while modules load.
const ICONS = {
    play: () => <polygon points="6 3 20 12 6 21 6 3" />,
    pause: () => <><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></>,
    skip: () => <><polygon points="5 4 15 12 5 20 5 4" /><path d="M19 5v14" /></>,
    clock: () => <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
    gift: () => <path d="M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />,
    chart: () => <path d="M18 20V10M12 20V4M6 20v-6" />,
    sliders: () => <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />,
    terminal: () => <path d="M4 17l6-6-6-6M12 19h8" />,
    map: () => <path d="M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4zM8 2v16M16 6v16" />,
    globe: () => <><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>,
    zap: () => <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />,
    gamepad: () => <><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 12h4M8 10v4M15 13h.01M18 11h.01" /></>,
    shield: () => <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
    palette: () => <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />,
    copy: () => <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
    external: () => <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" />,
    plus: () => <path d="M12 5v14M5 12h14" />,
    minus: () => <path d="M5 12h14" />,
    check: () => <path d="M20 6L9 17l-5-5" />,
    x: () => <path d="M18 6L6 18M6 6l12 12" />,
    refresh: () => <path d="M21 2v6h-6M3 12a9 9 0 0 1 15-6.7L21 8M3 22v-6h6M21 12a9 9 0 0 1-15 6.7L3 16" />,
    search: () => <><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></>,
    trash: () => <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />,
    bell: () => <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />,
    plug: () => <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8z" />,
    save: () => <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8" />
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string; }) {
    return (
        <svg
            className={`vc-quest-icon${className ? ` ${className}` : ""}`}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            {ICONS[name]()}
        </svg>
    );
}
