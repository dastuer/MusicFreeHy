import { useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import {
    closeAudioEffectSheet,
    audioEffectOpenAtom,
    showToast,
} from "@/core/uiAtoms";
import { useBackLayer } from "@/core/systemBack";
import { IconCheck, IconChevronDown, IconClose } from "./Icons";
import {
    CUSTOM_PRESET_NAME,
    EQ_BAND_LABELS,
    EQ_BANDS,
    EQ_GAIN_RANGE,
    EQ_PRESETS,
    REVERB_PRESETS,
    SURROUND_RANGE,
    TONE_RANGE,
    USER_PRESET_NAME,
    applyPreset,
    previewBand,
    previewSurround,
    previewTone,
    resetEqualizer,
    saveUserPreset,
    setBandGain,
    setBassGain,
    setEffectEnabled,
    setReverbPreset,
    setSurround,
    setTrebleGain,
    syncAudioEffectToNative,
    useAudioEffect,
} from "@/core/audioEffect";

interface IPickerState {
    title: string;
    options: { value: string; label: string }[];
    value: string;
    onSelect: (v: string) => void;
}

/** 音效底部面板（均衡器 + 低/高音 + 环绕 + 环境音效） */
export default function AudioEffectSheet() {
    const open = useAtomValue(audioEffectOpenAtom);
    const [picker, setPicker] = useState<IPickerState | null>(null);

    // 注册顺序：先注册主面板，再注册二级选择器，确保系统返回优先关闭二级选择器
    useBackLayer(open, "audio-effect", closeAudioEffectSheet);
    useBackLayer(open && picker !== null, "audio-effect-picker", () => setPicker(null));

    useEffect(() => {
        if (!open) {
            setPicker(null);
            return;
        }
        syncAudioEffectToNative();
    }, [open]);

    if (!open) {
        return null;
    }

    return (
        <div className="sheet-mask" onClick={() => closeAudioEffectSheet()}>
            <div
                className="audio-effect-panel"
                role="dialog"
                aria-modal="true"
                aria-label="音效"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <AudioEffectBody openPicker={setPicker} />
            </div>
            {picker && <FxPicker picker={picker} onClose={() => setPicker(null)} />}
        </div>
    );
}

/** 二级选择浮层：独立组件，仅在打开时定位选中项一次 */
function FxPicker({
    picker,
    onClose,
}: {
    picker: IPickerState;
    onClose: () => void;
}) {
    const listRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const raf = requestAnimationFrame(() => {
            const activeEl = listRef.current?.querySelector<HTMLElement>(".fx-picker-item.active");
            activeEl?.scrollIntoView({ block: "center" });
        });
        return () => cancelAnimationFrame(raf);
    }, [picker.title]);

    return (
        <div
            className="fx-picker-mask"
            onClick={(e) => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div
                className="fx-picker"
                role="dialog"
                aria-modal="true"
                aria-label={picker.title}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <div className="fx-picker-title">{picker.title}</div>
                <div className="fx-picker-list" ref={listRef}>
                    {picker.options.map((opt) => {
                        const active = opt.value === picker.value;
                        return (
                            <button
                                key={opt.value}
                                className={`fx-picker-item${active ? " active" : ""}`}
                                onClick={() => {
                                    picker.onSelect(opt.value);
                                    onClose();
                                }}
                            >
                                <span className="fx-picker-item-label">{opt.label}</span>
                                {active && (
                                    <span className="source-select-check">
                                        <IconCheck size={15} />
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

function AudioEffectBody(props: { openPicker: (state: IPickerState) => void }) {
    const { openPicker } = props;
    const settings = useAudioEffect();
    const surroundText = (v: number) => `${Math.round(v * 100)}%`;

    const presetOptions = [
        ...(settings.userPreset ? [USER_PRESET_NAME] : []),
        ...EQ_PRESETS.map((item) => item.name),
    ];
    const selectValue = presetOptions.includes(settings.preset)
        ? settings.preset
        : CUSTOM_PRESET_NAME;

    return (
        <>
            <div className="audio-effect-header">
                <span className="audio-effect-title">音效</span>
                <div className="audio-effect-switch">
                    <span className="audio-effect-switch-text">
                        {settings.enabled ? "已开启" : "已关闭"}
                    </span>
                    <button
                        className={`switch-pill${settings.enabled ? " on" : ""}`}
                        role="switch"
                        aria-checked={settings.enabled}
                        aria-label="音效总开关"
                        onClick={() => setEffectEnabled(!settings.enabled)}
                    >
                        <span className="switch-knob" />
                    </button>
                </div>
                <button
                    className="icon-btn"
                    aria-label="关闭音效面板"
                    onClick={() => closeAudioEffectSheet()}
                >
                    <IconClose size={20} />
                </button>
            </div>

            <div className={`audio-effect-body${settings.enabled ? "" : " disabled"}`}>
                <div className="eq-preset-row">
                    <span className="eq-preset-label">均衡器</span>
                    <button
                        className="pill-select"
                        onClick={() =>
                            openPicker({
                                title: "选择均衡器预设",
                                options: [
                                    ...(settings.preset === CUSTOM_PRESET_NAME
                                        ? [
                                              {
                                                  value: CUSTOM_PRESET_NAME,
                                                  label: CUSTOM_PRESET_NAME,
                                              },
                                          ]
                                        : []),
                                    ...presetOptions.map((name) => ({ value: name, label: name })),
                                ],
                                value: selectValue,
                                onSelect: (v) => applyPreset(v),
                            })
                        }
                    >
                        <span className="pill-select-value">{selectValue}</span>
                        <span className="pill-select-caret">
                            <IconChevronDown size={15} />
                        </span>
                    </button>
                    <button
                        className="eq-preset-save"
                        onClick={() => {
                            saveUserPreset();
                            showToast(`已保存为「${USER_PRESET_NAME}」`);
                        }}
                    >
                        保存
                    </button>
                </div>

                <div className="eq-board">
                    <div className="eq-scale">
                        <span>+12dB</span>
                        <span>0dB</span>
                        <span>−12dB</span>
                    </div>
                    <div className="eq-faders">
                        {EQ_BANDS.map((freq, index) => (
                            <EqFader
                                key={freq}
                                label={EQ_BAND_LABELS[index]}
                                value={settings.eqs[index] ?? 0}
                                onChange={(v) => previewBand(index, v)}
                                onCommit={(v) => setBandGain(index, v)}
                            />
                        ))}
                    </div>
                </div>

                <div className="audio-effect-section-head">
                    <span className="audio-effect-section-title">增强音效</span>
                    <button
                        className="audio-effect-reset"
                        onClick={() => {
                            resetEqualizer();
                            showToast("已重置为默认均衡器");
                        }}
                    >
                        重置
                    </button>
                </div>

                <div className="hs-grid">
                    <HSlider
                        label="低音"
                        value={settings.bass}
                        min={TONE_RANGE.min}
                        max={TONE_RANGE.max}
                        format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}dB`}
                        onChange={(v) => previewTone("bass", v)}
                        onCommit={(v) => setBassGain(v)}
                    />
                    <HSlider
                        label="高音"
                        value={settings.treble}
                        min={TONE_RANGE.min}
                        max={TONE_RANGE.max}
                        format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}dB`}
                        onChange={(v) => previewTone("treble", v)}
                        onCommit={(v) => setTrebleGain(v)}
                    />
                    <HSlider
                        label="环绕深度"
                        value={settings.surroundDepth}
                        min={SURROUND_RANGE.min}
                        max={SURROUND_RANGE.max}
                        format={surroundText}
                        onChange={(v) => previewSurround("depth", v)}
                        onCommit={(v) => setSurround("depth", v)}
                    />
                    <HSlider
                        label="环绕强度"
                        value={settings.surroundStrength}
                        min={SURROUND_RANGE.min}
                        max={SURROUND_RANGE.max}
                        format={surroundText}
                        onChange={(v) => previewSurround("strength", v)}
                        onCommit={(v) => setSurround("strength", v)}
                    />
                </div>

                <div className="reverb-row">
                    <span className="reverb-label">环境音效</span>
                    <button
                        className="pill-select"
                        onClick={() =>
                            openPicker({
                                title: "选择环境音效",
                                options: REVERB_PRESETS.map((preset) => ({
                                    value: preset.name,
                                    label: preset.name,
                                })),
                                value: settings.reverb,
                                onSelect: (v) => setReverbPreset(v),
                            })
                        }
                    >
                        <span className="pill-select-value">{settings.reverb}</span>
                        <span className="pill-select-caret">
                            <IconChevronDown size={15} />
                        </span>
                    </button>
                </div>
            </div>
        </>
    );
}

/** 竖向 EQ 推子：使用 Pointer Capture 与 pointerId，避免取消/卸载时监听泄漏和气泡卡死 */
function EqFader(props: {
    label: string;
    value: number;
    onChange: (v: number) => void;
    onCommit: (v: number) => void;
}) {
    const { label, value, onChange, onCommit } = props;
    const trackRef = useRef<HTMLDivElement | null>(null);
    const pointerIdRef = useRef<number | null>(null);
    const [dragging, setDragging] = useState(false);
    const [dragValue, setDragValue] = useState(0);
    const displayValue = dragging ? dragValue : value;

    const { min, max } = EQ_GAIN_RANGE;
    const percent = Math.min(1, Math.max(0, (displayValue - min) / (max - min)));
    const zeroPercent = (0 - min) / (max - min);

    const valueFromClientY = (clientY: number) => {
        const el = trackRef.current;
        if (!el) {
            return 0;
        }
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) {
            return 0;
        }
        const ratio = Math.min(1, Math.max(0, (rect.bottom - clientY) / rect.height));
        return min + ratio * (max - min);
    };

    useEffect(
        () => () => {
            pointerIdRef.current = null;
        },
        [],
    );

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (pointerIdRef.current !== null) {
            return;
        }
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        const v = valueFromClientY(e.clientY);
        setDragging(true);
        setDragValue(v);
        onChange(v);
    };

    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (pointerIdRef.current !== e.pointerId) {
            return;
        }
        e.stopPropagation();
        const nv = valueFromClientY(e.clientY);
        setDragValue(nv);
        onChange(nv);
    };

    const finish = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
        if (pointerIdRef.current !== e.pointerId) {
            return;
        }
        e.stopPropagation();
        pointerIdRef.current = null;
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        setDragging(false);
        if (commit) {
            onCommit(valueFromClientY(e.clientY));
        } else {
            onChange(value);
        }
    };

    return (
        <div className="eq-fader">
            <div
                className={`eq-fader-track${dragging ? " dragging" : ""}`}
                ref={trackRef}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={(e) => finish(e, true)}
                onPointerCancel={(e) => finish(e, false)}
            >
                <div className="eq-fader-rail" />
                <div className="eq-fader-zero" style={{ bottom: `${zeroPercent * 100}%` }} />
                <div className="eq-fader-fill" style={{ height: `${percent * 100}%` }} />
                <div className="eq-fader-thumb" style={{ bottom: `${percent * 100}%` }} />
                {dragging && (
                    <div className="fader-bubble" style={{ bottom: `${percent * 100}%` }}>
                        {displayValue > 0 ? "+" : ""}
                        {displayValue.toFixed(1)}
                    </div>
                )}
            </div>
            <div className="eq-fader-label">{label}</div>
        </div>
    );
}

/** 横向滑块（低音/高音/环绕）：自动适配双向区间（-12~+12）与单向区间（0~1） */
function HSlider(props: {
    label: string;
    value: number;
    min: number;
    max: number;
    format: (v: number) => string;
    onChange: (v: number) => void;
    onCommit: (v: number) => void;
}) {
    const { label, value, min, max, format, onChange, onCommit } = props;
    const trackRef = useRef<HTMLDivElement | null>(null);
    const pointerIdRef = useRef<number | null>(null);
    const [dragging, setDragging] = useState(false);
    const [dragValue, setDragValue] = useState(0);
    const displayValue = dragging ? dragValue : value;
    const percent = Math.min(1, Math.max(0, (displayValue - min) / (max - min)));
    const hasZeroCenter = min < 0 && max > 0;
    const centerPercent = (0 - min) / (max - min);

    const valueFromClientX = (clientX: number) => {
        const el = trackRef.current;
        if (!el) {
            return min;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0) {
            return min;
        }
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        return min + ratio * (max - min);
    };

    useEffect(
        () => () => {
            pointerIdRef.current = null;
        },
        [],
    );

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (pointerIdRef.current !== null) {
            return;
        }
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        const v = valueFromClientX(e.clientX);
        setDragging(true);
        setDragValue(v);
        onChange(v);
    };

    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (pointerIdRef.current !== e.pointerId) {
            return;
        }
        e.stopPropagation();
        const nv = valueFromClientX(e.clientX);
        setDragValue(nv);
        onChange(nv);
    };

    const finish = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
        if (pointerIdRef.current !== e.pointerId) {
            return;
        }
        e.stopPropagation();
        pointerIdRef.current = null;
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        setDragging(false);
        if (commit) {
            onCommit(valueFromClientX(e.clientX));
        } else {
            onChange(value);
        }
    };

    return (
        <div className="hs-row">
            <div className="hs-control">
                <span className="hs-end">{hasZeroCenter ? "−" : "0"}</span>
                <div
                    className={`hs-track${dragging ? " dragging" : ""}`}
                    ref={trackRef}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={(e) => finish(e, true)}
                    onPointerCancel={(e) => finish(e, false)}
                >
                    <div className="hs-rail" />
                    {hasZeroCenter && (
                        <div className="hs-center" style={{ left: `${centerPercent * 100}%` }} />
                    )}
                    <div className="hs-fill" style={{ width: `${percent * 100}%` }} />
                    <div className="hs-thumb" style={{ left: `${percent * 100}%` }} />
                    {dragging && (
                        <div className="fader-bubble" style={{ left: `${percent * 100}%` }}>
                            {format(displayValue)}
                        </div>
                    )}
                </div>
                <span className="hs-end">+</span>
            </div>
            <div className="hs-label">{label}</div>
        </div>
    );
}
