export interface ToastItem { id: number; msg: string; err?: boolean }

export default function Toasts({ items, onClose }: { items: ToastItem[]; onClose: (id: number) => void }) {
  return (
    <div className="toasts">
      {items.map((t) => (
        <div key={t.id} className={`toast${t.err ? " err" : ""}`} onClick={() => onClose(t.id)}>
          {t.msg}
        </div>
      ))}
    </div>
  );
}
