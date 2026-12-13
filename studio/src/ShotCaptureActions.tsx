import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Download, Plus, Trash2, X } from 'lucide-react';
import type { FrameCapture } from './model';
import { buildShotCaptureFilename } from './shot-workbench';

export function ShotCaptureTag({ capture, tags, onSave, onDelete }: {
  capture: FrameCapture;
  tags: readonly string[];
  onSave?: (tag: string) => void;
  onDelete?: (tag: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const tag = capture.tag?.trim() ?? '';
  const typed = query.trim();
  const search = typed.toLowerCase();
  const options = open ? tags.filter(value => value.toLowerCase().includes(search)).map(value => ({ value, create: false })) : [];
  if (open && typed && !options.some(option => option.value.toLowerCase() === search)) options.push({ value: typed, create: true });
  const index = Math.min(active, options.length - 1);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const menu = popup.current;
    const view = menu?.ownerDocument.defaultView;
    if (!open || !anchor || !menu || !view) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const rail = anchor.closest('.shot-rail__list')?.getBoundingClientRect();
      if (rail && (rect.bottom <= rail.top || rect.top >= rail.bottom)) { menu.hidePopover(); return; }
      const { width, height } = menu.getBoundingClientRect();
      const below = rect.bottom + 5;
      const top = below + height <= view.innerHeight - 8 ? below : Math.max(8, rect.top - height - 5);
      menu.style.top = `${top}px`;
      menu.style.left = `${Math.min(view.innerWidth - width - 8, Math.max(8, rect.right - width))}px`;
    };
    place();
    input.current?.focus({ preventScroll: true });
    const observer = new view.ResizeObserver(place);
    observer.observe(menu);
    view.addEventListener('resize', place);
    view.addEventListener('scroll', place, true);
    return () => {
      observer.disconnect();
      view.removeEventListener('resize', place);
      view.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open && index >= 0) popup.current?.ownerDocument.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, index, listId]);

  if (!onSave && !tag) return null;
  const choose = (value: string) => {
    if (value !== tag) onSave?.(value);
    popup.current?.hidePopover();
  };

  return (
    <div className="shot-item__tag" onClick={event => event.stopPropagation()}>
      {onSave ? <>
        <button type="button" className={tag ? undefined : 'shot-item__tag-add'} ref={trigger} popoverTarget={id}
          aria-label={`${tag ? '编辑标签' : '新建标签'} ${capture.timecode}`}
          aria-expanded={open} title={tag ? `编辑标签：${tag}` : '新建标签'}>
          {!tag && <Plus size={12} aria-hidden="true" />}<span>{tag || '标签'}</span>
        </button>
        <div id={id} ref={popup} popover="auto" data-shot-tag-picker className="shot-tag-picker" data-ready={open || undefined}
          onToggle={event => {
            const showing = event.newState === 'open';
            if (showing) { setQuery(''); setActive(Math.max(0, tags.indexOf(tag))); }
            setOpen(showing);
          }}>
          {open && <>
            <input ref={input} type="text" role="combobox" aria-label={`截帧标签 ${capture.timecode}`} placeholder="查找或新建标签"
              aria-autocomplete="list" aria-expanded={open} aria-controls={listId} aria-activedescendant={index >= 0 ? `${listId}-${index}` : undefined}
              maxLength={100} value={query} onChange={event => { setQuery(event.currentTarget.value); setActive(0); }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  setActive(Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))));
                } else if (event.key === 'Enter' && options[index]) {
                  event.preventDefault();
                  choose(options[index].value);
                }
              }} />
            <div id={listId} className="shot-tag-picker__options" role="listbox" aria-label="可用标签">
              {options.map(({ value, create }, position) => (
                <div key={value} className="shot-tag-picker__row" role="presentation" data-active={position === index || undefined}>
                  <button id={`${listId}-${position}`} type="button" role="option" tabIndex={-1} aria-selected={value === tag}
                    onClick={() => choose(value)}>
                    {create && <Plus size={13} aria-hidden="true" />}
                    {create && '新建'}<span>{value}</span>
                  </button>
                  {!create && onDelete && <button type="button" className="shot-tag-picker__delete" tabIndex={position === index ? 0 : -1}
                    aria-label={`删除标签 ${value}`} title={`删除标签：${value}`} onClick={event => {
                      if (!event.currentTarget.ownerDocument.defaultView?.confirm(`确认删除标签「${value}」？本项目截图上的同名标签也会清除。`)) return;
                      onDelete(value);
                      setQuery('');
                      setActive(0);
                      input.current?.focus({ preventScroll: true });
                    }}>
                    <X size={13} aria-hidden="true" />
                  </button>}
                </div>
              ))}
            </div>
            {tag && <button className="shot-tag-picker__clear" type="button" onClick={() => choose('')}>清除标签</button>}
          </>}
        </div>
      </> : <span title={tag}>{tag}</span>}
    </div>
  );
}

export function ShotCaptureActions({ capture, url, notify, onDelete }: {
  capture: FrameCapture;
  url: string | undefined;
  notify: (message: string) => void;
  onDelete?: () => void;
}) {
  return (
    <div className="shot-item__actions">
      <button
        type="button"
        className="shot-item__action"
        aria-label={`导出截帧：${capture.timecode}`}
        title="导出原图"
        onClick={event => {
          event.stopPropagation();
          if (!url) {
            notify('图片正在读取，请稍候重试');
            return;
          }
          const doc = event.currentTarget.ownerDocument;
          const anchor = doc.createElement('a');
          anchor.href = url;
          anchor.download = buildShotCaptureFilename(capture.sourceTitle, capture.timecode, capture.frame);
          const container = event.currentTarget.closest('dialog') ?? doc.body;
          container.appendChild(anchor);
          anchor.click();
          anchor.remove();
        }}
      >
        <Download size={14} strokeWidth={1.85} aria-hidden="true" />
      </button>
      {onDelete && (
        <button
          type="button"
          className="shot-item__action"
          aria-label={`删除截帧：${capture.timecode}`}
          title="删除此截帧"
          onClick={event => {
            event.stopPropagation();
            onDelete();
          }}
        >
          <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
