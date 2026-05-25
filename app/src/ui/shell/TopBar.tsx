import { useEffect, useRef } from 'react';
import { parseWsw } from '@/io/wsw-parser';
import { parseWsx } from '@/io/wsx-parser';
import { writeWsx } from '@/io/wsx-writer';
import { writeOut } from '@/io/out-writer';
import { writeCanonical } from '@/io/wsw-writer';
import { useProjectStore } from '@/state/project-store';
import { solve } from '@/engine/solver';

export function TopBar() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const project = useProjectStore((s) => s.project);
  const setProject = useProjectStore((s) => s.setProject);
  const setSolveResult = useProjectStore((s) => s.setSolveResult);
  const solveResult = useProjectStore((s) => s.solveResult);
  const sourceName = useProjectStore((s) => s.sourceName);
  const newProject = useProjectStore((s) => s.newProject);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const historyDepth = useProjectStore((s) => s.history.length);
  const futureDepth = useProjectStore((s) => s.future.length);
  const selectedElementId = useProjectStore((s) => s.selectedElementId);
  const deleteElement = useProjectStore((s) => s.deleteElement);
  const duplicateElement = useProjectStore((s) => s.duplicateElement);

  // Keyboard shortcuts:
  //   Ctrl/Cmd+Z      → undo
  //   Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y → redo
  //   Ctrl/Cmd+D      → duplicate the selected element
  //   Delete / Backspace → delete the selected element
  //
  // All shortcuts skip when the user is typing in a form field so editing
  // inputs isn't hijacked (e.g. Backspace in a Manning's-n input).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      const isMeta = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (isMeta && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if (isMeta && ((key === 'z' && e.shiftKey) || key === 'y')) {
        e.preventDefault();
        redo();
        return;
      }
      if (isMeta && key === 'd') {
        if (selectedElementId) {
          e.preventDefault();
          duplicateElement(selectedElementId);
        }
        return;
      }
      if (!isMeta && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (selectedElementId) {
          e.preventDefault();
          deleteElement(selectedElementId);
        }
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, selectedElementId, deleteElement, duplicateElement]);

  const onNew = () => {
    if (project.elements.length > 0 || project.sections.length > 0) {
      if (!confirm('Discard the current network and start a blank project?')) return;
    }
    newProject();
  };

  // Default base filename: source name (extension stripped) if loaded from
  // a file, else the first title-line sluggified, else 'network'.
  const baseFilename = () =>
    sourceName?.replace(/\.(wsw|wsx)$/i, '') ||
    project.title[0]?.trim().replace(/[^a-z0-9_-]+/gi, '_') ||
    'network';

  const downloadText = (text: string, filename: string) => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const onSave = () => downloadText(writeCanonical(project), `${baseFilename()}.wsw`);
  const onSaveWsx = () => downloadText(writeWsx(project), `${baseFilename()}.wsx`);
  const onSaveOut = () => {
    const result = solveResult ?? solve(project);
    downloadText(writeOut(project, result), `${baseFilename()}.out`);
  };

  const onRun = () => {
    try {
      const result = solve(project);
      setSolveResult(result);
    } catch (err) {
      // Surface the failure into the result panel via a synthetic diagnostic.
      setSolveResult({
        profiles: [],
        diagnostics: [
          {
            level: 'error',
            message: `Solver crashed: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      });
    }
  };

  const onPickFile = () => {
    fileInputRef.current?.click();
  };

  const onFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      // Route by extension: Innovyze/XP WSPG `.wsx` uses the INI-section
      // format; everything else is parsed as a canonical WSPG `.wsw`.
      if (/\.wsx$/i.test(file.name)) {
        const { project, errors } = parseWsx(text);
        setProject(project, {
          sourceName: file.name,
          diagnostics: errors.map((er) => ({
            severity: er.severity === 'info' ? 'warning' : er.severity,
            code: er.code,
            message: er.message,
          })),
        });
      } else {
        const { project, errors } = parseWsw(text);
        setProject(project, { sourceName: file.name, diagnostics: errors });
      }
    } catch (err) {
      setProject(useProjectStore.getState().project, {
        sourceName: file.name,
        diagnostics: [
          {
            severity: 'error',
            code: 'READ_FAILED',
            message: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      });
    } finally {
      // Reset so picking the same file again re-triggers onChange.
      e.target.value = '';
    }
  };

  return (
    <div className="h-full flex items-center justify-between px-3 text-sm">
      <div className="flex items-center gap-3">
        <span className="font-semibold tracking-tight">WSPGX</span>
        <span className="text-surface-700">Water Surface Pressure Gradient</span>
        {sourceName && (
          <span className="text-xs text-surface-700" title={sourceName}>
            · {sourceName}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 text-surface-700">
        <input
          ref={fileInputRef}
          type="file"
          accept=".wsw,.wsx,text/plain"
          className="hidden"
          onChange={onFileChosen}
        />
        <button
          type="button"
          className="px-2 py-1 rounded hover:bg-surface-100"
          onClick={onNew}
          title="Start a fresh, empty project"
        >
          New
        </button>
        <button
          type="button"
          className="px-2 py-1 rounded hover:bg-surface-100"
          onClick={onPickFile}
        >
          Open .wsw / .wsx…
        </button>
        <span className="mx-1 text-surface-300">·</span>
        <button
          type="button"
          className="px-2 py-1 rounded hover:bg-surface-100 disabled:opacity-30 disabled:cursor-not-allowed"
          onClick={undo}
          disabled={historyDepth === 0}
          title={`Undo (Ctrl+Z) — ${historyDepth} step${historyDepth === 1 ? '' : 's'} available`}
        >
          ↶ Undo
          {historyDepth > 0 && (
            <span className="ml-1 text-[10px] text-surface-500">{historyDepth}</span>
          )}
        </button>
        <button
          type="button"
          className="px-2 py-1 rounded hover:bg-surface-100 disabled:opacity-30 disabled:cursor-not-allowed"
          onClick={redo}
          disabled={futureDepth === 0}
          title={`Redo (Ctrl+Shift+Z) — ${futureDepth} step${futureDepth === 1 ? '' : 's'} available`}
        >
          ↷ Redo
          {futureDepth > 0 && (
            <span className="ml-1 text-[10px] text-surface-500">{futureDepth}</span>
          )}
        </button>
        <span className="mx-1 text-surface-300">·</span>
        <button
          type="button"
          className="px-2 py-1 rounded hover:bg-surface-100"
          onClick={onSave}
          title="Save the current network as a WSPG .wsw file"
          disabled={project.elements.length === 0 && project.sections.length === 0}
        >
          Save .wsw
        </button>
        <button
          type="button"
          className="px-2 py-1 rounded hover:bg-surface-100"
          onClick={onSaveWsx}
          title="Export the current network as an Innovyze / XP WSPG .wsx file"
          disabled={project.elements.length === 0 && project.sections.length === 0}
        >
          Save .wsx
        </button>
        <button
          type="button"
          className="px-2 py-1 rounded hover:bg-surface-100"
          onClick={onSaveOut}
          title="Export a WSPG-style .OUT results report (runs the solver if needed)"
          disabled={project.elements.length === 0}
        >
          Save .out
        </button>
        <button
          type="button"
          className="px-3 py-1 rounded bg-accent-600 text-white hover:bg-accent-700"
          onClick={onRun}
          title="Run the WSPG solver on the current project"
        >
          Run
        </button>
      </div>
    </div>
  );
}
