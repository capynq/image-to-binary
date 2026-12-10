import { useEffect, useId, useRef, useState } from 'react'
import { ComparisonCanvas } from './ComparisonCanvas'
import { SPLIT_DEFAULT } from './comparisonGeometry'
import type { ViewMode } from './comparisonGeometry'
import { ExportPanel } from './export/ExportPanel'
import { exportFilename } from './export/downloadName'
import { EXPORT_FORMAT_WORDS, exportFormatChoices } from './export/exportFormats'
import type { ExportPhase } from './export/exportFocus'
import { useExportDownload } from './export/useExportDownload'
import { defaultUrlApi } from './processing/demoAdapter'
import type { NativeFiles } from './processing/nativeFiles'
import type { MenuAction, NativeMenu } from './processing/nativeMenu'
import type { ExportFormat, ExportStatus } from './processing/types'
import { validateRamp } from './processing/protocol'
import type { ColorModeName, ColourRole, RenderModeName } from './processing/protocol'
import type { StudioController } from './state/controller'
import { IMPORT_ACCEPT, IMPORT_GUIDANCE, useImportFlow } from './useImportFlow'
import { useStudio } from './useStudio'
import { DEMO_PRESET } from './demoPreset.constants'
import { useStartupSource } from './useStartupSource'
import { useStartupPreview } from './useStartupPreview'
import { StartupPreview } from './StartupPreview'
import type { StartupSource } from './startupSource'
import { useAutoRender } from './useAutoRender'
import { useDecodedFrames, useFrameClock } from './useFrameClock'
import type { FramePlayback } from './useFrameClock'
import {
  focusReachable,
  isBusyStatus,
  isFocusLost,
  menuStateOf,
  runStudioAction,
  shortcutAction,
  studioGates,
} from './studioActions'
import type { StudioAction, StudioGates, StudioHandlers } from './studioActions'
import { syncMenuState } from './processing/nativeMenu'
import type { SegmentedOption } from './ui'
import {
  currentSystemTheme,
  LIGHT_SCHEME_QUERY,
  readThemeChoice,
  writeThemeChoice,
  THEME_COLOUR,
} from './appearance'
import type { Theme, ThemeChoice } from './appearance'
import { AppHeader } from './AppHeader'
import { CanvasToolbar } from './CanvasToolbar'
import { CANVAS_HEADING_ID } from './CanvasToolbar.constants'
import { EmptyCanvas } from './EmptyCanvas'
import { MetadataSection } from './MetadataSection'
import type { MotionSetting } from './MotionFields'
import { RenderingSection } from './RenderingSection'
import type { SizeSetting } from './RenderingSection'
import { StudioStatus } from './StudioStatus'
import { rampProblem } from './RenderModeFields'
import { colourProblem } from './RenderStyleFields'
import { studioCopy } from './locales/studioCopy'
import { isNativeShell } from './runtime'
import { studioStatusLabel, useStatusAnnouncement } from './statusAnnouncement'
import type { StatusChipState } from './StatusChip'
import { COMPARE_PAGE_URL } from './studioLinks.constants'

const DOWNLOAD_URL_API = defaultUrlApi()

function activeHtmlElement(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return null
  return active
}

function exportPhaseOf(status: ExportStatus, hasDownload: boolean): ExportPhase {
  switch (status) {
    case 'running':
      return 'running'
    case 'failed':
      return 'failed'
    case 'ready':
      return hasDownload ? 'ready' : 'preparing'
    case 'idle':
      return 'idle'
  }
}

/** The draft that blocks preview and export; the ramp is named first when both are invalid. */
type DraftBlocker = 'ramp' | 'colour'

const DRAFT_BLOCK_NAME: Readonly<Record<DraftBlocker, string>> = {
  ramp: 'ramp',
  colour: 'colour',
}

const DRAFT_BLOCK_ARTWORK: Readonly<Record<DraftBlocker, string>> = {
  ramp: 'Fix the ramp to show the artwork.',
  colour: 'Fix the colour to show the artwork.',
}

