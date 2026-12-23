import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type { RegimeBand, VerticalMarkerLine } from './lightweightAdapter';

const MONO_FONT = '10px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

class BackdropRenderer implements IPrimitivePaneRenderer {
  private bands: RegimeBand[];
  private vLines: VerticalMarkerLine[];
  private getTimeCoord: (time: Time) => number | null;
  private getBarSpacing: () => number;

  constructor(
    bands: RegimeBand[],
    vLines: VerticalMarkerLine[],
    getTimeCoord: (time: Time) => number | null,
    getBarSpacing: () => number,
  ) {
    this.bands = bands;
    this.vLines = vLines;
    this.getTimeCoord = getTimeCoord;
    this.getBarSpacing = getBarSpacing;
  }

  draw(target: CanvasRenderingTarget2D): void {
    if (this.bands.length === 0 && this.vLines.length === 0) return;

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const h = mediaSize.height;
      const w = mediaSize.width;
      const halfStep = Math.max(0.5, this.getBarSpacing() * 0.5);

      // 1. Background regime shading bands
      for (let i = 0; i < this.bands.length; i++) {
        const b = this.bands[i];
        const x1Raw = this.getTimeCoord(b.from);
        const x2Raw = this.getTimeCoord(b.to);
        if (x1Raw === null && x2Raw === null) continue;
        const x1 = x1Raw === null ? 0 : x1Raw - halfStep;
        const x2 = x2Raw === null ? w : x2Raw + halfStep;
        if (x2 < 0 || x1 > w) continue;
        const clampedX1 = Math.max(0, x1);
        const clampedX2 = Math.min(w, x2);
        const bw = clampedX2 - clampedX1;
        if (bw <= 0) continue;
        ctx.fillStyle = b.color;
        ctx.fillRect(clampedX1, 0, bw, h);
      }

      // 2. Vertical structural break / split lines
      if (this.vLines.length > 0) {
        ctx.save();
        ctx.font = MONO_FONT;
        ctx.textBaseline = 'top';
        for (let i = 0; i < this.vLines.length; i++) {
          const line = this.vLines[i];
          const x = this.getTimeCoord(line.time);
          if (x === null || x < -2 || x > w + 2) continue;
          ctx.beginPath();
          ctx.strokeStyle = line.color;
          ctx.lineWidth = 1;
          if (line.dashed !== false) {
            ctx.setLineDash([4, 3]);
          } else {
            ctx.setLineDash([]);
          }
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();

          if (line.label) {
            ctx.setLineDash([]);
            const padX = 4;
            const textW = ctx.measureText(line.label).width;
            const labelX = Math.min(Math.max(2, x + 3), w - textW - padX * 2 - 2);
            ctx.fillStyle = 'rgba(13, 15, 18, 0.82)';
            ctx.fillRect(labelX, 4, textW + padX * 2, 14);
            ctx.fillStyle = line.color;
            ctx.fillText(line.label, labelX + padX, 6);
          }
        }
        ctx.restore();
      }
    });
  }
}

class BackdropPaneView implements IPrimitivePaneView {
  private source: RegimeBandsPrimitive;

  constructor(source: RegimeBandsPrimitive) {
    this.source = source;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer {
    return new BackdropRenderer(
      this.source.bands,
      this.source.vLines,
      (t) => this.source.timeToCoord(t),
      () => this.source.barSpacing(),
    );
  }
}

/**
 * lightweight-charts v5 Series Primitive rendering K-state volatility regime bands
 * and optional vertical break/split markers directly onto the bottom canvas layer at 60fps.
 */
export class RegimeBandsPrimitive implements ISeriesPrimitive<Time> {
  bands: RegimeBand[] = [];
  vLines: VerticalMarkerLine[] = [];
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private views: readonly IPrimitivePaneView[];

  constructor() {
    this.views = [new BackdropPaneView(this)];
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
  }

  detached(): void {
    this.attachedParam = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }

  updateData(bands: RegimeBand[], vLines: VerticalMarkerLine[] = []): void {
    this.bands = bands;
    this.vLines = vLines;
    this.attachedParam?.requestUpdate();
  }

  timeToCoord(time: Time): number | null {
    if (!this.attachedParam) return null;
    const coord = this.attachedParam.chart.timeScale().timeToCoordinate(time);
    return typeof coord === 'number' && Number.isFinite(coord) ? coord : null;
  }

  barSpacing(): number {
    if (!this.attachedParam) return 6;
    const opts = this.attachedParam.chart.timeScale().options();
    return typeof opts.barSpacing === 'number' && Number.isFinite(opts.barSpacing) ? opts.barSpacing : 6;
  }
}
