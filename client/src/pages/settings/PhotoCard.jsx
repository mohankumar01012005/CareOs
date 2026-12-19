import { useRef, useState } from 'react';
import { authApi } from '../../api/auth.api';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { squareJpeg } from '../../utils/photo';

/** My profile photo: add, change, remove. */
export function PhotoCard({ user, onChange }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  const run = async (action) => {
    setProblem(null);
    setBusy(true);
    try {
      onChange((await action()).user);
    } catch (err) {
      setProblem(err.status ? err.message : 'This picture could not be used. Please try another one.');
    } finally {
      setBusy(false);
    }
  };
  const pick = (e) => {
    const [file] = e.target.files;
    e.target.value = ''; // the same file can be picked again
    if (file) run(async () => authApi.savePhoto(await squareJpeg(file)));
  };

  return (
    <Card className="flex flex-wrap items-center gap-4">
      <Avatar name={user.name} src={user.profilePhoto} size="xl" />
      <div className="space-y-2">
        <h2 className="text-lg font-bold">My photo</h2>
        <p className="text-sm text-on-surface-variant">The people in your families will see it.</p>
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept="image/*" onChange={pick} className="hidden" aria-label="Choose a photo" />
          <Button type="button" variant="outline" icon="photo_camera" isLoading={busy} onClick={() => input.current.click()}>
            {user.profilePhoto ? 'Change photo' : 'Add photo'}
          </Button>
          {user.profilePhoto && (
            <Button type="button" variant="ghost" icon="delete" disabled={busy} onClick={() => run(() => authApi.removePhoto())}>
              Remove photo
            </Button>
          )}
        </div>
        {problem && (
          <p role="alert" className="text-sm text-error">
            {problem}
          </p>
        )}
      </div>
    </Card>
  );
}
