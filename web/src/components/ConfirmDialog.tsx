import { useState } from "react";

interface Props {
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

export default function ConfirmDialog({ title, message, confirmLabel = "确认删除", onConfirm, onCancel }: Props) {
  const [working, setWorking] = useState(false);

  async function run() {
    setWorking(true);
    try {
      await onConfirm();
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <div className="overlay show confirm" onClick={() => { if (!working) onCancel(); }} />
      <div className="modal-wrap confirm" role="dialog" aria-modal="true" aria-label={title}>
        <div className="card modal">
          <div className="modal-title">{title}</div>
          <div className="modal-body">{message}</div>
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 16 }}>
            <button className="btn sm ghost" onClick={onCancel} disabled={working}>取消</button>
            <button className="btn sm danger" onClick={() => { void run(); }} disabled={working}>
              {working ? "处理中…" : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
