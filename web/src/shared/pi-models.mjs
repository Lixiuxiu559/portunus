// Pi 1.6.1 自定义模型的默认值，不是 Portunus 或上游的能力声明。
export const PI_ENV_KEY = '$PORTUNUS_API_KEY';
export const PI_API = 'openai-completions';
export const PI_CONTEXT = 128000;
export const PI_MAX_OUTPUT = 16384;
export const PI_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export const isPiExtendedLevel = (level) => level === 'xhigh' || level === 'max';
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export class PiModelError extends Error {
  constructor(field, message) {
    super(message);
    this.field = field;
  }
}

function budget(value, field, label) {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value <= 0) throw new PiModelError(field, `${label}须为正整数（token）`);
  return value;
}

// 重建受管字段：即使渲染层提交额外字段，也不能通过 IPC 写入命令、请求头或模型地址。
export function piModel(model) {
  if (!isRecord(model) || typeof model.id !== 'string' || !model.id.trim()) throw new Error('模型必须指定分组名称');
  const { id, reasoning, thinkingLevelMap, input } = model;
  const contextWindow = budget(model.contextWindow, 'contextWindow', '上下文窗口');
  const maxTokens = budget(model.maxTokens, 'maxTokens', '最大输出');
  if ((maxTokens ?? PI_MAX_OUTPUT) > (contextWindow ?? PI_CONTEXT)) {
    throw new PiModelError('maxTokens', '最大输出不能超过上下文窗口（留空按 Pi 默认值计算）');
  }
  const result = { id };
  if (contextWindow !== undefined) result.contextWindow = contextWindow;
  if (maxTokens !== undefined) result.maxTokens = maxTokens;
  if (reasoning === true) {
    const map = {};
    if (thinkingLevelMap !== undefined && !isRecord(thinkingLevelMap)) throw new Error('思考档位映射必须是对象');
    for (const level of PI_LEVELS) {
      const value = thinkingLevelMap?.[level];
      if (value === undefined || (value === null && isPiExtendedLevel(level))) continue;
      if (value !== null && (typeof value !== 'string' || !value.trim() || value.length > 128)) {
        throw new PiModelError(level, '思考档位映射须为非空文本，且不超过 128 字符');
      }
      map[level] = value === null ? null : value.trim();
    }
    if (!PI_LEVELS.some((level) => level !== 'off' && (isPiExtendedLevel(level) ? typeof map[level] === 'string' : map[level] !== null))) {
      throw new PiModelError('reasoning', '启用思考时至少保留一个非 off 档位');
    }
    result.reasoning = true;
    if (Object.keys(map).length) result.thinkingLevelMap = map;
  }
  if (Array.isArray(input) && input.includes('image')) result.input = ['text', 'image'];
  return result;
}

export function piProvider(baseUrl, apiKey, models) {
  if (!Array.isArray(models) || models.length === 0) throw new Error('请至少选择一个模型分组');
  const normalized = models.map(piModel);
  if (new Set(normalized.map(({ id }) => id)).size !== normalized.length) throw new Error('模型分组不可重复');
  return { name: 'Portunus', baseUrl, api: PI_API, apiKey, models: normalized };
}
