import { useCallback, useMemo, useState } from "react";
import { removeDownloadRecords, type IRemoveDownloadResult } from "@/core/musicDownload";
import { addMusicToSheetMany, LIKES_SHEET_ID } from "@/core/musicSheet";
import { openAddToSheet, showToast } from "@/core/uiAtoms";
import { useBackLayer } from "@/core/systemBack";

/** 批量删除结果的播报文案 */
function describeRemoveResult(res: IRemoveDownloadResult): string {
    if (!res.removed) {
        return "所选歌曲没有下载记录";
    }
    const parts = [`已删除 ${res.removed} 首下载记录`];
    if (res.fileDeleted) {
        parts.push(`清理了 ${res.fileDeleted} 个音频文件`);
    }
    if (res.fileFailed) {
        parts.push(`${res.fileFailed} 个文件删除失败`);
    }
    if (res.systemLeft) {
        parts.push(`${res.systemLeft} 个文件在系统下载目录，请手动删除`);
    }
    return parts.join("，");
}

/**
 * 「我的下载」页多选逻辑：
 *  - 选中集合驱动 MusicList 勾选圈；
 *  - 收藏：批量加入歌单面板；
 *  - 喜欢：批量加入「我喜欢的音乐」；
 *  - 删除：删除下载记录 + 尽力删除音频文件（系统下载目录的文件删不掉，播报里提示）。
 */
/**
 * @param musicList 完整列表：校验选中项仍在列表内
 * @param scopeList 当前可见列表（局部搜索时传过滤结果）：全选与批量操作仅对可见范围生效
 */
export function useDownloadsMultiSelect(
    musicList: IMusic.IMusicItem[],
    scopeList: IMusic.IMusicItem[] = musicList,
) {
    const [selectMode, setSelectMode] = useState(false);
    const [pickedItems, setPickedItems] = useState<IMusic.IMusicItem[]>([]);

    const visibleKeys = useMemo(() => {
        const fullKeys = new Set(musicList.map((m) => `${m.platform}-${m.id}`));
        const scopeKeys = new Set<string>();
        for (const m of scopeList) {
            const k = `${m.platform}-${m.id}`;
            if (fullKeys.has(k)) {
                scopeKeys.add(k);
            }
        }
        return scopeKeys;
    }, [musicList, scopeList]);

    /** 实际生效的选中：过滤掉已不在列表内或当前搜索过滤隐藏的歌曲 */
    const selected = useMemo(
        () => pickedItems.filter((it) => visibleKeys.has(`${it.platform}-${it.id}`)),
        [pickedItems, visibleKeys],
    );

    const selectedKeys = useMemo(
        () => new Set(selected.map((it) => `${it.platform}-${it.id}`)),
        [selected],
    );

    const enterSelect = useCallback(() => {
        setPickedItems([]);
        setSelectMode(true);
    }, []);

    const exitSelect = useCallback(() => {
        setSelectMode(false);
        setPickedItems([]);
    }, []);

    // 系统返回优先退出多选模式，不直接离开页面
    useBackLayer(selectMode, "downloads-multi-select", exitSelect);

    const toggleSelect = useCallback((item: IMusic.IMusicItem) => {
        setPickedItems((prev) => {
            const idx = prev.findIndex((it) => it.platform === item.platform && it.id === item.id);
            if (idx >= 0) {
                return prev.filter((_, i) => i !== idx);
            }
            return [...prev, item];
        });
    }, []);

    const selectAll = useCallback(() => {
        setPickedItems([...scopeList]);
    }, [scopeList]);

    const deselectAll = useCallback(() => {
        setPickedItems([]);
    }, []);

    /** 批量收藏到歌单 */
    const startCollect = useCallback(() => {
        if (!selected.length) {
            return;
        }
        openAddToSheet(selected);
    }, [selected]);

    /** 批量加入「我喜欢的音乐」 */
    const startLike = useCallback(() => {
        if (!selected.length) {
            return;
        }
        const { added, skipped } = addMusicToSheetMany(LIKES_SHEET_ID, selected);
        showToast(
            added
                ? `已喜欢 ${added} 首${skipped ? `，${skipped} 首已在喜欢列表` : ""}`
                : "所选歌曲都已在喜欢列表",
            2800,
        );
    }, [selected]);

    /** 批量删除下载记录（+ 尽力删文件） */
    const startDelete = useCallback(() => {
        if (!selected.length) {
            return;
        }
        void removeDownloadRecords(selected).then((res) => {
            showToast(describeRemoveResult(res), 3600);
        });
        exitSelect();
    }, [selected, exitSelect]);

    return {
        selectMode,
        selected,
        selectedKeys,
        enterSelect,
        exitSelect,
        toggleSelect,
        selectAll,
        deselectAll,
        startCollect,
        startLike,
        startDelete,
    };
}
