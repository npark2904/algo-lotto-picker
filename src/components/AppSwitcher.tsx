import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';

export type AppBrandId = 'lotto' | '720pgc';

interface AppSwitcherProps {
  currentApp: AppBrandId;
}

interface AppOption {
  id: AppBrandId;
  title: string;
  subtitle: string;
  href: string;
  topText: string;
  bottomText: string;
  logoClass: string;
}

const APP_OPTIONS: readonly AppOption[] = [
  {
    id: 'lotto',
    title: 'LottoPGC',
    subtitle: '로또 6/45 통계 · 복합 예측',
    href: '/lotto/',
    topText: 'PGC',
    bottomText: '645',
    logoClass: 'lotto',
  },
  {
    id: '720pgc',
    title: '720PGC',
    subtitle: '연금복권 720+ 통계 · 복합 예측',
    href: '/720pgc/',
    topText: '720',
    bottomText: 'PGC',
    logoClass: 'p720',
  },
] as const;

export const AppSwitcher: React.FC<AppSwitcherProps> = ({ currentApp }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const current = APP_OPTIONS.find((opt) => opt.id === currentApp) ?? APP_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="app-switcher">
      <button
        type="button"
        id="btn-app-switcher"
        className={`app-switcher-trigger ${open ? 'open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`복권 앱 전환 (현재 ${current.title})`}
        title="로또 6/45 ↔ 연금복권 720+ 전환"
        onClick={() => setOpen((prev) => !prev)}
      >
        <h1 className="brand-title">{current.title}</h1>
        <span className="app-switcher-icon-badge" aria-hidden="true">
          <ChevronsUpDown size={14} />
        </span>
      </button>

      {open && (
        <div className="app-switcher-menu" role="menu" aria-label="서비스 전환 메뉴">
          <div className="app-switcher-menu-head">서비스 전환</div>
          {APP_OPTIONS.map((opt) => {
            const isActive = opt.id === currentApp;
            if (isActive) {
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked="true"
                  className="app-switcher-item active"
                  onClick={() => setOpen(false)}
                >
                  <span
                    className={`brand-logo app-switcher-mini-logo ${opt.logoClass}`}
                    aria-hidden="true"
                  >
                    <span className="brand-logo-top">{opt.topText}</span>
                    <span className="brand-logo-bottom">{opt.bottomText}</span>
                  </span>
                  <span className="app-switcher-item-text">
                    <span className="app-switcher-item-title">{opt.title}</span>
                    <span className="app-switcher-item-sub">{opt.subtitle}</span>
                  </span>
                  <Check size={15} className="app-switcher-check" />
                </button>
              );
            }

            return (
              <a
                key={opt.id}
                href={opt.href}
                role="menuitemradio"
                aria-checked="false"
                className="app-switcher-item"
                onClick={(e) => {
                  // Allow modifier clicks (new tab), otherwise navigate cleanly without history.back interference
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                    return;
                  }
                  e.preventDefault();
                  window.location.assign(opt.href);
                }}
              >
                <span
                  className={`brand-logo app-switcher-mini-logo ${opt.logoClass}`}
                  aria-hidden="true"
                >
                  <span className="brand-logo-top">{opt.topText}</span>
                  <span className="brand-logo-bottom">{opt.bottomText}</span>
                </span>
                <span className="app-switcher-item-text">
                  <span className="app-switcher-item-title">{opt.title}</span>
                  <span className="app-switcher-item-sub">{opt.subtitle}</span>
                </span>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
};
