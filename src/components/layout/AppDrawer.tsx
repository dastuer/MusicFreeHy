import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getDefaultStore, useAtomValue } from "jotai";
import {
    closeDrawer,
    drawerOpenAtom,
    openSourceSelect,
    openSleepTimer,
} from "@/core/uiAtoms";
import { navigate } from "@/core/router";
import { useBackLayer } from "@/core/systemBack";
import { formatCountdown, useScheduleCloseCountDown } from "@/core/scheduleClose";
import { getSourceDisplayName, useGlobalSource, useUsablePlugins } from "@/core/mediaSource";
import { APP_VERSION } from "@/core/backup";
import {
    IconAlarm,
    IconDatabase,
    IconDisc,
    IconPuzzle,
    IconSettings,
} from "@/components/base/Icons";
import logoUrl from "../../../assets/logo.png";

/** 收起动画时长（CSS drawer-out 与拖拽补完共用） */
const CLOSE_MS = 220;
/** 抽屉落 atom 后等返回栈排队的 history.back() 消化完，再弹后续面板 */
const FOLLOW_UP_MS = 40;
/** 手势判定/收尾参数 */
const DRAG_ACTIVATE = 8;
const DRAG_CLOSE_RATIO = 0.35;
const FLICK_VELOCITY = 0.3;
const SAMPLE_WINDOW = 120;

/**
 * 全局侧边栏抽屉：发现页 / 我的页左上角汉堡入口。
 * 聚合低频功能入口：音源、插件、定时关闭、备份与恢复、设置。
 */
export default function AppDrawer() {
    const open = useAtomValue(drawerOpenAtom);
    const followUpTimerRef = useRef<number | null>(null);

    // 打开时取消前一次尚未触发的收尾跳转；卸载时清理定时器
    useEffect(() => {
        if (open && followUpTimerRef.current !== null) {
            window.clearTimeout(followUpTimerRef.current);
            followUpTimerRef.current = null;
        }
    }, [open]);

    useEffect(
        () => () => {
            if (followUpTimerRef.current !== null) {
                window.clearTimeout(followUpTimerRef.current);
                followUpTimerRef.current = null;
            }
        },
        [],
    );

    const scheduleFollowUp = (fn?: () => void) => {
        if (followUpTimerRef.current !== null) {
            window.clearTimeout(followUpTimerRef.current);
            followUpTimerRef.current = null;
        }
        if (!fn) {
            return;
        }
        followUpTimerRef.current = window.setTimeout(() => {
            followUpTimerRef.current = null;
            if (!getDefaultStore().get(drawerOpenAtom)) {
                fn();
            }
        }, FOLLOW_UP_MS);
    };

    if (!open) {
        return null;
    }
    return <AppDrawerContent onClosed={scheduleFollowUp} />;
}

