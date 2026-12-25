import { ROWS } from './map-data.ts';

type LatLon = [number, number];
type Pt = [number, number];
export type RouteId = 'basel-lausanne' | 'zurich-geneve' | 'luzern-lugano';

const WEST = 5.93, NORTH = 47.83, EAST = 10.52, COLS = 132;
const KM_LAT = 111.2, KM_LON = 111.32 * Math.cos((46.8 * Math.PI) / 180);
const STEP = ((EAST - WEST) * KM_LON) / COLS, ROW = STEP * 0.866;
export const MAP_RATIO = 226 / 350;
const INK = '28,27,23', GROUND = '#f4f3ee', RED = '#cf2a1d';

export const STATIONS: Record<string, { at: LatLon; name: string; id: string }> = {
  basel: { at: [47.547413, 7.58956], name: 'Basel SBB', id: '8500010' },
  lausanne: { at: [46.516793, 6.629091], name: 'Lausanne', id: '8501120' },
  lausen: { at: [47.470344, 7.759764], name: 'Lausen', id: '8500024' },
  zurich: { at: [47.378176, 8.540212], name: 'Zürich HB', id: '8503000' },
  geneve: { at: [46.210212, 6.142455], name: 'Genève', id: '8501008' },
  luzern: { at: [47.050176, 8.31018], name: 'Luzern', id: '8505000' },
  lugano: { at: [46.005502, 8.946996], name: 'Lugano', id: '8505300' },
};
export const ROUTES: Record<RouteId, { from: string; to: string; path: LatLon[] }> = {
  'basel-lausanne': { from: 'basel', to: 'lausanne', path: [[47.547413, 7.58956], [47.419348, 7.502639], [47.362011, 7.350061], [47.280673, 7.381043], [47.191696, 7.389622], [47.132895, 7.24291], [46.996728, 6.935704], [46.781543, 6.640948], [46.516793, 6.629091]] },
  'zurich-geneve': { from: 'zurich', to: 'geneve', path: [[47.378176, 8.540212], [47.391362, 8.051277], [47.351934, 7.907699], [46.948831, 7.439129], [46.803149, 7.151048], [46.516793, 6.629091], [46.210212, 6.142455]] },
  'luzern-lugano': { from: 'luzern', to: 'lugano', path: [[47.050176, 8.31018], [47.083591, 8.433519], [47.049044, 8.549446], [46.875739, 8.631579], [46.195433, 9.029515], [46.005502, 8.946996]] },
};
/** Where the lookalike-station run really went. */
const TO_LAUSEN: LatLon[] = [[47.547413, 7.58956], [47.533592, 7.647897], [47.522668, 7.690819], [47.501468, 7.719115], [47.484461, 7.731368], [47.470344, 7.759764]];

export const kmBetween = (a: LatLon, b: LatLon) => {
  const r = Math.PI / 180, h = Math.sin(((b[0] - a[0]) * r) / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

function smooth(p: LatLon[]): LatLon[] {
  const out: LatLon[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], d = p[i + 2] ?? c;
    for (let s = 0; s < 18; s++) {
      const t = s / 18, q = t * t, r = q * t;
      out.push([0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * q + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * r)) as LatLon);
    }
  }
  return [...out, p[p.length - 1]];
}
const LINES = Object.fromEntries(Object.entries(ROUTES).map(([k, r]) => [k, smooth(r.path)])) as Record<RouteId, LatLon[]>;
const WRONG = smooth(TO_LAUSEN);

export const clamp = (v: number) => Math.max(0, Math.min(1, v));
export const ease = (v: number) => (v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);

/** What one frame shows. All progress values run from 0 to 1. */
export type Scene = {
  route: RouteId | null;
  /** The planned line, dotted when the train never takes it. */
  plan: number; dotted: boolean;
  /** The train on its planned line. */
  train: number;
  /** The train to Lausen. */
  wrong: number;
  /** 1 is the whole country, more moves in on Basel. */
  zoom: number;
  /** Seconds since the train stopped, for the ring. Negative hides it. */
  ring: number;
  cursor: Pt | null;
};

