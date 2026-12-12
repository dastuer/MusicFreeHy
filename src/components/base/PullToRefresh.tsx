import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import Spinner from "./Spinner";
import { IconChevronDown } from "./Icons";

/**
 * 下拉刷新容器：根节点自身即滚动容器，内容整体随下拉位移。
 *  - 带方向/顶部起手锁定（rejected），避免中段滚回顶部时突然跳到 MAX_PULL 或劫持横滑；
 *  - onTouchCancel 仅回弹不触发刷新；
 *  - 追踪并清理收尾定时器，避免二次下拉途中被旧定时器清零位移。
 */

const THRESHOLD = 52;
const REFRESH_H = 52;
const MAX_PULL = 108;
const DAMPING = 0.55;

type PtrPhase = "idle" | "pulling" | "ready" | "refreshing";

interface IPullToRefreshProps {
    onRefresh?: () => Promise<void> | void;
    className?: string;
    style?: CSSProperties;
    children: ReactNode;
}

export default function PullToRefresh({
    onRefresh,
    className,
    style,
    children,
}: IPullToRefreshProps) {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const innerRef = useRef<HTMLDivElement | null>(null);
    const savedScrollRef = useRef(0);
    const phaseRef = useRef<PtrPhase>("idle");
    const [phase, setPhase] = useState<PtrPhase>("idle");
    const onRefreshRef = useRef(onRefresh);
    onRefreshRef.current = onRefresh;

    useEffect(() => {
        const el = rootRef.current;
        const inner = innerRef.current;
        if (!el || !inner) {
            return;
        }

        const isLaidOut = () => el.offsetParent !== null;
        const onScroll = () => {
            if (isLaidOut()) {
                savedScrollRef.current = el.scrollTop;
            }
        };
        el.addEventListener("scroll", onScroll);

        const io = new IntersectionObserver(() => {
            if (isLaidOut()) {
                el.scrollTop = savedScrollRef.current;
            }
        });
        io.observe(el);

        let startY = 0;
        let startX = 0;
        let pressed = false;
        let gesture = false;
        let rejected = false;
        let lastTouchAt = 0;
        let touchId = -1;
        let resetTimer: number | null = null;
        const atTop = () => el.scrollTop <= 0;

        const clearResetTimer = () => {
            if (resetTimer !== null) {
                window.clearTimeout(resetTimer);
                resetTimer = null;
            }
        };

        const trackedTouch = (e: TouchEvent): Touch | null => {
            if (touchId === -1) {
                return e.touches[0] ?? null;
            }
            for (let i = 0; i < e.touches.length; i += 1) {
                if (e.touches[i].identifier === touchId) {
                    return e.touches[i];
                }
            }
            return null;
        };

        const applyPull = (dist: number) => {
            clearResetTimer();
            inner.style.transition = "none";
            inner.style.transform = `translateY(${dist}px)`;
            const next: PtrPhase = dist >= THRESHOLD ? "ready" : "pulling";
            if (phaseRef.current !== next) {
                phaseRef.current = next;
                setPhase(next);
            }
        };

        const collapse = (animated: boolean) => {
            clearResetTimer();
            if (phaseRef.current !== "idle") {
                phaseRef.current = "idle";
                setPhase("idle");
            }
            if (animated) {
                inner.style.transition = "transform 0.25s ease";
                inner.style.transform = "translateY(0)";
                resetTimer = window.setTimeout(() => {
                    resetTimer = null;
                    inner.style.transition = "none";
                    inner.style.transform = "";
                }, 260);
            } else {
                inner.style.transition = "none";
                inner.style.transform = "";
            }
        };

        const runRefresh = async () => {
            clearResetTimer();
            phaseRef.current = "refreshing";
            setPhase("refreshing");
            inner.style.transition = "transform 0.25s ease";
            inner.style.transform = `translateY(${REFRESH_H}px)`;
            try {
                await Promise.all([
                    Promise.resolve()
                        .then(() => onRefreshRef.current?.())
                        .catch((e) => console.warn("[ptr] 刷新失败", e)),
                    new Promise((r) => window.setTimeout(r, 450)),
                ]);
            } finally {
                collapse(true);
            }
        };

        const shouldTakeOver = (x: number, y: number) => {
            if (rejected || phaseRef.current === "refreshing" || !onRefreshRef.current || !atTop()) {
                return false;
            }
            const dx = x - startX;
            const dy = y - startY;
            if (Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy)) {
                rejected = true;
                return false;
            }
            if (dy < -6) {
                rejected = true;
                return false;
            }
            return dy > 6 && dy > Math.abs(dx);
        };

        const track = (dist: number) => {
            applyPull(Math.max(0, Math.min(MAX_PULL, dist)));
        };

        const onTouchStart = (e: TouchEvent) => {
            lastTouchAt = Date.now();
            if (gesture) {
                return;
            }
            pressed = true;
            rejected = !onRefreshRef.current || !atTop();
            const t = e.touches[0];
            touchId = t ? t.identifier : -1;
            startY = t ? t.clientY : 0;
            startX = t ? t.clientX : 0;
        };

        const onTouchMove = (e: TouchEvent) => {
            if (!pressed || rejected) {
                return;
            }
            const t = trackedTouch(e);
            if (!t) {
                return;
            }
            if (!gesture) {
                if (!shouldTakeOver(t.clientX, t.clientY)) {
                    return;
                }
                gesture = true;
            }
            e.preventDefault();
            track((t.clientY - startY) * DAMPING);
        };

        const onGestureEnd = (cancelled = false) => {
            pressed = false;
            rejected = false;
            if (!gesture) {
                return;
            }
            gesture = false;
            if (!cancelled && phaseRef.current === "ready") {
                void runRefresh();
            } else {
                collapse(true);
            }
        };

        const onTouchEnd = (e: TouchEvent) => {
            if (trackedTouch(e)) {
                return;
            }
            touchId = -1;
            onGestureEnd(false);
        };

        const onTouchCancel = (e: TouchEvent) => {
            if (trackedTouch(e)) {
                return;
            }
            touchId = -1;
            onGestureEnd(true);
        };

        const onMouseDown = (e: MouseEvent) => {
            if (e.button !== 0 || Date.now() - lastTouchAt < 700) {
                return;
            }
            pressed = true;
            gesture = false;
            rejected = !onRefreshRef.current || !atTop();
            startY = e.clientY;
            startX = e.clientX;
        };

        const onMouseMove = (e: MouseEvent) => {
            if (!pressed || rejected || Date.now() - lastTouchAt < 700) {
                return;
            }
            if (!gesture) {
                if (!shouldTakeOver(e.clientX, e.clientY)) {
                    return;
                }
                gesture = true;
            }
            e.preventDefault();
            track((e.clientY - startY) * DAMPING);
        };

        const onMouseEnd = () => onGestureEnd(false);

        el.addEventListener("touchstart", onTouchStart, { passive: true });
        el.addEventListener("touchmove", onTouchMove, { passive: false });
        el.addEventListener("touchend", onTouchEnd);
        el.addEventListener("touchcancel", onTouchCancel);
        el.addEventListener("mousedown", onMouseDown);
        el.addEventListener("mousemove", onMouseMove);
        el.addEventListener("mouseup", onMouseEnd);
        el.addEventListener("mouseleave", onMouseEnd);
        return () => {
            clearResetTimer();
            el.removeEventListener("scroll", onScroll);
            io.disconnect();
            el.removeEventListener("touchstart", onTouchStart);
            el.removeEventListener("touchmove", onTouchMove);
            el.removeEventListener("touchend", onTouchEnd);
            el.removeEventListener("touchcancel", onTouchCancel);
            el.removeEventListener("mousedown", onMouseDown);
            el.removeEventListener("mousemove", onMouseMove);
            el.removeEventListener("mouseup", onMouseEnd);
            el.removeEventListener("mouseleave", onMouseEnd);
        };
    }, []);

    return (
        <div ref={rootRef} className={`ptr${className ? ` ${className}` : ""}`} style={style}>
            <div ref={innerRef} className="ptr-inner">
                <div className="ptr-indicator">
                    {phase === "refreshing" ? (
                        <>
                            <Spinner size={15} />
                            <span>刷新中…</span>
                        </>
                    ) : (
                        <>
                            <span className={`ptr-arrow ${phase === "ready" ? "flip" : ""}`}>
                                <IconChevronDown size={14} strokeWidth={2.2} />
                            </span>
                            <span>{phase === "ready" ? "释放刷新" : "下拉刷新"}</span>
                        </>
                    )}
                </div>
                {children}
            </div>
        </div>
    );
}
