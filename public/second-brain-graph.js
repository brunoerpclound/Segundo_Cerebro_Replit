/**
 * Interactive 2D Canvas Graph for Segundo Cerebro (zero external dependencies).
 * Renders dark luminous constellation with left ingestion stream -> JEV+Curador hub -> layered domain planes.
 */

const KIND_COLORS = {
  domain: { fill: '#18374a', stroke: '#4cc9f0', glow: 'rgba(76, 201, 240, 0.45)', icon: '#7ce3ff' },
  folder: { fill: '#14333d', stroke: '#3ab7a5', glow: 'rgba(58, 183, 165, 0.42)', icon: '#79ebd8' },
  note:   { fill: '#3a2b12', stroke: '#f0b443', glow: 'rgba(240, 180, 67, 0.45)', icon: '#ffd87a' },
  plan:   { fill: '#473010', stroke: '#ffcf5c', glow: 'rgba(255, 207, 92, 0.60)', icon: '#fff0b3' },
  people: { fill: '#122c4a', stroke: '#4aa3ff', glow: 'rgba(74, 163, 255, 0.50)', icon: '#9ad0ff' },
  person: { fill: '#122c4a', stroke: '#55b0ff', glow: 'rgba(85, 176, 255, 0.50)', icon: '#b0dcff' },
  visual: { fill: '#451d1a', stroke: '#ef6c57', glow: 'rgba(239, 108, 87, 0.50)', icon: '#ffb4a6' },
};

const FMT_BADGE_COLORS = {
  pdf: '#ef6c57',
  md: '#f0b443',
  txt: '#55b0ff',
  csv: '#3ec98f',
  jpg: '#b983ff',
  png: '#b983ff',
  nota: '#ffcf5c',
};

export class SecondBrainGraph {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSelect = options.onSelect || (() => {});
    this.onZoomChange = options.onZoomChange || (() => {});

    this.rawNodes = [];
    this.rawEdges = [];
    this.inboxStream = [];
    this.nodes = [];
    this.edges = [];
    this.nodeMap = new Map();
    this.planes = [];
    this.hub = { x: 250, y: 260, r: 42 };

    this.filters = { query: '', domain: '', kind: '', mode: 'layers', orphansOnly: false };
    this.selectedId = null;
    this.hoverId = null;
    this.dragNode = null;
    this.panning = false;
    this.panStart = { x: 0, y: 0 };
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.width = 960;
    this.height = 540;
    this.tick = 0;
    this.rafId = null;
    this.destroyed = false;
    this.reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

