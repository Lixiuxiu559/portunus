const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { PI_API, PI_ENV_KEY, PI_LEVELS, isRecord, piProvider } = require('../shared/pi-models.mjs');

class PiConflict extends Error {
  code = 'PI_CONFLICT';
  constructor() { super('models.json 或备份已在外部修改。草稿未写入，请重新读取后再操作。'); }
}

function modelsPath(homeDir, agentDir) {
  if (!agentDir) return path.join(homeDir, '.pi', 'agent', 'models.json');
  const dir = /^~[/\\]/.test(agentDir) ? path.join(homeDir, agentDir.slice(2)) : agentDir === '~' ? homeDir : agentDir;
  if (!path.isAbsolute(dir)) throw new Error('请用绝对路径设置 PI_CODING_AGENT_DIR 后重启桌面应用，或使用手动接入');
  return path.join(dir, 'models.json');
}

function parseModels(bytes, label) {
  if (bytes === null) return {};
  let config;
  try {
    config = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`${label} 不是合法 JSON，请先在外部编辑器中修复`);
  }
  if (!isRecord(config) || (Object.hasOwn(config, 'providers') && !isRecord(config.providers))) {
    throw new Error(`${label} 的顶层与 providers 必须是 JSON 对象，请先在外部编辑器中修复`);
  }
  const provider = config.providers?.portunus;
  if (provider !== undefined && (!isRecord(provider) || !validModels(provider.models))) {
    throw new Error(`${label} 中的 providers.portunus 或模型列表格式无效，请先在外部编辑器中修复`);
  }
  return config;
}

function validModels(models) {
  if (models === undefined) return true;
  if (!Array.isArray(models) || models.some((m) => !isRecord(m) || typeof m.id !== 'string' || !m.id.trim())) return false;
  return new Set(models.map(({ id }) => id)).size === models.length;
}

function projectLevelMap(map) {
  return Object.fromEntries(PI_LEVELS.flatMap((level) => {
    const value = map[level];
    return value === null || typeof value === 'string' ? [[level, value]] : [];
  }));
}

function projectModels(models) {
  return (models || []).map(({ id, contextWindow, maxTokens, input, reasoning, thinkingLevelMap }) => ({
    id,
    ...(typeof contextWindow === 'number' && { contextWindow }),
    ...(typeof maxTokens === 'number' && { maxTokens }),
    ...(reasoning === true && { reasoning, ...(isRecord(thinkingLevelMap) && { thinkingLevelMap: projectLevelMap(thinkingLevelMap) }) }),
    ...(Array.isArray(input) && input.includes('image') && { input: ['text', 'image'] }),
  }));
}

function mergeProvider(existing, managed) {
  const previous = new Map((existing?.models || []).map((model) => [model.id, model]));
  return {
    ...existing,
    ...managed,
    models: managed.models.map((model) => {
      // 协议和地址由 Portunus provider 统一配置；兼容性、请求头等手写扩展保留。
      const { api, baseUrl, contextWindow, maxTokens, reasoning, thinkingLevelMap, input, ...extra } = previous.get(model.id) || {};
      return { ...extra, ...model };
    }),
  };
}

