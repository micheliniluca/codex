// Disposizione del pannello di dettaglio: a destra o sotto, ridimensionabile trascinando il divisore,
// massimizzabile a tutta finestra. Le preferenze restano nel browser di chi usa Codex.

export type PanelPos = 'right' | 'bottom';

interface Prefs { pos: PanelPos; right: number; bottom: number; details: number }

const KEY = 'codex.layout';
const DEF: Prefs = { pos: 'right', right: 0.48, bottom: 0.55, details: 0.38 };

function load(): Prefs {
  try { return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEF }; }
}
function save(p: Prefs): void { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignorato */ } }

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/**
 * Trascinamento di un divisore: chiama onMove con la posizione del puntatore.
 * Durante il trascinamento gli iframe (anteprima PDF) non devono catturare il mouse.
 */
export function dragHandle(el: HTMLElement, onMove: (e: PointerEvent) => void, onEnd?: () => void): void {
  el.addEventListener('pointerdown', down => {
    down.preventDefault();
    el.setPointerCapture(down.pointerId);
    document.body.classList.add('resizing');
    const move = (e: PointerEvent) => onMove(e);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing');
      onEnd?.();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
}

export class PanelLayout {
  private prefs = load();
  private maximized = false;
  private listeners: (() => void)[] = [];

  constructor(private content: HTMLElement, private split: HTMLElement, private panel: HTMLElement) {
    dragHandle(split, e => {
      const r = content.getBoundingClientRect();
      if (this.prefs.pos === 'right') this.prefs.right = clamp((r.right - e.clientX) / r.width, 0.2, 0.85);
      else this.prefs.bottom = clamp((r.bottom - e.clientY) / r.height, 0.2, 0.85);
      this.apply();
    }, () => save(this.prefs));
    split.addEventListener('dblclick', () => { this.prefs.right = DEF.right; this.prefs.bottom = DEF.bottom; this.apply(); save(this.prefs); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.maximized && !document.querySelector('dialog[open]')) this.toggleMax(); });
    this.apply();
  }

  get pos(): PanelPos { return this.prefs.pos; }
  get isMax(): boolean { return this.maximized; }
  get detailsFrac(): number { return this.prefs.details; }
  set detailsFrac(v: number) { this.prefs.details = clamp(v, 0.08, 0.9); save(this.prefs); }

  onChange(cb: () => void): void { this.listeners.push(cb); }

  togglePos(): void {
    this.prefs.pos = this.prefs.pos === 'right' ? 'bottom' : 'right';
    save(this.prefs);
    this.apply();
  }

  toggleMax(): void {
    this.maximized = !this.maximized;
    this.apply();
  }

  private apply(): void {
    const p = this.prefs;
    this.content.classList.toggle('pos-bottom', p.pos === 'bottom');
    this.panel.classList.toggle('maximized', this.maximized);
    document.body.classList.toggle('panel-max', this.maximized);
    this.panel.style.flexBasis = `${Math.round((p.pos === 'right' ? p.right : p.bottom) * 100)}%`;
    this.split.title = p.pos === 'right' ? 'Trascina per ridimensionare (doppio clic: dimensione iniziale)' : 'Trascina per ridimensionare (doppio clic: dimensione iniziale)';
    this.listeners.forEach(f => f());
  }
}
