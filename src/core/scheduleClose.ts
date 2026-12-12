import { atom, getDefaultStore, useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";
import {
    TrackPlayerSingleton,
    TrackPlayerEvents,
    musicStateAtom,
} from "./trackPlayer";
import {
    NativeAudioElement,
    addSleepTimerListener,
    setNativeSleepTimer,
    queryNativeSleepTimer,
} from "./nativeAudio";

/**
 * 定时关闭（参考 MusicFree 移动端 utils/scheduleClose.ts）
 *
 * - deadline：到点时间戳，null 表示未开启；
 * - closeAfterPlayEnd：到点时若正在播，等当前这首歌播完再关闭；
 * - awaitingTrackEnd：已到点且正在等当前曲播完再暂停（期间保留「取消定时」入口）；
 * - 立即关闭的路径先做 2s 音量淡出再暂停，中途取消会立即还原用户音量。
 */

const deadlineAtom = atom<number | null>(null);
const closeAfterPlayEndAtom = atom(false);
const awaitingTrackEndAtom = atom(false);

let timerId: ReturnType<typeof setTimeout> | null = null;
/** 到点淡出的进行中定时器；重新设置 / 取消倒计时时要清掉 */
let fadeTimerId: ReturnType<typeof setInterval> | null = null;
/** 淡出前记录的原始音量：中途取消淡出时立刻还原，避免音量卡低 */
let fadeRestoreVolume: number | null = null;
/** 原生 setSleepTimer 的请求序号：防止旧回调迟到覆盖新定时 */
let sleepReqSeq = 0;

const FADE_DURATION_MS = 2000;
const FADE_TICK_MS = 100;

/** 原生后端（定时关闭下沉，页面冻结也生效）；null = 还没判定过 */
let nativeAudioRef: NativeAudioElement | null = null;
let sleepTimerSubscription: (() => void) | null = null;

function nativeBackend(): NativeAudioElement | null {
    const audio = TrackPlayerSingleton.getAudioBackend();
    if (!(audio instanceof NativeAudioElement)) {
        return null;
    }
    nativeAudioRef = audio;
    if (!sleepTimerSubscription) {
        // 原生到点 / 取消会推 sleeptimer：同步倒计时与「等待当前曲播完」态
        // 注意：到点前 closeAfterTrack 恒为 false，不反写用户勾选偏好
        sleepTimerSubscription = addSleepTimerListener(({ deadline, closeAfterTrack }) => {
            const store = getDefaultStore();
            store.set(deadlineAtom, deadline > 0 ? deadline : null);
            store.set(awaitingTrackEndAtom, deadline <= 0 && !!closeAfterTrack);
        });
    }
    return nativeAudioRef;
}

/**
 * 把页面侧已设的倒计时迁到原生（后端刚从占位 <audio> 换成原生代理时调）。
 */
export async function migrateSleepTimerToNative(): Promise<void> {
    if (!nativeBackend()) {
        return;
    }
    const deadline = getDefaultStore().get(deadlineAtom);
    if (!deadline || deadline <= Date.now()) {
        return;
    }
    const ok = await setNativeSleepTimer(
        deadline,
        getDefaultStore().get(closeAfterPlayEndAtom),
    );
    if (ok && timerId) {
        clearTimeout(timerId);
        timerId = null;
    }
}

/** 到点回调统一走这里：开着「播完再关」就拦截当前曲结尾，否则淡出后暂停 */
function onScheduleCloseReached() {
    const store = getDefaultStore();
    if (store.get(closeAfterPlayEndAtom)) {
        if (store.get(musicStateAtom) !== "playing") {
            finishScheduleClose();
            return;
        }
        // WebView / iOS：开启「当前曲播完即停」，无论列表/随机/单曲循环都停在本曲末尾
        store.set(deadlineAtom, null);
        store.set(awaitingTrackEndAtom, true);
        TrackPlayerSingleton.setPauseAfterCurrentTrack(true);
        TrackPlayerSingleton.off(TrackPlayerEvents.PlayEnd, pauseOnPlayEnd);
        TrackPlayerSingleton.on(TrackPlayerEvents.PlayEnd, pauseOnPlayEnd);
        return;
    }
    if (store.get(musicStateAtom) === "playing") {
        fadeOutAndPause();
    } else {
        finishScheduleClose();
    }
}

/** 2 秒音量渐弱后暂停并恢复音量；期间用户手动暂停/切歌/取消则立刻恢复音量收场 */
function fadeOutAndPause() {
    cancelFade(true);
    const player = TrackPlayerSingleton;
    const startVolume = player.getVolume();
    if (startVolume <= 0.01) {
        finishScheduleClose();
        return;
    }
    fadeRestoreVolume = startVolume;
    const startedAt = Date.now();
    fadeTimerId = setInterval(() => {
        const store = getDefaultStore();
        const elapsed = Date.now() - startedAt;
        // 淡出过程中播放被打断（用户暂停 / 换歌 / 播放失败）：恢复音量，不再强行暂停
        if (store.get(musicStateAtom) !== "playing") {
            cancelFade(true);
            store.set(deadlineAtom, null);
            return;
        }
        const t = Math.min(elapsed / FADE_DURATION_MS, 1);
        player.setVolume(startVolume * (1 - t));
        if (t >= 1) {
            const restore = fadeRestoreVolume;
            cancelFade(false);
            finishScheduleClose();
            if (restore !== null) {
                player.setVolume(restore);
            }
        }
    }, FADE_TICK_MS);
}

function cancelFade(restoreVolume = true) {
    if (fadeTimerId) {
        clearInterval(fadeTimerId);
        fadeTimerId = null;
    }
    if (restoreVolume && fadeRestoreVolume !== null) {
        const restore = fadeRestoreVolume;
        fadeRestoreVolume = null;
        TrackPlayerSingleton.setVolume(restore);
    } else if (!restoreVolume) {
        fadeRestoreVolume = null;
    }
}

/** 当前这首歌播完 → 关闭并清掉监听 */
function pauseOnPlayEnd() {
    finishScheduleClose();
}

/** 关闭播放并复位定时状态 */
function finishScheduleClose() {
    cancelFade(true);
    TrackPlayerSingleton.setPauseAfterCurrentTrack(false);
    TrackPlayerSingleton.off(TrackPlayerEvents.PlayEnd, pauseOnPlayEnd);
    void TrackPlayerSingleton.pause();
    const store = getDefaultStore();
    store.set(deadlineAtom, null);
    store.set(awaitingTrackEndAtom, false);
}

export function setScheduleClose(deadline: number | null) {
    const store = getDefaultStore();
    const seq = ++sleepReqSeq;
    store.set(deadlineAtom, deadline);
    store.set(awaitingTrackEndAtom, false);
    if (timerId) {
        clearTimeout(timerId);
        timerId = null;
    }
    // 重设或取消定时：还原可能进行中的淡出音量，并解除「曲终暂停」挂钩
    cancelFade(true);
    TrackPlayerSingleton.setPauseAfterCurrentTrack(false);
    TrackPlayerSingleton.off(TrackPlayerEvents.PlayEnd, pauseOnPlayEnd);

    const applyLocally = () => {
        if (deadline && deadline > Date.now()) {
            timerId = setTimeout(onScheduleCloseReached, deadline - Date.now());
        } else if (deadline !== null) {
            // 传了个已过期的时间戳，视同取消
            finishScheduleClose();
        }
    };
    if (nativeBackend()) {
        // 原生后端：倒计时与到点收尾全部交给服务（页面冻结也生效）
        const closeAfterTrack = store.get(closeAfterPlayEndAtom);
        const expired = deadline !== null && deadline <= Date.now();
        void setNativeSleepTimer(deadline ?? 0, closeAfterTrack && !!deadline).then((ok) => {
            if (seq !== sleepReqSeq) {
                return;
            }
            if (!ok) {
                // 服务还没就绪（刚冷启动 / 被回收）：退回页面计时兜底
                applyLocally();
                return;
            }
            if (expired) {
                store.set(deadlineAtom, null);
                store.set(awaitingTrackEndAtom, false);
            }
        });
        return;
    }
    applyLocally();
}

export function setCloseAfterPlayEnd(closeAfterPlayEnd: boolean) {
    const store = getDefaultStore();
    store.set(closeAfterPlayEndAtom, closeAfterPlayEnd);
    if (nativeBackend()) {
        // 用 -1 表示「只改开关，别重置倒计时」
        void setNativeSleepTimer(-1, closeAfterPlayEnd);
        if (!closeAfterPlayEnd && store.get(awaitingTrackEndAtom)) {
            store.set(awaitingTrackEndAtom, false);
        }
        return;
    }
    if (!closeAfterPlayEnd) {
        // 边界条件：倒计时已到点、正等当前曲播完时取消勾选 → 立即解除挂钩并停止
        const wasAwaiting = store.get(awaitingTrackEndAtom);
        TrackPlayerSingleton.setPauseAfterCurrentTrack(false);
        TrackPlayerSingleton.off(TrackPlayerEvents.PlayEnd, pauseOnPlayEnd);
        if (wasAwaiting) {
            finishScheduleClose();
        }
    }
}

/**
 * 从原生服务拉一次定时关闭状态（页面回前台 / 打开定时面板时调用）
 */
export async function syncScheduleCloseFromNative() {
    if (!nativeBackend()) {
        return;
    }
    const seq = sleepReqSeq;
    const state = await queryNativeSleepTimer();
    if (!state || seq !== sleepReqSeq) {
        return;
    }
    const store = getDefaultStore();
    store.set(deadlineAtom, state.deadline > 0 ? state.deadline : null);
    store.set(awaitingTrackEndAtom, state.deadline <= 0 && !!state.closeAfterTrack);
    if (state.closeAfterTrack) {
        store.set(closeAfterPlayEndAtom, true);
    }
}

// 回前台先迁移再对账（串行，避免同步查询先于迁移落定把刚设好的本地定时清掉）
if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            void migrateSleepTimerToNative().then(() => syncScheduleCloseFromNative());
        }
    });
}

