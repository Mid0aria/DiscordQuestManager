/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, showToast } from "@webpack/common";

import { markRewardCodeUsed, QuestHistoryEntry, UserStats } from "../../core/db";
import { ORB_ICON_URL } from "../../types";
import { getRedeemInfo } from "../../utils/redeem";
import { ButtonCompat } from "../ButtonCompat";
import { Icon } from "../icons";

export type VaultFilter = "all" | "unused" | "used";

const DAY_MS = 24 * 60 * 60 * 1000;

function getVaultPlatform(entry: QuestHistoryEntry): string | null {
    if (!entry.code) return null;
    const platform = getRedeemInfo(entry.code, entry.name, entry.rewardName)?.platform;
    return !platform || platform === "External" ? "Other" : platform;
}

function downloadFile(content: string, type: string, fileName: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
}

// The stored date is when the quest ends, not when the code expires (Discord doesn't expose that), so label it as such.
function QuestEndBadge({ expiresAt }: { expiresAt: string; }) {
    const remainingMs = new Date(expiresAt).getTime() - Date.now();
    const title = `Quest ends: ${new Date(expiresAt).toLocaleString()}`;
    if (remainingMs <= 0) return <span className="vc-quest-badge danger" title={title}>Quest ended</span>;

    const days = Math.floor(remainingMs / DAY_MS);
    const hours = Math.floor((remainingMs % DAY_MS) / (60 * 60 * 1000));
    return (
        <span className={`vc-quest-badge ${days <= 3 ? "danger" : "warning"}`} title={title}>
            Quest ends in {days > 0 ? `${days}d` : `${hours}h`}
        </span>
    );
}

interface VaultTabProps {
    userStats: UserStats | null;
    reloadStats: () => Promise<void>;
    vaultFilter: VaultFilter;
    setVaultFilter: (value: VaultFilter) => void;
    platformFilter: string | null;
    setPlatformFilter: (value: string | null) => void;
}

