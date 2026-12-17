import type { DecodedTextureData } from "../types/megaview";

interface Snapshot {
  width: number;
  height: number;
  data: Uint8Array;
}

const MAX_UNDO = 25;

export class Editor2D {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private savedUndoDepth: number | null = 0;
  public dirty = false;

  constructor() {
    this.canvas = document.createElement("canvas");
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D indisponível.");
    this.ctx = ctx;
  }

  public loadFromDecoded(tex: DecodedTextureData) {
    this.width = tex.width;
    this.height = tex.height;
    this.canvas.width = tex.width;
    this.canvas.height = tex.height;

    const rgba = new Uint8ClampedArray(tex.width * tex.height * 4);
    if (tex.pixelFormat === "rgba32f" && tex.data instanceof Float32Array) {
      for (let i = 0; i < rgba.length; i++) {
        rgba[i] = Math.round(Math.min(1, Math.max(0, tex.data[i])) * 255);
      }
    } else {
      rgba.set(tex.data as Uint8Array);
    }

    const imgData = new ImageData(rgba, tex.width, tex.height);
    this.ctx.putImageData(imgData, 0, 0);
    this.undoStack = [];
    this.redoStack = [];
    this.savedUndoDepth = 0;
    this.dirty = false;
  }

  private pushUndo() {
    if (this.savedUndoDepth !== null && this.undoStack.length < this.savedUndoDepth) {
      this.savedUndoDepth = null;
    }
    const imgData = this.ctx.getImageData(0, 0, this.width, this.height);
    this.undoStack.push({
      width: this.width,
      height: this.height,
      data: new Uint8Array(imgData.data),
    });
    if (this.undoStack.length > MAX_UNDO) {
      this.undoStack.shift();
      if (this.savedUndoDepth !== null) {
        this.savedUndoDepth = this.savedUndoDepth > 0 ? this.savedUndoDepth - 1 : null;
      }
    }
    this.redoStack = [];
    this.dirty = true;
  }

  public markSaved(): void {
    this.savedUndoDepth = this.undoStack.length;
    this.dirty = false;
  }

  private syncDirtyFlag(): void {
    this.dirty = this.savedUndoDepth === null || this.undoStack.length !== this.savedUndoDepth;
  }

  public getStatus() {
    return {
      isDirty: this.dirty,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  public getBuffer(): { width: number; height: number; data: Uint8Array } {
    const imgData = this.ctx.getImageData(0, 0, this.width, this.height);
    return {
      width: this.width,
      height: this.height,
      data: new Uint8Array(imgData.data),
    };
  }

  public undo(): { width: number; height: number; data: Uint8Array } | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    const cur = this.getBuffer();
    this.redoStack.push(cur);
    this.applySnapshot(prev);
    this.syncDirtyFlag();
    return this.getBuffer();
  }

  public redo(): { width: number; height: number; data: Uint8Array } | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    const cur = this.getBuffer();
    this.undoStack.push(cur);
    this.applySnapshot(next);
    this.syncDirtyFlag();
    return this.getBuffer();
  }

  private applySnapshot(snap: Snapshot) {
    this.width = snap.width;
    this.height = snap.height;
    this.canvas.width = snap.width;
    this.canvas.height = snap.height;
    const clamped = new Uint8ClampedArray(snap.data.length);
    clamped.set(snap.data);
    this.ctx.putImageData(new ImageData(clamped, snap.width, snap.height), 0, 0);
  }

