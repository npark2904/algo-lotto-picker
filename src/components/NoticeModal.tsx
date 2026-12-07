import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, Megaphone, Pin, X } from 'lucide-react';
import rawNotices from '../data/notices.json';

export interface NoticeItem {
  id: string;
  title: string;
  date: string;
  category?: string;
  pinned?: boolean;
  content: string | string[];
}

interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function normalizeNotices(data: unknown): NoticeItem[] {
  if (!Array.isArray(data)) return [];
  const items: NoticeItem[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.title !== 'string') continue;
    items.push({
      id: obj.id,
      title: obj.title,
      date: typeof obj.date === 'string' ? obj.date : '',
      category: typeof obj.category === 'string' ? obj.category : undefined,
      pinned: Boolean(obj.pinned),
      content: Array.isArray(obj.content)
        ? obj.content.filter((line): line is string => typeof line === 'string')
        : typeof obj.content === 'string'
          ? obj.content
          : [],
    });
  }
  return items.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return b.date.localeCompare(a.date);
  });
}

export const NoticeModal: React.FC<NoticeModalProps> = ({ isOpen, onClose }) => {
  const notices = useMemo(() => normalizeNotices(rawNotices), []);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedId(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedId) {
          setSelectedId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, selectedId, onClose]);

  if (!isOpen) return null;

  const selectedNotice = selectedId ? notices.find((n) => n.id === selectedId) ?? null : null;
  const paragraphs = selectedNotice
    ? Array.isArray(selectedNotice.content)
      ? selectedNotice.content
      : selectedNotice.content.split('\n')
    : [];

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="공지사항"
      onClick={onClose}
    >
      <div className="strategy-modal-card notice-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-header">
          <div className="row-wrap" style={{ gap: 8 }}>
            <Megaphone size={18} color="#38bdf8" />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>공지사항</h3>
              <div className="muted" style={{ fontSize: 12 }}>
                업데이트 및 서비스 안내
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="공지사항 닫기">
            <X size={15} />
          </button>
        </div>

        <div className="strategy-modal-body notice-modal-body">
          {selectedNotice ? (
            <div className="notice-detail">
              <button
                type="button"
                className="btn btn-sm notice-back-btn"
                onClick={() => setSelectedId(null)}
              >
                <ArrowLeft size={14} /> 목록으로
              </button>

              <div className="notice-detail-head">
                <div className="row-wrap" style={{ gap: 6, marginBottom: 6 }}>
                  {selectedNotice.pinned && (
                    <span className="notice-badge pinned">
                      <Pin size={11} /> 고정
                    </span>
                  )}
                  {selectedNotice.category && (
                    <span className="notice-badge category">{selectedNotice.category}</span>
                  )}
                  {selectedNotice.date && (
                    <span className="muted" style={{ fontSize: 12 }}>
                      {selectedNotice.date}
                    </span>
                  )}
                </div>
                <h4 className="notice-detail-title">{selectedNotice.title}</h4>
              </div>

              <div className="notice-detail-content">
                {paragraphs.map((line, idx) => (
                  <p key={idx}>{line}</p>
                ))}
              </div>
            </div>
          ) : notices.length === 0 ? (
            <div className="notice-empty">등록된 공지사항이 없습니다.</div>
          ) : (
            <div className="notice-board-list" role="list">
              {notices.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="listitem"
                  className={`notice-board-row ${item.pinned ? 'is-pinned' : ''}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <div className="notice-board-row-main">
                    <div className="notice-board-row-meta">
                      <span className="notice-row-num">
                        {item.pinned ? (
                          <span className="notice-badge pinned">
                            <Pin size={10} /> 고정
                          </span>
                        ) : (
                          notices.length - idx
                        )}
                      </span>
                      {item.category && (
                        <span className="notice-badge category">{item.category}</span>
                      )}
                      <span className="notice-row-title">{item.title}</span>
                    </div>
                    {item.date && <span className="notice-row-date">{item.date}</span>}
                  </div>
                  <ChevronRight size={15} className="muted" style={{ flexShrink: 0 }} />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="strategy-modal-footer">
          <span className="muted" style={{ fontSize: 12 }}>
            총 {notices.length}건
          </span>
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
