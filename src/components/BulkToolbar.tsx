type Props = {
  selectedCount: number;
  onMarkRead: () => void;
  onMarkInProgress: () => void;
  onArchive: () => void;
  onDelete: () => void;
};

export function BulkToolbar({ selectedCount, onMarkRead, onMarkInProgress, onArchive, onDelete }: Props) {
  return (
    <section className="bulk-toolbar">
      <div className="bulk-summary">
        <strong>{selectedCount}</strong> selected
      </div>
      <div className="bulk-actions">
        <button onClick={onMarkRead}>Mark read</button>
        <button onClick={onMarkInProgress}>In progress</button>
        <button onClick={onArchive}>Archive</button>
        <button className="danger" onClick={onDelete}>
          Hide
        </button>
      </div>
    </section>
  );
}
