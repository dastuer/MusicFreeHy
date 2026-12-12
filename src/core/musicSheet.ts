import { nanoid } from "nanoid";
import { atom, getDefaultStore } from "jotai";

/**
 * 用户歌单（收藏/自建）：localStorage 持久化。
 * 数据结构与桌面端 store.json 的 `userSheets` 完全一致（IUserSheet{id,title,createAt,musicList}），
 * 「我喜欢的音乐」同为固定 id `my-likes` 且钉在最前——备份文件因此可以双向互通。
 */

/** 喜欢列表版本号：任何喜欢状态变化后自增，驱动列表刷新红心状态 */
export const likesVersionAtom = atom(0);
/** 歌单列表版本号：增删歌单/改名后自增，驱动「我的音乐」刷新 */
export const sheetsVersionAtom = atom(0);

function bumpLikesVersion() {
    const store = getDefaultStore();
    store.set(likesVersionAtom, store.get(likesVersionAtom) + 1);
}

function bumpSheetsVersion() {
    const store = getDefaultStore();
    store.set(sheetsVersionAtom, store.get(sheetsVersionAtom) + 1);
}

export interface IUserSheet {
    id: string;
    title: string;
    createAt: number;
    musicList: IMusic.IMusicItem[];
}

const STORAGE_KEY = "userSheets";

/** 大体积内联封面不落盘（与桌面端同规则） */
const MAX_PERSISTED_ARTWORK = 64 * 1024;

function slimItem(item: IMusic.IMusicItem): IMusic.IMusicItem {
    if (typeof item.artwork === "string" && item.artwork.length > MAX_PERSISTED_ARTWORK) {
        return { ...item, artwork: "" };
    }
    return item;
}

/**
 * 歌单内存缓存：localStorage 只是持久化镜像。
 * getUserSheets 被高频调用（列表页逐首 isLikedMusic、各处读写），
 * 数百首歌时每次全量 JSON.parse 要几十 ms，是列表页卡顿的主因。
 * 所有写路径都以不可变副本传给 saveSheets，持久化成功后再更新内存缓存，
 * 避免 localStorage 配额异常导致内存与磁盘分裂。
 */
let sheetsCache: IUserSheet[] | null = null;

export function getUserSheets(): IUserSheet[] {
    if (sheetsCache) {
        return sheetsCache;
    }
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        sheetsCache = Array.isArray(parsed)
            ? parsed.filter((it: any) => it && typeof it === "object" && it.id && it.title)
            : [];
    } catch {
        sheetsCache = [];
    }
    return sheetsCache;
}

export function saveSheets(sheets: IUserSheet[]): boolean {
    const slimmed = sheets.map((sheet) => ({
        ...sheet,
        musicList: (sheet.musicList ?? []).map(slimItem),
    }));
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(slimmed));
    } catch (e) {
        console.warn("[musicSheet] 持久化歌单失败", e);
        // 使缓存失效，确保下次读取与磁盘保持一致
        sheetsCache = null;
        return false;
    }
    sheetsCache = slimmed;
    bumpSheetsVersion();
    return true;
}

export function createSheet(title: string): IUserSheet {
    const sheet: IUserSheet = {
        id: nanoid(8),
        title,
        createAt: Date.now(),
        musicList: [],
    };
    saveSheets([sheet, ...getUserSheets()]);
    return sheet;
}

export function deleteSheet(id: string) {
    saveSheets(getUserSheets().filter((it) => it.id !== id));
}

export function getSheetById(id: string): IUserSheet | undefined {
    return getUserSheets().find((it) => it.id === id);
}

/** 歌单内去重用的键（与 MusicList 的 musicKey 同构） */
export function mediaKey(musicItem: IMusic.IMusicItem) {
    return `${musicItem.platform}-${musicItem.id}`;
}

/**
 * 批量添加到歌单：一次读取、一次落盘。
 * 歌曲已在歌单内（或传入数组自身有重复）时跳过，返回实际新增/跳过的条数。
 */
export function addMusicToSheetMany(
    id: string,
    musicItems: IMusic.IMusicItem[],
): { added: number; skipped: number } {
    if (!musicItems.length) {
        return { added: 0, skipped: 0 };
    }
    const sheets = getUserSheets();
    const sheet = sheets.find((it) => it.id === id);
    if (!sheet) {
        return { added: 0, skipped: 0 };
    }
    const seen = new Set((sheet.musicList ?? []).map(mediaKey));
    const toAdd: IMusic.IMusicItem[] = [];
    for (const musicItem of musicItems) {
        const key = mediaKey(musicItem);
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        toAdd.push(musicItem);
    }
    if (toAdd.length) {
        const nextSheets = sheets.map((it) =>
            it.id === id ? { ...it, musicList: [...toAdd, ...(it.musicList ?? [])] } : it,
        );
        if (!saveSheets(nextSheets)) {
            return { added: 0, skipped: musicItems.length };
        }
        if (id === LIKES_SHEET_ID) {
            bumpLikesVersion();
        }
    }
    return { added: toAdd.length, skipped: musicItems.length - toAdd.length };
}

