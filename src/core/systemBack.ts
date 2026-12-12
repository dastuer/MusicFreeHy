import { useEffect, useRef } from "react";
import { addNativeListener, callNativeMethod, isNative } from "./native";
import { goBack as goBackRoute } from "./router";

/**
 * 系统返回统一入口
 *
 * 触发来源有两类，最终都落到这套「浮层返回栈」上：
 *  - Android 返回键 / 全面屏返回手势：由 @capacitor/app 的 backButton 事件驱动；
 *  - iOS 侧滑返回 / 浏览器后退：WKWebView 的历史导航手势，表现为 popstate 事件。
 *
 * 约定：浮层回调返回 `false` 表示消费本次返回但保持当前层常驻（如强制更新弹窗、
 * 多级文件夹逐级向上返回）；默认（undefined / true）表示关闭并弹出该层。
 */

interface IBackLayer {
    id: string;
    close: () => boolean | void;
    /** 这条浮层记录是否已经处理过（被系统返回吃掉，或由我们自己回退） */
    historyHandled: boolean;
}

const layers: IBackLayer[] = [];
let pushedCount = 0;
let selfPopCount = 0;
let pendingSelfPops = 0;

const HISTORY_FLAG = "__mfhBackLayer";

function pushHistoryEntry() {
    try {
        window.history.pushState({ [HISTORY_FLAG]: true }, "", window.location.href);
        pushedCount += 1;
    } catch (e) {
        console.warn("[back] 压入历史记录失败", e);
    }
}

function popHistoryEntry() {
    if (pushedCount <= 0) {
        return;
    }
    pushedCount -= 1;
    pendingSelfPops += 1;
    setTimeout(() => {
        if (pendingSelfPops <= 0) {
            return;
        }
        pendingSelfPops -= 1;
        selfPopCount += 1;
        window.history.back();
    }, 0);
}

function onPopState() {
    if (selfPopCount > 0) {
        selfPopCount -= 1;
        return;
    }
    if (pendingSelfPops > 0) {
        // 排队的自身回退尚未执行，用户抢先触发了返回：本次 popstate 正好抵消那条待退的旧记录，
        // 无需再递减 pushedCount，交给 closeTopLayer 正常消费当前栈顶浮层（并补退其对应历史记录）。
        pendingSelfPops -= 1;
        closeTopLayer();
        return;
    }
    if (pushedCount > 0) {
        pushedCount -= 1;
    }
    const top = layers[layers.length - 1];
    if (!top) {
        return;
    }
    const res = top.close();
    if (res === false) {
        // 保持当前层常驻：浏览器已回退一格，立刻补压一条历史记录防止下次滑出应用
        pushHistoryEntry();
        return;
    }
    const idx = layers.lastIndexOf(top);
    if (idx >= 0) {
        layers.splice(idx, 1);
    }
    top.historyHandled = true;
}

/**
 * 注册一层返回处理（浮层打开时调用），返回解绑函数，交给 useEffect 清理
 * @param id 标识，便于排查问题
 * @param close 关闭该浮层的回调；返回 `false` 表示消费返回但保留该层
 */
export function registerBackLayer(id: string, close: () => boolean | void): () => void {
    const layer: IBackLayer = { id, close, historyHandled: false };
    layers.push(layer);
    pushHistoryEntry();
    return () => {
        const index = layers.indexOf(layer);
        if (index >= 0) {
            layers.splice(index, 1);
        }
        if (!layer.historyHandled) {
            layer.historyHandled = true;
            popHistoryEntry();
        }
    };
}

/** React 写法：`open` 为真期间，该浮层占用一层返回 */
export function useBackLayer(open: boolean, id: string, close: () => boolean | void) {
    const closeRef = useRef(close);
    closeRef.current = close;
    useEffect(() => {
        if (!open) {
            return;
        }
        return registerBackLayer(id, () => closeRef.current());
    }, [open, id]);
}

/** 关闭最上层浮层；没有浮层时返回 false */
function closeTopLayer(): boolean {
    const top = layers[layers.length - 1];
    if (!top) {
        return false;
    }
    const res = top.close();
    if (res === false) {
        return true;
    }
    const idx = layers.lastIndexOf(top);
    if (idx >= 0) {
        layers.splice(idx, 1);
    }
    top.historyHandled = true;
    popHistoryEntry();
    return true;
}

/**
 * 处理一次系统返回（Android 返回键 / 全面屏返回手势）
 * @returns 是否已被应用内消费；false 表示已退无可退，由调用方决定退到后台 / 退出
 */
export function handleSystemBack(): boolean {
    if (closeTopLayer()) {
        return true;
    }
    return goBackRoute();
}

/** 挂上全局返回监听（main.tsx 里调用一次） */
export function setupSystemBack() {
    window.addEventListener("popstate", onPopState);
    if (!isNative()) {
        return;
    }
    addNativeListener("App", "backButton", () => {
        if (handleSystemBack()) {
            return;
        }
        void callNativeMethod("App", "minimizeApp").catch((e: any) =>
            console.warn("[back] 退到后台失败", e),
        );
    });
}