  public drawStroke(
    points: Array<{ x: number; y: number }>,
    color: string,
    size: number,
    opacity: number,
    erase: boolean
  ) {
    if (points.length === 0) return;
    this.pushUndo();
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    ctx.strokeStyle = erase ? "#000000" : color;
    ctx.fillStyle = erase ? "#000000" : color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1, size);

    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x + 0.5, points[0].y + 0.5, Math.max(0.5, size * 0.5), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(points[0].x + 0.5, points[0].y + 0.5);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x + 0.5, points[i].y + 0.5);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  public drawShape(
    kind: "line" | "arrow" | "rect" | "circle",
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
    size: number,
    opacity: number
  ) {
    this.pushUndo();
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1, size);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (kind === "line" || kind === "arrow") {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      if (kind === "arrow") {
        const angle = Math.atan2(y1 - y0, x1 - x0);
        const head = Math.max(10, size * 3);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(
          x1 - head * Math.cos(angle - Math.PI / 6),
          y1 - head * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          x1 - head * Math.cos(angle + Math.PI / 6),
          y1 - head * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fill();
      }
    } else if (kind === "rect") {
      const rx = Math.min(x0, x1);
      const ry = Math.min(y0, y1);
      ctx.strokeRect(rx, ry, Math.abs(x1 - x0), Math.abs(y1 - y0));
    } else if (kind === "circle") {
      const cx = (x0 + x1) * 0.5;
      const cy = (y0 + y1) * 0.5;
      const rx = Math.abs(x1 - x0) * 0.5;
      const ry = Math.abs(y1 - y0) * 0.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  public drawText(text: string, x: number, y: number, color: string, fontSize: number, opacity: number) {
    if (!text.trim()) return;
    this.pushUndo();
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.fillStyle = color;
    ctx.font = `600 ${Math.max(12, fontSize)}px "Segoe UI", sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  public crop(x: number, y: number, w: number, h: number) {
    const cx = Math.max(0, Math.min(this.width - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(this.height - 1, Math.round(y)));
    const cw = Math.max(1, Math.min(this.width - cx, Math.round(w)));
    const ch = Math.max(1, Math.min(this.height - cy, Math.round(h)));
    if (cw <= 0 || ch <= 0) return;

    this.pushUndo();
    const sub = this.ctx.getImageData(cx, cy, cw, ch);
    this.width = cw;
    this.height = ch;
    this.canvas.width = cw;
    this.canvas.height = ch;
    this.ctx.putImageData(sub, 0, 0);
  }

  public rotate90(dir: "cw" | "ccw") {
    this.pushUndo();
    const tmp = document.createElement("canvas");
    tmp.width = this.width;
    tmp.height = this.height;
    tmp.getContext("2d")!.drawImage(this.canvas, 0, 0);

    const newW = this.height;
    const newH = this.width;
    this.width = newW;
    this.height = newH;
    this.canvas.width = newW;
    this.canvas.height = newH;

    const ctx = this.ctx;
    ctx.save();
    if (dir === "cw") {
      ctx.translate(newW, 0);
      ctx.rotate(Math.PI / 2);
    } else {
      ctx.translate(0, newH);
      ctx.rotate(-Math.PI / 2);
    }
    ctx.drawImage(tmp, 0, 0);
    ctx.restore();
  }

  public flip(axis: "h" | "v") {
    this.pushUndo();
    const tmp = document.createElement("canvas");
    tmp.width = this.width;
    tmp.height = this.height;
    tmp.getContext("2d")!.drawImage(this.canvas, 0, 0);

    const ctx = this.ctx;
    ctx.save();
    ctx.clearRect(0, 0, this.width, this.height);
    if (axis === "h") {
      ctx.translate(this.width, 0);
      ctx.scale(-1, 1);
    } else {
      ctx.translate(0, this.height);
      ctx.scale(1, -1);
    }
    ctx.drawImage(tmp, 0, 0);
    ctx.restore();
  }

  public resizeImage(newW: number, newH: number) {
    const w = Math.max(1, Math.min(16384, Math.round(newW)));
    const h = Math.max(1, Math.min(16384, Math.round(newH)));
    if (w === this.width && h === this.height) return;

    this.pushUndo();
    const tmp = document.createElement("canvas");
    tmp.width = this.width;
    tmp.height = this.height;
    tmp.getContext("2d")!.drawImage(this.canvas, 0, 0);

    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = "high";
    this.ctx.drawImage(tmp, 0, 0, w, h);
  }

  public async toPngBlob(): Promise<Blob | null> {
    return new Promise((resolve) => this.canvas.toBlob(resolve, "image/png"));
  }
}