export function addMusicToSheet(id: string, musicItem: IMusic.IMusicItem) {
    return addMusicToSheetMany(id, [musicItem]);
}

/** 批量从歌单移除，返回实际移除的条数 */
export function removeMusicFromSheetMany(
    id: string,
    musicItems: IMusic.IMusicItem[],
): number {
    if (!musicItems.length) {
        return 0;
    }
    const sheets = getUserSheets();
    const sheet = sheets.find((it) => it.id === id);
    if (!sheet) {
        return 0;
    }
    const removeKeys = new Set(musicItems.map(mediaKey));
    const before = (sheet.musicList ?? []).length;
    const filtered = (sheet.musicList ?? []).filter((it) => !removeKeys.has(mediaKey(it)));
    const removed = before - filtered.length;
    if (removed) {
        const nextSheets = sheets.map((it) =>
            it.id === id ? { ...it, musicList: filtered } : it,
        );
        if (!saveSheets(nextSheets)) {
            return 0;
        }
        if (id === LIKES_SHEET_ID) {
            bumpLikesVersion();
        }
    }
    return removed;
}

export function removeMusicFromSheet(id: string, musicItem: IMusic.IMusicItem) {
    return removeMusicFromSheetMany(id, [musicItem]);
}

export function renameSheet(id: string, title: string) {
    const sheets = getUserSheets();
    if (!sheets.some((it) => it.id === id)) {
        return;
    }
    saveSheets(sheets.map((it) => (it.id === id ? { ...it, title } : it)));
}

/** 调整用户自建歌单顺序（不含钉在最前的「我喜欢的音乐」） */
export function reorderUserSheets(fromIndex: number, toIndex: number): boolean {
    const sheets = getUserSheets();
    const likes = sheets.find((it) => it.id === LIKES_SHEET_ID);
    const others = sheets.filter((it) => it.id !== LIKES_SHEET_ID);
    if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        fromIndex >= others.length ||
        toIndex < 0 ||
        toIndex >= others.length
    ) {
        return false;
    }
    const reordered = [...others];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);
    return saveSheets(likes ? [likes, ...reordered] : reordered);
}

/** 「我喜欢的音乐」：固定 id 的特殊歌单 */
export const LIKES_SHEET_ID = "my-likes";
export const LIKES_SHEET_TITLE = "我喜欢的音乐";

export function ensureLikesSheet(): IUserSheet {
    const sheets = getUserSheets();
    let likes = sheets.find((it) => it.id === LIKES_SHEET_ID);
    if (!likes) {
        likes = {
            id: LIKES_SHEET_ID,
            title: LIKES_SHEET_TITLE,
            createAt: 0,
            musicList: [],
        };
        saveSheets([likes, ...sheets]);
        return likes;
    }
    if (likes.title !== LIKES_SHEET_TITLE) {
        const updated = { ...likes, title: LIKES_SHEET_TITLE };
        saveSheets(sheets.map((it) => (it.id === LIKES_SHEET_ID ? updated : it)));
        return updated;
    }
    return likes;
}

function isSameMedia(a: IMusic.IMusicItem, b: IMusic.IMusicItem) {
    return a.id === b.id && a.platform === b.platform;
}

export function isLikedMusic(musicItem: IMusic.IMusicItem): boolean {
    const likes = ensureLikesSheet();
    return (likes.musicList ?? []).some((it) => isSameMedia(it, musicItem));
}

export function getLikedMusicList(): IMusic.IMusicItem[] {
    return ensureLikesSheet().musicList ?? [];
}

/** 喜欢/取消喜欢，返回操作后的状态 */
export function toggleLike(musicItem: IMusic.IMusicItem): boolean {
    ensureLikesSheet();
    const sheets = getUserSheets();
    const likes = sheets.find((it) => it.id === LIKES_SHEET_ID)!;
    const prevList = likes.musicList ?? [];
    const idx = prevList.findIndex((it) => isSameMedia(it, musicItem));
    let liked: boolean;
    let nextList: IMusic.IMusicItem[];
    if (idx >= 0) {
        nextList = prevList.filter((_, i) => i !== idx);
        liked = false;
    } else {
        nextList = [musicItem, ...prevList];
        liked = true;
    }
    const nextSheets = sheets.map((it) =>
        it.id === LIKES_SHEET_ID ? { ...it, musicList: nextList } : it,
    );
    if (!saveSheets(nextSheets)) {
        return idx >= 0;
    }
    bumpLikesVersion();
    return liked;
}
