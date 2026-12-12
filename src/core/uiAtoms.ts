import type { ComponentType, HTMLAttributes } from "react";
import { atom, getDefaultStore } from "jotai";
import { atomWithReset } from "jotai/utils";
import type { IUpdateManifest, ILocalVersion } from "./appUpdate";

/** ---------- UI 全局状态 ---------- */

/** 正在播放全屏浮层 */
export const nowPlayingOpenAtom = atom(false);
/** 播放队列抽屉 */
export const queueOpenAtom = atom(false);
/** 发现页内部标签 */
export const homeTabAtom = atom<"recommend" | "sheets" | "toplist">("recommend");
/** 全局侧边栏抽屉（发现 / 我的页左上角入口） */
export const drawerOpenAtom = atom(false);
/** 当前处于多选操作栏挂载中的页面数（>0 时隐藏底部悬浮迷你播放条，避免两层底栏叠加） */
export const multiSelectCountAtom = atom(0);

export function openDrawer() {
    getDefaultStore().set(drawerOpenAtom, true);
}

export function closeDrawer() {
    getDefaultStore().set(drawerOpenAtom, false);
}

/** ---------- Toast ---------- */

export interface IToastItem {
    id: number;
    content: string;
    leaving?: boolean;
}

const toastSeed = { current: 0 };
const toastTimers = new Map<number, { fade: number; remove: number }>();
const TOAST_MAX = 3;
const TOAST_FADE_MS = 200;

export const toastsAtom = atom<IToastItem[]>([]);

function clearToastTimers(id: number) {
    const t = toastTimers.get(id);
    if (t) {
        window.clearTimeout(t.fade);
        window.clearTimeout(t.remove);
        toastTimers.delete(id);
    }
}

export function showToast(content: string, duration = 2400) {
    const store = getDefaultStore();
    const list = store.get(toastsAtom);
    // 连续相同文案去重：刷新停留时长而非刷屏堆叠
    const dup = list.find((it) => it.content === content && !it.leaving);
    const id = dup ? dup.id : ++toastSeed.current;
    if (dup) {
        clearToastTimers(id);
    } else {
        const next = [...list, { id, content }];
        while (next.length > TOAST_MAX) {
            const dropped = next.shift();
            if (dropped) {
                clearToastTimers(dropped.id);
            }
        }
        store.set(toastsAtom, next);
    }
    const fade = window.setTimeout(() => {
        store.set(
            toastsAtom,
            store.get(toastsAtom).map((it) => (it.id === id ? { ...it, leaving: true } : it)),
        );
    }, Math.max(400, duration - TOAST_FADE_MS));
    const remove = window.setTimeout(() => {
        toastTimers.delete(id);
        store.set(
            toastsAtom,
            store.get(toastsAtom).filter((it) => it.id !== id),
        );
    }, duration);
    toastTimers.set(id, { fade, remove });
}

/** ---------- 歌曲操作菜单（长按 / 更多按钮弹出） ---------- */

export interface IMusicAction {
    label: string;
    /** 行首图标（Icons.tsx 的 SVG 组件），缺省只显示文字 */
    icon?: ComponentType<{ size?: number; strokeWidth?: number }>;
    danger?: boolean;
    onClick: () => void;
}

export interface IMusicActionState {
    musicItem: IMusic.IMusicItem;
    actions: IMusicAction[];
    /** 顶部标题覆盖（歌单等非歌曲对象复用此面板时使用） */
    title?: string;
    subtitle?: string;
}

export const musicActionAtom = atomWithReset<IMusicActionState | null>(null);

export function openMusicActions(state: IMusicActionState) {
    getDefaultStore().set(musicActionAtom, state);
}

export function closeMusicActions() {
    getDefaultStore().set(musicActionAtom, null);
}

/** ---------- 添加到歌单面板 ---------- */

export interface IAddToSheetState {
    musicItems: IMusic.IMusicItem[];
}

export const addToSheetAtom = atomWithReset<IAddToSheetState | null>(null);

export function openAddToSheet(musicItems: IMusic.IMusicItem[]) {
    getDefaultStore().set(addToSheetAtom, { musicItems });
}

