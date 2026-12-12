import { useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import { promptAtom, closePrompt } from "@/core/uiAtoms";
import { useBackLayer } from "@/core/systemBack";

/** 居中输入 / 二次确认对话框（新建/重命名歌单、自定义定时、清空队列确认等） */
export default function PromptDialog() {
    const state = useAtomValue(promptAtom);
    const [value, setValue] = useState("");
    const inputRef = useRef<HTMLInputElement | null>(null);

    useBackLayer(!!state, "prompt-dialog", closePrompt);

    useEffect(() => {
        if (!state || state.mode === "confirm") {
            return;
        }
        setValue(state.defaultValue ?? "");
        const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
        return () => window.clearTimeout(timer);
    }, [state]);

    if (!state) {
        return null;
    }

    const isConfirm = state.mode === "confirm";

    const confirm = () => {
        const handler = state.onConfirm;
        const val = value.trim();
        closePrompt();
        handler(val);
    };

    return (
        <div className="dialog-mask center" onClick={() => closePrompt()}>
            <div
                className="prompt-dialog"
                role="dialog"
                aria-modal="true"
                aria-label={state.title}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="prompt-title">{state.title}</div>
                {state.message && <div className="prompt-message">{state.message}</div>}
                {!isConfirm && (
                    <input
                        ref={inputRef}
                        className="prompt-input"
                        value={value}
                        inputMode={state.inputMode}
                        placeholder={state.placeholder}
                        onChange={(e) => setValue(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                confirm();
                            }
                        }}
                    />
                )}
                <div className="prompt-actions">
                    <button className="prompt-btn" onClick={() => closePrompt()}>
                        {state.cancelText ?? "取消"}
                    </button>
                    <button
                        className={`prompt-btn ${state.danger ? "danger" : "primary"}`}
                        onClick={confirm}
                    >
                        {state.confirmText ?? "确定"}
                    </button>
                </div>
            </div>
        </div>
    );
}
