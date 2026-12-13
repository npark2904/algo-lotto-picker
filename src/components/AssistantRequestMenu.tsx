import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Send } from 'lucide-react';
import {
  canShareText,
  canShareTextFile,
  copyPlainText,
  shareText,
  shareTextFile,
} from '../utils/shareCanvas';

export const ASSISTANT_MENU_LABEL = 'AI비서(피클/뮤즈)에게 요청하기';

export interface AssistantMenuItem {
  key: string;
  label: string;
  /** 보낼 문구를 만든다. 보낼 것이 없으면 null(이때 onEmpty가 있으면 호출한다). */
  build: () => { text: string; fileName: string } | null;
  onEmpty?: () => void;
}

interface AssistantRequestMenuProps {
  items: AssistantMenuItem[];
  /** 버튼의 접근성 이름(예: "1255회차 1번째 용지 AI 비서 요청") */
  ariaLabel: string;
  small?: boolean;
}

/**
 * "AI비서(피클/뮤즈)에게 요청하기" 드롭다운. 항목을 고르면 요청 문구를 기기 공유 창으로 보내고,
 * 공유 창이 없는 기기에서는 복사한다. 카드의 overflow에 잘리지 않도록 메뉴는 body에 띄운다.
 */
export const AssistantRequestMenu: React.FC<AssistantRequestMenuProps> = ({ items, ariaLabel, small }) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openedAt = useRef(0);
  const open = pos !== null;

  const close = () => {
    setPos(null);
    setStatus(null);
    setError(null);
  };

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    openedAt.current = Date.now();
    setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
  };

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    // 주소창이 접히며 크기가 바뀌어도 메뉴는 버튼 아래에 붙어 있게 다시 계산한다.
    const onResize = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    };
    // 열자마자 오는 스크롤(버튼을 화면 안으로 옮기는 스크롤)은 무시한다.
    const onScroll = () => {
      if (Date.now() - openedAt.current > 400) close();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const pick = async (item: AssistantMenuItem, mode: 'text' | 'file' | 'copy' = 'text') => {
    setStatus(null);
    setError(null);
    const built = item.build();
    if (!built) {
      close();
      item.onEmpty?.();
      return;
    }
    try {
      if (mode === 'file' && canShareTextFile()) {
        const r = await shareTextFile(built.text, built.fileName);
        if (r === 'shared') close();
        return;
      }
      if (mode === 'text' && canShareText()) {
        const r = await shareText(built.text);
        if (r === 'shared') close();
        return;
      }
      await copyPlainText(built.text);
      setStatus('요청 문구를 복사했습니다. AI 비서 앱에 붙여넣어 보내세요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="btn btn-sm assistant-menu-btn"
        style={small ? { fontSize: 11, padding: '3px 8px' } : undefined}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Send size={small ? 11 : 13} /> {ASSISTANT_MENU_LABEL} <ChevronDown size={small ? 11 : 13} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            className="assistant-menu-panel"
            role="menu"
            aria-label={ASSISTANT_MENU_LABEL}
            style={{ top: pos.top, right: pos.right }}
            onClick={(e) => e.stopPropagation()}
          >
            {items.map((it) => (
              <button
                key={it.key}
                type="button"
                role="menuitem"
                className="assistant-menu-item"
                onClick={() => void pick(it)}
              >
                {it.label}
              </button>
            ))}
            {canShareTextFile() && (
              <>
                <div className="assistant-menu-sep" role="separator" />
                {items.map((it) => (
                  <button
                    key={`file-${it.key}`}
                    type="button"
                    role="menuitem"
                    className="assistant-menu-item assistant-menu-copy"
                    onClick={() => void pick(it, 'file')}
                  >
                    피클용 {it.label} (파일)
                  </button>
                ))}
              </>
            )}
            {canShareText() && (
              <>
                <div className="assistant-menu-sep" role="separator" />
                {items.map((it) => (
                  <button
                    key={`copy-${it.key}`}
                    type="button"
                    role="menuitem"
                    className="assistant-menu-item assistant-menu-copy"
                    onClick={() => void pick(it, 'copy')}
                  >
                    {it.label} 문구 복사
                  </button>
                ))}
              </>
            )}
            {status && (
              <div role="status" className="assistant-menu-note" style={{ color: '#6ee7b7' }}>
                {status}
              </div>
            )}
            {error && (
              <div role="alert" className="assistant-menu-note" style={{ color: '#fb7185' }}>
                {error}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
};
