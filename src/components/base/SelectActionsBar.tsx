import { useLayoutEffect } from "react";
import { getDefaultStore } from "jotai";
import { multiSelectCountAtom } from "@/core/uiAtoms";
import { IconDownload, IconHeart, IconListMusic, IconTrash } from "./Icons";

/**
 * 多选模式底部操作栏：下载 / 收藏到歌单 / 喜欢 / 删除（按需传入，未传的不渲染）。
 * sticky 吸底，挂载期间自动收起底部悬浮迷你播放条，未选中任何歌曲时按钮置灰。
 */
export default function SelectActionsBar({
    count,
    onDownload,
    onCollect,
    onLike,
    onDelete,
    downloading = false,
}: {
    count: number;
    onDownload?: () => void;
    onCollect: () => void;
    onLike?: () => void;
    onDelete?: () => void;
    downloading?: boolean;
}) {
    useLayoutEffect(() => {
        const store = getDefaultStore();
        store.set(multiSelectCountAtom, store.get(multiSelectCountAtom) + 1);
        return () => {
            store.set(multiSelectCountAtom, Math.max(0, store.get(multiSelectCountAtom) - 1));
        };
    }, []);

    const disabled = count === 0;
    return (
        <div className="select-actions-bar">
            {onDownload && (
                <button
                    className="select-action"
                    disabled={disabled || downloading}
                    onClick={onDownload}
                >
                    <IconDownload size={21} />
                    <span>{downloading ? "下载中…" : "下载"}</span>
                </button>
            )}
            <button className="select-action" disabled={disabled} onClick={onCollect}>
                <IconListMusic size={21} />
                <span>收藏到歌单</span>
            </button>
            {onLike && (
                <button className="select-action" disabled={disabled} onClick={onLike}>
                    <IconHeart size={21} filled />
                    <span>喜欢</span>
                </button>
            )}
            {onDelete && (
                <button className="select-action" disabled={disabled} onClick={onDelete}>
                    <IconTrash size={21} />
                    <span>删除</span>
                </button>
            )}
        </div>
    );
}
