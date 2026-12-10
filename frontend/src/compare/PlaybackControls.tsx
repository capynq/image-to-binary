import { ICON_VIEWBOX, PAUSE_ICON_PATH, PLAY_ICON_PATH } from './compare.constants'
import { copy } from './copy'
import type { PlaybackClock } from './playbackClock'
import { fillTemplate } from './template'
import { useClockFrame, useClockFrameCount, useClockPlaying } from './usePlaybackClock'
import { useReducedMotion } from './useReducedMotion'

interface PlaybackControlsProps {
  readonly clock: PlaybackClock
}

export default function PlaybackControls({ clock }: PlaybackControlsProps) {
  const frame = useClockFrame(clock)
  const count = useClockFrameCount(clock)
  const playing = useClockPlaying(clock)
  const reducedMotion = useReducedMotion()
  const ready = count > 1
  const shown = { frame: frame + 1, count }
  return (
    <div className="cmp-playback">
      <div className="cmp-transport">
        <button
          type="button"
          className="cmp-button cmp-button-primary cmp-play"
          onClick={() => (playing ? clock.pause() : clock.play())}
          disabled={!ready}
        >
          <svg className="cmp-icon" viewBox={ICON_VIEWBOX} aria-hidden="true" focusable="false">
            <path d={playing ? PAUSE_ICON_PATH : PLAY_ICON_PATH} />
          </svg>
          {playing ? copy.playback.pause : copy.playback.play}
        </button>
        <input
          className="cmp-scrubber"
          type="range"
          min={0}
          max={Math.max(0, count - 1)}
          step={1}
          value={ready ? frame : 0}
          disabled={!ready}
          aria-label={copy.playback.frame}
          aria-valuetext={
            ready ? fillTemplate(copy.playback.frameValue, shown) : copy.playback.waiting
          }
          onChange={(event) => clock.seekFrame(Number(event.currentTarget.value))}
        />
        <span className="cmp-readout" aria-hidden="true">
          {ready ? fillTemplate(copy.playback.frameReadout, shown) : null}
        </span>
      </div>
      {reducedMotion && !playing ? <p className="cmp-note">{copy.playback.reducedMotion}</p> : null}
    </div>
  )
}