// 原生后端探测完成：冷启动窗口里按页面计时设下的定时补交给原生服务
TrackPlayerSingleton.on(TrackPlayerEvents.NativeBackendReady, () => {
    void migrateSleepTimerToNative();
});

/** 剩余秒数，未开启时为 null，0 表示正在等当前曲播完后暂停，每秒跳动 */
export function useScheduleCloseCountDown(): number | null {
    const deadline = useAtomValue(deadlineAtom);
    const awaiting = useAtomValue(awaitingTrackEndAtom);

    const calc = (dl: number | null, wait: boolean): number | null => {
        if (wait) {
            return 0;
        }
        if (!dl || dl <= Date.now()) {
            return null;
        }
        return Math.max(dl - Date.now(), 0) / 1000;
    };

    const [countDown, setCountDown] = useState<number | null>(() => calc(deadline, awaiting));

    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => {
        intervalRef.current && clearInterval(intervalRef.current);
        intervalRef.current = null;

        if (awaiting) {
            setCountDown(0);
            return;
        }
        if (!deadline || deadline <= Date.now()) {
            setCountDown(null);
            return;
        }
        setCountDown(Math.max(deadline - Date.now(), 0) / 1000);
        intervalRef.current = setInterval(() => {
            const left = Math.max(deadline - Date.now(), 0) / 1000;
            setCountDown(left);
            if (left <= 0 && intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        }, 1000);

        return () => {
            intervalRef.current && clearInterval(intervalRef.current);
            intervalRef.current = null;
        };
    }, [deadline, awaiting]);

    return countDown;
}

export const useCloseAfterPlayEnd = () => useAtomValue(closeAfterPlayEndAtom);

/** 倒计时展示：mm:ss，超过一小时 h:mm:ss（与原版 timeformat 一致） */
export function formatCountdown(time: number): string {
    time = Math.round(time);
    if (time < 60) {
        return `00:${time.toFixed(0).padStart(2, "0")}`;
    }
    const sec = Math.floor(time % 60);
    time = Math.floor(time / 60);
    const min = time % 60;
    time = Math.floor(time / 60);
    const formatted = `${min.toString().padStart(2, "0")}:${sec
        .toFixed(0)
        .padStart(2, "0")}`;
    if (time === 0) {
        return formatted;
    }
    return `${time}:${formatted}`;
}
