// The media keys of a keyboard, a headset or a lock screen.

const session = navigator.mediaSession;

/** @param {Partial<Record<MediaSessionAction, MediaSessionActionHandler>>} actions */
export function useMediaKeys(actions) {
  for (const [name, action] of Object.entries(actions)) {
    try {
      session?.setActionHandler(/** @type {MediaSessionAction} */ (name), action);
    } catch {
      // Browsers refuse the keys they do not know.
    }
  }
}

export function showOnMediaKeys(title) {
  if (session) session.metadata = new MediaMetadata({ title, artist: "Binaural Bits" });
}

export function showState(playing) {
  if (session?.metadata) session.playbackState = playing ? "playing" : "paused";
}
