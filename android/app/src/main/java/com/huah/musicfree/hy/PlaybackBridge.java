package com.huah.musicfree.hy;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 播放桥：WebView JS ↔ MediaPlaybackService（原生播放内核）。
 *
 * 方法都是薄封装：把参数转给服务的内部入口（服务侧统一切主线程操作 ExoPlayer）。
 * 服务的事件经 setPlaybackListener 回到这里 notifyListeners("audioEvent")，
 * JS 侧 src/core/nativeAudio.ts 的 NativeAudioElement 代理接收。
 *
 * 队列归属：JS 把整条队列（元数据 + 可空 src + 曲目快照）经 setQueue 交给原生，
 * 队列推进与音源解析都在原生（缺源条目临播前由 LazyAudioDataSource 跑 QuickJS
 * 自己解析）；shuffle/repeat 也归原生。JS 只是遥控器，后台连播不依赖 JS 存活。
 */
@CapacitorPlugin(
    name = "PlaybackBridge",
    permissions = {
        @Permission(strings = { android.Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class PlaybackBridge extends Plugin {

    private static final String TAG_SUPPORT = "1";

    /** 活跃的服务实例：MediaPlaybackService.onCreate 登记 / onDestroy 注销 */
    static volatile MediaPlaybackService activeService;

    /**
     * 等服务的上限：startService 到 onCreate 要跑完 createPlayer + 快照恢复。
     * 应用刚启动（冷启动抢 CPU）时实测 200~400ms，1.5s 留足余量；等不到就
     * 按失败返回，调用方下次调用会再试——不会把桥接永久卡死。
     */
    private static final long SERVICE_WAIT_MS = 1500L;
    /** 等待期间的轮询间隔 */
    private static final long SERVICE_POLL_MS = 50L;

    /**
     * 拿活动服务实例执行业务；实例不在就**先拉起再等它就绪**。
     *
     * 为什么必须自愈：服务实例由 `onCreate` 登记、`onDestroy` 注销，而它会被
     * 系统回收（后台内存压力、厂商省电策略 o-kill），Media3 自己也会在暂停
     * 闲置超时后 `stopSelf()`。旧实现里 `ensureService` 只在 JS 构造原生后端
     * 那一刻调用一次，之后实例一消失就没有任何代码再拉起它——此后每一次播放
     * 都直接得到 `service unavailable`，表现就是「每一首歌都无法播放」，
     * 只有重启进程才恢复。
     *
     * 异步进行：桥方法跑在 Capacitor 的插件线程上，同步 sleep 会挡住同一批
     * JS 调用（播放期间的 setVolume/seekTo 全在这一条线上）。
     */
    static void runWithService(
        Context context,
        PluginCall call,
        java.util.function.Consumer<MediaPlaybackService> action
    ) {
        MediaPlaybackService svc = activeService;
        // hasPlayer 也要判：onCreate 里 activeService 是在 createPlayer() **之前**
        // 登记的，只判非空会在「服务已登记、player 还没造好」的窗口里把调用打空
        // （svc.play() 见 player == null 直接 return，起播请求就丢了）。
        if (svc != null && svc.hasPlayer()) {
            action.accept(svc);
            return;
        }
        try {
            context.startService(new Intent(context, MediaPlaybackService.class));
        } catch (Exception e) {
            android.util.Log.w("PlaybackBridge", "拉起播放服务失败：" + e);
            call.reject("service unavailable");
            return;
        }
        final android.os.Handler handler =
            new android.os.Handler(android.os.Looper.getMainLooper());
        final long deadline = System.currentTimeMillis() + SERVICE_WAIT_MS;
        handler.post(new Runnable() {
            @Override
            public void run() {
                MediaPlaybackService now = activeService;
                if (now != null && now.hasPlayer()) {
                    action.accept(now);
                    return;
                }
                if (System.currentTimeMillis() >= deadline) {
                    android.util.Log.w("PlaybackBridge",
                        "播放服务在 " + SERVICE_WAIT_MS + "ms 内未就绪");
                    call.reject("service unavailable");
                    return;
                }
                handler.postDelayed(this, SERVICE_POLL_MS);
            }
        });
    }

    /** 探测插件可用性（老包没有该插件时 JS 回退 WebView <audio>） */
    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("tag", TAG_SUPPORT);
        call.resolve(ret);
    }

    /**
     * 单曲装载：src + mediaId（platform-id）+ 起播位置 + 是否自动开播 + 元数据。
     * payload/quality 是当前曲的曲目快照与请求音质（可选）：直链过期时原生靠它
     * 重跑 getMediaSource 原地换源，不必跳歌。
     */
    @PluginMethod
    public void loadTrack(PluginCall call) {
        // 参数先取出来：自愈是异步的，回调里再读 call 也安全，但先把解析错误挡在门外
        String src = call.getString("src", "");
        String mediaId = call.getString("mediaId", "");
        Double startMs = call.getDouble("startMs");
        boolean autoplay = Boolean.TRUE.equals(call.getBoolean("autoplay", Boolean.FALSE));
        JSObject payload = call.getObject("payload");
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        String album = call.getString("album", "");
        String artworkUri = call.getString("artworkUri", "");
        String quality = call.getString("quality", "");
        runWithService(getContext(), call, svc -> {
            svc.loadTrack(
                src,
                mediaId,
                startMs == null ? 0L : startMs.longValue(),
                autoplay,
                title,
                artist,
                album,
                artworkUri,
                payloadJson(payload),
                quality
            );
            call.resolve();
        });
    }

    /**
     * 整条队列入档：items = [{ mediaId, src, title, artist, album, artworkUri,
     * payload, quality }]，按播放顺序排列。
     *
     * src 可空：空表示「这条交给原生临播前解析」——条目以占位 URI 进播放器，
     * ExoPlayer 预缓冲到它时由 LazyAudioDataSource 跑 QuickJS 拿直链。因此
     * `payload` 是缺源条目的**必需**字段（没它就解析不了，会按坏条目跳过）。
     *
     * currentMediaId：新队列里哪一首是当前曲（保持不打断；传空则从队首开始）。
     * shuffle/mode：播放顺序（mode = off | queue | single；queue 即随机播放）。
     */
    @PluginMethod
    public void setQueue(PluginCall call) {
        JSArray items = call.getArray("items");
        List<MediaPlaybackService.Planned> queue = new ArrayList<>();
        if (items != null) {
            try {
                for (int i = 0; i < items.length(); i++) {
                    JSONObject o = items.getJSONObject(i);
                    if (o == null) {
                        continue;
                    }
                    String mediaId = o.optString("mediaId", "");
                    if (mediaId.isEmpty()) {
                        continue;
                    }
                    queue.add(new MediaPlaybackService.Planned(
                        mediaId,
                        o.optString("src", ""),
                        o.optString("title", ""),
                        o.optString("artist", ""),
                        o.optString("album", ""),
                        o.optString("artworkUri", ""),
                        payloadJson(o),
                        o.optString("quality", "")
                    ));
                }
            } catch (Exception e) {
                call.reject("setQueue failed: " + e.getMessage());
                return;
            }
        }
        String currentMediaId = call.getString("currentMediaId", "");
        boolean shuffle = Boolean.TRUE.equals(call.getBoolean("shuffle", Boolean.FALSE));
        String mode = call.getString("mode", "off");
        runWithService(getContext(), call, svc -> {
            svc.setQueue(queue, currentMediaId, shuffle, mode);
            call.resolve();
        });
    }

    /** 播放顺序（shuffle/repeat 归原生）：mode = off | queue（随机）| single */
    @PluginMethod
    public void setPlaybackOrder(PluginCall call) {
        boolean shuffle = Boolean.TRUE.equals(call.getBoolean("shuffle", Boolean.FALSE));
        String mode = call.getString("mode", "off");
        runWithService(getContext(), call, svc -> {
            svc.setPlaybackOrder(shuffle, mode);
            call.resolve();
        });
    }

    /** payload 上限：超过就不收（原生解析用不到这么大快照，防内存膨胀） */
    private static final int MAX_PAYLOAD_JSON = 64 * 1024;

    /** 取条目里的曲目快照 JSON（缺失/超限/异常一律给空串 = 放弃原生解析该条） */
    private static String payloadJson(JSONObject o) {
        try {
            return clampPayload(o.optJSONObject("payload"));
        } catch (Exception e) {
            return "";
        }
    }

    /** 同上，但入参是 Capacitor 的 JSObject（loadTrack 直接传 payload 对象时） */
    private static String payloadJson(JSObject payload) {
        return clampPayload(payload);
    }

    private static String clampPayload(JSONObject payload) {
        if (payload == null) {
            return "";
        }
        try {
            String json = payload.toString();
            return json.length() <= MAX_PAYLOAD_JSON ? json : "";
        } catch (Exception e) {
            return "";
        }
    }

    /** 补一条已解析音源（JS 侧缓存落盘本地化 / 主动补源）：就地替换条目地址 */
    @PluginMethod
    public void supplySource(PluginCall call) {
        String mediaId = call.getString("mediaId", "");
        String src = call.getString("src", "");
        runWithService(getContext(), call, svc -> {
            svc.supplySource(mediaId, src);
            call.resolve();
        });
    }

    /** 就地刷新一条队列条目的展示元数据（本地音乐匹配到封面 / 歌词后调用）：
     * 只换元数据不动地址，系统媒体卡片（下拉通知栏 / 锁屏）随之换封面，不打断播放。
     * 见 {@link MediaPlaybackService#updateItemMeta}。 */
    @PluginMethod
    public void updateItemMeta(PluginCall call) {
        String mediaId = call.getString("mediaId", "");
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        String album = call.getString("album", "");
        String artworkUri = call.getString("artworkUri", "");
        runWithService(getContext(), call, svc -> {
            svc.updateItemMeta(mediaId, title, artist, album, artworkUri);
            call.resolve();
        });
    }

    /** 撤一条队列条目（JS 解析失败/冷却跳过） */
    @PluginMethod
    public void dropPlanned(PluginCall call) {
        String mediaId = call.getString("mediaId", "");
        runWithService(getContext(), call, svc -> {
            svc.dropPlanned(mediaId);
            call.resolve();
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        runWithService(getContext(), call, svc -> {
            svc.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        runWithService(getContext(), call, svc -> {
            svc.pause();
            call.resolve();
        });
    }

    /** 暂停并清空播放列表（对应 audio.removeAttribute("src") + load()） */
    @PluginMethod
    public void stop(PluginCall call) {
        runWithService(getContext(), call, svc -> {
            svc.stop();
            call.resolve();
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        Double ms = call.getDouble("positionMs");
        runWithService(getContext(), call, svc -> {
            svc.seekTo(ms == null ? 0L : ms.longValue());
            call.resolve();
        });
    }

    /** 原生队列直切（通知栏同款通路）：返回切到的 mediaId，没有目标返回空串。
     *  ExoPlayer 只许主线程访问：切主线程执行后回填结果。 */
    @PluginMethod
    public void skip(PluginCall call) {
        String direction = call.getString("direction", "next");
        final boolean forward = !"previous".equals(direction);
        runWithService(getContext(), call, svc -> svc.runOnMain(() -> {
            String mediaId = svc.skip(forward ? 1 : -1);
            JSObject ret = new JSObject();
            ret.put("mediaId", mediaId == null ? "" : mediaId);
            call.resolve(ret);
        }));
    }

    /** 跳到队列里的指定条目（JS 手动点播窗口内已有的歌）：命中返回 mediaId，未命中空串 */
    @PluginMethod
    public void jumpToItem(PluginCall call) {
        String mediaId = call.getString("mediaId", "");
        runWithService(getContext(), call, svc -> svc.runOnMain(() -> {
            String jumped = svc.jumpToMediaItem(mediaId);
            JSObject ret = new JSObject();
            ret.put("mediaId", jumped == null ? "" : jumped);
            call.resolve(ret);
        }));
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        Double rate = call.getDouble("rate", 1d);
        runWithService(getContext(), call, svc -> {
            svc.setRate(rate == null ? 1f : rate.floatValue());
            call.resolve();
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        Double volume = call.getDouble("volume", 1d);
        runWithService(getContext(), call, svc -> {
            svc.setVolume(volume == null ? 1f : volume.floatValue());
            call.resolve();
        });
    }

    /**
     * 应用音效设置：settings 是 JS 侧 audioEffect 的完整参数对象
     * （enabled/eqs/bass/treble/surroundDepth/surroundStrength/reverb），
     * 全量下发、幂等；service 未运行时静默成功——服务起来后 JS 会补发一次。
     */
    @PluginMethod
    public void setAudioEffect(PluginCall call) {
        String settings = call.getString("settings", "{}");
        MediaPlaybackService svc = activeService;
        if (svc == null) {
            // 服务可能还没起（刚装好还没播过歌）：记住不算失败，JS 在服务就绪后会重发
            call.resolve();
            return;
        }
        svc.setAudioEffect(settings);
        call.resolve();
    }

    /** 音效支持情况（各效果器是否可用 + 当前参数），设置页展示与调试用 */
    @PluginMethod
    public void getAudioEffectInfo(PluginCall call) {
        JSObject ret = new JSObject();
        MediaPlaybackService svc = activeService;
        ret.put("available", svc != null);
        ret.put("info", svc == null ? "{}" : svc.describeAudioFx());
        call.resolve(ret);
    }

    @PluginMethod
    public void setAudioFocusMode(PluginCall call) {
        Boolean focus = call.getBoolean("focusEnabled");
        // 缺省 false：与服务的默认一致（不入仲裁，抖音抢焦点不影响播放）
        boolean focusOn = focus != null && focus;
        runWithService(getContext(), call, svc -> {
            svc.setAudioFocusMode(focusOn);
            call.resolve();
        });
    }

    /**
     * 定时关闭：倒计时活在原生服务里（WebView 切后台后 JS 定时器被冻结，
     * 页面侧 setTimeout 到点不会执行，而播放器照常出声）。
     * deadline 为到点的 epoch 毫秒，<= 0 表示取消；closeAfterTrack 表示到点后
     * 等当前这首播完再停。
     *
     * deadline 必须走字符串解析：epoch 毫秒是 13 位整数，org.json 会把它解成
     * Long，而 Capacitor 的 `getDouble` 只认 Double/Float/Integer，拿到 Long
     * 会静默返回 null——倒计时就变成了「立刻取消」。
     */
    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        long deadline = parseLongField(call, "deadline");
        boolean closeAfterTrack =
            Boolean.TRUE.equals(call.getBoolean("closeAfterTrack", Boolean.FALSE));
        runWithService(getContext(), call, svc -> {
            svc.setSleepTimer(deadline, closeAfterTrack);
            call.resolve();
        });
    }

    /** 读一个可能是整数/长整数/字符串的数值字段；缺失或非法返回 0 */
    private static long parseLongField(PluginCall call, String name) {
        Object raw = call.getData().opt(name);
        if (raw == null) {
            return 0L;
        }
        if (raw instanceof Number) {
            return ((Number) raw).longValue();
        }
        try {
            return Long.parseLong(String.valueOf(raw).trim());
        } catch (NumberFormatException e) {
            return 0L;
        }
    }

    /**
     * 音频硬件直通（Audio Offload）开关：默认开。打开其他应用时 CPU 被抢占，
     * 直通让 DSP 解码出声、几乎不吃应用 CPU，是后台防卡顿的主力手段；个别
     * ROM 直通有兼容问题（无声/爆音）时可在设置页关闭，回退普通解码。
     */
    @PluginMethod
    public void setAudioOffloadMode(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        boolean on = enabled == null || enabled;
        runWithService(getContext(), call, svc -> {
            svc.setAudioOffloadEnabled(on);
            call.resolve();
        });
    }

    /** 播放器真实状态快照（回前台对账用）。ExoPlayer 只许主线程访问：统一切主线程再读。 */
    @PluginMethod
    public void getState(PluginCall call) {
        MediaPlaybackService svc = activeService;
        if (svc == null) {
            // 这里**只查询、不唤醒**：调用方（冷启动对账 / 回前台对账）拿到
            // available=false 会自己退避重试；而真要播歌时，play/loadTrack/setQueue
            // 都会经 runWithService 把服务拉起来。反过来在这里 startService，
            // 每次打开应用都会白起一个空服务。
            JSObject unavailable = new JSObject();
            unavailable.put("available", false);
            call.resolve(unavailable);
            return;
        }
        final PluginCall pending = call;
        svc.runOnMain(() -> {
            JSObject ret = new JSObject();
            ret.put("available", true);
            ret.put("hasPlayer", svc.hasPlayer());
            ret.put("currentMediaId", svc.currentMediaId());
            ret.put("currentSrc", svc.currentSrc());
            ret.put("positionMs", svc.currentPositionMs());
            ret.put("bufferedMs", svc.currentBufferedMs());
            long dur = svc.currentDurationMs();
            ret.put("durationMs", dur == androidx.media3.common.C.TIME_UNSET ? 0L : dur);
            ret.put("paused", svc.isPaused());
            // 暂停是否用户发起：JS 回前台只对「非用户暂停」补播
            ret.put("pausedByUser", svc.isPaused() && svc.isPausedByUser());
            ret.put("ended", svc.isEnded());
            ret.put("playing", svc.isPlaying());
            ret.put("hasNext", svc.hasNext());
            ret.put("awaitingSource", svc.isAwaitingSource());
            ret.put("plannedCount", svc.plannedCount());
            ret.put("plannedHead", svc.plannedHeadMediaId());
            ret.put("rate", svc.currentRate());
            ret.put("volume", svc.currentVolume());
            // 定时关闭（页面侧回前台对账用）：deadline 为 0 表示未开启
            ret.put("sleepDeadline", svc.sleepTimerDeadline());
            ret.put("sleepCloseAfterTrack", svc.sleepTimerCloseAfterTrack());
            pending.resolve(ret);
        });
    }

    // ---------- 服务绑定 ----------

    /**
     * Android 13+ 通知权限（前台服务通知的前提）：未授予时 Media3 发不出
     * 前台通知，服务不进 FGS，熄屏约 90s 被系统回收（后台停播的直接原因之一）。
     * JS 侧首次开播时调用（mediaNotification.ensurePermissionOnce）。
     */
    @PluginMethod
    public void ensurePermission(PluginCall call) {
        JSObject res = new JSObject();
        if (android.os.Build.VERSION.SDK_INT < 33) {
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        requestPermissionForAlias("notifications", call, "onNotificationPermissionResult");
    }

    @PermissionCallback
    private void onNotificationPermissionResult(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(res);
    }

    /**
     * 起播放服务（JS 侧初始化时调用）。用 startService 而非
     * startForegroundService：后者要求 5 秒内 startForeground，JS 侧「先起服务、
     * 稍后才 loadTrack 开播」的节奏会超时，被系统判定 ANR 直接杀进程（表现为
     * 「播放一段时间后 app 异常退出」）。Media3 语义下服务在真正开播时
     * 才需要前台身份，届时框架会自动晋升，不需要这里抢跑。
     *
     * 这只是**预热**：服务会被系统回收，所以真正保证「拿到实例再干活」的是
     * runWithService——每个播放相关方法都先经过它。
     */
    @PluginMethod
    public void ensureService(PluginCall call) {
        if (activeService != null) {
            call.resolve();
            return;
        }
        try {
            Intent intent = new Intent(getContext(), MediaPlaybackService.class);
            getContext().startService(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("ensureService failed: " + e.getMessage());
        }
    }

    /**
     * 除本应用外还有几个媒体会话在活跃播放（共播检测）。
     * 共播时缓存下载要做带宽让路（分段节流），播放取流优先。
     */
    @PluginMethod
    public void otherMediaPlaying(PluginCall call) {
        try {
            android.media.AudioManager am = (android.media.AudioManager)
                getContext().getSystemService(Context.AUDIO_SERVICE);
            int count = 0;
            if (am != null) {
                for (android.media.AudioPlaybackConfiguration cfg :
                    am.getActivePlaybackConfigurations()) {
                    // 只认真正的媒体用途（USAGE_MEDIA 1 / GAME 2），通话、提示音不算
                    int usage = cfg.getAudioAttributes().getUsage();
                    if (usage == android.media.AudioAttributes.USAGE_MEDIA
                        || usage == android.media.AudioAttributes.USAGE_GAME) {
                        count++;
                    }
                }
            }
            JSObject ret = new JSObject();
            // 减 1：我们自己（ExoPlayer 的 AudioTrack）也在这份列表里；
            // 服务没起时没有自家会话，不做减法也只会多算一次，宁多让不少让
            ret.put("count", Math.max(count - (activeService != null ? 1 : 0), 0));
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("count", 0);
            call.resolve(ret);
        }
    }

    // ---------- 电池优化（原 MediaNotificationPlugin 迁入） ----------

    @PluginMethod
    public void isBatteryOptimizationIgnored(PluginCall call) {
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            boolean ignored = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
            JSObject ret = new JSObject();
            ret.put("ignored", ignored);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        try {
            Context ctx = getContext();
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isIgnoringBatteryOptimizations(ctx.getPackageName())) {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            // 厂商 ROM 裁剪了该设置页：退到应用详情页
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception inner) {
                call.reject(inner.getMessage());
            }
        }
    }

    // ---------- 生命周期 ----------

    @Override
    public void load() {
        // 服务事件 → JS：play/pause/playing/ended/error/itemtransition/timeupdate/durationchange。
        // timeupdate/durationchange 的 extra 是 JSON 数值载荷，平铺进事件对象
        // （JS 侧读 data.positionMs 等）
        MediaPlaybackService.setPlaybackListener((evt, mediaId, extra) -> {
            JSObject data = new JSObject();
            data.put("type", evt);
            if (mediaId != null) {
                data.put("mediaId", mediaId);
            }
            if (extra != null) {
                boolean parsed = false;
                String trimmed = extra.trim();
                if (trimmed.startsWith("{")) {
                    try {
                        JSONObject payload = new JSONObject(trimmed);
                        java.util.Iterator<String> keys = payload.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            data.put(k, payload.get(k));
                        }
                        parsed = true;
                    } catch (Exception ignored) {
                    }
                }
                if (!parsed) {
                    // 非 JSON（如 transition 的 index、error 的错误码）
                    try {
                        data.put("index", Integer.parseInt(trimmed));
                    } catch (NumberFormatException nfe) {
                        data.put("detail", extra);
                    }
                }
            }
            notifyListeners("audioEvent", data);
        });
    }
}
