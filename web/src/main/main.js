const { app, BrowserWindow, ipcMain, shell, nativeImage, dialog } = require('electron');
const path = require('path');
const { initializeProfile } = require('./runtime-profile');
const runtime = initializeProfile(app, require('../../package.json'));
const useDevServer = !app.isPackaged && process.env.NODE_ENV === 'development';
const { forwardEvents, checkForUpdates, register: registerUpdate } = require('./updater');
const { createBackend } = require('./sidecar');
const { addressOf, hostFor } = require('./server-address');
const appConfig = require('./app-config');
const clientConfig = require('./client-config');
const { createPiConfig } = require('./pi-config');
const { createTray } = require('./tray');
const { registerConfigTransfer } = require('./config-transfer');

// 开发模式下应用跑在 node_modules 的 Electron 默认 bundle 里，Dock/任务栏显示的是
// Electron 官方图标；这里显式换成我们的 logo。打包版由 electron-builder 把
// build/icons 注入 bundle（见 package.json 的 build.*.icon），不走这条路。
// mac 的 Dock 图标须在 app ready 后用 app.dock.setIcon 设；win/linux 的任务栏
// 图标跟随窗口 icon 选项。
const appIcon = app.isPackaged
  ? null
  : (() => {
      const file = process.platform === 'win32' ? 'icons/icon.ico' : 'icons/256x256.png';
      const img = nativeImage.createFromPath(path.join(__dirname, '../../build', file));
      return img.isEmpty() ? null : img;
    })();

// 忽略 electron-updater 的未捕获异常（如 GitHub Releases 返回404）
process.on('uncaughtException', (err) => {
  if (err?.name === 'HttpError' || err?.message?.includes('httpExecutor')) {
    console.warn('[main] updater 非致命错误，已忽略:', err.message);
    return;
  }
  console.error('[main] 未捕获异常:', err);
});

let mainWindow = null;
// 托盘"退出"走 app.quit() 置位；Windows 点 X 期间为 false，close 据此决定隐藏还是放行
let isQuitting = false;

// 单实例锁：托盘常驻后用户可能再次双击 exe，第二实例必须直接退出并唤醒已有实例弹窗
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  return;
}

if (runtime.isDevelopment) require('fs').mkdirSync(path.join(app.getPath('userData'), 'backend'), { recursive: true });

// 后端守护（sidecar）单例：生命周期状态机。环境（二进制路径 / 数据库目录 / 端口 /
// 监听 host）在 main 进程组装；sidecar 模块本身 electron-free（见 sidecar.js）。
const backend = createBackend({
  binPath: app.isPackaged
    ? path.join(process.resourcesPath, 'bin', process.platform === 'win32' ? 'portunus.exe' : 'portunus')
    : path.join(__dirname, '../../bin', { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform], process.platform === 'win32' ? 'portunus.exe' : 'portunus'),
  ...(runtime.isDevelopment ? { cwd: path.join(app.getPath('userData'), 'backend'), databaseType: 'sqlite' } : {}),
  dataDir: path.join(app.getPath('userData'), 'data'),
  port: addressOf({ profile: runtime.profile }).port,
  // 监听 host 随 networkMode 变，spawn 时现算（restart 后重读）
  host: () => hostFor(appConfig.getNetworkMode()),
  // 冷启动延迟：供 e2e 脚本（scripts/startup-race-check.mjs）注入放大启动竞态窗口
  delayMs: Number(process.env.PORTUNUS_SIDECAR_DELAY_MS || 0),
});

/**
 * 加载渲染层内容。dev 走 Vite dev server 并开 DevTools；打包走本地 file 产物。
 * 打包模式下本函数由 backend.ready 门控触发（见 createWindow）。
 */
