import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  FolderUp,
  FileDown,
  Glasses,
  Layers,
  Loader2,
  Monitor,
  ScanEye,
  Square,
  Trash2,
} from 'lucide-react';
import {
  SanctuaryViewport,
  SanctuaryViewportHandle,
} from './components/SanctuaryViewport';
import {
  deleteStoredModel,
  importModelFiles,
  importVrmBodyClothingPair,
  isModelPreloaded,
  listStoredModels,
  mergeStoredModels,
  updateUnityPackageSelection,
} from './engine/modelStorage';
import { downloadDiagnosticsBundle, logDiagnostic } from './engine/diagnostics';
import { getBuildIdentitySnapshot } from './engine/buildIdentity';
import {
  ImportedModelSummary,
  INITIAL_ROOM_STATE,
  RoomState,
  XrSupportStatus,
  UnityPackageSelection,
} from './types/sanctuary';

export default function App() {
  const [library, setLibrary] = useState<ImportedModelSummary[]>([]);
  const [selectedForMerge, setSelectedForMerge] = useState<string[]>([]);
  const [room, setRoom] = useState<RoomState>(INITIAL_ROOM_STATE);
  const [useMixedReality, setUseMixedReality] = useState(false);

  const [startLoading, setStartLoading] = useState(false);
  const [awaitingGesture, setAwaitingGesture] = useState(false);
  const [startProgress, setStartProgress] = useState(0);
  const [startMessage, setStartMessage] = useState('Preparing VR Sanctuary...');

  const [importing, setImporting] = useState(false);
  const [showPairImport, setShowPairImport] = useState(false);
  const [pairBodyFile, setPairBodyFile] = useState<File | null>(null);
  const [pairClothingFile, setPairClothingFile] = useState<File | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [statusProgress, setStatusProgress] = useState<number>(0);

  const [readyIds, setReadyIds] = useState<Record<string, boolean>>({});
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [xrStatus, setXrStatus] = useState<XrSupportStatus>({
    vrSupported: false,
    arSupported: false,
    checked: false,
    activeMode: 'none',
  });

  const viewportRef = useRef<SanctuaryViewportHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const startCancelRef = useRef(false);

  const refreshLibrary = useCallback(async () => {
    const list = await listStoredModels();
    logDiagnostic('info', 'library', 'Avatar library refreshed', { modelCount: list.length });
    setLibrary(list);
    setReadyIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const item of list) {
        if (prev[item.id] || isModelPreloaded(item.id)) {
          next[item.id] = true;
        }
      }
      return next;
    });
    return list;
  }, []);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  const handleFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setImporting(true);
    setErrorNotice(null);
    setStatusNotice('Unpacking files...');
    setStatusProgress(6);
    logDiagnostic('info', 'import', 'Model import started', {
      files: Array.from(files).map((file) => ({ name: file.name, size: file.size, type: file.type })),
    });
    try {
      const added = await importModelFiles(files, (msg, pct) => {
        setStatusNotice(msg);
        if (pct !== undefined) {
          setStatusProgress(Math.min(98, Math.round(pct)));
        }
      });
      logDiagnostic('info', 'import', 'Model import completed', {
        importedCount: added.length,
        importedModels: added.map((item) => ({ id: item.id, name: item.name, format: item.format })),
      });
      if (added.length === 0) {
        setErrorNotice(
          'No VRM, GLB, or FBX character models were found inside that file.'
        );
      } else {
        setStatusProgress(100);
        await refreshLibrary();
      }
    } catch (error) {
      logDiagnostic('error', 'import', 'Model import failed', { error });
      setErrorNotice(
        'Could not read that file. Supported formats: .vrm, .unitypackage, .glb, .gltf, .fbx.'
      );
    } finally {
      setImporting(false);
      setStatusNotice(null);
      setStatusProgress(0);
      e.target.value = '';
    }
  };

  const handleImportVrmPair = async () => {
    if (!pairBodyFile || !pairClothingFile) return;
    setImporting(true);
    setErrorNotice(null);
    setStatusNotice('Preparing paired VRM avatar...');
    setStatusProgress(8);
    try {
      const record = await importVrmBodyClothingPair(pairBodyFile, pairClothingFile, (message, percent) => {
        setStatusNotice(message);
        if (percent !== undefined) setStatusProgress(Math.min(98, Math.round(percent)));
      });
      logDiagnostic('info', 'import', 'Paired VRM import completed', {
        modelId: record.id,
        bodyModel: pairBodyFile.name,
        clothingModel: pairClothingFile.name,
      });
      setStatusProgress(100);
      setShowPairImport(false);
      setPairBodyFile(null);
      setPairClothingFile(null);
      await refreshLibrary();
    } catch (error) {
      logDiagnostic('error', 'import', 'Paired VRM import failed', { error });
      setErrorNotice(error instanceof Error ? error.message : 'Could not import the paired VRM files.');
    } finally {
      setImporting(false);
      setStatusNotice(null);
      setStatusProgress(0);
    }
  };

  const handleDeleteModel = async (id: string) => {
    logDiagnostic('info', 'library', 'Stored model deleted', { modelId: id });
    await deleteStoredModel(id);
    setSelectedForMerge((prev) => prev.filter((x) => x !== id));
    setReadyIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    await refreshLibrary();
  };

  const handlePackageSelectionChange = async (modelId: string, value: string) => {
    const selection: UnityPackageSelection =
      value === 'combined'
        ? { mode: 'combined' }
        : { mode: 'single', assetName: value.replace(/^single:/, '') };

    setImporting(true);
    setErrorNotice(null);
    setStatusNotice('Updating UnityPackage model selection...');
    setStatusProgress(55);
    try {
      await updateUnityPackageSelection(modelId, selection);
      setReadyIds((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
      await refreshLibrary();
      logDiagnostic('info', 'unitypackage', 'Avatar library package selection changed', {
        modelId,
        selection,
      });
      setStatusProgress(100);
    } catch (error) {
      logDiagnostic('error', 'unitypackage', 'Could not update package model selection', {
        modelId,
        value,
        error,
      });
      setErrorNotice('Could not change the UnityPackage model selection.');
    } finally {
      setImporting(false);
      setStatusNotice(null);
      setStatusProgress(0);
    }
  };

  const toggleMergeSelect = (id: string) => {
    setSelectedForMerge((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleMergeSelected = async () => {
    if (selectedForMerge.length < 2) return;
    setImporting(true);
    setErrorNotice(null);
    setStatusNotice('Merging models...');
    setStatusProgress(45);
    logDiagnostic('info', 'merge', 'Manual model merge started', { modelIds: selectedForMerge });
    try {
      const merged = await mergeStoredModels(selectedForMerge);
      logDiagnostic('info', 'merge', 'Manual model merge completed', {
        mergedModelId: merged?.id,
        mergedName: merged?.name,
        mergedPartCount: 1 + (merged?.extraModels?.length ?? 0),
      });
      setSelectedForMerge([]);
      setStatusProgress(100);
      await refreshLibrary();
    } catch (error) {
      logDiagnostic('error', 'merge', 'Manual model merge failed', { modelIds: selectedForMerge, error });
      setErrorNotice('Could not merge the selected models.');
    } finally {
      setImporting(false);
      setStatusNotice(null);
      setStatusProgress(0);
    }
  };

  const handleStartVr = async () => {
    if (startLoading || importing) return;
    setErrorNotice(null);
    startCancelRef.current = false;
    const mode = useMixedReality ? 'ar' : 'vr';
    logDiagnostic('info', 'xr', 'VR session preparation requested', { mode, modelIds: library.map((item) => item.id) });

    setAwaitingGesture(false);
    setStartLoading(true);
    setStartProgress(6);
    setStartMessage(
      useMixedReality
        ? 'Preparing Mixed Reality sanctuary...'
        : 'Preparing VR Room sanctuary...'
    );

    // Let React render the loading screen before compiling environment & models
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    if (startCancelRef.current) {
      setStartLoading(false);
      return;
    }

    const ok = await viewportRef.current?.prepareForStart(
      mode,
      library.map((m) => m.id),
      (msg, pct) => {
        if (startCancelRef.current) return;
        setStartMessage(msg);
        if (pct !== undefined) setStartProgress(pct);
      },
      (id) => {
        setReadyIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
      },
      () => startCancelRef.current
    );

    if (!ok || startCancelRef.current) {
      setStartLoading(false);
      return;
    }

    setStartProgress(100);
    setStartMessage(
      useMixedReality ? 'Entering Mixed Reality...' : 'Entering VR...'
    );

    const res = await viewportRef.current?.startVrSession(mode);
    logDiagnostic(res === 'failed' ? 'error' : 'info', 'xr', 'VR session start result', { mode, result: res });
    if (res === 'started') {
      setStartLoading(false);
      setAwaitingGesture(false);
    } else if (res === 'needs_gesture') {
      setAwaitingGesture(true);
      setStartMessage('All avatars & room are loaded and ready.');
    } else if (
      res === 'unsupported' &&
      !xrStatus.vrSupported &&
      !xrStatus.arSupported
    ) {
      setErrorNotice(null);
      await viewportRef.current?.startVrSession('desktop_sim');
      setStartLoading(false);
      setAwaitingGesture(false);
    } else {
      setStartLoading(false);
      setAwaitingGesture(false);
    }
  };

  const handleStartPreview = async () => {
    if (startLoading || importing) return;
    logDiagnostic('info', 'xr', 'Desktop preview requested', { modelIds: library.map((item) => item.id) });
    setErrorNotice(null);
    startCancelRef.current = false;

    setAwaitingGesture(false);
    setStartLoading(true);
    setStartProgress(6);
    setStartMessage('Preparing 3D Preview Sanctuary...');

    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    if (startCancelRef.current) {
      setStartLoading(false);
      return;
    }

    const ok = await viewportRef.current?.prepareForStart(
      'desktop_sim',
      library.map((m) => m.id),
      (msg, pct) => {
        if (startCancelRef.current) return;
        setStartMessage(msg);
        if (pct !== undefined) setStartProgress(pct);
      },
      (id) => {
        setReadyIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
      },
      () => startCancelRef.current
    );

    if (!ok || startCancelRef.current) {
      setStartLoading(false);
      return;
    }

    setStartProgress(100);
    setStartMessage('Opening 3D Preview...');
    await viewportRef.current?.startVrSession('desktop_sim');
    setStartLoading(false);
    setAwaitingGesture(false);
  };

  const handleEnterReadySession = async () => {
    const mode = useMixedReality ? 'ar' : 'vr';
    setErrorNotice(null);
    const res = await viewportRef.current?.startVrSession(mode);
    if (res === 'started' || res === 'unsupported' || res === 'failed') {
      setStartLoading(false);
      setAwaitingGesture(false);
    }
  };

  const handleExportDiagnostics = async () => {
    try {
      const summary = await downloadDiagnosticsBundle();
      setStatusNotice(
        `Exported ${summary.eventCount} diagnostic events from ${summary.sessionCount} session(s).`
      );
      setStatusProgress(100);
      logDiagnostic('info', 'diagnostics', 'Diagnostic bundle exported', summary);
      window.setTimeout(() => {
        setStatusNotice(null);
        setStatusProgress(0);
      }, 4500);
    } catch (error) {
      logDiagnostic('error', 'diagnostics', 'Diagnostic export failed', { error });
      setErrorNotice('Could not export diagnostics. Check browser storage permissions.');
    }
  };

  const handleCancelStart = () => {
    startCancelRef.current = true;
    setStartLoading(false);
    setAwaitingGesture(false);
  };

  const inSession = xrStatus.activeMode !== 'none';
  const [buildIdentity, setBuildIdentity] = useState(() => getBuildIdentitySnapshot());

  useEffect(() => {
    const refresh = () => setBuildIdentity(getBuildIdentitySnapshot());
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0e1017]">
      <div
        className="pointer-events-none fixed bottom-3 left-3 z-50 max-w-[min(92vw,34rem)] rounded-md border border-white/15 bg-[#0d1019]/88 px-2.5 py-1.5 font-mono text-[10px] leading-4 text-slate-200 shadow-lg"
        data-testid="build-identity-badge"
      >
        <div>build {buildIdentity.commit}</div>
        <div className="text-slate-400">
          {buildIdentity.subsystems.length > 0
            ? buildIdentity.subsystems.join(' · ')
            : 'booting'}
        </div>
      </div>
      <SanctuaryViewport
        ref={viewportRef}
        library={library}
        room={room}
        onRoomChange={setRoom}
        onTriggerImport={() => fileInputRef.current?.click()}
        onXrStatusChange={(status) => {
          setXrStatus(status);
          logDiagnostic('info', 'xr', 'WebXR support status changed', status);
        }}
        onErrorNotice={(message) => {
          setErrorNotice(message);
          if (message) logDiagnostic('error', 'viewport', 'Viewport reported an error', { message });
        }}
      />

      {showPairImport && !inSession && !startLoading && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-5 backdrop-blur-sm">
          <div className="w-full max-w-lg space-y-5 rounded-2xl border border-white/10 bg-[#111522] p-6 text-white shadow-2xl">
            <div>
              <h2 className="text-lg font-bold">Import combined avatar</h2>
              <p className="mt-1 text-sm text-slate-400">Choose the complete body VRM first, then the clothed character VRM. Sanctuary will preserve the clothed character's rig, face, expressions and hair, then attach the complete body geometry to that rig.</p>
            </div>
            <label className="block space-y-2 text-sm">
              <span className="font-semibold text-sky-200">Body model (VandaBO)</span>
              <input type="file" accept=".vrm" onChange={(event) => setPairBodyFile(event.target.files?.[0] ?? null)} className="block w-full text-sm text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-500/15 file:px-3 file:py-2 file:text-sky-200" />
              {pairBodyFile && <span className="block text-xs text-emerald-300">{pairBodyFile.name}</span>}
            </label>
            <label className="block space-y-2 text-sm">
              <span className="font-semibold text-sky-200">Clothed character (VandaCO)</span>
              <input type="file" accept=".vrm" onChange={(event) => setPairClothingFile(event.target.files?.[0] ?? null)} className="block w-full text-sm text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-500/15 file:px-3 file:py-2 file:text-sky-200" />
              {pairClothingFile && <span className="block text-xs text-emerald-300">{pairClothingFile.name}</span>}
            </label>
            <p className="text-xs leading-relaxed text-amber-200/80">Both files must be VRM exports. This first version assumes compatible humanoid proportions and bone naming; it will not silently alter either original file.</p>
            <div className="flex justify-end gap-3 pt-1">
              <button type="button" onClick={() => setShowPairImport(false)} className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-white/5">Cancel</button>
              <button type="button" disabled={!pairBodyFile || !pairClothingFile || importing} onClick={() => void handleImportVrmPair()} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40">Import and combine</button>
            </div>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".vrm,.unitypackage,.glb,.gltf,.fbx,.png,.jpg,.jpeg,.tga,.psd"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
      />

      {startLoading && !inSession && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#090b12] p-6">
          <div className="w-full max-w-md rounded-2xl bg-[#111522] border border-white/12 p-8 shadow-2xl space-y-6 text-center">
            <div className="space-y-2">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-rose-600/20 border border-rose-500/40 flex items-center justify-center text-rose-400">
                {awaitingGesture ? (
                  useMixedReality ? (
                    <ScanEye className="w-6 h-6" />
                  ) : (
                    <Glasses className="w-6 h-6" />
                  )
                ) : (
                  <Loader2 className="w-6 h-6 animate-spin" />
                )}
              </div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-white">
                {awaitingGesture ? 'Ready to Enter' : 'Loading Sanctuary'}
              </h1>
              <p className="text-xs text-slate-400">
                {awaitingGesture
                  ? 'Tap below to launch your headset session immediately'
                  : 'Preparing 3D environment, shaders, and saved VR avatars'}
              </p>
            </div>

            <div className="space-y-2.5 text-left">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium truncate pr-3">
                  {startMessage}
                </span>
                <span className="font-mono text-sky-400 font-semibold shrink-0">
                  {startProgress}%
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-rose-500 to-sky-400 transition-all duration-200"
                  style={{ width: `${Math.max(4, Math.min(100, startProgress))}%` }}
                />
              </div>
            </div>

            {awaitingGesture ? (
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleEnterReadySession()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-6 py-3.5 text-sm font-semibold text-white transition-colors cursor-pointer"
                >
                  {useMixedReality ? (
                    <ScanEye className="w-4 h-4" />
                  ) : (
                    <Glasses className="w-4 h-4" />
                  )}
                  <span>
                    {useMixedReality ? 'Enter Mixed Reality' : 'Enter VR Room'}
                  </span>
                </button>
                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStartLoading(false);
                      setAwaitingGesture(false);
                      void viewportRef.current?.startVrSession('desktop_sim');
                    }}
                    className="text-slate-300 hover:text-white underline cursor-pointer"
                  >
                    Open VR Preview without headset
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelStart}
                    className="text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Back
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleCancelStart}
                className="text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {!startLoading && !inSession && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-[#090b12]/65 backdrop-blur-sm p-6">
          <div className="w-full max-w-md rounded-2xl bg-[#111522]/95 border border-white/12 p-7 shadow-2xl space-y-6 text-center">
            <div className="space-y-2">
              <h1 className="font-display text-3xl font-bold tracking-tight text-white">
                Roommate Sanctuary VR
              </h1>
              <p className="text-sm text-slate-400">
                Import your VRM or .unitypackage avatars here, then press Start
                to load and enter VR.
              </p>
            </div>

            <div className="space-y-3">
              <button
                type="button"
                disabled={importing || startLoading}
                onClick={() => void handleStartVr()}
                className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 px-6 py-4 text-base font-semibold text-white transition-colors cursor-pointer"
              >
                {useMixedReality ? (
                  <ScanEye className="w-5 h-5" />
                ) : (
                  <Glasses className="w-5 h-5" />
                )}
                <span>Start</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setUseMixedReality(false)}
                  className={`rounded-lg py-2 text-xs font-semibold border transition-colors cursor-pointer ${
                    !useMixedReality
                      ? 'bg-white text-slate-950 border-white'
                      : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                  }`}
                >
                  VR Room
                </button>
                <button
                  type="button"
                  onClick={() => setUseMixedReality(true)}
                  className={`rounded-lg py-2 text-xs font-semibold border transition-colors cursor-pointer ${
                    useMixedReality
                      ? 'bg-sky-500 text-slate-950 border-sky-400'
                      : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                  }`}
                >
                  Mixed Reality (MR)
                </button>
              </div>

              <button
                type="button"
                disabled={importing || startLoading}
                onClick={() => void handleStartPreview()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white/8 hover:bg-white/14 border border-white/12 disabled:opacity-60 px-4 py-2.5 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                <Monitor className="w-4 h-4 text-sky-400" />
                <span>Preview in Window (Desktop / Mouse)</span>
              </button>
            </div>

            <div className="border-t border-white/10 pt-5 space-y-3 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-300">
                  Avatar Library ({library.length})
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void handleExportDiagnostics()}
                    title="Download recent game-session diagnostics as JSON"
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>Logs</span>
                  </button>
                  {selectedForMerge.length >= 2 && (
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => void handleMergeSelected()}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Merge ({selectedForMerge.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <FolderUp className="w-3.5 h-3.5" />
                    <span>
                      {importing ? 'Importing...' : 'Import VRM / .unitypackage'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={importing || startLoading || inSession}
                    onClick={() => setShowPairImport(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600/90 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
                    title="Import and combine a body-only VRM with a clothed character VRM"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Import Combined Avatar</span>
                  </button>
                </div>
              </div>

              {statusNotice && (
                <div className="rounded-xl bg-sky-950/60 border border-sky-500/35 px-3.5 py-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-sky-100">
                    <span className="truncate font-medium">{statusNotice}</span>
                    <span className="font-mono text-sky-300 font-semibold shrink-0">
                      {statusProgress}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-sky-950">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-150"
                      style={{
                        width: `${Math.max(4, Math.min(100, statusProgress))}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {library.length > 0 && (
                <div className="max-h-40 overflow-y-auto thin-scroll space-y-1.5 pr-1">
                  {library.map((item) => {
                    const checked = selectedForMerge.includes(item.id);
                    const isReady = Boolean(readyIds[item.id]);
                    const importReport = item.unityPackageImportReport;
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-white/5 border border-white/8 px-3 py-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => toggleMergeSelect(item.id)}
                          className="text-slate-400 hover:text-white cursor-pointer shrink-0"
                          title="Select to merge multiple models into one"
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-sky-400" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <p className="font-medium text-slate-100 truncate">
                              {item.name}
                            </p>
                            {isReady && (
                              <span
                                title="Loaded & ready for instant VR spawn"
                                className="inline-flex shrink-0"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 truncate">
                            {item.format.toUpperCase()}
                            {item.mergedCount > 1
                              ? ` · ${item.mergedCount} package models`
                              : ''}
                            {isReady ? ' · Ready for VR' : ''}
                          </p>
                          {item.packageAssets && item.packageAssets.length > 1 && (
                            <select
                              value={
                                item.unityPackageSelection?.mode === 'single' &&
                                item.unityPackageSelection.assetName
                                  ? `single:${item.unityPackageSelection.assetName}`
                                  : 'combined'
                              }
                              disabled={importing || startLoading}
                              onChange={(event) =>
                                void handlePackageSelectionChange(item.id, event.target.value)
                              }
                              aria-label={`Choose model assets for ${item.name}`}
                              title="Choose which UnityPackage model assets are loaded"
                              className="w-full max-w-[260px] rounded-md border border-white/10 bg-[#131a29] px-2 py-1 text-[10px] text-slate-200 outline-none focus:border-sky-400 disabled:opacity-50"
                            >
                              <option value="combined">Combine all package models</option>
                              {item.packageAssets.map((assetName) => (
                                <option key={assetName} value={`single:${assetName}`}>
                                  Only: {assetName}
                                </option>
                              ))}
                            </select>
                          )}
                          {importReport && (
                            <details className="mt-1 text-[10px] text-slate-400">
                              <summary className="cursor-pointer select-none hover:text-slate-200">
                                Import audit · {importReport.warnings.length
                                  ? `${importReport.warnings.length} warning(s)`
                                  : 'no warnings'}
                              </summary>
                              <div className="mt-1 space-y-1 rounded-md bg-black/20 p-2">
                                <p>
                                  Archive: {importReport.archiveEntryCount} entries · {importReport.indexedAssetCount} indexed assets
                                </p>
                                <p>
                                  Models: {importReport.modelAssetCount} candidates · {importReport.selectedModelAssets.length} retained · {importReport.excludedDuplicateModels.length} duplicates removed
                                </p>
                                <p>
                                  Selection: {importReport.usedPrefabDependencyGraph
                                    ? 'active prefab references'
                                    : 'fallback scoring'}
                                  {importReport.avatarDescriptorFound ? ' · avatar descriptor found' : ' · no avatar descriptor'}
                                </p>
                                <p>
                                  Materials: {importReport.parsedMaterialCount} · Textures: {importReport.textureAssetsRetained}/{importReport.textureAssetsFound}
                                </p>
                                <p>
                                  Controls: {importReport.controls.total} total · {importReport.controls.vrcFury} VRCFury · {importReport.controls.modularAvatar} Modular Avatar · {importReport.controls.vrchatMenu} VRChat menu
                                </p>
                                {importReport.selectedModelAssets.map((asset) => (
                                  <p key={`${asset.role}:${asset.name}`} className="text-slate-300">
                                    {asset.role === 'primary' ? 'Primary' : 'Secondary'}: {asset.name} ({(asset.byteLength / 1024 / 1024).toFixed(2)} MB)
                                  </p>
                                ))}
                                {importReport.warnings.map((warning, index) => (
                                  <p key={index} className="text-amber-300">
                                    ⚠ {warning}
                                  </p>
                                ))}
                              </div>
                            </details>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteModel(item.id)}
                          className="p-1 text-slate-400 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                          aria-label={`Remove ${item.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {errorNotice && (
              <div className="rounded-xl bg-rose-950/60 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-100 space-y-2">
                <p>{errorNotice}</p>
                <button
                  type="button"
                  onClick={() => {
                    setErrorNotice(null);
                    void viewportRef.current?.startVrSession('desktop_sim');
                  }}
                  className="underline text-rose-200 hover:text-white font-semibold cursor-pointer"
                >
                  Open VR Preview without headset
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {xrStatus.activeMode === 'desktop_sim' && (
        <div className="fixed top-4 right-4 z-20 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void viewportRef.current?.exitSession()}
            className="rounded-lg bg-[#0d1019]/90 hover:bg-slate-800 border border-white/15 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            Exit Preview (M toggles left menu)
          </button>
        </div>
      )}
    </main>
  );
}
