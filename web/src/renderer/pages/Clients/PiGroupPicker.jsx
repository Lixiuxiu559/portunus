import { useRef, useState } from 'react';
import { Button, Input, Label, TextField } from '@heroui/react';
import { piGroupMatches, piGroupSummary } from './piDraft.mjs';

function GroupRow({ id, checked, detail, disabled, inputRef, onChange, onParameters }) {
  return (
    <li className="flex min-w-0 items-center gap-2 border-b border-separator px-3 last:border-b-0">
      <label className={`flex min-h-11 min-w-0 flex-1 items-center gap-2.5 py-2 text-sm ${disabled ? 'text-muted' : 'cursor-pointer'}`}>
        <input ref={inputRef} type="checkbox" className="shrink-0 accent-accent" checked={checked} disabled={disabled} onChange={onChange} />
        <span className="min-w-0 break-words"><strong className="font-medium">{id}</strong><span className="block text-xs leading-5 text-muted">{detail}</span></span>
      </label>
      {checked && <Button size="sm" variant="secondary" aria-label={`配置 ${id} 的模型参数`} onPress={onParameters} isDisabled={disabled}>参数</Button>}
    </li>
  );
}

export default function GroupPickerPi({ groups, models, busy, onToggle, onParameters }) {
  const [query, setQuery] = useState('');
  const search = useRef(null);
  const pendingFocus = useRef(null);
  const groupById = new Map(groups.map((group) => [group.name, group]));
  const selected = new Set(models.map(({ id }) => id));
  const available = groups.filter(({ name }) => !selected.has(name));
  const showSearch = groups.length >= 8 || query !== '';
  const filtered = available.filter(({ name }) => piGroupMatches(name, query));
  const describe = (group) => !group ? '分组不存在' : group.items?.length ? `${group.items.length} 个成员` : '分组没有成员';

  const toggle = (id) => {
    const canFocusRow = groupById.get(id)?.items?.length && (!selected.has(id) || piGroupMatches(id, query));
    pendingFocus.current = canFocusRow ? id : null;
    if (!canFocusRow) search.current?.focus();
    onToggle(id);
  };
  const focusOnMove = (id) => (input) => {
    if (input && pendingFocus.current === id) {
      pendingFocus.current = null;
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  return (
    <section aria-label="模型分组" className="pi-section">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="text-sm font-semibold">1. 选择模型分组</h4>
        <span role="status" className="text-xs text-muted">已选 {models.length} 个分组</span>
      </div>
      {models.length > 0 && <ul aria-label="已选分组" className="rounded-lg border border-separator bg-surface-secondary/40">
        {models.map((model) => {
          const { id } = model;
          return <GroupRow key={id} id={id} detail={`${describe(groupById.get(id))} · ${piGroupSummary(model)}`} checked disabled={busy}
            inputRef={focusOnMove(id)} onChange={() => toggle(id)} onParameters={() => onParameters(id)} />;
        })}
      </ul>}
      {available.length > 0 && <>
        {showSearch ? <TextField value={query} onChange={setQuery} isDisabled={busy}>
          <Label className="sr-only">搜索可选分组</Label>
          <Input ref={search} type="search" placeholder="搜索可选分组" />
        </TextField> : models.length > 0 && <p className="text-xs font-medium text-muted">可选分组</p>}
        {filtered.length > 0 ? <ul aria-label="可选分组" className="max-h-44 overflow-y-auto rounded-lg border border-separator">
          {filtered.map(({ name, items }) => <GroupRow key={name} id={name} detail={describe(groupById.get(name))} checked={false}
            disabled={busy || !items?.length} inputRef={focusOnMove(name)} onChange={() => toggle(name)} />)}
        </ul> : <p role="status" className="text-xs text-muted">没有匹配的可选分组。</p>}
      </>}
      {!groups.length && <p className="text-xs leading-5 text-muted">暂无可选分组。创建模型分组并添加成员后，刷新连接信息。</p>}
      {models.some(({ id }) => id.endsWith('-thinking')) && <p className="text-xs leading-5 text-warning">-thinking 后缀可能触发网关的思考处理；建议使用不带该后缀的分组。</p>}
    </section>
  );
}
