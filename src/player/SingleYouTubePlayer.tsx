import { useEffect, useRef, useState } from 'react'
import type { FeedVideo } from '../feed/model'
import type { SinglePlaybackCoordinator, SinglePlayerControl } from './SinglePlaybackCoordinator'
import { loadYouTubeApi } from './youtubeApi'
import { errorMessage } from './YouTubePlayer'
import { countPlayerWork } from './diagnostics'

// Round 10: the feed's ONE persistent player, rendered as a layer
// inside the scroll container (a child of the feed element, after the
// cards) and positioned over the active card by transform ONLY — the
// iframe is created once and never reparented or unmounted, because
// WebKit reloads an iframe whose DOM parent changes (memo §A). When
// the active index changes, only the layer's transform changes; the
// video itself is switched by the coordinator via loadVideoById.
//
// The iframe is pre-created by hand (memo §C) with enablejsapi=1 and
// an explicit allow attribute, then adopted by the IFrame API via its
// id — the documented pattern, so the generated-embed variables are
// not left to defaults. Nothing is layered above the iframe; the
// gate switches the iframe element's OWN pointer-events property,
// exactly like the per-card players (round 9).
export function SingleYouTubePlayer({ videos, coordinator }: {
  videos: FeedVideo[]; coordinator: SinglePlaybackCoordinator
}) {
  const host = useRef<HTMLDivElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [displayIndex, setDisplayIndex] = useState(() => coordinator.getDisplayIndex())

  // The layer follows the coordinator's display index (commit-driven,
  // synchronous with the switch — not the feed's async React state).
  useEffect(() => {
    const update = () => setDisplayIndex(coordinator.getDisplayIndex())
    update()
    return coordinator.subscribeDisplay(update)
  }, [coordinator])

  useEffect(() => {
    let cancelled = false
    let player: YT.Player | undefined
    const control: SinglePlayerControl = {
      pauseVideo: () => player!.pauseVideo(),
      playVideo: () => player!.playVideo(),
      mute: () => player!.mute(),
      unMute: () => player!.unMute(),
      seekTo: (seconds: number, allowSeekAhead: boolean) => player!.seekTo(seconds, allowSeekAhead),
      // The YT typings overload these with a settings-object form;
      // the coordinator only ever calls the string form.
      loadVideoById: ((videoId: string) => player!.loadVideoById(videoId)) as SinglePlayerControl['loadVideoById'],
      cueVideoById: ((videoId: string) => player!.cueVideoById(videoId)) as SinglePlayerControl['cueVideoById'],
    }
    // Pre-create the iframe by hand and hand its id to the API
    // (adoption pattern). Created exactly once per mount attempt,
    // inside the host this component owns.
    const first = videos[0]
    const iframe = document.createElement('iframe')
    const iframeId = `ks-single-player-${attempt}`
    iframe.id = iframeId
    iframe.src = `https://www.youtube.com/embed/${first.externalVideoId}?enablejsapi=1&autoplay=0&controls=1&playsinline=1&origin=${window.location.origin}`
    iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; web-share')
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    iframe.title = `${first.label} — YouTubeプレーヤー`
    iframe.style.pointerEvents = coordinator.isIframeInteractive() ? 'auto' : 'none'
    host.current!.replaceChildren(iframe)
    const applyGate = () => {
      iframe.style.pointerEvents = coordinator.isIframeInteractive() ? 'auto' : 'none'
    }
    const unsubscribeGate = coordinator.subscribeGate(applyGate)
    setError(null)
    // Same construction delay as the per-card players: a mount torn
    // down immediately (StrictMode, rapid remount) creates nothing.
    const startTimeout = window.setTimeout(() => {
      void loadYouTubeApi().then(api => {
        if (cancelled) return
        player = new api.Player(iframeId, {
          events: {
            onReady: event => {
              if (cancelled) return
              player = event.target
              applyGate()
              coordinator.registerPlayer(control, 0)
            },
            onStateChange: event => {
              if (cancelled) return
              countPlayerWork('stateEvents')
              coordinator.onStateChange(event.data)
              // A video that actually loads/plays supersedes an earlier
              // error (e.g. the user swiped away from a broken video):
              // the overlay must not stay up over a working player.
              if (event.data === 1 || event.data === 3) setError(null)
            },
            onAutoplayBlocked: () => {
              if (cancelled) return
              coordinator.onAutoplayBlocked()
            },
            onError: event => {
              if (cancelled) return
              setError(errorMessage(event.data))
            },
          },
        })
      }).catch(() => {
        // A failed API load or player construction leaves the coordinator
        // unregistered; surface it instead of stranding the user on a
        // silent blank area (2026-12-02 Safari investigation follow-up).
        if (!cancelled) setError('動画を読み込めませんでした。通信やコンテンツブロッカーを確認して再試行してください。')
      })
    }, 150)
    return () => {
      cancelled = true
      unsubscribeGate()
      clearTimeout(startTimeout)
      if (player) {
        coordinator.unregisterPlayer(control)
        player.destroy()
        countPlayerWork('destroyed')
      }
    }
    // videos is the fixed fixture list for the session; attempt drives retries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordinator, attempt])

  return <div className="single-player-layer" style={{ transform: `translateY(${displayIndex * 100}%)` }}>
    <div className="player-slot single-player-slot">
      <div className="player-surface" ref={host} />
      {/* Error surface (restored 2026-12-02, minimal): rendered ONLY in
          the failed state, as an overlay inside the slot — it never
          enters the layout flow, so the video position cannot shift
          (the §3.1.1 status row stays removed). In this state there is
          no working YouTube UI to obscure; the overlay replaces the
          dead iframe area and offers the only recovery action. */}
      {error && <div className="player-error" role="alert">
        <span>{error}</span>
        <button type="button" onClick={() => setAttempt(n => n + 1)}>再試行</button>
      </div>}
    </div>
  </div>
}
