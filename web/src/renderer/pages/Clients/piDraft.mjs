const number = new Intl.NumberFormat('zh-CN');

export function createPiDraft(disk) {
  return {
    credential: disk.hasCredential && !disk.usesDefaultKey ? 'keep' : 'env',
    models: new Map(disk.models.map((model) => [model.id, model])),
    excluded: new Set(),
  };
}

export function togglePiGroup(draft, id) {
  const excluded = new Set(draft.excluded);
  if (excluded.delete(id)) return { ...draft, excluded };
  if (draft.models.has(id)) {
    excluded.add(id);
    return { ...draft, excluded };
  }
  return { ...draft, models: new Map(draft.models).set(id, { id }) };
}

export function updatePiGroup(draft, model) {
  return { ...draft, models: new Map(draft.models).set(model.id, model) };
}

export function piDraftPayload({ credential, token, models, excluded }) {
  return { credential, ...(credential === 'token' && { token }), models: [...models.values()].filter(({ id }) => !excluded.has(id)) };
}

export function piGroupSummary(model) {
  return [
    ...(model.contextWindow !== undefined ? [`上下文 ${number.format(model.contextWindow)}`] : []),
    ...(model.maxTokens !== undefined ? [`输出 ${number.format(model.maxTokens)}`] : []),
    ...(model.reasoning ? ['已启用思考'] : []),
    ...(model.input?.includes('image') ? ['图片输入'] : []),
  ].join(' · ') || '默认参数';
}

export function piGroupMatches(name, query) {
  return name.toLowerCase().includes(query.trim().toLowerCase());
}
