# CaILens · Android

手机上的 CaILens。数据全部留在本机 IndexedDB，不需要账号，也不连服务器。

## 定位：与桌面端是两个独立产品

**桌面（Windows / Tauri）与手机（Android）从这一版起彻底分叉，互相不共享代码演进。**

| | 桌面版 | 手机版 |
|---|---|---|
| 源码范围 | `src/` + `src-tauri/` | `android/` 及其自带前端产物 |
| 运行时 | Tauri v2（Rust + WebView2） | 系统 WebView + 极薄 Java 外壳 |
| 数据 | 文件系统（可选存储目录） | IndexedDB（应用私有） |
| 构建 | `npm run tauri:build` | `npm run android:build` |

含义很具体：

- **改桌面不能假设手机会跟着变**，反之亦然。两端要加同一个功能，是两次独立实现。
- 目前 Android 复用仓库根的 `dist/`，只是**起点**。后续手机端专属的前端（触屏手势、通知、后台记录等）应当直接落在 `android/` 自己的资源里，而不是往桌面 UI 里塞 `isAndroid()` 分支——那正是隔离要避免的。
- 唯一应当共享的是**数据格式**（JSON / CSV / `.cailens` 导出结构），因为用户会在两端之间搬数据。

## 为什么不是 Capacitor / Tauri Android

- `src-tauri/` 的桌面能力走 Rust + Tauri v2，出 Android 要 Rust 工具链 + NDK + Gradle，产物 3~4 GB，手机上根本跑不动构建。
- CaILens 的数据层已经是 `IndexedDBAdapter`（Dexie），网页版本身就是一份完整可用的应用；桌面端加 Tauri 只是为了文件系统存储和原生窗口。
- 所以 Android 版是一个**极薄的 WebView 外壳**：把 `dist/` 装进 assets，用系统 WebView 跑同一份前端代码，只在三件事上补原生能力——文件导出、文件选择、状态栏配色。

外壳不引入任何第三方依赖（没有 AndroidX、没有 Gradle），只用 `aapt + javac + d8 + zipalign + apksigner`，因此在 arm64 Linux（含 proot 环境）上也能直接出包。

## 构建

```bash
npm run android:build   # 出网页包 + 打 APK
npm run android:apk     # 复用已有 dist/，只重打 APK
```

产物：`android/build/CaILens-<版本>-android.apk`

依赖：JDK 17+、Android SDK 的 `android.jar`（platform 33+）。脚本会自动在 `ANDROID_SDK`、`~/Android/Sdk`、`/root/workspace/android-env` 等位置找；找不到就显式设 `ANDROID_SDK=/path/to/sdk`。

签名用的是自动生成的调试密钥 `~/.android/cailens-debug.keystore`（密码 `android`）。换成自己的密钥：

```bash
KEYSTORE=/path/to/release.keystore bash android/build.sh
```

## 关键实现

| 位置 | 作用 |
|---|---|
| `AndroidManifest.xml` | 单 Activity，`minSdk 26` / `targetSdk 34`，无第三方库 |
| `src/com/vanemacus/cailens/MainActivity.java` | WebView 宿主、asset 拦截、JS 桥、返回键、状态栏 |
| `res/` | 主题、启动背景、自适应图标（由 `public/favicon.svg` 生成） |
| `assets/www/` | 由 `../dist` 复制而来，**不提交**，每次构建重新生成 |

四个必须知道的点：

1. **页面不是 `file://` 加载的。** `file://` 是不透明来源，WebView 会直接拒绝 IndexedDB，而 CaILens 全靠 Dexie 存数据。所以前端跑在虚拟源 `https://cailens.local/` 上，请求由 `shouldInterceptRequest` 从 assets 读出，全程不出网。
2. **导出改成写真实文件。** 浏览器版用 `<a download>` + `Blob`，WebView 不支持。注入的 shim 拦下 blob 下载 → 读成 base64 → `CailensHost.saveBase64()` → 写到 `下载/CaILens/`（API 29+ 走 MediaStore，8/9 走运行时存储权限）。
3. **导入用系统文件选择器**（`ACTION_OPEN_DOCUMENT`），`.cailens` / `.json` / `.csv` / `.ics` 都能选。
4. **类结构受 d8 限制。** 本机 d8 8.2.2 处理「非静态内部类 / 匿名内部类」会抛 `NullPointerException: String.length()`，所以 `Client`、`Chrome`、`HostBridge`、`ThemeRunnable` 一律是静态嵌套类。改这块代码时别顺手把回调写成匿名类。

## 无真机时的冒烟测试

```bash
node android/smoke.mjs
```

它在 jsdom 里加载 `dist/` 入口，并用 `fetch` 模拟 `shouldInterceptRequest` 的
「`https://cailens.local` → assets」映射，验证：不依赖 Tauri 运行时、IndexedDB 适配器
能初始化、动态分包能加载、首屏能渲染。退出码 0 表示通过。

## 已验证 / 未验证

- ✅ APK 打包、v2/v3 签名、`aapt dump badging` 元信息正常、zip 完整性无错
- ✅ `node android/smoke.mjs`：虚拟源 + 无 Tauri 运行时下首屏渲染成功（周视图 140 KB DOM，零报错）
- ⚠️ WebView 内的实机首启、导出落盘、文件导入，需要在手机上装一次确认

> Windows 上构建需要 Git Bash 或 WSL 来跑 `android/build.sh`（脚本只用 aapt/javac/d8/apksigner，不依赖 Gradle）。

## 与桌面端的能力差

| 能力 | 桌面 | Android |
|---|---|---|
| 数据存储 | 文件系统（可选目录） | IndexedDB（应用私有） |
| 导出 JSON/CSV/ICS | 原生保存对话框 | 写入 `下载/CaILens/` |
| 自动更新 | Tauri updater | 无（手动装新版） |
| 多窗口 / 快捷键 | 有 | 无 |
