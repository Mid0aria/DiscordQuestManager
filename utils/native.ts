/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PluginNative } from "@utils/types";

// Undefined on web builds, where native.ts isn't available.
export const Native = VencordNative.pluginHelpers?.QuestManager as PluginNative<typeof import("../native")> | undefined;
