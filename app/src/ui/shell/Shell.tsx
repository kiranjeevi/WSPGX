import { TopBar } from './TopBar';
import { LeftPanel } from './LeftPanel';
import { CanvasArea } from './CanvasArea';
import { RightPanel } from './RightPanel';
import { BottomPanel } from './BottomPanel';

/**
 * Root shell layout for WSPGX.
 *
 * Plain CSS grid — intentionally no tabs, no component-library layout primitives.
 * The prior React attempt tangled with Radix Tabs' internal CSS and never filled
 * the viewport. Keeping this dumb-and-obvious fixes that and stays debuggable.
 *
 *   Row 1: top bar (fixed height)
 *   Row 2: left panel | main canvas | right panel (fills)
 *   Row 3: bottom results/diagnostics panel (resizable later)
 */
export function Shell() {
  return (
    <div
      className="h-full w-full grid bg-surface-50 text-surface-900"
      style={{
        gridTemplateRows: '40px 1fr 200px',
        gridTemplateColumns: '260px 1fr 320px',
      }}
    >
      <div className="col-span-3 border-b border-surface-200 bg-surface-0">
        <TopBar />
      </div>

      <aside className="row-start-2 col-start-1 border-r border-surface-200 bg-surface-0 overflow-auto">
        <LeftPanel />
      </aside>

      <main className="row-start-2 col-start-2 overflow-hidden">
        <CanvasArea />
      </main>

      <aside className="row-start-2 col-start-3 border-l border-surface-200 bg-surface-0 overflow-auto">
        <RightPanel />
      </aside>

      <section className="row-start-3 col-span-3 border-t border-surface-200 bg-surface-0 overflow-auto">
        <BottomPanel />
      </section>
    </div>
  );
}
