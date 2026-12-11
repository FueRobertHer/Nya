// Where Your data (app/your-data) is found from: Settings, Your data and privacy,
// beside Download my data. A link, not state: the page reads its own. The
// admin's pages are reached from Settings > Admin (components/AdminEntry.tsx).
// A card on the primitives: its heading, one line, and the link as a button.

export default function InventoryEntry() {
  return (
    <div className="card stack">
      <div className="card-header">
        <h2>Your data</h2>
      </div>
      <p className="helper">
        Every kind of thing Nya keeps about you: how much of it there is, whether it is encrypted, whether it is in your download, how long it is kept and who else
        can see it.
      </p>
      <div className="btn-row">
        <a className="btn secondary" href="/your-data">
          See what Nya keeps
        </a>
      </div>
    </div>
  );
}
