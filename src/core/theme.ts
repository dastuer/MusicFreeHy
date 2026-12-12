import { atom, getDefaultStore, useAtomValue, useSetAtom } from "jotai";
import { useEffect } from "react";
import { syncNativeSystemBars } from "./native";

/**
 * 主题系统：统一深/浅双色分层与语义 Token（保留网易云品牌红，强化现代流媒体层次）。
 * 启动期通过 index.html + initThemeSync() 同步落位，避免首屏闪烁，并联动原生系统栏图标明暗。
 */

export type ThemeType = "light" | "dark";
export type ThemeSetting = ThemeType | "auto";

function readSavedTheme(): ThemeSetting {
    try {
        const raw = localStorage.getItem("theme");
        if (raw === "light" || raw === "dark" || raw === "auto") {
            return raw;
        }
    } catch {
        // ignore storage read error
    }
    return "dark";
}

export function resolveTheme(setting: ThemeSetting): ThemeType {
    if (setting !== "auto") {
        return setting;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export const themeSettingAtom = atom<ThemeSetting>(readSavedTheme());
export const resolvedThemeAtom = atom<ThemeType>(resolveTheme(readSavedTheme()));

export const lightTheme = {
    primary: "#ec4141",
    primarySoft: "rgba(236, 65, 65, 0.11)",
    primaryBorder: "rgba(236, 65, 65, 0.34)",
    primaryRing: "rgba(236, 65, 65, 0.22)",
    pageBackground: "#f5f6f8",
    elevatedBackground: "#ffffff",
    cardBackground: "#ffffff",
    surfaceMuted: "#eceef2",
    hoverBackground: "rgba(15, 23, 42, 0.05)",
    activeBackground: "rgba(15, 23, 42, 0.09)",
    text: "#18191c",
    textSecondary: "#5c606a",
    textTertiary: "#8a8f99",
    textPlaceholder: "#9ca3af",
    divider: "rgba(15, 23, 42, 0.08)",
    borderStrong: "rgba(15, 23, 42, 0.14)",
    mask: "rgba(15, 18, 24, 0.44)",
    glassBackground: "rgba(255, 255, 255, 0.88)",
    success: "#1ea660",
    successSoft: "rgba(30, 166, 96, 0.12)",
    shadowSm: "0 2px 8px rgba(15, 23, 42, 0.06)",
    shadowMd: "0 8px 24px rgba(15, 23, 42, 0.1)",
    shadowLg: "0 14px 38px rgba(15, 23, 42, 0.16)",
    toastBackground: "rgba(24, 25, 28, 0.94)",
    toastText: "#ffffff",
    toastBorder: "rgba(255, 255, 255, 0.08)",
    downloadMask: "rgba(15, 23, 42, 0.08)",
    downloadMaskFail: "rgba(236, 65, 65, 0.14)",
};

export const darkTheme = {
    primary: "#ea3d3d",
    primarySoft: "rgba(234, 61, 61, 0.16)",
    primaryBorder: "rgba(234, 61, 61, 0.42)",
    primaryRing: "rgba(234, 61, 61, 0.28)",
    pageBackground: "#111214",
    elevatedBackground: "#202227",
    cardBackground: "#1a1b1f",
    surfaceMuted: "#282a31",
    hoverBackground: "rgba(255, 255, 255, 0.07)",
    activeBackground: "rgba(255, 255, 255, 0.12)",
    text: "#f1f2f5",
    textSecondary: "#a7acb8",
    textTertiary: "#767b87",
    textPlaceholder: "#636874",
    divider: "rgba(255, 255, 255, 0.08)",
    borderStrong: "rgba(255, 255, 255, 0.14)",
    mask: "rgba(0, 0, 0, 0.62)",
    glassBackground: "rgba(28, 30, 35, 0.88)",
    success: "#28b86e",
    successSoft: "rgba(40, 184, 110, 0.15)",
    shadowSm: "0 2px 10px rgba(0, 0, 0, 0.26)",
    shadowMd: "0 10px 28px rgba(0, 0, 0, 0.38)",
    shadowLg: "0 18px 46px rgba(0, 0, 0, 0.52)",
    toastBackground: "rgba(38, 40, 48, 0.96)",
    toastText: "#f5f6f8",
    toastBorder: "rgba(255, 255, 255, 0.12)",
    downloadMask: "rgba(255, 255, 255, 0.1)",
    downloadMaskFail: "rgba(234, 61, 61, 0.18)",
};

const themeVars: Record<keyof typeof lightTheme, string> = {
    primary: "--primary-color",
    primarySoft: "--primary-soft",
    primaryBorder: "--primary-border",
    primaryRing: "--primary-ring",
    pageBackground: "--page-bg",
    elevatedBackground: "--bg-elev",
    cardBackground: "--bg-card",
    surfaceMuted: "--bg-muted",
    hoverBackground: "--hover-bg",
    activeBackground: "--active-bg",
    text: "--text-color",
    textSecondary: "--text-secondary",
    textTertiary: "--text-tertiary",
    textPlaceholder: "--text-placeholder",
    divider: "--divider",
    borderStrong: "--border-strong",
    mask: "--mask",
    glassBackground: "--glass-bg",
    success: "--success-color",
    successSoft: "--success-soft",
    shadowSm: "--shadow-sm",
    shadowMd: "--shadow-md",
    shadowLg: "--shadow-lg",
    toastBackground: "--toast-bg",
    toastText: "--toast-text",
    toastBorder: "--toast-border",
    downloadMask: "--dl-mask",
    downloadMaskFail: "--dl-mask-fail",
};

/** 沉浸暗色浮层（如全屏播放页）计数：打开期间强制系统栏使用浅色图标 */
let darkBarOverrideCount = 0;

function syncBarWithCurrentTheme(theme: ThemeType) {
    void syncNativeSystemBars(darkBarOverrideCount > 0 ? "dark" : theme);
}

/** 沉浸暗色页面打开/关闭时调用，保证浅色模式下进入播放页也能看清状态栏 */
export function setSystemBarDarkOverride(active: boolean) {
    darkBarOverrideCount = Math.max(0, darkBarOverrideCount + (active ? 1 : -1));
    const current = getDefaultStore().get(resolvedThemeAtom);
    syncBarWithCurrentTheme(current);
}

function applyTheme(type: ThemeType) {
    const theme = type === "dark" ? darkTheme : lightTheme;
    const root = document.documentElement;
    (Object.keys(themeVars) as (keyof typeof lightTheme)[]).forEach((key) => {
        root.style.setProperty(themeVars[key], theme[key]);
    });
    root.dataset.theme = type;
    root.style.backgroundColor = theme.pageBackground;
    getDefaultStore().set(resolvedThemeAtom, type);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
        meta.setAttribute("content", theme.pageBackground);
    }
    syncBarWithCurrentTheme(type);
}

/** 渲染前同步执行一次，避免首屏闪烁 */
export function initThemeSync(): ThemeType {
    const saved = readSavedTheme();
    const resolved = resolveTheme(saved);
    getDefaultStore().set(themeSettingAtom, saved);
    applyTheme(resolved);
    return resolved;
}

export function useThemeSetup() {
    const setThemeSetting = useSetAtom(themeSettingAtom);

    useEffect(() => {
        const saved = readSavedTheme();
        setThemeSetting(saved);
        applyTheme(resolveTheme(saved));

        const media = window.matchMedia("(prefers-color-scheme: dark)");
        const handler = () => {
            if (readSavedTheme() === "auto") {
                applyTheme(media.matches ? "dark" : "light");
            }
        };
        media.addEventListener("change", handler);
        return () => media.removeEventListener("change", handler);
    }, [setThemeSetting]);
}

export function setTheme(setting: ThemeSetting): ThemeType {
    try {
        localStorage.setItem("theme", setting);
    } catch {
        // ignore quota errors
    }
    getDefaultStore().set(themeSettingAtom, setting);
    const resolved = resolveTheme(setting);
    applyTheme(resolved);
    return resolved;
}

export function useThemeSetting() {
    return useAtomValue(themeSettingAtom);
}

export function useResolvedTheme() {
    return useAtomValue(resolvedThemeAtom);
}
