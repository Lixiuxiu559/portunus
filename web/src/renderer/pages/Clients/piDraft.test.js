import { test } from 'node:test';
import assert from 'node:assert/strict';
import { piModel, PiModelError } from '../../../shared/pi-models.mjs';
import { createPiDraft, piDraftPayload, piGroupMatches, piGroupSummary, togglePiGroup, updatePiGroup } from './piDraft.mjs';

const model = { id: 'coding', maxTokens: 8192, reasoning: true, thinkingLevelMap: { xhigh: 'high' } };

test('取消勾选只从写入片段排除模型，选回恢复草稿参数和原顺序', () => {
  const initial = createPiDraft({ models: [{ id: 'coding' }, { id: 'fast' }] });
  const edited = updatePiGroup(initial, model);
  const unchecked = togglePiGroup(edited, 'coding');
  assert.deepEqual(piDraftPayload(unchecked).models, [{ id: 'fast' }]);
  assert.deepEqual(piDraftPayload(togglePiGroup(unchecked, 'coding')).models, [model, { id: 'fast' }]);
  assert.deepEqual(piDraftPayload(initial).models, [{ id: 'coding' }, { id: 'fast' }]);
});

test('新选分组也能暂存自定义参数，但新一轮读取不携带已排除的草稿', () => {
  const initial = createPiDraft({ models: [] });
  const edited = updatePiGroup(togglePiGroup(initial, 'coding'), model);
  const unchecked = togglePiGroup(edited, 'coding');
  assert.deepEqual(piDraftPayload(unchecked).models, []);
  assert.deepEqual(piDraftPayload(togglePiGroup(unchecked, 'coding')).models, [model]);
  assert.deepEqual(piDraftPayload(togglePiGroup(createPiDraft({ models: [] }), 'coding')).models, [{ id: 'coding' }]);
});

test('只在导入模式提交令牌，保留模式不发送磁盘凭据', () => {
  const draft = createPiDraft({ models: [model], hasCredential: true, usesDefaultKey: false });
  assert.deepEqual(piDraftPayload(draft), { credential: 'keep', models: [model] });
  assert.equal(piDraftPayload({ ...draft, credential: 'token', token: 'sk-fixture' }).token, 'sk-fixture');
  assert.equal(Object.hasOwn(piDraftPayload({ ...draft, credential: 'env', token: 'sk-fixture' }), 'token'), false);
});

test('分组摘要只列自定义能力，搜索忽略输入大小写与边缘空白', () => {
  assert.equal(piGroupSummary(model), '输出 8,192 · 已启用思考');
  assert.equal(piGroupSummary({ id: 'x', contextWindow: 64000, input: ['text', 'image'] }), '上下文 64,000 · 图片输入');
  assert.equal(piGroupSummary({ id: 'x' }), '默认参数');
  assert.equal(piGroupMatches('team-Coding', ' coding '), true);
  assert.equal(piGroupMatches('team-Fast', 'Coding'), false);
  assert.equal(piGroupMatches('团队模型', ''), true);
});

test('模型验证返回具体字段，错误消息与原校验规则保持一致', () => {
  const rejects = (model, field) => assert.throws(() => piModel({ id: 'a', ...model }), (err) => err instanceof PiModelError && err.field === field);
  rejects({ contextWindow: 0 }, 'contextWindow');
  rejects({ maxTokens: 8.5 }, 'maxTokens');
  rejects({ contextWindow: 8192 }, 'maxTokens');
  rejects({ reasoning: true, thinkingLevelMap: { xhigh: 'x'.repeat(129) } }, 'xhigh');
  rejects({ reasoning: true, thinkingLevelMap: { minimal: null, low: null, medium: null, high: null } }, 'reasoning');
});
