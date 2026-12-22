import React, { useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { encodeSnapshotUrl } from '../../lib/export/snapshot';
import { buildJsonSnapshot } from '../../lib/export/csv-export';

export const ShareSnapshotButton: React.FC = () => {
  const storeApi = useQuantStoreApi();
  const [copied, setCopied] = useState(false);

  const handleShare = async () => {
    const state = storeApi.getState();
    const encoded = encodeSnapshotUrl(state);

    try {
      window.history.replaceState(null, '', encoded.queryString);
    } catch {
      // Ignore if history API restricted
    }

    let clipboardOk = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(encoded.url);
        clipboardOk = true;
      }
    } catch {
      clipboardOk = false;
    }

    setCopied(true);
    setTimeout(() => setCopied(false), 1800);

    if (encoded.overBudget) {
      const jsonStr = JSON.stringify(buildJsonSnapshot(state));
      state.setToast({
        message: `URL shortened (${encoded.length} chars; shed ${encoded.droppedFields.join(', ')}) to stay within 2,000-char limit.`,
        tone: 'warn',
        fallbackJson: jsonStr,
      });
    } else if (encoded.droppedFields.length > 0) {
      state.setToast({
        message: `Share link copied (${encoded.length} chars; trimmed ${encoded.droppedFields.join(', ')}).`,
        tone: 'info',
      });
    } else {
      state.setToast({
        message: clipboardOk
          ? `Shareable snapshot link copied (${encoded.length} chars).`
          : `Workspace URL updated (${encoded.length} chars).`,
        tone: 'success',
      });
    }
  };

  return (
    <button
      type="button"
      onClick={handleShare}
      data-testid="share-snapshot-button"
      title="Copy shareable workspace snapshot URL (under 2,000 chars)"
      className={`flex items-center gap-1 h-[26px] rounded-[3px] border px-2 font-mono text-[10px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
        copied
          ? 'border-[var(--pos)]/50 bg-[var(--pos-soft)] text-[var(--pos)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
      }`}
    >
      {copied ? <Check className="h-3 w-3 shrink-0" /> : <Link2 className="h-3 w-3 shrink-0" />}
      <span className="hidden md:inline">{copied ? 'Copied' : 'Share Link'}</span>
    </button>
  );
};