function exportBlockedBy(
  status: string,
  hasSource: boolean,
  blocker: DraftBlocker | null,
  format: ExportFormat,
): string | null {
  const name = EXPORT_FORMAT_WORDS[format].name
  if (!hasSource) return `Open or load an image to enable ${name} export.`
  if (status === 'importing') return 'Wait for the image to finish importing.'
  if (status === 'processing') return 'Wait for the artwork preview to finish rendering.'
  if (blocker !== null) return `Fix the ${DRAFT_BLOCK_NAME[blocker]} to enable ${name} export.`
  return null
}

export interface AppProps {
  readonly controller: StudioController
  /** Present only inside the desktop shell, where dialogs and drops are native. */
  readonly native: NativeFiles | null
  /** Present only inside the desktop shell; the menu bar's actions and enabled state. */
  readonly menu?: NativeMenu | null
  /** Opened by itself while the studio is still empty; off unless the runtime passes one. */
  readonly startup?: StartupSource | null
}

export default function App({ controller, native, menu = null, startup = null }: AppProps) {
  const { snapshot } = useStudio(controller)
  const flow = useImportFlow(controller, native)
  const startupFetch = useStartupSource(startup, controller, flow.openPreset)
  const hintId = useId()
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(readThemeChoice)
  const [systemTheme, setSystemTheme] = useState<Theme>(currentSystemTheme)
  const theme: Theme = themeChoice === 'system' ? systemTheme : themeChoice
  const [exportSettled, setExportSettled] = useState(0)
  const openRef = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [rampDraft, setRampDraft] = useState(() => snapshot.settings.ramp)
  const [foregroundDraft, setForegroundDraft] = useState(() => snapshot.settings.foreground)
  const [backgroundDraft, setBackgroundDraft] = useState(() => snapshot.settings.background)
  const [chosenFormat, setExportFormat] = useState<ExportFormat>('png')
  const [runFormat, setRunFormat] = useState<ExportFormat>('png')
  const animated = snapshot.animation !== null
  const exportFormat: ExportFormat = chosenFormat === 'gif' && !animated ? 'png' : chosenFormat

  useEffect(() => {
    if (chosenFormat === 'gif' && !animated) setExportFormat('png')
  }, [chosenFormat, animated])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia(LIGHT_SCHEME_QUERY)
    const follow = () => setSystemTheme(query.matches ? 'light' : 'dark')
    query.addEventListener('change', follow)
    return () => query.removeEventListener('change', follow)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    const base = getComputedStyle(document.documentElement).getPropertyValue('--base').trim()
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', base === '' ? THEME_COLOUR[theme] : base)
  }, [theme])

  const hasSource = snapshot.metadata !== null
  const presetShown = hasSource && flow.presetSource === snapshot.metadata
  const presetSplit = snapshot.metadata?.source === 'demo' ? DEMO_PRESET.split : startup?.split
  const initialSplit = presetShown ? (presetSplit ?? SPLIT_DEFAULT) : SPLIT_DEFAULT
  const isBusy = isBusyStatus(snapshot.status)
  const settings = snapshot.settings

  useEffect(() => {
    setRampDraft(settings.ramp)
  }, [settings.ramp])

  useEffect(() => {
    setForegroundDraft(settings.foreground)
  }, [settings.foreground])

  useEffect(() => {
    setBackgroundDraft(settings.background)
  }, [settings.background])
  const view = flow.view
  const isOriginal = view === 'original'
  const viewReady =
    view === 'original'
      ? snapshot.original !== null
      : view === 'artwork'
        ? snapshot.preview !== null
        : snapshot.original !== null && snapshot.preview !== null
  const viewName = studioCopy.canvas.viewNames[view]
  const exportFailed = snapshot.export.status === 'failed'
  const errorMessage =
    flow.localError ?? (snapshot.status === 'error' && !exportFailed ? snapshot.error : null)
  const busyLabel =
    snapshot.status !== 'importing'
      ? 'Rendering preview…'
      : snapshot.importStage === 'heifDecoder'
        ? 'Loading HEIC/AVIF decoder…'
        : 'Importing image…'
  const readyExport = snapshot.export.status === 'ready' ? controller.readyExport() : null
  const exportArtifact = readyExport?.kind === 'blob' ? readyExport : null
  const savedExport = readyExport?.kind === 'saved' ? readyExport : null
  const downloadName = exportFilename(
    snapshot.metadata?.name ?? '',
    exportArtifact?.format ?? runFormat,
  )
  const download = useExportDownload(exportArtifact, downloadName, DOWNLOAD_URL_API)
  const announcement = useStatusAnnouncement(snapshot.status, snapshot.export.status)
  const exportPhase = exportPhaseOf(
    snapshot.export.status,
    download !== null || savedExport !== null,
  )
  const rampBlocked = rampProblem(settings.mode, rampDraft) !== null
  const colourBlocked =
    (settings.colorMode === 'monochrome' &&
      colourProblem(foregroundDraft, 'foreground') !== null) ||
    colourProblem(backgroundDraft, 'background') !== null
  const draftBlocker: DraftBlocker | null = rampBlocked ? 'ramp' : colourBlocked ? 'colour' : null
  const draftBlocked = draftBlocker !== null
  const framesDecoded = useDecodedFrames(snapshot.original?.frames, snapshot.preview?.frames)
  const clock = useFrameClock({
    animation: snapshot.animation,
    identity: snapshot.metadata,
    ready: framesDecoded && viewReady,
  })
  const frame = clock.frame
  const startupPhase = useStartupPreview({
    fetch: startupFetch,
    snapshot,
    presetPending: flow.presetPending,
    revealed: hasSource && flow.presetSource === snapshot.metadata && viewReady && framesDecoded,
  })
  const startupShown = startup !== null && startupPhase !== 'gone'
  const startupLoading = startupShown && startupPhase === 'loading'
  const playback: FramePlayback | null =
    snapshot.animation === null
      ? null
      : {
          frameCount: snapshot.animation.frameCount,
          frame,
          playing: clock.playing,
          setFrame: clock.setFrame,
          setPlaying: clock.setPlaying,
        }
  const autoRender = useAutoRender({
    controller,
    snapshot,
    draftBlocked,
    renderQuietly: () => flow.renderQuietly(frame),
  })
  const artworkRefreshing = snapshot.artworkUpdating || autoRender.pending
  const gates = studioGates({
    hasSource,
    busy: isBusy,
    updating: snapshot.artworkUpdating,
    draftBlocked,
  })
  const canExport = gates.export
  const exportBlock = canExport
    ? null
    : exportBlockedBy(snapshot.status, hasSource, draftBlocker, exportFormat)
  /* Reset only clears the source, a pending import and an error; the settings stay as they are. */
  const resetEnabled = hasSource || isBusy || errorMessage !== null
  const compareHref = isNativeShell() ? null : COMPARE_PAGE_URL

  function updateSetting(key: SizeSetting, value: number) {
    controller.updateSettings({ ...settings, [key]: value })
  }

  function chooseTheme(choice: ThemeChoice) {
    setThemeChoice(choice)
    writeThemeChoice(choice)
  }

  function updateMode(mode: RenderModeName) {
    controller.updateSettings({ ...settings, mode })
  }

  /** Only a valid draft reaches the controller; an invalid one leaves the accepted ramp in use. */
  function updateRampDraft(draft: string) {
    setRampDraft(draft)
    if (validateRamp(draft) === null && draft !== settings.ramp) {
      controller.updateSettings({ ...settings, ramp: draft })
    }
  }

  function updateColourDraft(role: ColourRole, draft: string) {
    if (role === 'foreground') setForegroundDraft(draft)
    else setBackgroundDraft(draft)
  }

  /** Only a valid colour reaches the controller; an invalid draft leaves the accepted colour in use. */
  function updateColour(role: ColourRole, value: string) {
    if (colourProblem(value, role) === null && value !== settings[role]) {
      controller.updateSettings({ ...settings, [role]: value })
    }
  }

  function updateColorMode(colorMode: ColorModeName) {
    controller.updateSettings({ ...settings, colorMode })
  }

  function updateContrast(contrast: number) {
    controller.updateSettings({ ...settings, contrast })
  }

  function updateInvert(invert: boolean) {
    controller.updateSettings({ ...settings, invert })
  }

  function updateMotion(key: MotionSetting, value: number) {
    controller.updateSettings({ ...settings, [key]: value })
  }

  function currentGates(): StudioGates {
    const current = controller.getSnapshot()
    return studioGates({
      hasSource: current.metadata !== null,
      busy: isBusyStatus(current.status),
      updating: current.artworkUpdating,
      draftBlocked: latest.current.draftBlocked,
    })
  }

  function startExport() {
    if (!currentGates().export) return
    setRunFormat(exportFormat)
    controller
      .startExport(exportFormat, exportFormat === 'gif' ? {} : { frame })
      .catch(() => undefined)
      .finally(() => setExportSettled((count) => count + 1))
  }

  /** Opens the picker and returns focus to the control that opened it once the dialog settles. */
  function openImage() {
    const origin = activeHtmlElement()
    void flow.openPicker().finally(() => {
      focusReachable(origin, openRef.current)
    })
  }

  function resetStudio() {
    flow.reset()
    focusReachable(openRef.current, headingRef.current)
  }

  const handlers: StudioHandlers = {
    open: openImage,
    export: startExport,
    original: () => flow.selectView('original'),
    artwork: () => {
      autoRender.clear()
      flow.selectView('artwork', frame)
    },
    split: () => {
      autoRender.clear()
      flow.selectView('split', frame)
    },
    render: () => {
      autoRender.clear()
      flow.renderArtwork(frame)
    },
    cancel: () => {
      autoRender.suppress()
      flow.cancel()
    },
  }
  const latest = useRef({ draftBlocked, handlers })
  useEffect(() => {
    latest.current = { draftBlocked, handlers }
  })

  /**
   * Gates are read from the controller at the moment of the action, not from the last render, so a
   * shortcut pressed before React commits the new busy state cannot start a second export.
   */
  function runAction(action: StudioAction): boolean {
    return runStudioAction(action, currentGates(), latest.current.handlers)
  }

  const menuState = menuStateOf(gates)
  useEffect(() => {
    if (menu === null) return undefined
    return syncMenuState(menu, menuState)
  }, [
    menu,
    menuState.export,
    menuState.render,
    menuState.original,
    menuState.artwork,
    menuState.split,
    menuState.cancel,
  ])

  useEffect(() => {
    if (menu === null) return undefined
    let active = true
    const stops: Array<() => void> = []
    const onAction = (action: MenuAction) => {
      if (!active) return
      const ran = runAction(action)
      const focusOnBody =
        document.activeElement === null || document.activeElement === document.body
      if ((!ran || action !== 'export') && focusOnBody) headingRef.current?.focus()
    }
    menu
      .listen(onAction)
      .then((stop) => {
        if (active) stops.push(stop)
        else stop()
      })
      .catch(() => undefined)
    return () => {
      active = false
      for (const stop of stops) stop()
    }
  }, [menu, controller])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return
      const action = shortcutAction(event)
      if (action === null) return
      if (action === 'cancel') autoRender.suppress()
      if (runAction(action)) event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [controller])

  const wasBusy = useRef(isBusy)
  const busyOrigin = useRef<HTMLElement | null>(null)
  const busyWasExport = useRef(false)
  const renderRef = useRef<HTMLButtonElement>(null)
  const renderRequested = useRef(false)
  const busyFromRender = useRef(false)
  useEffect(() => {
    const previous = wasBusy.current
    wasBusy.current = isBusy
    if (!previous && isBusy) {
      busyOrigin.current = activeHtmlElement()
      busyWasExport.current = snapshot.status === 'exporting'
      busyFromRender.current = renderRequested.current
      renderRequested.current = false
    }
    if (!previous || isBusy) return
    /* The toolbar render button unmounts while busy; aim at the one offered now, if any. */
    const origin = busyFromRender.current ? renderRef.current : busyOrigin.current
    busyOrigin.current = null
    busyFromRender.current = false
    if (busyWasExport.current || !isFocusLost(document.activeElement)) return
    focusReachable(origin, headingRef.current)
  }, [isBusy, snapshot.status])

  function renderFromToolbar(): void {
    renderRequested.current = true
    if (!runAction('render')) renderRequested.current = false
  }

  const draftBlockedText = draftBlocker === null ? undefined : DRAFT_BLOCK_ARTWORK[draftBlocker]
  const viewLabels = studioCopy.canvas.views
  const viewOptions: readonly SegmentedOption<ViewMode>[] = [
    { value: 'original', label: viewLabels.original, disabled: !gates.original },
    {
      value: 'artwork',
      label: viewLabels.artwork,
      disabled: !gates.artwork,
      description: draftBlockedText,
    },
    {
      value: 'split',
      label: viewLabels.split,
      disabled: !gates.split,
      description: draftBlockedText,
    },
  ]
  const statusBusyLabel =
    isBusy && snapshot.status !== 'exporting' && !startupLoading ? busyLabel : null
  const artworkShown = viewReady && !isOriginal
  const refreshing = artworkShown && artworkRefreshing
  const emptyShown = !viewReady && !startupShown
  const artworkStale =
    snapshot.preview === null || snapshot.previewRevision !== snapshot.settingsRevision
  /* Offered only when nothing will bring the artwork up to date by itself: after a cancelled or failed render. */
  const renderOffered =
    hasSource &&
    artworkStale &&
    !autoRender.pending &&
    !snapshot.artworkUpdating &&
    !isBusy &&
    !startupShown &&
    !emptyShown
  const artworkOutOfDate = renderOffered && snapshot.status !== 'error'
  const chipLabel = startupLoading
    ? studioStatusLabel('processing')
    : !isBusy && artworkRefreshing
      ? studioCopy.status.updating
      : artworkOutOfDate
        ? studioCopy.status.stale
        : studioStatusLabel(snapshot.status)
  const statusState: StatusChipState =
    isBusy || artworkRefreshing || startupLoading
      ? 'busy'
      : snapshot.status === 'error'
        ? 'attention'
        : artworkOutOfDate
          ? 'stale'
          : hasSource
            ? 'ready'
            : 'idle'
  const notices = draftBlocker !== null || statusBusyLabel !== null || errorMessage !== null

  return (
    <div
      className={`app-shell ${flow.dragActive ? 'is-dragging' : ''}`}
      onDragEnter={flow.onDragEnter}
      onDragOver={flow.onDragOver}
      onDragLeave={flow.onDragLeave}
      onDrop={flow.onDrop}
    >
      <a className="skip-link" href="#main-content">
        {studioCopy.skipLink}
      </a>
      <input
        ref={flow.inputRef}
        className="visually-hidden"
        type="file"
        name="image"
        accept={IMPORT_ACCEPT}
        tabIndex={-1}
        aria-label={studioCopy.canvas.fileInput}
        aria-describedby={hintId}
        onChange={flow.onInputChange}
      />
      <p className="visually-hidden" id={hintId}>
        {studioCopy.canvas.fileHint}
      </p>
      <AppHeader
        openRef={openRef}
        resetEnabled={resetEnabled}
        compareHref={compareHref}
        themeChoice={themeChoice}
        onOpen={openImage}
        onLoadDemo={flow.loadDemo}
        onReset={resetStudio}
        onThemeChange={chooseTheme}
      />

      <main className="workspace" id="main-content">
        <section className="canvas-column" aria-labelledby={CANVAS_HEADING_ID}>
          <CanvasToolbar
            headingRef={headingRef}
            heading={snapshot.metadata?.name ?? studioCopy.canvas.emptyHeading}
            headingTitle={snapshot.metadata?.name}
            statusLabel={chipLabel}
            statusState={statusState}
            announcement={announcement}
            viewOptions={viewOptions}
            view={view}
            onViewChange={(next) => runAction(next)}
            renderOffered={renderOffered}
            renderEnabled={gates.render}
            renderRef={renderRef}
            onRender={renderFromToolbar}
          />
          {notices && (
            <div className="canvas-notices">
              {draftBlocker !== null && (
                <p className="field-note">{DRAFT_BLOCK_ARTWORK[draftBlocker]}</p>
              )}
              <StudioStatus
                busyLabel={statusBusyLabel}
                onCancel={() => runAction('cancel')}
                errorMessage={errorMessage}
                guidance={IMPORT_GUIDANCE}
                onChooseAnother={openImage}
              />
            </div>
          )}
          <div
            className={`artifact-frame ${viewReady || startupShown ? 'has-fixture' : ''} ${startupShown ? 'has-startup' : ''} ${refreshing ? 'is-refreshing' : ''}`}
            aria-busy={refreshing || startupLoading || undefined}
          >
            {snapshot.metadata !== null && (
              <div className="canvas-slot" hidden={!viewReady}>
                <ComparisonCanvas
                  view={view}
                  source={{ width: snapshot.metadata.width, height: snapshot.metadata.height }}
                  sourceToken={snapshot.metadata}
                  original={snapshot.original}
                  artwork={snapshot.preview}
                  originalAlt={studioCopy.canvas.originalAlt}
                  artworkAlt={studioCopy.canvas.artworkAlt}
                  visible={viewReady}
                  playback={playback}
                  initialSplit={initialSplit}
                />
              </div>
            )}
            {startup !== null && startupShown && (
              <StartupPreview source={startup} leaving={startupPhase === 'leaving'} />
            )}
            {emptyShown && (
              <EmptyCanvas
                hasSource={hasSource}
                isBusy={isBusy}
                isOriginal={isOriginal}
                viewName={viewName}
                renderEnabled={gates.render}
                onOpen={openImage}
                onLoadDemo={flow.loadDemo}
                onShowOriginal={() => flow.selectView('original')}
                rendering={artworkRefreshing}
                onRender={() => runAction('render')}
              />
            )}
            <div className="canvas-status" role="status" aria-live="polite">
              {refreshing && !startupLoading && (
                <span className="updating-badge">{studioCopy.canvas.updating}</span>
              )}
            </div>
          </div>
        </section>

        <aside className="inspector" aria-label={studioCopy.inspector.label}>
          <div className="inspector-scroll">
            <RenderingSection
              settings={settings}
              rampDraft={rampDraft}
              foregroundDraft={foregroundDraft}
              backgroundDraft={backgroundDraft}
              animated={animated}
              compareHref={compareHref}
              onSizeChange={updateSetting}
              onModeChange={updateMode}
              onRampDraftChange={updateRampDraft}
              onColourChange={updateColour}
              onColourDraftChange={updateColourDraft}
              onColorModeChange={updateColorMode}
              onContrastChange={updateContrast}
              onInvertChange={updateInvert}
              onMotionChange={updateMotion}
            />
            <MetadataSection
              metadata={snapshot.metadata}
              original={snapshot.original}
              preview={snapshot.preview}
            />
          </div>
          <div className="inspector-dock">
            <ExportPanel
              phase={exportPhase}
              canExport={canExport}
              disabledReason={exportBlock}
              progress={snapshot.export.progress}
              byteLength={snapshot.export.byteLength}
              error={snapshot.export.error}
              download={download}
              savedName={savedExport?.name ?? null}
              format={exportFormat}
              formats={exportFormatChoices(animated)}
              onFormatChange={setExportFormat}
              shownFormat={runFormat}
              onExport={startExport}
              onCancel={() => runAction('cancel')}
              focusRequest={exportSettled}
            />
          </div>
        </aside>
      </main>

      {flow.dragActive && (
        <div className="drop-overlay">
          <p className="drop-message">{studioCopy.canvas.release}</p>
        </div>
      )}
    </div>
  )
}
