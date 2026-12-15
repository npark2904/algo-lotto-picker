import React from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';

interface WizardFooterProps {
  /** Short guide shown above the buttons. */
  note?: React.ReactNode;
  /** Previous step button (left). Omitted on the first step; the slot stays empty. */
  prev?: { label: string; onClick: () => void };
  /** Next step button (right). */
  next?: { label: string; onClick: () => void };
  /** Replaces the next button on the last step (e.g. save). */
  nextSlot?: React.ReactNode;
}

/** Wizard bottom bar: previous on the left and next on the right in every step. */
export const WizardFooter: React.FC<WizardFooterProps> = ({ note, prev, next, nextSlot }) => (
  <div className="wizard-footer">
    {note && <div className="wizard-footer-note">{note}</div>}
    <div className="wizard-footer-nav">
      <div className="wizard-footer-slot prev">
        {prev && (
          <button type="button" className="btn" onClick={prev.onClick}>
            <ArrowLeft size={16} /> {prev.label}
          </button>
        )}
      </div>
      <div className="wizard-footer-slot next">
        {nextSlot ??
          (next && (
            <button type="button" className="btn btn-primary" onClick={next.onClick}>
              {next.label} <ArrowRight size={16} />
            </button>
          ))}
      </div>
    </div>
  </div>
);

/** Short notice pinned to the bottom of the screen, so it shows wherever the user has scrolled. */
export const FloatingToast: React.FC<{ message: string | null }> = ({ message }) =>
  message
    ? createPortal(
        <div className="wizard-toast" role="status" aria-live="polite">
          {message}
        </div>,
        document.body,
      )
    : null;
