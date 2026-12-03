/** "Aa" button that shows or hides country names on the globe. */
export function LabelToggle({ on, onToggle, className = '' }: { on: boolean; onToggle: () => void; className?: string }) {
  return (
    <button type="button" className={`label-toggle${on ? ' on' : ''}${className ? ` ${className}` : ''}`} onClick={onToggle}
      aria-pressed={on} aria-label="Country names" title={on ? 'Hide country names' : 'Show country names'}>
      <span aria-hidden="true">Aa</span>
    </button>
  );
}
