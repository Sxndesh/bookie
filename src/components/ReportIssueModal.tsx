import React, { useState } from 'react';
import { X } from 'lucide-react';
import { CreateIssueSchema, type Ground } from '../../shared/contracts';
import { bookieApi } from '../lib/api';

interface ReportIssueModalProps {
  grounds: Ground[];
  onClose: () => void;
  onSuccess: () => void;
}

export const ReportIssueModal: React.FC<ReportIssueModalProps> = ({
  grounds,
  onClose,
  onSuccess,
}) => {
  const [groundId, setGroundId] = useState(grounds[0]?.id || '');
  const [category, setCategory] = useState<'lighting' | 'surface' | 'water' | 'safety' | 'other'>(
    'surface'
  );
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = CreateIssueSchema.safeParse({ groundId, category, description });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Please complete all fields.');
      return;
    }
    setSaving(true);
    try {
      await bookieApi.reportIssue(parsed.data);
      onSuccess();
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Could not submit issue.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="issue-modal-title"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-[#EEEEEE] shadow-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 id="issue-modal-title" className="font-display text-lg font-bold text-[#111827]">
            Report Ground Issue
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close issue modal"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F2F5F9] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#B91C1C]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="issue-ground" className="block text-xs font-medium text-[#374151] mb-1">
              Ground / Venue
            </label>
            <select
              id="issue-ground"
              value={groundId}
              onChange={(e) => setGroundId(e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#111827]"
            >
              {grounds.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="issue-cat" className="block text-xs font-medium text-[#374151] mb-1">
              Category
            </label>
            <select
              id="issue-cat"
              value={category}
              onChange={(e) =>
                setCategory(
                  e.target.value as 'lighting' | 'surface' | 'water' | 'safety' | 'other'
                )
              }
              className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#111827]"
            >
              <option value="surface">Pitch / Court Surface</option>
              <option value="lighting">Floodlights / Power</option>
              <option value="water">Drinking Water / Washroom</option>
              <option value="safety">Fencing / Netting Safety</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div>
            <label htmlFor="issue-desc" className="block text-xs font-medium text-[#374151] mb-1">
              Description
            </label>
            <textarea
              id="issue-desc"
              rows={3}
              required
              minLength={10}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the maintenance or safety issue so caretakers can fix it quickly..."
              className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#111827] focus:outline-none focus:border-[#DC354B]"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-2.5 px-4 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Submitting...' : 'Submit Report'}
          </button>
        </form>
      </div>
    </div>
  );
};
