import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";
import {
    closeSleepTimer,
    sleepTimerOpenAtom,
    openPrompt,
    showToast,
} from "@/core/uiAtoms";
import { useBackLayer } from "@/core/systemBack";
import { IconCheck } from "./Icons";
import {
    formatCountdown,
    setCloseAfterPlayEnd,
    setScheduleClose,
    syncScheduleCloseFromNative,
    useCloseAfterPlayEnd,
    useScheduleCloseCountDown,
} from "@/core/scheduleClose";

/** 快捷分钟数，与原版 MusicFree 一致 */
const SHORTCUT_MINUTES = [10, 20, 30, 45, 60];
const MAX_CUSTOM_MINUTES = 720; // 上限 12 小时，防止超长定时或 32 位 setTimeout 溢出

/**
 * 定时关闭底部面板：时长选项单独成行，点选仅标记、
 * 按「开始定时」才生效；倒计时中可「取消定时」。
 */
export default function SleepTimerSheet() {
    const open = useAtomValue(sleepTimerOpenAtom);

    useBackLayer(open, "sleep-timer", closeSleepTimer);

    if (!open) {
        return null;
    }

    return (
        <div className="sheet-mask" onClick={() => closeSleepTimer()}>
            <div
                className="sleep-timer-panel"
                role="dialog"
                aria-modal="true"
                aria-label="定时关闭"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <SleepTimerBody />
            </div>
        </div>
    );
}

function SleepTimerBody() {
    const countDown = useScheduleCloseCountDown();
    const closeAfterPlay = useCloseAfterPlayEnd();
    const counting = countDown !== null;
    const [selected, setSelected] = useState<number | null>(null);
    const isCustom = selected !== null && !SHORTCUT_MINUTES.includes(selected);

    useEffect(() => {
        void syncScheduleCloseFromNative();
    }, []);

    const pickCustomMinutes = (raw: string) => {
        const minutes = Number(raw);
        const rounded = Math.round(minutes);
        if (!Number.isFinite(minutes) || rounded < 1) {
            showToast("请输入至少 1 分钟的整数时长");
            return;
        }
        if (rounded > MAX_CUSTOM_MINUTES) {
            showToast(`定时上限为 ${MAX_CUSTOM_MINUTES} 分钟（12 小时）`);
            return;
        }
        setSelected(rounded);
    };

    const confirm = () => {
        if (!selected) {
            showToast("请先选择时长");
            return;
        }
        setScheduleClose(Date.now() + selected * 60000);
        closeSleepTimer();
    };

    // 选中了新时长时优先预览新预计时刻；否则若正在倒计时则展示当前预计时刻
    const eta = selected
        ? formatClock(Date.now() + selected * 60000)
        : counting
          ? formatClock(Date.now() + countDown * 1000)
          : null;

    return (
        <>
            <div className="sleep-timer-header">
                <span>
                    {counting
                        ? countDown > 0
                            ? `关闭倒计时 ${formatCountdown(countDown)}`
                            : "将在本曲播完后关闭"
                        : "定时关闭"}
                </span>
                {eta && (
                    <span className="sleep-timer-eta">
                        {selected && counting ? `新预计 ${eta}` : `预计 ${eta} 关闭`}
                    </span>
                )}
            </div>
            <div className="sleep-timer-list">
                {SHORTCUT_MINUTES.map((m) => (
                    <button
                        key={m}
                        className="sleep-timer-row"
                        onClick={() => setSelected(m)}
                    >
                        <div className="sleep-timer-row-title">{m}分钟</div>
                        <span
                            className={`sleep-timer-radio${selected === m ? " on" : ""}`}
                        >
                            {selected === m && <IconCheck size={12} />}
                        </span>
                    </button>
                ))}
                <button
                    className="sleep-timer-row"
                    onClick={() =>
                        openPrompt({
                            title: "自定义时间（分钟）",
                            placeholder: "1 ~ 720，例如 90",
                            inputMode: "numeric",
                            onConfirm: pickCustomMinutes,
                        })
                    }
                >
                    <div className="sleep-timer-row-title">
                        自定义
                        {isCustom && (
                            <span className="sleep-timer-row-value">{selected}分钟</span>
                        )}
                    </div>
                    <span className={`sleep-timer-radio${isCustom ? " on" : ""}`}>
                        {isCustom && <IconCheck size={12} />}
                    </span>
                </button>
            </div>
            <button
                className="sleep-timer-after-play"
                onClick={() => setCloseAfterPlayEnd(!closeAfterPlay)}
            >
                <span className={`sleep-timer-check${closeAfterPlay ? " on" : ""}`}>
                    {closeAfterPlay && <IconCheck size={12} />}
                </span>
                <span>播放完当前歌曲再关闭</span>
            </button>
            <div className="sleep-timer-actions">
                {counting && (
                    <button className="pill muted" onClick={() => setScheduleClose(null)}>
                        取消定时
                    </button>
                )}
                <button
                    className="pill primary"
                    disabled={!selected}
                    onClick={confirm}
                >
                    {counting ? "重新定时" : "开始定时"}
                </button>
            </div>
        </>
    );
}

/** 预计关闭时刻：HH:mm（24 小时制） */
function formatClock(ts: number): string {
    const d = new Date(ts);
    const pad = (n: number) => n.toString().padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
