'use client';

// Your categories, in Settings, Transactions: how many there are, in
// how many groups, and the Categories screen (components/CategoryManager.tsx)
// to rename, regroup, archive, merge or delete them. A change made there shows
// on the next read of the transactions and the budgets, which the dashboard
// starts as soon as it is made (`onChanged`).

import { useId, useState } from 'react';
import CategoryManager from './CategoryManager';
import type { CategoriesState } from './categories-state';
import { Notice } from './TotalCaveats';

export default function CategoriesCard({ categories, onChanged }: { categories: CategoriesState; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const { taxonomy, error } = categories;
  const shown = taxonomy ? taxonomy.categories.filter((c) => !c.archived).length : 0;
  const archived = taxonomy ? taxonomy.categories.length - shown : 0;

  return (
    <section className="card stack" aria-labelledby={titleId}>
      <div className="card-header">
        <h2 id={titleId}>Categories</h2>
        {taxonomy && <span className="badge">{shown}</span>}
      </div>
      {taxonomy ? (
        <>
          <p className="helper">
            {shown} categor{shown === 1 ? 'y' : 'ies'} in {taxonomy.groups.length} group{taxonomy.groups.length === 1 ? '' : 's'}
            {archived > 0 ? `, and ${archived} archived` : ''}. Rename, regroup, archive or merge them, or start from a starter set: transactions, budgets and totals follow.
          </p>
          <div className="btn-row">
            <button type="button" className="btn secondary" onClick={() => setOpen(true)}>
              Edit categories
            </button>
          </div>
          <CategoryManager
            open={open}
            onClose={() => setOpen(false)}
            taxonomy={taxonomy}
            onTaxonomy={(t) => {
              categories.accept(t);
              onChanged();
            }}
          />
        </>
      ) : error ? (
        <>
          <Notice level="caution">{error}</Notice>
          <div className="btn-row">
            <button type="button" className="btn secondary" onClick={() => void categories.reload()}>
              Try again
            </button>
          </div>
        </>
      ) : (
        <p className="empty-note">Loading your categories…</p>
      )}
    </section>
  );
}
