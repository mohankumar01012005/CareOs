import { useEffect, useState } from 'react';
import { careNotesApi } from '../../../api/careNotes.api';
import { Icon } from '../../../components/ui/Icon';

/** Photos and voice messages added in the app. Links last 15 minutes, so they are asked for when the note is opened. */
export function NoteFiles({ circleId, note }) {
  const files = note.files || [];
  if (!files.length) return null;
  return (
    <div className="p-4 rounded-xl bg-surface-container-lowest border border-outline-variant/30 space-y-2.5">
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
        <Icon name="attach_file" size={18} />
        <span>Photos and voice messages</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {files.map((file) => (
          <NoteFile key={file.id} circleId={circleId} noteId={note._id || note.id} file={file} />
        ))}
      </div>
    </div>
  );
}

function NoteFile({ circleId, noteId, file }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    careNotesApi
      .getNoteFileUrl(circleId, noteId, file.id)
      .then((link) => active && setUrl(link))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [circleId, noteId, file.id]);

  if (failed) return <span className="text-sm text-error">Could not open this file. Close the note and try again.</span>;
  if (!url) return <span className="text-sm text-on-surface-variant">Loading…</span>;
  if (file.kind === 'VOICE') return <audio controls src={url} aria-label="Voice message" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label="Open photo">
      <img src={url} alt="Added to this note" className="h-32 w-32 object-cover rounded-lg border border-outline-variant/30" />
    </a>
  );
}