export function closeAddToSheet() {
    getDefaultStore().set(addToSheetAtom, null);
}

/** ---------- 输入 / 确认对话框（新建歌单、自定义定时、二次确认等） ---------- */

export interface IPromptState {
    title: string;
    /** 确认框或输入说明副文案 */
    message?: string;
    /** prompt = 带输入框（默认）；confirm = 纯二次确认框 */
    mode?: "prompt" | "confirm";
    placeholder?: string;
    defaultValue?: string;
    inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
    onConfirm: (value: string) => void;
}

export const promptAtom = atomWithReset<IPromptState | null>(null);

export function openPrompt(state: IPromptState) {
    getDefaultStore().set(promptAtom, state);
}

export function openConfirm(state: {
    title: string;
    message?: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
    onConfirm: () => void;
}) {
    getDefaultStore().set(promptAtom, {
        title: state.title,
        message: state.message,
        mode: "confirm",
        confirmText: state.confirmText ?? "确定",
        cancelText: state.cancelText ?? "取消",
        danger: state.danger,
        onConfirm: () => state.onConfirm(),
    });
}

export function closePrompt() {
    getDefaultStore().set(promptAtom, null);
}

/** ---------- 音源设置面板（我的页 / 首页侧边栏统一入口） ---------- */

export const sourceSelectOpenAtom = atom(false);

export function openSourceSelect() {
    getDefaultStore().set(sourceSelectOpenAtom, true);
}

export function closeSourceSelect() {
    getDefaultStore().set(sourceSelectOpenAtom, false);
}

/** ---------- 定时关闭面板（侧边栏入口） ---------- */

export const sleepTimerOpenAtom = atom(false);

export function openSleepTimer() {
    getDefaultStore().set(sleepTimerOpenAtom, true);
}

export function closeSleepTimer() {
    getDefaultStore().set(sleepTimerOpenAtom, false);
}

/** ---------- 音效面板（播放页「更多」入口 / 设置页入口） ---------- */

export const audioEffectOpenAtom = atom(false);

export function openAudioEffectSheet() {
    getDefaultStore().set(audioEffectOpenAtom, true);
}

export function closeAudioEffectSheet() {
    getDefaultStore().set(audioEffectOpenAtom, false);
}

/** ---------- 歌词翻译显示（播放页双行渲染，设置页开关） ---------- */

function readLyricTranslation(): boolean {
    try {
        return localStorage.getItem("lyricShowTranslation") !== "false";
    } catch {
        return true;
    }
}

export const lyricTranslationAtom = atom(readLyricTranslation());

export function setLyricTranslation(enabled: boolean) {
    try {
        localStorage.setItem("lyricShowTranslation", String(enabled));
    } catch {
        // ignore quota errors
    }
    getDefaultStore().set(lyricTranslationAtom, enabled);
}

/** ---------- 单选浮窗（设置等多选一项统一交互） ---------- */

export interface ISingleSelectOption {
    value: string;
    label: string;
    desc?: string;
}

export interface ISingleSelectState {
    /** 标题；不传则不渲染头部，直接展示选项 */
    title?: string;
    subtitle?: string;
    options: ISingleSelectOption[];
    /** 当前选中值，浮窗内打勾展示 */
    value?: string;
    onSelect: (value: string) => void;
}

export const singleSelectAtom = atomWithReset<ISingleSelectState | null>(null);

export function openSingleSelect(state: ISingleSelectState) {
    getDefaultStore().set(singleSelectAtom, state);
}

export function closeSingleSelect() {
    getDefaultStore().set(singleSelectAtom, null);
}

/** ---------- 发现新版本面板（启动自动检查 / 设置页手动检查共用） ---------- */

export interface IUpdateSheetState {
    manifest: IUpdateManifest;
    local: ILocalVersion;
}

export const updateSheetAtom = atomWithReset<IUpdateSheetState | null>(null);

export function openUpdateSheet(state: IUpdateSheetState) {
    getDefaultStore().set(updateSheetAtom, state);
}

export function closeUpdateSheet() {
    getDefaultStore().set(updateSheetAtom, null);
}