/** 每次打开独立挂载，确保首帧无残留状态、不会先闪现再播入场动画 */
function AppDrawerContent({ onClosed }: { onClosed: (followUp?: () => void) => void }) {
    const [closing, setClosing] = useState(false);
    const closingRef = useRef(false);
    const dragClosingRef = useRef(false);
    const drawerRef = useRef<HTMLDivElement | null>(null);
    const maskRef = useRef<HTMLDivElement | null>(null);
    const closeTimerRef = useRef<number | null>(null);
    const bounceTimerRef = useRef<number | null>(null);
    const suppressTimerRef = useRef<number | null>(null);
    const followUpRef = useRef<(() => void) | null>(null);

    const drag = useRef({
        active: false,
        settled: true,
        startX: 0,
        startY: 0,
        width: 1,
        dx: 0,
        samples: [] as { x: number; t: number }[],
        touchId: -1,
        mouse: false,
        suppressClick: false,
    });

    const clearTimers = () => {
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
        if (bounceTimerRef.current !== null) {
            window.clearTimeout(bounceTimerRef.current);
            bounceTimerRef.current = null;
        }
        if (suppressTimerRef.current !== null) {
            window.clearTimeout(suppressTimerRef.current);
            suppressTimerRef.current = null;
        }
    };

    useEffect(() => () => clearTimers(), []);

    // CSS 退场时等 .closing 已提交到 DOM 后再清内联 animation，避免交接瞬间重播入场
    useLayoutEffect(() => {
        if (!closing || dragClosingRef.current) {
            return;
        }
        const drawer = drawerRef.current;
        const mask = maskRef.current;
        if (drawer) {
            drawer.style.animation = "";
            drawer.style.transition = "";
            drawer.style.transform = "";
        }
        if (mask) {
            mask.style.animation = "";
            mask.style.transition = "";
            mask.style.opacity = "";
        }
    }, [closing]);

    /** 拖拽回弹完成后清掉过渡样式，保留 animation: none 避免重播入场动画 */
    const clearBounceInline = () => {
        const drawer = drawerRef.current;
        const mask = maskRef.current;
        if (drawer) {
            drawer.style.transition = "";
            drawer.style.transform = "";
        }
        if (mask) {
            mask.style.transition = "";
            mask.style.opacity = "";
        }
    };

    const finishClose = () => {
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
        }
        closeTimerRef.current = window.setTimeout(() => {
            closeTimerRef.current = null;
            const followUp = followUpRef.current;
            followUpRef.current = null;
            closeDrawer();
            if (followUp) {
                onClosed(followUp);
            }
        }, CLOSE_MS);
    };

    const close = (followUp?: () => void) => {
        if (closingRef.current) {
            if (!followUp) {
                followUpRef.current = null;
            }
            return;
        }
        if (bounceTimerRef.current !== null) {
            window.clearTimeout(bounceTimerRef.current);
            bounceTimerRef.current = null;
        }
        closingRef.current = true;
        dragClosingRef.current = false;
        followUpRef.current = followUp ?? null;
        setClosing(true);
        finishClose();
    };

    /** 跳转子页时立即释放抽屉返回层，避免 220ms 窗口内按返回误吞新页面 */
    const closeAndNavigate = (path: "pluginManage" | "backupRestore" | "settings") => {
        close(() => navigate(path));
    };

    // 收起动画进行中立刻撤出返回层，防止连按两次返回键穿透到页面回退/最小化
    useBackLayer(!closing, "app-drawer", () => close());

    // 拖拽关闭手势
    useEffect(() => {
        const drawer = drawerRef.current;
        const mask = maskRef.current;
        if (!drawer || !mask) {
            return;
        }
        const g = drag.current;
        g.active = false;
        g.settled = true;
        g.touchId = -1;
        g.mouse = false;
        g.suppressClick = false;
        let lastTouchAt = 0;

        const begin = (x: number, y: number) => {
            if (bounceTimerRef.current !== null) {
                window.clearTimeout(bounceTimerRef.current);
                bounceTimerRef.current = null;
            }
            g.active = false;
            g.settled = false;
            g.startX = x;
            g.startY = y;
            g.dx = 0;
            g.width = drawer.clientWidth || 1;
            g.samples = [{ x, t: performance.now() }];
        };

        const applyDrag = (x: number) => {
            g.dx = Math.max(-g.width, Math.min(0, x - g.startX));
            drawer.style.animation = "none";
            drawer.style.transition = "none";
            drawer.style.transform = `translate3d(${g.dx}px, 0, 0)`;
            mask.style.animation = "none";
            mask.style.transition = "none";
            mask.style.opacity = String(Math.max(0, 1 + g.dx / g.width));
            const now = performance.now();
            g.samples.push({ x, t: now });
            while (g.samples.length > 2 && now - g.samples[0].t > SAMPLE_WINDOW) {
                g.samples.shift();
            }
        };

        const bounceBack = () => {
            drawer.style.transition = "transform 0.24s cubic-bezier(0.22, 0.61, 0.36, 1)";
            drawer.style.transform = "translate3d(0, 0, 0)";
            mask.style.transition = "opacity 0.24s ease-out";
            mask.style.opacity = "1";
            if (bounceTimerRef.current !== null) {
                window.clearTimeout(bounceTimerRef.current);
            }
            bounceTimerRef.current = window.setTimeout(() => {
                bounceTimerRef.current = null;
                clearBounceInline();
            }, 250);
        };

        const settle = () => {
            g.settled = true;
            g.mouse = false;
            if (!g.active || closingRef.current) {
                g.active = false;
                return;
            }
            g.active = false;
            g.suppressClick = true;
            if (suppressTimerRef.current !== null) {
                window.clearTimeout(suppressTimerRef.current);
            }
            suppressTimerRef.current = window.setTimeout(() => {
                g.suppressClick = false;
                suppressTimerRef.current = null;
            }, 350);
            let velocity = 0;
            if (g.samples.length >= 2) {
                const dt = performance.now() - g.samples[0].t;
                if (dt > 0) {
                    velocity = (g.samples[g.samples.length - 1].x - g.samples[0].x) / dt;
                }
            }
            if (velocity <= -FLICK_VELOCITY || -g.dx / g.width >= DRAG_CLOSE_RATIO) {
                closingRef.current = true;
                dragClosingRef.current = true;
                setClosing(true);
                drawer.style.transition = `transform ${CLOSE_MS}ms ease-in`;
                drawer.style.transform = `translate3d(${-g.width}px, 0, 0)`;
                mask.style.transition = `opacity ${CLOSE_MS}ms ease-in`;
                mask.style.opacity = "0";
                finishClose();
            } else {
                bounceBack();
            }
        };

        const judge = (dx: number, dy: number): boolean => {
            if (Math.abs(dy) > DRAG_ACTIVATE && Math.abs(dy) >= Math.abs(dx)) {
                g.settled = true;
                return false;
            }
            return dx < -DRAG_ACTIVATE && Math.abs(dx) > Math.abs(dy);
        };

        const trackedTouch = (e: TouchEvent): Touch | null => {
            if (g.touchId === -1) {
                return e.touches[0] ?? null;
            }
            for (let i = 0; i < e.touches.length; i += 1) {
                if (e.touches[i].identifier === g.touchId) {
                    return e.touches[i];
                }
            }
            return null;
        };

        const onTouchStart = (e: TouchEvent) => {
            lastTouchAt = Date.now();
            if (g.active || !g.settled || closingRef.current) {
                return;
            }
            const t = e.touches[0];
            if (t) {
                g.touchId = t.identifier;
                begin(t.clientX, t.clientY);
            }
        };

        const onTouchMove = (e: TouchEvent) => {
            const t = trackedTouch(e);
            if (!t || g.settled || closingRef.current) {
                return;
            }
            const dx = t.clientX - g.startX;
            const dy = t.clientY - g.startY;
            if (!g.active) {
                if (!judge(dx, dy)) {
                    return;
                }
                g.active = true;
            }
            e.preventDefault();
            applyDrag(t.clientX);
        };

        const onTouchEnd = (e: TouchEvent) => {
            if (trackedTouch(e)) {
                return;
            }
            g.touchId = -1;
            settle();
        };

        const onTouchCancel = (e: TouchEvent) => {
            if (trackedTouch(e)) {
                return;
            }
            g.touchId = -1;
            g.settled = true;
            if (g.active) {
                g.active = false;
                bounceBack();
            }
        };

        // 桌面端鼠标拖拽挂在 window 上，划出抽屉边缘不中断手势
        const onMouseDown = (e: MouseEvent) => {
            if (e.button !== 0 || Date.now() - lastTouchAt < 700 || closingRef.current) {
                return;
            }
            g.mouse = true;
            begin(e.clientX, e.clientY);
        };

        const onMouseMove = (e: MouseEvent) => {
            if (!g.mouse || g.settled || closingRef.current) {
                return;
            }
            const dx = e.clientX - g.startX;
            const dy = e.clientY - g.startY;
            if (!g.active) {
                if (!judge(dx, dy)) {
                    return;
                }
                g.active = true;
            }
            e.preventDefault();
            applyDrag(e.clientX);
        };

        const onMouseEnd = () => {
            if (g.mouse) {
                settle();
            }
        };

        drawer.addEventListener("touchstart", onTouchStart, { passive: true });
        drawer.addEventListener("touchmove", onTouchMove, { passive: false });
        drawer.addEventListener("touchend", onTouchEnd);
        drawer.addEventListener("touchcancel", onTouchCancel);
        drawer.addEventListener("mousedown", onMouseDown);
        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", onMouseEnd);
        return () => {
            drawer.removeEventListener("touchstart", onTouchStart);
            drawer.removeEventListener("touchmove", onTouchMove);
            drawer.removeEventListener("touchend", onTouchEnd);
            drawer.removeEventListener("touchcancel", onTouchCancel);
            drawer.removeEventListener("mousedown", onMouseDown);
            window.removeEventListener("mousemove", onMouseMove);
            window.removeEventListener("mouseup", onMouseEnd);
        };
    }, []);

    return (
        <div
            ref={maskRef}
            className={`drawer-mask${closing ? " closing" : ""}`}
            onClick={() => close()}
        >
            <div className="drawer-frame">
                <div
                    ref={drawerRef}
                    className="drawer"
                    role="dialog"
                    aria-modal="true"
                    aria-label="菜单"
                    onClick={(e) => e.stopPropagation()}
                    onClickCapture={(e) => {
                        if (drag.current.suppressClick) {
                            drag.current.suppressClick = false;
                            e.preventDefault();
                            e.stopPropagation();
                        }
                    }}
                >
                    <div className="drawer-header">
                        <img className="drawer-logo" src={logoUrl} alt="MusicFreeHy" />
                        <div className="drawer-header-info">
                            <div className="drawer-app-name">MusicFreeHy</div>
                            <div className="drawer-version">v{APP_VERSION}</div>
                        </div>
                    </div>

                    <div className="drawer-group">
                        <SourceItem onOpen={() => close(openSourceSelect)} />
                        <button
                            className="drawer-item"
                            onClick={() => closeAndNavigate("pluginManage")}
                        >
                            <span className="d-icon">
                                <IconPuzzle size={20} />
                            </span>
                            插件
                        </button>
                        <div className="drawer-divider" aria-hidden="true" />
                        <SleepTimerItem onOpen={() => close(openSleepTimer)} />
                        <button
                            className="drawer-item"
                            onClick={() => closeAndNavigate("backupRestore")}
                        >
                            <span className="d-icon">
                                <IconDatabase size={20} />
                            </span>
                            备份与恢复
                        </button>
                        <button
                            className="drawer-item"
                            onClick={() => closeAndNavigate("settings")}
                        >
                            <span className="d-icon">
                                <IconSettings size={20} />
                            </span>
                            设置
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

/** 音源入口：右侧实时显示当前音源名，一眼可辨无需点开面板 */
function SourceItem({ onOpen }: { onOpen: () => void }) {
    const source = useGlobalSource();
    const plugins = useUsablePlugins();

    return (
        <button className="drawer-item" onClick={onOpen}>
            <span className="d-icon">
                <IconDisc size={20} />
            </span>
            音源
            <span className="drawer-item-value">
                {getSourceDisplayName(plugins, source)}
            </span>
        </button>
    );
}

/** 定时关闭入口：倒计时进行中在右侧显示剩余时间 */
function SleepTimerItem({ onOpen }: { onOpen: () => void }) {
    const countDown = useScheduleCloseCountDown();

    return (
        <button className="drawer-item" onClick={onOpen}>
            <span className="d-icon">
                <IconAlarm size={20} />
            </span>
            定时关闭
            {countDown !== null && (
                <span className="drawer-item-value">{formatCountdown(countDown)}</span>
            )}
        </button>
    );
}