function atomicWrite(file, bytes, mode, publish) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, bytes);
      fs.fchmodSync(fd, mode);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    publish(tmp);
  } finally {
    try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function createPiConfig({
  serverUrl,
  homeDir = process.env.PORTUNUS_CLIENT_HOME || os.homedir(),
  agentDir = process.env.PORTUNUS_CLIENT_HOME ? '' : process.env.PI_CODING_AGENT_DIR,
  maxBytes = 512 * 1024,
}) {
  const baseUrl = `${serverUrl}/v1`;
  const checkSize = (size) => {
    if (size > maxBytes) throw new Error(`Pi 配置或备份超过 ${Math.round(maxBytes / 1024)} KiB，请在外部编辑器中处理`);
  };

  function readFile(file) {
    let entry;
    try { entry = fs.lstatSync(file); } catch (error) {
      if (error.code === 'ENOENT') return { bytes: null, stamp: null, mode: 0o600 };
      throw error;
    }
    // 不跟随文件软链接，也不打开管道或设备。可通过启动环境指定实际配置目录。
    if (!entry.isFile()) throw new Error(`${path.basename(file)} 必须是普通文件（不支持文件软链接）`);
    checkSize(entry.size);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    try {
      const stat = fs.fstatSync(fd, { bigint: true });
      if (!stat.isFile()) throw new Error(`${path.basename(file)} 必须是普通文件`);
      checkSize(stat.size);
      const buffer = Buffer.allocUnsafe(Number(stat.size) + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
        if (!count) break;
        length += count;
      }
      if (BigInt(length) !== stat.size || fs.fstatSync(fd, { bigint: true }).ctimeNs !== stat.ctimeNs) throw new PiConflict();
      return {
        bytes: buffer.subarray(0, length), mode: Number(stat.mode) & 0o777,
        stamp: [stat.dev, stat.ino, stat.mtimeNs, stat.ctimeNs].join(':'),
      };
    } finally {
      fs.closeSync(fd);
    }
  }

  function snapshot() {
    const file = modelsPath(homeDir, agentDir);
    const backupPath = file + '.portunus.bak';
    const current = readFile(file);
    const backup = readFile(backupPath);
    const hash = createHash('sha256');
    for (const { bytes, stamp } of [current, backup]) {
      hash.update(JSON.stringify([file, stamp, bytes?.length ?? null]));
      if (bytes !== null) hash.update(bytes);
    }
    return { file, backupPath, current, backup, revision: hash.digest('hex') };
  }

  function view(state, config) {
    const provider = config.providers?.portunus;
    const hasCredential = typeof provider?.apiKey === 'string' && !!provider.apiKey;
    return {
      path: state.file,
      exists: state.current.bytes !== null,
      backupExists: state.backup.bytes !== null,
      revision: state.revision,
      baseUrl,
      hasProvider: !!provider,
      needsSync: !!provider && (provider.baseUrl !== baseUrl || provider.api !== PI_API ||
        provider.name !== 'Portunus' || !hasCredential || (provider.models || []).some((model) => model.api !== undefined || model.baseUrl !== undefined)),
      hasCredential,
      usesDefaultKey: provider?.apiKey === PI_ENV_KEY,
      models: projectModels(provider?.models),
    };
  }

  function readPi() {
    const state = snapshot();
    return view(state, parseModels(state.current.bytes, 'models.json'));
  }

  function checkRevision(state, expected) {
    if (state.revision !== expected) throw new PiConflict();
  }

  function writeModels(state, config, { makeBackup = false, mode = state.current.mode } = {}) {
    const bytes = Buffer.from(JSON.stringify(config, null, 2) + '\n');
    checkSize(bytes.length);
    fs.mkdirSync(path.dirname(state.file), { recursive: true, mode: 0o700 });
    checkRevision(snapshot(), state.revision);
    if (makeBackup && state.current.bytes !== null && state.backup.bytes === null) {
      // 首次改写已有文件时，复制原始字节到私有备份；不能覆盖一个并发创建的备份。
      atomicWrite(state.backupPath, state.current.bytes, 0o600, (tmp) => {
        try { fs.linkSync(tmp, state.backupPath); }
        catch (error) { if (error.code === 'EEXIST') throw new PiConflict(); throw error; }
      });
    }
    atomicWrite(state.file, bytes, mode, (tmp) => {
      const current = readFile(state.file);
      if (current.stamp !== state.current.stamp || (current.bytes && !current.bytes.equals(state.current.bytes))) throw new PiConflict();
      fs.renameSync(tmp, state.file);
    });
    return readPi();
  }

  function savePi(expected, draft) {
    const state = snapshot();
    checkRevision(state, expected);
    const config = parseModels(state.current.bytes, 'models.json');
    if (!isRecord(draft)) throw new Error('Pi 配置草稿无效');
    const existing = config.providers?.portunus;
    let apiKey;
    if (draft.credential === 'env') apiKey = PI_ENV_KEY;
    else if (draft.credential === 'keep' && typeof existing?.apiKey === 'string' && existing.apiKey) apiKey = existing.apiKey;
    else if (draft.credential === 'token' && typeof draft.token === 'string' && /^sk-[A-Za-z0-9_-]{1,128}$/.test(draft.token)) apiKey = draft.token;
    else throw new Error('请选择有效的 Portunus 凭据');
    const provider = piProvider(baseUrl, apiKey, draft.models);
    config.providers = { ...config.providers, portunus: mergeProvider(existing, provider) };
    return writeModels(state, config, { makeBackup: true, ...(draft.credential === 'token' && { mode: 0o600 }) });
  }

  function rollbackPi(expected) {
    const state = snapshot();
    checkRevision(state, expected);
    if (state.backup.bytes === null) throw new Error('没有可回滚的备份');
    if (state.current.bytes === null) throw new Error('models.json 不存在，请在外部编辑器中处理');
    const config = parseModels(state.current.bytes, 'models.json');
    const original = parseModels(state.backup.bytes, 'models.json.portunus.bak').providers?.portunus;
    if (original !== undefined) config.providers = { ...config.providers, portunus: original };
    else if (config.providers) delete config.providers.portunus;
    return writeModels(state, config);
  }

  function register(ipcMain) {
    for (const [channel, fn] of Object.entries({ 'read-pi': readPi, 'save-pi': savePi, 'rollback-pi': rollbackPi })) {
      ipcMain.handle(`client-config:${channel}`, (_event, ...args) => {
        try { return { ok: true, data: fn(...args) }; }
        catch (error) { return { ok: false, error: error.message, ...(error instanceof PiConflict && { code: error.code }) }; }
      });
    }
  }

  return { readPi, savePi, rollbackPi, register };
}

module.exports = { createPiConfig };