function loadRenderer(win) {
  if (useDevServer) {
    win.loadURL('http://localhost:5173');
    win.webContents.openDevTools({ mode: 'detach' });
    return;
  }
  // 内容加载完成后再触发更新检查：门控拉长了「页面未加载」的窗口，若仍在
  // createWindow 时机调用，autoUpdater 事件会发到监听器尚未注册的页面而丢失。
  // 仅生产模式检查（dev 无 app-update.yml，调了只会报错）。
  win
    .loadFile(path.join(__dirname, '../../dist/renderer/index.html'))
    .then(() => {
      return runtime.updatesEnabled && checkForUpdates();
    })
    .catch(() => {
      // 静默失败：loadFile 失败或更新检查失败都不阻塞主流程
    });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 1024,
    minHeight: 576,
    resizable: true,
    title: runtime.appName,
    // win/linux 无系统顶栏，Electron 默认在窗口内渲染应用菜单（File Edit View Window 白条）；
    // 平时隐藏不占空间，按 Alt 可临时呼出（保留 Ctrl+C/V 等菜单快捷键注册）。
    // mac 忽略此选项（菜单始终在屏幕顶部系统栏）。
    autoHideMenuBar: true,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    ...(appIcon ? { icon: appIcon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [`--portunus-profile=${runtime.profile}`],
      contextIsolation: true,
      nodeIntegration: false,
      // Electron 20 起 sandbox 默认 true，会导致 preload 里 require('fs')/require('path')
      // 失效、整个 preload 执行中断。显式关闭，让 preload 能访问 Node 内建模块。
      sandbox: false,
    },
  });

  const win = mainWindow;
  configTransfer.bindWindow(win);
  backend.ready.then(() => {
    if (win.isDestroyed()) return;
    if (runtime.isDevelopment && backend.state !== 'ready') {
      // Dev 启动失败时不加载会访问端口的业务页面，避免接管已有服务。
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent('<h2>Portunus Dev 启动失败</h2><p>请查看开发日志，确认 13061 未被占用、后端二进制已经构建。</p>')}`);
      return;
    }
    loadRenderer(win);
  });

  // 页面加载完成后探测 preload 桥是否注入成功（诊断 window.api）
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents
      .executeJavaScript('({ api: typeof window.api !== "undefined" })')
      .then((r) => console.log('[main] preload 桥探测:', JSON.stringify(r)))
      .catch((e) => console.warn('[main] preload 桥探测失败:', e.message));
  });

  // Dev 更新服务是无副作用实现；正式版继续转发更新状态。
  forwardEvents(mainWindow);
  // 更新检查已移到 loadRenderer 的 loadFile 成功后（见彼处注释）

  // Windows：点 X 隐藏到托盘而非退出——后端是网关，关窗不能断服；
  // 真正退出（托盘菜单 / app.quit）时 isQuitting 已置位，走正常关闭。
  mainWindow.on('close', (e) => {
    if (process.platform === 'win32' && !isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

/** 显示主窗口（托盘/第二实例唤醒共用）：最小化先还原，销毁则重建。 */
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// ─── IPC：无编排依赖的家族由各模块 register 收口 ───
// update:* → updater.register；
// config:get-network-mode → app-config.register；
// client-config:* → Claude Code / Pi 配置模块。这些模块 electron-free，
// register 只注入 ipcMain，注册与实现同模块（locality）。
registerUpdate(ipcMain);
appConfig.register(ipcMain);
clientConfig.register(ipcMain);
createPiConfig({ serverUrl: addressOf({ profile: runtime.profile }).url }).register(ipcMain);
const configTransfer = registerConfigTransfer(ipcMain, {
  getWindow: () => mainWindow,
  rendererFile: path.join(__dirname, '../../dist/renderer/index.html'),
  useDevServer,
  profile: runtime.profile,
  backend,
  dialog,
  getVersion: () => app.getVersion(),
});

// ─── IPC：应用信息（依赖 electron app，留 main.js）───
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('update:renderer-ready', (event) => process.platform === 'darwin' && require('./mac-update-health').confirmRendererReady({
  event, window: mainWindow, backendReady: backend.state === 'ready',
  rendererFile: path.join(__dirname, '../../dist/renderer/index.html'),
  executable: app.getPath('exe'), version: app.getVersion(),
}));
ipcMain.handle('app:platform', () => process.platform);

// ─── IPC：打开外部链接（依赖 electron shell，留 main.js）───
ipcMain.handle('open-external', (_event, url) => {
  // 仅允许 http/https，防止被渲染进程滥用打开任意协议
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    return shell.openExternal(url);
  }
  return Promise.reject(new Error('不支持的链接'));
});

// ─── IPC：网络监听范围（编排：落盘 + 重启后端，留 main.js）───
ipcMain.handle('config:set-network-mode', async (_event, mode) => {
  const normalized = mode === 'lan' ? 'lan' : 'local';
  appConfig.setNetworkMode(normalized);
  // Dev 与正式版都只重启各自主进程持有的后端。
  const restarted = true;
  if (restarted) {
    await backend.restart();
  }
  return { ok: true, networkMode: normalized, restarted };
});

app.whenReady().then(() => {
  if (runtime.isDevelopment && process.platform === 'darwin') app.dock?.setBadge('DEV');
  // 开发模式下把 Dock 图标换成我们的 logo（macOS 专属；app.dock 仅 ready 后可用）
  if (process.platform === 'darwin' && appIcon) {
    app.dock?.setIcon(appIcon);
  }

  // 系统托盘/菜单栏常驻图标（win + mac）：关窗后仍可从托盘恢复窗口或退出。
  // linux 不建托盘（AppImage 指示器兼容性差），保持关窗即退出的原行为。
  if (process.platform !== 'linux') {
    createTray({ name: runtime.appName, showMainWindow, quit: () => app.quit() });
  }

  // 先创建窗口，让用户看到 UI
  createWindow();

  // Dev 与正式版各自拉起自己的 Go 后端，不阻塞窗口壳显示。
  // 等待自身后端就绪后加载页面；Dev 失败时显示错误页，正式版保留既有降级行为。
  backend.start();
  backend.ready.then(() => {
    if (backend.state === 'ready') {
      console.log('[main] 后端服务已就绪');
    } else {
      console.error('[main] 后端服务启动失败:', backend.error);
    }
  });
});

app.on('window-all-closed', () => {
  // macOS：关窗仅收起窗口、app 留在 Dock，后端继续运行——
  // 后端是 gateway，终端里的 Claude Code 可能仍在调用，不能因关窗断连。
  // 真正退出走 Cmd+Q / 托盘菜单 / Dock 右键退出，before-quit 会停后端。
  // Windows：点 X 已被拦截为隐藏到托盘，不会走到这里；窗口真被销毁时
  // 也不退出——托盘还活着，可恢复窗口或显式退出。
  // Linux：无托盘兜底，保持关窗即退出。
  if (process.platform === 'linux') {
    backend.stop();
    app.quit();
  }
});

// 第二实例唤醒：已在运行时聚焦/恢复主窗口
app.on('second-instance', () => {
  showMainWindow();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

let backendStoppedForQuit = false;
let backendQuitPromise = null;
app.on('before-quit', (event) => {
  isQuitting = true;
  configTransfer.dispose();
  if (process.platform === 'darwin' && !backendStoppedForQuit) {
    event.preventDefault();
    backendQuitPromise ??= backend.stopAndWait().finally(() => {
      backendStoppedForQuit = true;
      app.quit();
    });
    return;
  }
  backend.stop();
});