export function VaultTab({ userStats, reloadStats, vaultFilter, setVaultFilter, platformFilter, setPlatformFilter }: VaultTabProps) {
    const history = userStats?.history ?? [];

    const platformCounts: Record<string, number> = {};
    for (const h of history) {
        const platform = getVaultPlatform(h);
        if (platform) platformCounts[platform] = (platformCounts[platform] ?? 0) + 1;
    }

    const vaultList = history.filter(h => {
        if (!h.code && h.rewardName === "Unknown Reward") return false;
        if (platformFilter && getVaultPlatform(h) !== platformFilter) return false;
        if (vaultFilter === "unused") return h.code && !h.codeUsed;
        if (vaultFilter === "used") return h.code && h.codeUsed;
        return true;
    });

    const exportCodesTxt = () => {
        const codes = history.filter(h => h.code);
        if (codes.length === 0) {
            showToast({ text: "No promo codes found to export." });
            return;
        }

        const lines = codes.map(c => `Quest: ${c.name}\nReward: ${c.rewardName}\nCode: ${c.code}\nStatus: ${c.codeUsed ? "USED" : "AVAILABLE"}${c.expiresAt ? `\nExpires: ${new Date(c.expiresAt).toLocaleString()}` : ""}\nDate: ${new Date(c.date).toLocaleString()}\n-------------------------`);
        downloadFile(lines.join("\n\n"), "text/plain", `quest-manager-promo-codes-${new Date().toISOString().slice(0, 10)}.txt`);
    };

    const copyCode = (code: string) => {
        navigator.clipboard.writeText(code).then(() => {
            showToast({ text: "Code copied to clipboard! 📋", variant: "success" });
        }).catch(() => {
            showToast({ text: "Failed to copy code.", variant: "critical" });
        });
    };

    const handleQuickRedeem = (code: string, questName: string, rewardName: string) => {
        const info = getRedeemInfo(code, questName, rewardName);
        if (!info) return;

        navigator.clipboard.writeText(code).then(() => {
            showToast({ text: `Code copied! Opening ${info.platform}... 🚀`, variant: "success" });
        }).catch(() => {
            showToast({ text: `Opening ${info.platform}... 🚀` });
        });

        window.open(info.url, "_blank");
    };

    const toggleCodeUsed = async (questId: string, currentUsed: boolean) => {
        await markRewardCodeUsed(questId, !currentUsed);
        await reloadStats();
    };

    return (
        <div className="vc-quest-vault-container">
            <div className="vc-quest-vault-header">
                <div className="vc-quest-filter-chips">
                    <button className={`vc-quest-chip ${vaultFilter === "all" ? "active" : ""}`} onClick={() => setVaultFilter("all")}>
                        All Rewards ({history.length})
                    </button>
                    <button className={`vc-quest-chip ${vaultFilter === "unused" ? "active" : ""}`} onClick={() => setVaultFilter("unused")}>
                        Available Codes
                    </button>
                    <button className={`vc-quest-chip ${vaultFilter === "used" ? "active" : ""}`} onClick={() => setVaultFilter("used")}>
                        Used Codes
                    </button>
                    {Object.keys(platformCounts).length > 0 && <span className="vc-quest-chip-divider" />}
                    {Object.entries(platformCounts).map(([platform, count]) => (
                        <button
                            key={platform}
                            className={`vc-quest-chip ${platformFilter === platform ? "active" : ""}`}
                            onClick={() => setPlatformFilter(platformFilter === platform ? null : platform)}
                        >
                            {platform} ({count})
                        </button>
                    ))}
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                    <ButtonCompat color={ButtonCompat.Colors.PRIMARY} look={ButtonCompat.Looks.FILLED} size={ButtonCompat.Sizes.SMALL} onClick={exportCodesTxt}>
                        Export TXT
                    </ButtonCompat>
                </div>
            </div>

            <div className="vc-quest-vault-list">
                {vaultList.length === 0 ? (
                    <div className="vc-quest-empty-state" style={{ padding: "40px 0" }}>
                        <span>No claimed promo codes or rewards found.</span>
                    </div>
                ) : (
                    vaultList.map(h => {
                        const redeem = h.code ? getRedeemInfo(h.code, h.name, h.rewardName) : null;
                        return (
                            <div key={h.id} className={`vc-quest-vault-card ${h.codeUsed ? "used" : ""}`}>
                                <div className="vc-quest-vault-card-main">
                                    <div className="vc-quest-vault-card-title">
                                        <span>{h.name}</span>
                                        {h.expiresAt && h.code && !h.codeUsed && <QuestEndBadge expiresAt={h.expiresAt} />}
                                        {h.codeUsed && <span className="vc-quest-badge-used">USED</span>}
                                    </div>
                                    <div className="vc-quest-vault-card-reward">
                                        {h.orbs > 0 ? (
                                            <span className="vc-quest-inline-icon">
                                                <video src={ORB_ICON_URL} autoPlay loop muted playsInline width="14" height="14" style={{ pointerEvents: "none" }} />
                                                {h.orbs} Orbs
                                            </span>
                                        ) : (
                                            <span className="vc-quest-inline-icon"><Icon name="gift" size={14} /> {h.rewardName}</span>
                                        )}
                                        <span style={{ opacity: 0.6 }}>• {new Date(h.date).toLocaleDateString()}</span>
                                    </div>
                                    {h.code && (
                                        <div className="vc-quest-code-box">
                                            <code>{h.code}</code>
                                        </div>
                                    )}
                                </div>
                                <div className="vc-quest-vault-card-actions">
                                    {h.code && (
                                        <>
                                            <ButtonCompat color={ButtonCompat.Colors.BRAND} size={ButtonCompat.Sizes.SMALL} onClick={() => copyCode(h.code!)}>
                                                <Icon name="copy" size={14} /> Copy
                                            </ButtonCompat>
                                            {redeem && (
                                                <ButtonCompat
                                                    color={ButtonCompat.Colors.GREEN}
                                                    size={ButtonCompat.Sizes.SMALL}
                                                    onClick={() => handleQuickRedeem(h.code!, h.name, h.rewardName)}
                                                    title={`Copy code & open ${redeem.platform} redemption page`}
                                                >
                                                    <Icon name="external" size={14} /> {redeem.label}
                                                </ButtonCompat>
                                            )}
                                            <ButtonCompat
                                                color={h.codeUsed ? ButtonCompat.Colors.PRIMARY : ButtonCompat.Colors.GREEN}
                                                look={ButtonCompat.Looks.LINK}
                                                size={ButtonCompat.Sizes.SMALL}
                                                onClick={() => toggleCodeUsed(h.id, !!h.codeUsed)}
                                            >
                                                {h.codeUsed ? "Mark Unused" : "Mark Used"}
                                            </ButtonCompat>
                                        </>
                                    )}
                                </div>
                            </div>
                        );
                    })
                )}
            </div>
        </div>
    );
}
