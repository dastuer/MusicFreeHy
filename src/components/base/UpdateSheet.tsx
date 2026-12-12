import { useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import {
    closeUpdateSheet,
    showToast,
    updateSheetAtom,
    type IUpdateSheetState,
} from "@/core/uiAtoms";
import { useBackLayer } from "@/core/systemBack";
import {
    canInstallApk,
    cancelUpdateDownload,
    dismissUpdateSheet,
    downloadUpdateApk,
    ignoreUpdateVersion,
    installUpdateApk,
    isUpdateDownloading,
} from "@/core/appUpdate";

/**
 * 发现新版本面板：更新日志 + 下载进度 + 拉起安装器。
 * 强制更新（minVersionCode 高于本机）时 mask、返回键、「忽略/稍后」全部不可用。
 * 面板关闭即整棵卸载，重开时状态自动回到「待下载」。
 */
export default function UpdateSheet() {
    const state = useAtomValue(updateSheetAtom);
    const open = !!state;
    const force = !!(
        state &&
        state.manifest.minVersionCode !== undefined &&
        state.manifest.minVersionCode > state.local.versionCode
    );

    // 强制更新时拦截返回键并保持弹窗常驻，避免穿透回退底层页面或退出应用
    useBackLayer(open, "update-sheet", () => {
        if (force) {
            showToast("重要更新，请下载安装后继续使用");
            return false;
        }
        void dismissUpdateSheet(isUpdateDownloading());
    });

    if (!state) {
        return null;
    }

    return (
        <div
            className="sheet-mask"
            onClick={() => {
                if (!force) {
                    void dismissUpdateSheet(isUpdateDownloading());
                }
            }}
        >
            <div
                className="update-panel"
                role="dialog"
                aria-modal="true"
                aria-label="发现新版本"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <UpdateSheetBody state={state} force={force} />
            </div>
        </div>
    );
}

function UpdateSheetBody({
    state,
    force,
}: {
    state: IUpdateSheetState;
    force: boolean;
}) {
    const { manifest, local } = state;
    const [phase, setPhase] = useState<"idle" | "downloading" | "downloaded">("idle");
    const [progress, setProgress] = useState({ loaded: 0, total: 0 });
    const [apkPath, setApkPath] = useState<string | null>(null);
    const [needPermission, setNeedPermission] = useState(false);
    /** 授权返回后的自动续装只做一次：仍无权限就保持提示，不反复跳授权页 */
    const autoRetriedRef = useRef(false);

    // 跳「允许安装未知应用」授权页后返回：预检权限，已授权直接续装，不用再手动点
    useEffect(() => {
        if (!needPermission || !apkPath) {
            return undefined;
        }
        const onVisible = () => {
            if (document.visibilityState !== "visible" || autoRetriedRef.current) {
                return;
            }
            autoRetriedRef.current = true;
            void (async () => {
                if (!(await canInstallApk())) {
                    return; // 还没授权：面板上的提示仍在，用户可手动再点
                }
                try {
                    const res = await installUpdateApk(apkPath);
                    if (!res?.needPermission) {
                        setNeedPermission(false);
                    }
                } catch (e: any) {
                    showToast(`无法启动安装：${e?.message ?? e ?? "未知错误"}`);
                }
            })();
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => document.removeEventListener("visibilitychange", onVisible);
    }, [needPermission, apkPath]);

    const startDownload = () => {
        setNeedPermission(false);
        setPhase("downloading");
        setProgress({ loaded: 0, total: 0 });
        downloadUpdateApk(manifest, (loaded, total) => setProgress({ loaded, total }))
            .then((path) => {
                setApkPath(path);
                setPhase("downloaded");
                // 下载完成即自动跳安装，不用再点「立即安装」
                void install(path);
            })
            .catch((e: any) => {
                setPhase("idle");
                // 用户主动取消时原生 reject「下载已取消」，不作为失败打扰
                const msg = e?.message !== undefined ? String(e.message) : String(e ?? "未知错误");
                if (!msg.includes("取消")) {
                    showToast(`下载失败：${msg}`);
                }
            });
    };

    const cancelDownload = () => {
        setPhase("idle");
        void cancelUpdateDownload();
    };

    /** 拉起系统安装器；需授权时面板转入提示态，授权返回由上面的监听自动续装 */
    const install = async (path: string) => {
        try {
            const res = await installUpdateApk(path);
            if (res?.needPermission) {
                setNeedPermission(true);
            }
        } catch (e: any) {
            showToast(`无法启动安装：${e?.message ?? e ?? "未知错误"}`);
        }
    };

    // 忽略此版本：静默检查不再提示；手动检查仍可弹出（用户主动点了就要给看）
    const ignore = () => {
        ignoreUpdateVersion(manifest);
        closeUpdateSheet();
    };

    const percent =
        progress.total > 0 ? Math.round((progress.loaded / progress.total) * 100) : null;

    return (
        <>
            <div className="update-panel-header">
                <span>发现新版本 v{manifest.versionName}</span>
                {manifest.publishedAt && (
                    <span className="update-panel-date">{manifest.publishedAt}</span>
                )}
            </div>
            <div className="update-panel-version">
                当前版本 v{local.versionName}
                {force && <span className="update-panel-force"> · 重要更新，需安装后继续使用</span>}
            </div>
            <div className="update-panel-log">
                {manifest.changelog || "暂无更新说明"}
            </div>
            {phase === "downloading" && (
                <div className="update-panel-progress">
                    <div className="dl-bar-track">
                        <div
                            className="dl-bar-fill"
                            style={{ width: `${percent ?? 0}%` }}
                        />
                    </div>
                    <span className="update-panel-progress-text">
                        {percent !== null ? `${percent}% · ` : ""}
                        {fmtMB(progress.loaded)}
                        {progress.total > 0 ? ` / ${fmtMB(progress.total)} MB` : " MB"}
                    </span>
                </div>
            )}
            {needPermission && (
                <div className="update-panel-tip">
                    请在系统设置中允许「安装未知应用」，返回后再次点击「立即安装」
                </div>
            )}
            <div className="update-panel-actions">
                {phase === "idle" && (
                    <>
                        {!force && (
                            <button className="pill" onClick={ignore}>
                                忽略此版本
                            </button>
                        )}
                        <button className="pill primary" onClick={startDownload}>
                            下载更新
                        </button>
                    </>
                )}
                {phase === "downloading" && (
                    <>
                        {!force && (
                            <button className="pill muted" onClick={() => void dismissUpdateSheet(true)}>
                                稍后再说
                            </button>
                        )}
                        <button className="pill danger" onClick={cancelDownload}>
                            取消下载
                        </button>
                    </>
                )}
                {phase === "downloaded" && (
                    <>
                        {!force && (
                            <button className="pill" onClick={() => void dismissUpdateSheet(false)}>
                                稍后再说
                            </button>
                        )}
                        <button className="pill primary" onClick={() => apkPath && void install(apkPath)}>
                            立即安装
                        </button>
                    </>
                )}
            </div>
        </>
    );
}

/** 字节 → MB 文本（一位小数） */
function fmtMB(bytes: number): string {
    return (bytes / 1024 / 1024).toFixed(1);
}
