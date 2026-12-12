import { useAtomValue } from "jotai";
import { toastsAtom } from "@/core/uiAtoms";

/** 全局 Toast 宿主：顶部居中，带进退场动画与无障碍播报 */
export default function ToastHost() {
    const toasts = useAtomValue(toastsAtom);
    if (!toasts.length) {
        return null;
    }
    return (
        <div className="toast-host" role="status" aria-live="polite">
            {toasts.map((t) => (
                <div key={t.id} className={`toast-item${t.leaving ? " leaving" : ""}`}>
                    {t.content}
                </div>
            ))}
        </div>
    );
}
