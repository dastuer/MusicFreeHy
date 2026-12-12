import { useEffect, useRef, useState } from "react";
import {
    DndContext,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
    SortableContext,
    arrayMove,
    useSortable,
    verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { goBack } from "@/core/router";
import { pluginHost, getPlugins, invalidatePluginCache, type SerializedPlugin } from "@/core/ipc";
import { openPrompt, openConfirm, showToast } from "@/core/uiAtoms";
import { setDefaultPluginHash, getGlobalSource, setGlobalSource, useDefaultPluginHash, AUTO_SOURCE } from "@/core/mediaSource";
import { useBackLayer } from "@/core/systemBack";
import { IconBack, IconLink, IconFileCode, IconRefresh, IconTrash, IconCheck, IconClose, IconDragHandle } from "@/components/base/Icons";

/**
 * 插件管理页：从链接/本地文件安装音源插件，启用/禁用、拖拽排序、用户变量、设为默认音源。
 * 插件格式与 MusicFree（移动端）/ MusicFreeDesktop 完全一致。
 */

/** 复制文本到剪贴板（详情面板里点击 hash / 链接触发） */
function copyText(text: string) {
    navigator.clipboard?.writeText(text).then(
        () => showToast("已复制"),
        () => showToast("复制失败"),
    );
}

/** 音源详情底部面板：展示插件元信息、支持的能力、用户变量 */
function PluginDetailSheet({ plugin, onClose }: { plugin: SerializedPlugin | null; onClose: () => void }) {
    useBackLayer(!!plugin, "plugin-detail", onClose);

    if (!plugin) {
        return null;
    }

    const vars = Array.isArray(plugin.userVariablesDef) && plugin.userVariablesDef.length
        ? plugin.userVariablesDef.map((def: any) => ({
              name: def.name ?? def.key,
              value: plugin.userVariables?.[def.key]?.trim(),
          }))
        : Object.entries(plugin.userVariables ?? {})
              .filter(([, v]) => v?.trim())
              .map(([k, v]) => ({ name: k, value: v.trim() }));

    return (
        <div className="sheet-mask" onClick={onClose}>
            <div className="add-sheet-panel plugin-detail-panel" onClick={(e) => e.stopPropagation()}>
                <div className="sheet-handle" />
                <div className="plugin-detail-head">
                    <div className="plugin-detail-title">
                        {plugin.name}
                        <span className="plugin-badge">v{plugin.version || "未知"}</span>
                        <span className={`plugin-badge ${plugin.state === "Mounted" ? "ok" : "err"}`}>
                            {plugin.state === "Mounted" ? "已挂载" : plugin.errorReason ?? "错误"}
                        </span>
                    </div>
                    <button className="icon-btn" aria-label="关闭" onClick={onClose}>
                        <IconClose size={20} />
                    </button>
                </div>
                <div className="plugin-detail-body">
                    <div className="plugin-detail-row">
                        <span className="plugin-detail-label">作者</span>
                        <span className="plugin-detail-value">{plugin.author || "未知"}</span>
                    </div>
                    <div className="plugin-detail-row">
                        <span className="plugin-detail-label">平台标识</span>
                        <span className="plugin-detail-value plugin-detail-mono">{plugin.platform || "未知"}</span>
                    </div>
                    <div className="plugin-detail-row">
                        <span className="plugin-detail-label">运行状态</span>
                        <span className="plugin-detail-value">
                            {plugin.state === "Mounted" ? "已挂载，可正常使用" : `加载失败（${plugin.errorReason ?? "未知原因"}）`}
                        </span>
                    </div>
                    <div className="plugin-detail-row">
                        <span className="plugin-detail-label">启用状态</span>
                        <span className="plugin-detail-value">{plugin.enabled ? "已启用" : "已禁用"}</span>
                    </div>
                    <div className="plugin-detail-row">
                        <span className="plugin-detail-label">描述</span>
                        <span className="plugin-detail-value">{plugin.description || "暂无描述"}</span>
                    </div>
                    {plugin.srcUrl && (
                        <div className="plugin-detail-row">
                            <span className="plugin-detail-label">来源链接</span>
                            <span
                                className="plugin-detail-value copyable plugin-detail-mono"
                                onClick={() => copyText(plugin.srcUrl)}
                            >
                                {plugin.srcUrl}
                            </span>
                        </div>
                    )}
                    <div className="plugin-detail-row">
                        <span className="plugin-detail-label">插件指纹</span>
                        <span
                            className="plugin-detail-value copyable plugin-detail-mono"
                            onClick={() => copyText(plugin.hash)}
                        >
                            {plugin.hash.slice(0, 16)}…{plugin.hash.slice(-8)}
                        </span>
                    </div>

                    {Array.isArray(plugin.supportedMethods) && plugin.supportedMethods.length > 0 && (
                        <div className="plugin-detail-block">
                            <div className="plugin-detail-block-title">支持的能力</div>
                            <div className="plugin-detail-tags">
                                {plugin.supportedMethods.map((m) => (
                                    <span key={m} className="plugin-detail-tag">
                                        {m}
                                    </span>
                                ))}
                            </div>
                        </div>
                    )}

                    {vars.length > 0 && (
                        <div className="plugin-detail-block">
                            <div className="plugin-detail-block-title">用户变量</div>
                            {vars.map((v) => (
                                <div key={v.name} className="plugin-detail-var">
                                    <span className="plugin-detail-var-name">{v.name}</span>
                                    <span className="plugin-detail-var-value">{v.value || "未设置"}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

/**
 * 可拖拽排序的插件卡片（dnd-kit useSortable）：
 * 左侧手柄拖动换位（PointerSensor + distance 激活约束，点按不误伤展开操作），
 * 其余交互（展开 / 启停开关）由页面传入回调。
 */
function SortablePluginCard({
    plugin,
    isDefault,
    expanded,
    onToggleExpand,
    onToggleEnabled,
    onDetail,
    onUpdate,
    onToggleDefault,
    onUninstall,
}: {
    plugin: SerializedPlugin;
    isDefault: boolean;
    expanded: boolean;
    onToggleExpand: () => void;
    onToggleEnabled: () => void;
    onDetail: () => void;
    onUpdate: () => void;
    onToggleDefault: () => void;
    onUninstall: () => void;
}) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
        useSortable({ id: plugin.hash });

    return (
        <div
            ref={setNodeRef}
            className={`plugin-card ${isDragging ? "dragging" : ""}`}
            style={{
                transform: CSS.Translate.toString(transform),
                transition,
            }}
        >
            <div className="plugin-card-head" onClick={onToggleExpand}>
                <button
                    className="plugin-drag-handle"
                    title="按住拖拽排序"
                    onClick={(e) => e.stopPropagation()}
                    {...attributes}
                    {...listeners}
                >
                    <IconDragHandle size={18} />
                </button>
                <div className="plugin-card-main">
                    <div className="plugin-card-name">
                        {plugin.name}
                        <span className="plugin-badge">{plugin.version || "未知版本"}</span>
                        <span className={`plugin-badge ${plugin.state === "Mounted" ? "ok" : "err"}`}>
                            {plugin.state === "Mounted" ? "已挂载" : plugin.errorReason ?? "错误"}
                        </span>
                        {isDefault && <span className="plugin-badge primary">默认音源</span>}
                    </div>
                    <div className="plugin-card-desc">
                        {plugin.description || "暂无描述"}
                        {plugin.author ? ` · ${plugin.author}` : ""}
                    </div>
                </div>
                <div
                    className={`plugin-switch ${plugin.enabled ? "on" : ""}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleEnabled();
                    }}
                />
            </div>

            {expanded && (
                <>
                    <div className="plugin-card-foot">
                        <button className="pill" onClick={onDetail}>
                            详情
                        </button>
                        {plugin.srcUrl && (
                            <button className="pill" onClick={onUpdate}>
                                <IconRefresh size={13} />
                                更新
                            </button>
                        )}
                        <button className="pill" onClick={onToggleDefault}>
                            {isDefault ? <IconCheck size={13} /> : null}
                            {isDefault ? "取消默认" : "设为默认"}
                        </button>
                        <button className="pill danger" onClick={onUninstall}>
                            <IconTrash size={13} />
                            卸载
                        </button>
                    </div>

                    {Array.isArray(plugin.userVariablesDef) && plugin.userVariablesDef.length > 0 && (
                        <div className="plugin-vars">
                            {plugin.userVariablesDef.map((def: any) => (
                                <div key={def.key} className="plugin-var-row">
                                    <label title={def.hint ?? def.key}>{def.name ?? def.key}</label>
                                    <input
                                        defaultValue={plugin.userVariables?.[def.key] ?? ""}
                                        placeholder={def.hint ?? "请输入"}
                                        onBlur={(e) => {
                                            pluginHost.setUserVariables(plugin.hash, {
                                                ...plugin.userVariables,
                                                [def.key]: e.target.value.trim(),
                                            });
                                            showToast("已保存，下次调用生效");
                                        }}
                                    />
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

export default function PluginManagePage() {
    const [plugins, setPlugins] = useState<SerializedPlugin[]>([]);
    const [loading, setLoading] = useState(true);
    const [url, setUrl] = useState("");
    const [expanded, setExpanded] = useState<string | null>(null);
    const [detail, setDetail] = useState<SerializedPlugin | null>(null);
    const defaultHash = useDefaultPluginHash();
    const fileRef = useRef<HTMLInputElement | null>(null);

    // 按下移动超过 6px 才进入拖拽：手柄上的轻点仍按普通点击处理；
    // 手柄的 touch-action:none 让触摸拖拽不触发页面滚动（PointerSensor 鼠标/触摸通用）
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    );

    const refresh = async () => {
        try {
            invalidatePluginCache();
            const list = await getPlugins(true);
            setPlugins([...list].sort((a, b) => a.order - b.order));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        refresh();
    }, []);

    const installFromUrl = async (targetUrl?: string) => {
        const trimmed = (targetUrl ?? url).trim();
        if (!trimmed) {
            showToast("请输入插件链接");
            return;
        }
        try {
            const res = await pluginHost.installPluginFromUrl(trimmed);
            if (res.success) {
                showToast(`插件「${res.pluginName ?? ""}」安装成功`);
                setUrl("");
                refresh();
            } else {
                // 可能是聚合订阅源
                if (res.errorCode === "IS_PLUGIN_INDEX") {
                    const idxRes = await pluginHost.importPluginIndex(trimmed);
                    const ok = (idxRes as any).failed
                        ? (idxRes as any).failed.length === 0
                        : true;
                    showToast(
                        ok
                            ? `插件集导入成功（${(idxRes as any).installed ?? 0} 个插件）`
                            : "插件集部分导入失败",
                    );
                    refresh();
                    return;
                }
                showToast(res.message ?? "安装失败");
            }
        } catch (e: any) {
            showToast(e?.message ?? "安装失败");
        }
    };

    const installFromFile = async (file: File) => {
        try {
            const res = await pluginHost.installPluginFromLocalFile(file);
            showToast(
                res.success
                    ? `插件「${res.pluginName ?? ""}」安装成功`
                    : res.message ?? "安装失败",
            );
            if (res.success) {
                refresh();
            }
        } catch (e: any) {
            showToast(e?.message ?? "安装失败");
        }
    };

    /** 松手落位：本地立即重排（不闪回原序），order 持久化后与桌面端 / 音源顺序保持一致 */
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) {
            return;
        }
        const hashes = plugins.map((p) => p.hash);
        const from = hashes.indexOf(String(active.id));
        const to = hashes.indexOf(String(over.id));
        if (from < 0 || to < 0) {
            return;
        }
        const next = arrayMove(hashes, from, to);
        pluginHost.setPluginOrder(next);
        setPlugins((prev) => arrayMove(prev, from, to));
        void refresh();
    };

    const toggleEnabled = (p: SerializedPlugin) => {
        pluginHost.setPluginEnabled(p.hash, !p.enabled);
        setTimeout(refresh, 60);
    };

    const updatePlugin = async (p: SerializedPlugin) => {
        showToast("正在更新…");
        const res = await pluginHost.installPluginFromUrl(p.srcUrl!);
        showToast(res.success ? "已是最新版本" : res.message ?? "更新失败");
        refresh();
    };

    const toggleDefault = async (p: SerializedPlugin, isDefault: boolean) => {
        if (isDefault) {
            setDefaultPluginHash(null);
            showToast("已取消默认音源");
        } else {
            setDefaultPluginHash(p.hash);
            showToast(`已将「${p.name}」设为默认音源，全局音源已切换`);
        }
        refresh();
    };

    const uninstallPlugin = (p: SerializedPlugin, isDefault: boolean) => {
        openConfirm({
            title: "卸载插件",
            message: `确定卸载「${p.name}」吗？`,
            confirmText: "卸载",
            danger: true,
            onConfirm: async () => {
                await pluginHost.uninstallPlugin(p.hash);
                // 卸载的是默认音源 / 当前全局音源时同步清理
                if (getGlobalSource() === p.hash) {
                    setGlobalSource(AUTO_SOURCE);
                }
                if (isDefault) {
                    setDefaultPluginHash(null);
                }
                showToast(`已卸载「${p.name}」`);
                refresh();
            },
        });
    };

    return (
        <div className="page">
            <div className="sub-header">
                <button className="icon-btn" aria-label="返回" onClick={() => goBack()}>
                    <IconBack size={22} />
                </button>
                <span className="sub-header-title">插件管理</span>
                <div className="sub-header-actions">
                    <button
                        className="icon-btn"
                        aria-label="通过链接安装插件"
                        onClick={() => {
                            const link = "https://github.com/maotoumao/MusicFreePlugins";
                            openPrompt({
                                title: "安装插件",
                                placeholder: `例如粘贴 ${link.slice(8, 40)}…`,
                                confirmText: "安装",
                                onConfirm: (value) => {
                                    const trimmed = value.trim();
                                    if (trimmed) {
                                        setUrl(trimmed);
                                        void installFromUrl(trimmed);
                                    }
                                },
                            });
                        }}
                    >
                        <IconLink size={20} />
                    </button>
                </div>
            </div>

            <div className="plugin-install-row">
                <input
                    className="settings-input flex"
                    type="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="粘贴插件 .js 链接"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                />
                <button className="settings-btn primary" onClick={() => void installFromUrl()}>
                    安装
                </button>
                <button
                    className="settings-btn"
                    aria-label="从本地文件安装"
                    onClick={() => fileRef.current?.click()}
                >
                    <IconFileCode size={15} />
                </button>
                <input
                    ref={fileRef}
                    type="file"
                    accept=".js,.json,application/javascript"
                    style={{ display: "none" }}
                    onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                            installFromFile(f);
                        }
                        e.target.value = "";
                    }}
                />
            </div>
            <div className="settings-tip">
                支持标准 MusicFree 音源插件（.js）或插件订阅集（.json）。安装后与桌面端互通。
                <br />
                按住左侧手柄可拖拽调整插件顺序（顺序即搜索 / 播放的尝试优先级）。
            </div>

            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={[restrictToVerticalAxis, restrictToParentElement]}
                onDragEnd={onDragEnd}
            >
                <SortableContext
                    items={plugins.map((p) => p.hash)}
                    strategy={verticalListSortingStrategy}
                >
                    {plugins.map((p) => (
                        <SortablePluginCard
                            key={p.hash}
                            plugin={p}
                            isDefault={defaultHash === p.hash}
                            expanded={expanded === p.hash}
                            onToggleExpand={() => setExpanded(expanded === p.hash ? null : p.hash)}
                            onToggleEnabled={() => toggleEnabled(p)}
                            onDetail={() => setDetail(p)}
                            onUpdate={() => void updatePlugin(p)}
                            onToggleDefault={() => void toggleDefault(p, defaultHash === p.hash)}
                            onUninstall={() => uninstallPlugin(p, defaultHash === p.hash)}
                        />
                    ))}
                </SortableContext>
            </DndContext>

            {!loading && !plugins.length && (
                <div className="empty-tip">
                    还没有安装插件
                    <br />
                    粘贴插件链接安装后即可搜歌、听歌
                </div>
            )}

            <PluginDetailSheet plugin={detail} onClose={() => setDetail(null)} />
        </div>
    );
}
