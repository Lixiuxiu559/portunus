import { useLayoutEffect, useRef, useState } from 'react';
import { Button, FieldError, Input, Label, Modal, TextField } from '@heroui/react';
import { PI_CONTEXT, PI_LEVELS, PI_MAX_OUTPUT, PiModelError, isPiExtendedLevel, piModel } from '../../../shared/pi-models.mjs';

function fields(model) {
  return {
    context: String(model.contextWindow ?? ''),
    output: String(model.maxTokens ?? ''),
    reasoning: model.reasoning === true,
    image: model.input?.includes('image') || false,
    levels: Object.fromEntries(PI_LEVELS.map((level) => {
      const mapping = model.thinkingLevelMap?.[level];
      return [level, {
        enabled: isPiExtendedLevel(level) ? typeof mapping === 'string' : mapping !== null,
        value: typeof mapping === 'string' ? mapping : '',
      }];
    })),
  };
}

function parseBudget(text, field, label) {
  if (!text.trim()) return undefined;
  if (!/^\d+$/.test(text.trim())) throw new PiModelError(field, `${label}须为正整数（token）`);
  return Number(text);
}

function makeModel(id, draft) {
  const thinkingLevelMap = {};
  if (draft.reasoning) {
    for (const level of PI_LEVELS) {
      const { enabled, value } = draft.levels[level];
      if (!enabled) {
        if (!isPiExtendedLevel(level)) thinkingLevelMap[level] = null;
      } else if (value.trim()) thinkingLevelMap[level] = value.trim();
      else if (isPiExtendedLevel(level)) throw new PiModelError(level, `${level} 档位须指定上游接受的映射`);
    }
  }
  return piModel({
    id,
    contextWindow: parseBudget(draft.context, 'contextWindow', '上下文窗口'),
    maxTokens: parseBudget(draft.output, 'maxTokens', '最大输出'),
    reasoning: draft.reasoning,
    thinkingLevelMap,
    input: draft.image ? ['text', 'image'] : undefined,
  });
}

export default function PiModelParameters({ model, onApply, onClose }) {
  const [draft, setDraft] = useState(() => fields(model));
  const [error, setError] = useState(null);
  const form = useRef(null);
  const errorFor = (field) => error?.field === field ? error.message : undefined;
  const update = (patch) => { setDraft((prev) => ({ ...prev, ...patch })); setError(null); };
  const setLevel = (level, patch) => update({ levels: { ...draft.levels, [level]: { ...draft.levels[level], ...patch } } });
  const apply = (event) => {
    event.preventDefault();
    try { onApply(makeModel(model.id, draft)); } catch (err) { setError(err); }
  };
  useLayoutEffect(() => {
    if (!error?.field) return;
    const input = form.current?.querySelector(`[data-pi-field="${error.field}"]`);
    input?.focus({ preventScroll: true });
    input?.closest('[data-pi-control]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [error]);

  return (
    <Modal.Backdrop isOpen onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Container size="lg">
        <Modal.Dialog className="pi-parameters-dialog">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>Pi 模型参数</Modal.Heading>
            <p className="break-words text-xs text-muted">分组：{model.id} · 只更新草稿，不会立即写文件</p>
          </Modal.Header>
          <Modal.Body>
            <form id="pi-model-parameters" ref={form} className="space-y-5" onSubmit={apply} noValidate>
              {error && !error.field && <p role="alert" className="text-xs text-danger">{error.message}</p>}
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                <TextField data-pi-control="" value={draft.context} onChange={(context) => update({ context })} isInvalid={!!errorFor('contextWindow')}>
                  <Label>上下文窗口（token）</Label><Input data-pi-field="contextWindow" inputMode="numeric" placeholder={`Pi 默认 ${PI_CONTEXT}`} />
                  {errorFor('contextWindow') && <FieldError>{errorFor('contextWindow')}</FieldError>}
                </TextField>
                <TextField data-pi-control="" value={draft.output} onChange={(output) => update({ output })} isInvalid={!!errorFor('maxTokens')}>
                  <Label>最大输出（token）</Label><Input data-pi-field="maxTokens" inputMode="numeric" placeholder={`Pi 默认 ${PI_MAX_OUTPUT}`} />
                  {errorFor('maxTokens') && <FieldError>{errorFor('maxTokens')}</FieldError>}
                </TextField>
              </div>
              <p className="text-xs leading-5 text-muted">留空使用 Pi 默认值，不代表上游容量。Pi 不提供通用的最小输出参数。故障转移分组应按可能命中的上游取保守值。</p>
              <fieldset className="space-y-3 border-y border-separator py-3">
                <legend className="sr-only">思考档位</legend>
                <div data-pi-control="" className="space-y-1">
                  <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" data-pi-field="reasoning" className="accent-accent" checked={draft.reasoning} onChange={(event) => update({ reasoning: event.target.checked })}
                    aria-invalid={!!errorFor('reasoning')} aria-describedby={errorFor('reasoning') ? 'pi-reasoning-error' : undefined} /> 启用思考档位</label>
                  {errorFor('reasoning') && <p id="pi-reasoning-error" role="alert" className="text-xs leading-5 text-danger">{errorFor('reasoning')}</p>}
                </div>
                {draft.reasoning && <>
                  <p className="text-xs leading-5 text-muted">标准档留空按协议默认；取消勾选会隐藏该档。xhigh / max 要填写上游接受的映射。实际会话用 /thinking 选择，off 不保证上游关闭思考。</p>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                    {PI_LEVELS.map((level) => {
                      const { enabled, value } = draft.levels[level];
                      return (
                        <div data-pi-control="" className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1" key={level}>
                          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-accent" aria-label={`开放 ${level} 档位`} checked={enabled} onChange={(event) => setLevel(level, { enabled: event.target.checked })} /><code>{level}</code></label>
                          <Input data-pi-field={level} aria-label={`${level} 上游映射`} isDisabled={!enabled} value={value} maxLength={128}
                            aria-invalid={!!errorFor(level)} aria-describedby={errorFor(level) ? `pi-map-error-${level}` : undefined}
                            placeholder={!enabled ? '已隐藏' : isPiExtendedLevel(level) ? '填写映射' : '协议默认'} onChange={(event) => setLevel(level, { value: event.target.value })} />
                          {errorFor(level) && <p id={`pi-map-error-${level}`} role="alert" className="col-span-2 text-xs leading-5 text-danger">{errorFor(level)}</p>}
                        </div>
                      );
                    })}
                  </div>
                </>}
              </fieldset>
              <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="accent-accent" checked={draft.image} onChange={(event) => update({ image: event.target.checked })} /> 声明支持图片输入</label>
              <p className="text-xs leading-5 text-muted">仅在确认所有可路由成员及协议转换链路能保留图片时启用。这里不验证上游能力。</p>
            </form>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" className="mr-auto" onPress={() => { setDraft(fields({})); setError(null); }}>恢复默认</Button>
            <Button slot="close" variant="secondary">取消</Button>
            <Button type="submit" form="pi-model-parameters">应用到草稿</Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
