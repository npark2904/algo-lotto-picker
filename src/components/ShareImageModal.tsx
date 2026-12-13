import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, FileText, Mail, MessageCircle, Share2, X } from 'lucide-react';
import { useBackOverlay } from '../utils/backNavigation';
import {
  canCopyImage,
  canShareImageFile,
  canvasToBlob,
  copyImageBlob,
  copyPlainText,
  downloadBlob,
  makeImageFile,
  shareImageFile,
} from '../utils/shareCanvas';
import { KAKAOTALK_URL, buildMailtoUrl, isDesktopDevice, openExternalApp } from '../utils/desktopShare';

export interface ShareBuildResult {
  canvas: HTMLCanvasElement;
  text: string;
}

interface ShareImageModalProps {
  /** 창 제목 (예: "1254회차 번호 공유") */
  title: string;
  /** 저장·공유 파일 이름(확장자 제외) */
  fileBase: string;
  /** 이미 추첨된 회차라서 결과 표시를 고를 수 있으면 true */
  hasResult: boolean;
  build: (includeResult: boolean) => ShareBuildResult;
  onClose: () => void;
}

interface Prepared {
  url: string;
  blob: Blob;
  file: File;
  text: string;
  width: number;
  height: number;
  canShare: boolean;
}

export const ShareImageModal: React.FC<ShareImageModalProps> = ({
  title,
  fileBase,
  hasResult,
  build,
  onClose,
}) => {
  useBackOverlay(true, onClose);
  const desktop = isDesktopDevice();
  const [includeResult, setIncludeResult] = useState(true);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const buildRef = useRef(build);
  buildRef.current = build;

  useEffect(() => {
    let active = true;
    let url: string | null = null;
    setPrepared(null);
    setError(null);
    setStatus(null);
    (async () => {
      try {
        const { canvas, text } = buildRef.current(includeResult);
        const blob = await canvasToBlob(canvas);
        if (!active) return;
        url = URL.createObjectURL(blob);
        const file = makeImageFile(blob, `${fileBase}.png`);
        setPrepared({
          url,
          blob,
          file,
          text,
          width: canvas.width,
          height: canvas.height,
          canShare: canShareImageFile(file),
        });
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : '이미지를 만들 수 없습니다.');
      }
    })();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [includeResult, fileBase]);

  const run = async (fn: () => Promise<string | null>) => {
    setStatus(null);
    setError(null);
    try {
      const msg = await fn();
      if (msg) setStatus(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  };

  // PC: 카카오톡·메일은 이미지를 직접 넘길 수 없어, 복사해 두고 앱을 연 뒤 붙여넣게 한다.
  const sendViaKakao = (p: Prepared) =>
    run(async () => {
      if (!canCopyImage()) {
        downloadBlob(p.blob, p.file.name);
        openExternalApp(KAKAOTALK_URL);
        return '이미지를 저장했습니다. 카카오톡 대화방에 이 파일을 보내 주세요.';
      }
      await copyImageBlob(p.blob);
      openExternalApp(KAKAOTALK_URL);
      return '이미지를 복사했습니다. 카카오톡 대화방에서 Ctrl+V로 붙여넣어 보내세요. 카카오톡이 열리지 않으면 직접 실행해 주세요.';
    });

  const sendViaMail = (p: Prepared) =>
    run(async () => {
      if (!canCopyImage()) {
        downloadBlob(p.blob, p.file.name);
        openExternalApp(buildMailtoUrl(title, p.text));
        return '이미지를 저장했습니다. 메일에 이 파일을 첨부해 주세요.';
      }
      await copyImageBlob(p.blob);
      openExternalApp(buildMailtoUrl(title, p.text));
      return '번호 글자를 담은 새 메일을 엽니다. 이미지도 보내려면 본문에 Ctrl+V로 붙여넣으세요.';
    });

  // PC에서는 카카오톡·메일·복사·OS 공유를 앞에 두고 저장은 뒤에 둔다.
  const saveButton = (
    <button
      type="button"
      className="btn btn-sm"
      disabled={!prepared}
      onClick={() =>
        prepared &&
        run(async () => {
          downloadBlob(prepared.blob, prepared.file.name);
          return '이미지를 저장했습니다.';
        })
      }
    >
      <Download size={13} /> 이미지 저장
    </button>
  );

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="strategy-modal-card"
        style={{ width: 'min(560px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="strategy-modal-header">
          <div className="row-wrap" style={{ gap: 8 }}>
            <Share2 size={17} color="#7dd3fc" />
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>{title}</h3>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="공유 창 닫기">
            <X size={14} />
          </button>
        </div>

        <div className="strategy-modal-body" style={{ fontSize: 13, gap: 10 }}>
          {hasResult && (
            <label className="row-wrap" style={{ gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeResult}
                onChange={(e) => setIncludeResult(e.target.checked)}
              />
              <span>당첨 결과 표시</span>
            </label>
          )}

          <div className="share-preview" aria-live="polite">
            {prepared ? (
              <img
                src={prepared.url}
                alt={`${title} 미리보기`}
                width={prepared.width}
                height={prepared.height}
                data-testid="share-preview-img"
              />
            ) : error ? null : (
              <span className="muted">이미지를 만드는 중입니다…</span>
            )}
          </div>

          {status && (
            <div role="status" style={{ color: '#6ee7b7', fontWeight: 700 }}>
              {status}
            </div>
          )}
          {error && (
            <div role="alert" style={{ color: '#fb7185', fontWeight: 700 }}>
              {error}
            </div>
          )}
        </div>

        <div className="strategy-modal-footer share-actions">
          {desktop && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!prepared}
                onClick={() => prepared && sendViaKakao(prepared)}
              >
                <MessageCircle size={13} /> 카카오톡
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!prepared}
                onClick={() => prepared && sendViaMail(prepared)}
              >
                <Mail size={13} /> 메일
              </button>
            </>
          )}
          {!desktop && prepared?.canShare && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                run(async () => {
                  const r = await shareImageFile(prepared.file, title);
                  return r === 'shared' ? '공유 창을 열었습니다.' : null;
                })
              }
            >
              <Share2 size={13} /> 이미지 공유
            </button>
          )}
          {!desktop && saveButton}
          {canCopyImage() && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={!prepared}
              onClick={() =>
                prepared &&
                run(async () => {
                  await copyImageBlob(prepared.blob);
                  return '이미지를 복사했습니다.';
                })
              }
            >
              <Copy size={13} /> 이미지 복사
            </button>
          )}
          {desktop && prepared?.canShare && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                run(async () => {
                  const r = await shareImageFile(prepared.file, title);
                  return r === 'shared' ? '공유 창을 열었습니다.' : null;
                })
              }
            >
              <Share2 size={13} /> OS 공유
            </button>
          )}
          {desktop && saveButton}
          <button
            type="button"
            className="btn btn-sm"
            disabled={!prepared}
            onClick={() =>
              prepared &&
              run(async () => {
                await copyPlainText(prepared.text);
                return '번호 글자를 복사했습니다.';
              })
            }
          >
            <FileText size={13} /> 텍스트 복사
          </button>
        </div>
      </div>
    </div>
  );
};
