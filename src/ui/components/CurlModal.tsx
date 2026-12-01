import { useEffect, useRef } from "preact/hooks";

type Props = { text: string; onClose: () => void };

export function CurlModal({ text, onClose }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    area.current?.focus();
    area.current?.select();
  }, []);
  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="curl command">
      <div class="modal">
        <p>The clipboard is unavailable. Copy the command manually.</p>
        <textarea ref={area} readOnly value={text} rows={10} data-testid="curl-fallback" />
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