export class SwissMap {
  private ctx: CanvasRenderingContext2D;
  private still = document.createElement('canvas');
  private dots: [number, number, number, number][] = [];
  private dpr = 1;
  private w = 0;
  private h = 0;
  private box = { x: 0, y: 0, k: 1 };
  private zoom = 1;
  /** Text to the left of this line stays readable while the map is zoomed. */
  private clearLeft = 0;

  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  layout(w: number, h: number, x: number, y: number, mapWidth: number, clearLeft = 0) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    [this.w, this.h, this.clearLeft] = [w, h, clearLeft];
    this.box = { x, y, k: mapWidth / 350 };
    for (const c of [this.canvas, this.still]) [c.width, c.height] = [Math.round(w * this.dpr), Math.round(h * this.dpr)];
    const u = STEP * this.box.k;
    this.dots = [];
    ROWS.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '.' || row[c] === '~') continue;
        const e = parseInt(row[c], 36) / 35;
        this.dots.push([x + (c + 0.5 + (r % 2 ? 0.5 : 0)) * u, y + (r + 0.5) * ROW * this.box.k, u * (0.13 + 0.3 * Math.pow(e, 0.9)), e]);
      }
    });
    const b = this.still.getContext('2d')!;
    b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.paintDots(b, 1);
  }

  /** Screen position of a place, at the zoom of the last frame. */
  at([lat, lon]: LatLon): Pt {
    return this.scale([this.box.x + (lon - WEST) * KM_LON * this.box.k, this.box.y + (NORTH - lat) * KM_LAT * this.box.k]);
  }

  private flat([lat, lon]: LatLon): Pt {
    return [this.box.x + (lon - WEST) * KM_LON * this.box.k, this.box.y + (NORTH - lat) * KM_LAT * this.box.k];
  }

  /** Zooms around Basel, and brings Basel a little into the open while it does. */
  private scale([x, y]: Pt): Pt {
    if (this.zoom === 1) return [x, y];
    const [bx, by] = this.flat(STATIONS.basel.at), z = this.zoom, f = clamp((z - 1) / 2.4);
    return [bx + (x - bx) * z + f * this.box.k * 6, by + (y - by) * z + f * this.box.k * 46];
  }

  private paintDots(c: CanvasRenderingContext2D, z: number) {
    for (const [x0, y0, r, e] of this.dots) {
      const [x, y] = z === 1 ? [x0, y0] : this.scale([x0, y0]);
      if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
      c.fillStyle = `rgba(${INK},${0.2 + 0.24 * e})`;
      c.beginPath();
      c.arc(x, y, r * (1 + (z - 1) * 0.42), 0, 7);
      c.fill();
    }
  }

  private line(places: LatLon[], upTo: number, colour: string, width: number, dash: number[] = []): Pt {
    const c = this.ctx, n = Math.floor((places.length - 1) * upTo);
    let p = this.at(places[0]);
    if (n < 1) return p;
    c.beginPath();
    c.moveTo(...p);
    for (let i = 1; i <= n; i++) c.lineTo(...(p = this.at(places[i])));
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.lineCap = c.lineJoin = 'round';
    c.setLineDash(dash);
    c.stroke();
    c.setLineDash([]);
    return p;
  }

  private dot(p: Pt, r: number, fill: string | null, stroke?: string, width = 1.5) {
    const c = this.ctx;
    c.beginPath();
    c.arc(p[0], p[1], r, 0, 7);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
  }

  draw(s: Scene) {
    const c = this.ctx;
    this.zoom = s.zoom < 1.002 ? 1 : s.zoom;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    if (this.zoom === 1) c.drawImage(this.still, 0, 0, this.w, this.h);
    else this.paintDots(c, this.zoom);

    if (s.cursor) {
      const reach = this.w > 820 ? 92 : 50;
      c.fillStyle = `rgba(${INK},.62)`;
      for (const [x0, y0, r] of this.dots) {
        const [x, y] = this.scale([x0, y0]), d = Math.hypot(x - s.cursor[0], y - s.cursor[1]);
        if (d >= reach) continue;
        const f = 1 - d / reach;
        c.globalAlpha = f;
        c.beginPath();
        c.arc(x, y, r * (1 + (this.zoom - 1) * 0.42) * (1 + f * 0.55), 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
    }

    for (const id of Object.keys(ROUTES) as RouteId[]) {
      if (id === s.route) continue;
      this.line(LINES[id], 1, `rgba(${INK},.26)`, 1.1);
      for (const end of [ROUTES[id].from, ROUTES[id].to]) this.dot(this.at(STATIONS[end].at), 3, GROUND, `rgba(${INK},.5)`, 1.2);
    }
    if (s.route) {
      const path = LINES[s.route], start = this.at(path[0]), end = this.at(path[path.length - 1]);
      this.line(path, s.plan, GROUND, 7);
      this.line(path, s.plan, `rgb(${INK})`, s.dotted ? 1.8 : 1.4, s.dotted ? [1, 6] : []);
      if (s.plan > 0.98) this.dot(end, 6, GROUND, `rgb(${INK})`, 1.8);
      if (s.train > 0) this.dot(this.line(path, s.train, `rgb(${INK})`, 3), 6, `rgb(${INK})`, GROUND, 2);
      if (s.wrong > 0) {
        this.line(WRONG, s.wrong, GROUND, 8);
        const head = this.line(WRONG, s.wrong, RED, 3.6 + (this.zoom - 1) * 0.6);
        this.dot(head, 6.5, RED, GROUND, 2);
        if (s.ring >= 0) {
          const k = (s.ring / 2.6) % 1;
          c.globalAlpha = 1 - k;
          this.dot(head, 7 + k * 34, null, RED, 1.2);
          c.globalAlpha = 1;
        }
      }
      this.dot(start, 5, `rgb(${INK})`);
    }
    if (this.clearLeft && this.zoom > 1) {
      const veil = c.createLinearGradient(this.clearLeft, 0, this.clearLeft + 170, 0);
      veil.addColorStop(0, GROUND);
      veil.addColorStop(1, 'rgba(244,243,238,0)');
      c.globalAlpha = clamp((this.zoom - 1) * 2);
      c.fillStyle = veil;
      c.fillRect(0, 0, this.clearLeft + 170, this.h);
      c.globalAlpha = 1;
    }
  }
}
