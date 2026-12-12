import { createPortal } from "react-dom";
import { useBackLayer } from "@/core/systemBack";
import { IconClose } from "@/components/base/Icons";

/** 歌单分类浮窗（portal 挂到 body，避开发现页横滑轨道的 transform 劫持） */
export interface ISheetTagGroups {
    pinned: any[];
    groups: { title?: string; data?: any[] }[];
}

export default function SheetTagsPanel({
    open,
    tagGroups,
    activeTag,
    onPick,
    onClose,
}: {
    open: boolean;
    tagGroups: ISheetTagGroups | null;
    activeTag: any;
    onPick: (tag: any) => void;
    onClose: () => void;
}) {
    useBackLayer(open, "sheet-tags-panel", onClose);

    if (!open) {
        return null;
    }
    const pinned = (tagGroups?.pinned ?? []).filter((t) => t && typeof t === "object");
    const groups = (tagGroups?.groups ?? []).filter((g) => g && typeof g === "object");

    return createPortal(
        <div className="sheet-mask" onClick={onClose}>
            <div
                className="tags-panel"
                role="dialog"
                aria-modal="true"
                aria-label="歌单分类"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <div className="tags-panel-header">
                    <span className="tags-panel-title">歌单分类</span>
                    <button className="icon-btn" aria-label="关闭分类面板" onClick={onClose}>
                        <IconClose size={18} />
                    </button>
                </div>
                <div className="tags-panel-body">
                    {pinned.length > 0 && (
                        <>
                            <div className="tags-group-title">精选</div>
                            <div className="tags-group-chips">
                                {pinned.map((tag: any, idx: number) => (
                                    <TagChip
                                        key={`p-${idx}`}
                                        tag={tag}
                                        activeTag={activeTag}
                                        onPick={onPick}
                                    />
                                ))}
                            </div>
                        </>
                    )}
                    {groups.map((g: any, gi: number) => {
                        const children = (g.data ?? []).filter(
                            (t: any) => t && typeof t === "object",
                        );
                        if (!children.length) {
                            return null;
                        }
                        return (
                            <div key={g.title ?? gi}>
                                {g.title ? (
                                    <div className="tags-group-title">{g.title}</div>
                                ) : null}
                                <div className="tags-group-chips">
                                    {children.map((tag: any, idx: number) => (
                                        <TagChip
                                            key={`${gi}-${idx}`}
                                            tag={tag}
                                            activeTag={activeTag}
                                            onPick={onPick}
                                        />
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>,
        document.body,
    );
}

function TagChip({
    tag,
    activeTag,
    onPick,
}: {
    tag: any;
    activeTag: any;
    onPick: (tag: any) => void;
}) {
    return (
        <button
            className={`sheet-tag${activeTag === tag ? " active" : ""}`}
            onClick={() => onPick(tag)}
        >
            {tag.title}
        </button>
    );
}
