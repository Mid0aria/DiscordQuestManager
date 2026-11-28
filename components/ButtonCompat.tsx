/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button, ButtonProps, ButtonSize, TextButton, TextButtonProps } from "@components/Button";
import type { ComponentPropsWithRef, ReactNode } from "react";

export const ButtonCompatSizes = {
    SMALL: "small",
    MEDIUM: "medium",
    LARGE: "medium",
    XLARGE: "medium",
    NONE: "min",
    MIN: "min"
} as const;

export const ButtonCompatColors = {
    BRAND: "BRAND",
    PRIMARY: "PRIMARY",
    RED: "RED",
    TRANSPARENT: "TRANSPARENT",
    CUSTOM: "CUSTOM",
    GREEN: "GREEN",
    LINK: "LINK",
    WHITE: "WHITE"
} as const;

export const ButtonCompatLooks = {
    FILLED: "",
    LINK: "LINK",
    OUTLINED: "OUTLINED"
} as const;

const ButtonColorMapping: Record<string, ButtonProps["variant"]> = {
    BRAND: "primary",
    PRIMARY: "secondary",
    RED: "dangerPrimary",
    TRANSPARENT: "secondary",
    CUSTOM: "none",
    GREEN: "positive",
    LINK: "link",
    WHITE: "overlayPrimary"
};

const TextButtonPropsColorMapping: Record<string, TextButtonProps["variant"]> = {
    BRAND: "primary",
    PRIMARY: "primary",
    RED: "danger",
    TRANSPARENT: "secondary",
    CUSTOM: "secondary",
    GREEN: "primary",
    LINK: "link",
    WHITE: "secondary"
};

export type ButtonCompatProps = ComponentPropsWithRef<"button"> & {
    look?: string;
    color?: string;
    size?: string;
    children?: ReactNode;
};

export function ButtonCompat({
    look,
    color = "BRAND",
    size = "medium",
    ...restProps
}: ButtonCompatProps) {
    if (look === "LINK") {
        const textVariant = TextButtonPropsColorMapping[color] ?? "primary";
        return <TextButton variant={textVariant} {...(restProps as TextButtonProps)} />;
    }

    const btnVariant = (look === "OUTLINED" && color === "PRIMARY")
        ? "secondary"
        : (ButtonColorMapping[color] ?? "primary");
    const btnSize = (ButtonCompatSizes[size as keyof typeof ButtonCompatSizes] || size || "medium") as ButtonSize;

    return <Button variant={btnVariant} size={btnSize} {...(restProps as ButtonProps)} />;
}

ButtonCompat.Sizes = ButtonCompatSizes;
ButtonCompat.Colors = ButtonCompatColors;
ButtonCompat.Looks = ButtonCompatLooks;