    this._bindEvents();
    this._resize();
    if (typeof ResizeObserver === 'function') {
      this.resizeObs = new ResizeObserver(() => this._resize());
      this.resizeObs.observe(this.canvas.parentElement || this.canvas);
    }
    this._loop();
  }

  setData(data) {
    this.rawNodes = Array.isArray(data?.nodes) ? data.nodes : [];
    this.rawEdges = Array.isArray(data?.edges) ? data.edges : [];
    this.inboxStream = Array.isArray(data?.inbox_stream) ? data.inbox_stream : [];
    this.applyFilters(this.filters);
  }

  applyFilters(nextFilters = {}) {
    this.filters = { ...this.filters, ...nextFilters };
    const q = (this.filters.query || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const dom = this.filters.domain || '';
    const kind = this.filters.kind || '';
    const orphansOnly = !!this.filters.orphansOnly;

    let filtered = this.rawNodes.filter(n => {
      if (dom && n.domain !== dom) return false;
      if (kind && n.kind !== kind) return false;
      if (orphansOnly && !n.is_orphan) return false;
      return true;
    });

    const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (q) {
      filtered = filtered.filter(n => normalize([n.label, n.path, ...(n.tags || [])].join(' ')).includes(q));
    } else if (filtered.length > 54) {
      const priority = n => (
        n.path === 'mapa.md' || n.path === 'people.md' || n.kind === 'plan' || n.kind === 'domain' ? 120 : 0
      ) + (n.in_degree || 0) + (n.out_degree || 0);
      filtered.sort((a, b) => priority(b) - priority(a));
      filtered = filtered.slice(0, 54);
    }

    const keepIds = new Set(filtered.map(n => n.id));
    if (!q && this.filters.mode === 'focus' && this.selectedId && keepIds.has(this.selectedId)) {
      const neighbors = new Set([this.selectedId]);
      for (const e of this.rawEdges) {
        if (e.source === this.selectedId && keepIds.has(e.target)) neighbors.add(e.target);
        if (e.target === this.selectedId && keepIds.has(e.source)) neighbors.add(e.source);
      }
      filtered = filtered.filter(n => neighbors.has(n.id));
    }

    const finalIds = new Set(filtered.map(n => n.id));
    this.nodes = filtered.map(n => {
      const baseR = n.kind === 'domain' ? 15 : (n.kind === 'plan' || n.path === 'mapa.md' || n.path === 'people.md' ? 16 : (n.kind === 'folder' ? 11 : 10));
      return { ...n, x: 0, y: 0, r: baseR, isMatch: Boolean(q) };
    });
    this.nodeMap = new Map(this.nodes.map(n => [n.id, n]));
    this.edges = this.rawEdges.filter(e => finalIds.has(e.source) && finalIds.has(e.target));

    if (this.selectedId && !this.nodeMap.has(this.selectedId)) {
      this.selectedId = null;
      this.onSelect(null);
    }
    if (q) {
      const firstMatch = this.nodes.find(n => normalize(n.path || '') === q) || this.nodes.find(n => n.isMatch);
      if (firstMatch) {
        this.selectedId = firstMatch.id;
        this.onSelect(firstMatch);
      }
    }

    this._layout();
    this.draw();
  }

  selectNodeByPath(path) {
    const target = this.nodes.find(n => n.path === path) || this.rawNodes.find(n => n.path === path);
    if (!target) return false;
    if (!this.nodeMap.has(target.id)) {
      this.applyFilters({ domain: '', kind: '', orphansOnly: false, query: target.path || target.label });
    }
    const node = this.nodeMap.get(target.id);
    if (node) {
      this.selectedId = node.id;
      this.onSelect(node);
      this.centerOn(node.x, node.y, 1.25);
      return true;
    }
    return false;
  }

  setZoom(nextZoom) {
    const clamped = Math.max(0.4, Math.min(2.6, nextZoom));
    const cx = this.width / 2;
    const cy = this.height / 2;
    const wx = (cx - this.cam.x) / this.cam.zoom;
    const wy = (cy - this.cam.y) / this.cam.zoom;
    this.cam.zoom = clamped;
    this.cam.x = cx - wx * clamped;
    this.cam.y = cy - wy * clamped;
    this.onZoomChange(Math.round(clamped * 100));
    this.draw();
  }

  resetView() {
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.onZoomChange(100);
    this.draw();
  }

  centerOn(wx, wy, zoom = 1.2) {
    this.cam.zoom = Math.max(0.4, Math.min(2.6, zoom));
    this.cam.x = this.width * 0.44 - wx * this.cam.zoom;
    this.cam.y = this.height * 0.5 - wy * this.cam.zoom;
    this.onZoomChange(Math.round(this.cam.zoom * 100));
    this.draw();
  }

  destroy() {
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.resizeObs?.disconnect();
  }

  resize() {
    if (!this.destroyed) this._resize();
  }

  _resize() {
    const rect = (this.canvas.parentElement || this.canvas).getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || 960));
    const h = Math.max(420, Math.floor(rect.height || 540));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = w;
    this.height = h;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._layout();
    this.draw();
  }

  _hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  _layout() {
    const w = this.width;
    const h = this.height;
    this.planes = [];
    const isNarrow = w < 680;
    this.hub = { x: isNarrow ? 76 : Math.min(250, w * 0.25), y: h * 0.5, r: isNarrow ? 28 : 38 };

    if (this.filters.mode === 'constellation' || this.filters.mode === 'focus') {
      const cx = w * 0.52;
      const cy = h * 0.5;
      const domains = [...new Set(this.nodes.map(n => n.domain || 'raiz'))].sort();
      const domIndex = new Map(domains.map((d, i) => [d, i]));
      const buckets = new Map();
      for (const n of this.nodes) {
        const d = n.domain || 'raiz';
        if (!buckets.has(d)) buckets.set(d, []);
        buckets.get(d).push(n);
      }
      const baseRadius = Math.min(w, h) * 0.34;
      for (const [d, list] of buckets.entries()) {
        const di = domIndex.get(d);
        const angle = (di / Math.max(1, domains.length)) * Math.PI * 2 - Math.PI / 2;
        const clusterX = cx + Math.cos(angle) * baseRadius * 0.65;
        const clusterY = cy + Math.sin(angle) * baseRadius * 0.65;
        list.forEach((n, idx) => {
          if (this.filters.mode === 'focus' && n.id === this.selectedId) {
            n.x = cx;
            n.y = cy;
            return;
          }
          const a2 = (idx / Math.max(1, list.length)) * Math.PI * 2 + this._hashStr(n.id) * 0.6;
          const rad = n.kind === 'domain' ? 12 : 34 + (idx % 4) * 26 + this._hashStr(n.id + 'r') * 18;
          n.x = clusterX + Math.cos(a2) * rad;
          n.y = clusterY + Math.sin(a2) * rad;
        });
      }
      return;
    }

    const domains = [...new Set(this.nodes.map(n => n.domain || 'raiz'))].sort((a, b) => {
      if (a === 'raiz' || a === 'people') return -1;
      if (b === 'raiz' || b === 'people') return 1;
      return a.localeCompare(b);
    });
    const maxPlanes = Math.min(Math.max(domains.length, 1), 6);
    const planeGroups = Array.from({ length: maxPlanes }, () => ({ domains: [], nodes: [] }));
    domains.forEach((d, idx) => {
      const slot = idx % maxPlanes;
      planeGroups[slot].domains.push(d);
    });
    const domainToSlot = new Map();
    planeGroups.forEach((pg, i) => pg.domains.forEach(d => domainToSlot.set(d, i)));
    for (const n of this.nodes) {
      const slot = domainToSlot.get(n.domain || 'raiz') ?? 0;
      planeGroups[slot].nodes.push(n);
    }

    const leftStart = this.hub.x + (isNarrow ? 64 : 115);
    const rightEnd = Math.max(leftStart + 180, w - (this.selectedId && !isNarrow ? 275 : 58));
    const spanX = rightEnd - leftStart;

    planeGroups.forEach((pg, idx) => {
      const t = maxPlanes === 1 ? 0.5 : idx / (maxPlanes - 1);
      const px = leftStart + t * spanX;
      const topY = 58 + (maxPlanes - 1 - idx) * 6;
      const botY = h - 42 - idx * 4;
      const primaryDomain = pg.domains[0] || 'Geral';
      this.planes.push({ x: px, topY, botY, label: primaryDomain, count: pg.nodes.length });
      const list = pg.nodes;
      const count = list.length;
      list.forEach((n, i) => {
        const frac = count === 1 ? 0.5 : i / (count - 1);
        const jitterX = (this._hashStr(n.id + 'x') - 0.5) * Math.min(44, (spanX / Math.max(3, maxPlanes)) * 0.65);
        const jitterY = (this._hashStr(n.id + 'y') - 0.5) * 18;
        n.x = px + jitterX;
        n.y = topY + 26 + frac * Math.max(80, botY - topY - 52) + jitterY;
      });
    });
  }

  _screenToWorld(sx, sy) {
    return {
      x: (sx - this.cam.x) / this.cam.zoom,
      y: (sy - this.cam.y) / this.cam.zoom,
    };
  }

  _hitTest(sx, sy) {
    const { x, y } = this._screenToWorld(sx, sy);
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      const dx = x - n.x;
      const dy = y - n.y;
      const hitR = (n.r + 6) / Math.max(0.7, this.cam.zoom * 0.85);
      if (dx * dx + dy * dy <= hitR * hitR) return n;
    }
    return null;
  }

  _bindEvents() {
    const getPos = ev => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    this.canvas.addEventListener('pointerdown', ev => {
      const pos = getPos(ev);
      const hit = this._hitTest(pos.x, pos.y);
      this.pointerDownPos = pos;
      this.movedDuringDrag = false;
      if (hit) {
        this.dragNode = hit;
        this.canvas.setPointerCapture(ev.pointerId);
      } else {
        this.panning = true;
        this.panStart = { x: pos.x - this.cam.x, y: pos.y - this.cam.y };
        this.canvas.setPointerCapture(ev.pointerId);
      }
    });

    this.canvas.addEventListener('pointermove', ev => {
      const pos = getPos(ev);
      if (this.pointerDownPos && Math.hypot(pos.x - this.pointerDownPos.x, pos.y - this.pointerDownPos.y) > 4) {
        this.movedDuringDrag = true;
      }
      if (this.dragNode) {
        const wpos = this._screenToWorld(pos.x, pos.y);
        this.dragNode.x = wpos.x;
        this.dragNode.y = wpos.y;
        this.draw();
        return;
      }
      if (this.panning) {
        this.cam.x = pos.x - this.panStart.x;
        this.cam.y = pos.y - this.panStart.y;
        this.draw();
        return;
      }
      const hit = this._hitTest(pos.x, pos.y);
      const nextHover = hit ? hit.id : null;
      if (nextHover !== this.hoverId) {
        this.hoverId = nextHover;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
        this.draw();
      }
    });

    this.canvas.addEventListener('pointerup', ev => {
      const pos = getPos(ev);
      if (!this.movedDuringDrag) {
        const hit = this._hitTest(pos.x, pos.y);
        this.selectedId = hit ? hit.id : null;
        this.onSelect(hit || null);
        this.draw();
      }
      this.dragNode = null;
      this.panning = false;
      this.pointerDownPos = null;
    });

    this.canvas.addEventListener('wheel', ev => {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.12 : 0.89;
      this.setZoom(this.cam.zoom * factor);
    }, { passive: false });
  }

  _loop() {
    if (this.destroyed) return;
    if (!this.reducedMotion) {
      this.tick += 0.016;
      this.draw();
      this.rafId = requestAnimationFrame(() => this._loop());
    }
  }

  _drawNodeGlyph(ctx, x, y, r, kind) {
    ctx.save();
    ctx.strokeStyle = (KIND_COLORS[kind] || KIND_COLORS.note).icon;
    ctx.fillStyle = (KIND_COLORS[kind] || KIND_COLORS.note).icon;
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const s = r * 0.48;
    if (kind === 'person' || kind === 'people') {
      ctx.beginPath();
      ctx.arc(x, y - s * 0.45, s * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y + s * 0.9, s * 0.82, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (kind === 'domain' || kind === 'folder') {
      ctx.beginPath();
      ctx.moveTo(x - s, y - s * 0.55);
      ctx.lineTo(x - s * 0.2, y - s * 0.55);
      ctx.lineTo(x, y - s * 0.25);
      ctx.lineTo(x + s, y - s * 0.25);
      ctx.lineTo(x + s, y + s * 0.7);
      ctx.lineTo(x - s, y + s * 0.7);
      ctx.closePath();
      ctx.stroke();
    } else if (kind === 'visual') {
      ctx.strokeRect(x - s, y - s * 0.75, s * 2, s * 1.5);
      ctx.beginPath();
      ctx.moveTo(x - s * 0.7, y + s * 0.5);
      ctx.lineTo(x - s * 0.15, y - s * 0.1);
      ctx.lineTo(x + s * 0.25, y + s * 0.3);
      ctx.lineTo(x + s * 0.7, y - s * 0.2);
      ctx.stroke();
    } else {
      ctx.strokeRect(x - s * 0.75, y - s * 0.9, s * 1.5, s * 1.8);
      ctx.beginPath();
      ctx.moveTo(x - s * 0.4, y - s * 0.3);
      ctx.lineTo(x + s * 0.4, y - s * 0.3);
      ctx.moveTo(x - s * 0.4, y + s * 0.15);
      ctx.lineTo(x + s * 0.4, y + s * 0.15);
      ctx.moveTo(x - s * 0.4, y + s * 0.55);
      ctx.lineTo(x + s * 0.15, y + s * 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawHub(ctx) {
    const { x, y, r } = this.hub;
    const grad = ctx.createRadialGradient(x, y, 4, x, y, r * 2.4);
    grad.addColorStop(0, 'rgba(110, 231, 255, 0.55)');
    grad.addColorStop(0.45, 'rgba(56, 189, 248, 0.18)');
    grad.addColorStop(1, 'rgba(5, 12, 26, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const rot = this.reducedMotion ? 0 : this.tick * 0.18;
    ctx.strokeStyle = '#8ce9ff';
    ctx.lineWidth = 1.4;
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      pts.push({ x: x + Math.cos(a) * r * 0.86, y: y + Math.sin(a) * r * 0.86 });
    }
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    ctx.fillStyle = '#e0f7ff';
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fill();

    const label = 'JEV + Curador';
    ctx.font = '600 11px system-ui, sans-serif';
    const tw = ctx.measureText(label).width + 18;
    ctx.fillStyle = 'rgba(10, 24, 46, 0.9)';
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x - tw / 2, y + r + 14, tw, 24, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e6f6ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + r + 26);
    ctx.restore();
  }

  _drawLeftStream(ctx) {
    if (this.width < 680 || this.filters.mode !== 'layers') return;
    const streamItems = this.inboxStream.length
      ? this.inboxStream.slice(0, 4)
      : [
          { format: 'pdf', title: '.PDF' },
          { format: 'md', title: '.MD' },
          { format: 'txt', title: '.TXT' },
          { format: 'nota', title: 'Nota' },
        ];
    const startX = 24;
    const cardW = Math.min(126, this.hub.x - 95);
    if (cardW < 64) return;
    const totalH = streamItems.length * 64;
    const topY = this.hub.y - totalH / 2 + 12;

    streamItems.forEach((item, idx) => {
      const cy = topY + idx * 64 + 18;
      const color = FMT_BADGE_COLORS[item.format] || '#55b0ff';
      ctx.save();
      const g = ctx.createLinearGradient(startX + cardW, cy, this.hub.x - this.hub.r, this.hub.y);
      g.addColorStop(0, color + '55');
      g.addColorStop(1, 'rgba(125, 211, 252, 0.72)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(startX + cardW, cy);
      ctx.bezierCurveTo(startX + cardW + 46, cy, this.hub.x - 75, this.hub.y, this.hub.x - this.hub.r * 0.9, this.hub.y);
      ctx.stroke();

      const phase = this.reducedMotion ? 0.55 : ((this.tick * 0.45 + idx * 0.27) % 1);
      const inv = 1 - phase;
      const p0x = startX + cardW, p0y = cy;
      const p1x = startX + cardW + 46, p1y = cy;
      const p2x = this.hub.x - 75, p2y = this.hub.y;
      const p3x = this.hub.x - this.hub.r * 0.9, p3y = this.hub.y;
      const bx = inv * inv * inv * p0x + 3 * inv * inv * phase * p1x + 3 * inv * phase * phase * p2x + phase * phase * phase * p3x;
      const by = inv * inv * inv * p0y + 3 * inv * inv * phase * p1y + 3 * inv * phase * phase * p2y + phase * phase * phase * p3y;
      ctx.fillStyle = '#fff5cc';
      ctx.beginPath();
      ctx.arc(bx, by, 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(13, 28, 52, 0.85)';
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.24)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(startX, cy - 20, cardW, 40, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(startX + 14, cy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#dbeafe';
      ctx.font = '600 11px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const fmtLabel = item.format === 'nota' ? 'NOTA' : '.' + String(item.format || 'txt').toUpperCase();
      ctx.fillText(fmtLabel, startX + 25, cy - 5);
      ctx.fillStyle = '#8fa9c9';
      ctx.font = '400 10px system-ui, sans-serif';
      const shortTitle = String(item.title || fmtLabel).slice(0, 14);
      ctx.fillText(shortTitle, startX + 25, cy + 9);
      ctx.restore();
    });
  }

  draw() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    const bg = ctx.createRadialGradient(w * 0.32, h * 0.5, 30, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
    bg.addColorStop(0, '#0a1b36');
    bg.addColorStop(0.55, '#061022');
    bg.addColorStop(1, '#040a16');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(this.cam.x, this.cam.y);
    ctx.scale(this.cam.zoom, this.cam.zoom);

    if (this.filters.mode === 'layers') {
      for (const pl of this.planes) {
        ctx.save();
        const pw = 62;
        ctx.fillStyle = 'rgba(130, 190, 255, 0.03)';
        ctx.strokeStyle = 'rgba(130, 190, 255, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pl.x - pw * 0.45, pl.topY);
        ctx.lineTo(pl.x + pw * 0.55, pl.topY + 14);
        ctx.lineTo(pl.x + pw * 0.55, pl.botY);
        ctx.lineTo(pl.x - pw * 0.45, pl.botY - 12);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        const lbl = pl.label.length > 18 ? pl.label.slice(0, 17) + '…' : pl.label;
        ctx.font = '600 10.5px ui-monospace, monospace';
        const tw = ctx.measureText(lbl).width + 16;
        ctx.fillStyle = 'rgba(10, 24, 46, 0.88)';
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.28)';
        ctx.beginPath();
        ctx.roundRect(pl.x - tw / 2, pl.topY - 26, tw, 21, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#c8e4ff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, pl.x, pl.topY - 15);
        ctx.restore();
      }

      const firstNodes = this.nodes.slice(0, 8);
      for (const n of firstNodes) {
        ctx.save();
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.20)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(this.hub.x + this.hub.r * 0.85, this.hub.y);
        ctx.bezierCurveTo(this.hub.x + 80, this.hub.y, n.x - 65, n.y, n.x, n.y);
        ctx.stroke();
        ctx.restore();
      }
      this._drawLeftStream(ctx);
      this._drawHub(ctx);
    }

    const focusId = this.hoverId || this.selectedId;
    const neighborSet = new Set();
    if (focusId) {
      neighborSet.add(focusId);
      for (const e of this.edges) {
        if (e.source === focusId) neighborSet.add(e.target);
        if (e.target === focusId) neighborSet.add(e.source);
      }
    }

    for (const e of this.edges) {
      const src = this.nodeMap.get(e.source);
      const dst = this.nodeMap.get(e.target);
      if (!src || !dst) continue;
      const active = !focusId || (e.source === focusId || e.target === focusId);
      const isSemantic = e.kind === 'semantic_tag' || e.kind === 'semantic_person';
      ctx.save();
      if (isSemantic) ctx.setLineDash([4, 4]);
      ctx.lineWidth = active && focusId ? 1.8 : 1.0;
      ctx.strokeStyle = (active || this.filters.showAllLinks)
        ? (e.kind === 'markdown_link' ? 'rgba(240, 180, 67, 0.65)' : isSemantic ? 'rgba(94, 234, 212, 0.55)' : 'rgba(125, 211, 252, 0.34)')
        : 'rgba(125, 211, 252, 0.08)';
      const isIndexLink = [src.path, dst.path].some(path => path === 'mapa.md' || path === 'people.md');
      if (!focusId && isIndexLink && !this.filters.showAllLinks) ctx.globalAlpha = 0.18;
      ctx.beginPath();
      const midX = (src.x + dst.x) / 2;
      const midY = (src.y + dst.y) / 2 - (isSemantic ? 18 : 0);
      ctx.moveTo(src.x, src.y);
      ctx.quadraticCurveTo(midX, midY, dst.x, dst.y);
      ctx.stroke();
      ctx.restore();
    }

    for (const n of this.nodes) {
      const style = KIND_COLORS[n.kind] || KIND_COLORS.note;
      const isFocused = n.id === this.selectedId || n.id === this.hoverId || n.isMatch;
      const dimmed = focusId && !neighborSet.has(n.id) && !n.isMatch;
      ctx.save();
      ctx.globalAlpha = dimmed ? 0.24 : 1;

      const g = ctx.createRadialGradient(n.x, n.y, 2, n.x, n.y, n.r * (isFocused ? 2.5 : 1.7));
      g.addColorStop(0, style.glow);
      g.addColorStop(1, 'rgba(5, 12, 26, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * (isFocused ? 2.5 : 1.7), 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = style.fill;
      ctx.strokeStyle = isFocused ? '#ffffff' : style.stroke;
      ctx.lineWidth = isFocused ? 2.2 : 1.5;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (n.is_orphan && this.filters.orphansOnly) {
        ctx.strokeStyle = '#f472b6';
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      this._drawNodeGlyph(ctx, n.x, n.y, n.r, n.kind);

      const showLabel = n.id === this.selectedId || n.id === this.hoverId || n.path === 'mapa.md' || n.path === 'people.md' || n.path.endsWith('/PLANO.md');
      if (showLabel) {
        const lbl = n.label.length > 22 ? n.label.slice(0, 21) + '…' : n.label;
        ctx.font = (isFocused ? '600 ' : '500 ') + '11px system-ui, sans-serif';
        const tw = ctx.measureText(lbl).width + 12;
        ctx.fillStyle = 'rgba(7, 17, 34, 0.92)';
        ctx.strokeStyle = isFocused ? style.stroke : 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(n.x - tw / 2, n.y + n.r + 5, tw, 20, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f1f5f9';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, n.x, n.y + n.r + 15);
      }
      ctx.restore();
    }

    ctx.restore();
  }
}
