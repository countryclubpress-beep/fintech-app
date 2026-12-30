import { useState } from 'react';
import { cleanTag } from '../data';
import { useStore } from '../store';
import { Avatar, FlowHeader } from '../ui';

export function EditProfileFlow({ onClose }: { onClose: () => void }) {
  const { profile, editProfile, notify } = useStore();
  const [name, setName] = useState(profile.name);
  const [tag, setTag] = useState(profile.cashtag);
  const [error, setError] = useState('');

  const previewName = name.trim() || 'Your name';
  const previewTag = cleanTag(tag) || 'cashtag';

  const save = async () => {
    if (!name.trim()) {
      setError('Enter your name.');
      return;
    }
    if (!/^[a-z0-9_]{2,20}$/.test(cleanTag(tag))) {
      setError('Cashtags use 2–20 lowercase letters, numbers, or underscores.');
      return;
    }
    const ok = await editProfile({ name, cashtag: tag });
    if (!ok) {
      setError('Could not save your profile. Check the name and cashtag.');
      return;
    }
    notify('Profile updated.');
    onClose();
  };

  return (
    <div className="flow-screen">
      <FlowHeader title="Edit profile" onClose={onClose} />
      <div className="flow-body edit-profile-flow">
        <div className="edit-preview">
          <Avatar name={previewName} color={profile.color} size={68} />
          <strong>{previewName}</strong>
          <span>${previewTag}</span>
        </div>

        <label className="field">
          <span className="field-label">Full name</span>
          <input
            className="field-input"
            value={name}
            onChange={(event) => {
              setName(event.target.value.slice(0, 40));
              setError('');
            }}
            placeholder="Your name"
            autoComplete="name"
            maxLength={40}
          />
        </label>

        <label className="field">
          <span className="field-label">$Cashtag</span>
          <div className="input-prefix">
            <span>$</span>
            <input
              value={tag}
              onChange={(event) => {
                setTag(
                  event.target.value
                    .replace(/[^a-zA-Z0-9_]/g, '')
                    .toLowerCase()
                    .slice(0, 20),
                );
                setError('');
              }}
              placeholder="cashtag"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={20}
            />
          </div>
          <span className="field-hint">2–20 lowercase letters, numbers, or underscores.</span>
        </label>

        {error && (
          <div className="error-text" role="alert">
            {error}
          </div>
        )}

        <button type="button" className="btn btn-black btn-block btn-lg" onClick={save}>
          Save changes
        </button>
        <p className="fine-print">
          Changing your cashtag changes how friends find you. Existing transactions keep their
          original details.
        </p>
      </div>
    </div>
  );
}
