import { IconCheck, IconMultiSelect, IconPlay } from "./Icons";

/**
 * 「播放全部」栏：
 *  - 常态：左侧独立播放按钮（空列表禁用）+ 右侧多选入口，避免误触；
 *  - 多选态：左侧「全选」+ 已选数量 + 右侧「完成」。
 */
export default function PlayAllBar({
    count,
    onPlayAll,
    selectMode = false,
    selectedCount = 0,
    onEnterSelect,
    onExitSelect,
    onSelectAll,
    onDeselectAll,
}: {
    count: number;
    onPlayAll: () => void;
    selectMode?: boolean;
    selectedCount?: number;
    onEnterSelect?: () => void;
    onExitSelect?: () => void;
    onSelectAll?: () => void;
    onDeselectAll?: () => void;
}) {
    if (selectMode) {
        return (
            <div className="detail-playall select-mode">
                <button
                    className="pa-select-all"
                    onClick={() => {
                        if (selectedCount >= count && count > 0) {
                            onDeselectAll?.();
                        } else {
                            onSelectAll?.();
                        }
                    }}
                >
                    <span
                        className={`row-check ${selectedCount >= count && count > 0 ? "checked" : ""}`}
                    >
                        <IconCheck size={12} />
                    </span>
                    全选
                </button>
                <span className="pa-selected-tip">已选 {selectedCount} 首</span>
                <button className="pa-done" onClick={() => onExitSelect?.()}>
                    完成
                </button>
            </div>
        );
    }
    return (
        <div className="detail-playall">
            <button
                className="pa-play-trigger"
                disabled={count <= 0}
                onClick={onPlayAll}
            >
                <span className="pa-icon">
                    <IconPlay size={14} />
                </span>
                <span className="pa-text">播放全部</span>
                <span className="pa-sub">({count})</span>
            </button>
            {onEnterSelect && (
                <button
                    className="pa-select icon-btn"
                    onClick={onEnterSelect}
                    aria-label="多选"
                    title="多选"
                >
                    <IconMultiSelect size={20} />
                </button>
            )}
        </div>
    );
}
